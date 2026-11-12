// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import type { JWTPayload, Operation, ProfileResource, WithId } from '@medplum/core';
import {
  ContentType,
  OAuthClientAssertionType,
  OAuthGrantType,
  OAuthSigningAlgorithm,
  OAuthTokenType,
  OperationOutcomeError,
  Operator,
  badRequest,
  createReference,
  getStatus,
  isJwt,
  isString,
  normalizeErrorString,
  normalizeOperationOutcome,
  parseJWTPayload,
  resolveId,
} from '@medplum/core';
import type {
  ClientApplication,
  IdentityProvider,
  Login,
  ProjectMembership,
  Reference,
  User,
} from '@medplum/fhirtypes';
import type { Request, RequestHandler, Response } from 'express';
import type { JWTVerifyOptions } from 'jose';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { createHash, randomUUID } from 'node:crypto';
import { getUserConfiguration } from '../auth/me';
import { getProjectIdByClientId } from '../auth/utils';
import { getConfig } from '../config/loader';
import { AUTH_CODE_EXPIRATION_MS } from '../constants';
import { getAccessPolicyForLogin } from '../fhir/accesspolicy';
import { getInactiveReason } from '../fhir/projectmembership';
import { getGlobalSystemRepo } from '../fhir/repo';
import { getTopicForUser } from '../fhircast/utils';
import { getLogger } from '../logger';
import { getProjectIdFromUrl, getProjectScopedUrl, safeFetch } from '../util/url';
import { validateClientCert } from './cert';
import type { MedplumRefreshTokenClaims } from './keys';
import { generateSecret, verifyJwt } from './keys';
import {
  checkIpAccessRules,
  getAuthTokens,
  getClientApplication,
  getClientApplicationMembership,
  getExternalUserInfo,
  hashCode,
  revokeLogin,
  timingSafeEqualStr,
  tryLogin,
  verifyMultipleMatchingException,
} from './utils';

type ClientIdAndSecret = { error?: string; clientId?: string; clientSecret?: string };
type FhircastProps = { 'hub.topic': string; 'hub.url': string };

/**
 * How long after a rotation the previous refresh token is still accepted from the same IP address,
 * so that a retry after a lost response, or a concurrent refresh with the same token, does not
 * revoke the login.
 */
const REFRESH_GRACE_PERIOD_MS = 30_000;

/**
 * Handles the OAuth/OpenID Token Endpoint.
 *
 * Implements the following authorization flows:
 *  1) Client Credentials - for server-to-server access
 *  2) Authorization Code - for user access
 *  3) Refresh - for "remember me" long term access
 *
 * See: https://openid.net/specs/openid-connect-core-1_0.html#TokenEndpoint
 * @param req - The request object
 * @param res - The response object
 */
export const tokenHandler: RequestHandler = async (req: Request, res: Response): Promise<void> => {
  if (!req.is(ContentType.FORM_URL_ENCODED)) {
    res.status(400).send('Unsupported content type');
    return;
  }

  const grantType = req.body.grant_type as OAuthGrantType;
  if (!grantType) {
    sendTokenError(res, 'invalid_request', 'Missing grant_type');
    return;
  }

  switch (grantType) {
    case OAuthGrantType.ClientCredentials:
      await handleClientCredentials(req, res);
      break;
    case OAuthGrantType.AuthorizationCode:
      await handleAuthorizationCode(req, res);
      break;
    case OAuthGrantType.RefreshToken:
      await handleRefreshToken(req, res);
      break;
    case OAuthGrantType.TokenExchange:
      await handleTokenExchange(req, res);
      break;
    case OAuthGrantType.PreAuthorizedCode:
      await handlePreAuthorizedCode(req, res);
      break;
    default:
      sendTokenError(res, 'invalid_request', 'Unsupported grant_type');
  }
};

// TODO: validate input
// old implementation, keep for reference
//  *  1) Client Credentials - for server-to-server access
//  *  2) Authorization Code - for user access
//  *  3) Refresh - for "remember me" long term access
//  *
//  * See: https://openid.net/specs/openid-connect-core-1_0.html#TokenEndpoint
//  * @param req - The request object
//  * @param res - The response object
//  */
// export const tokenHandler: RequestHandler = async (req: Request, res: Response): Promise<void> => {
//   if (!req.is(ContentType.FORM_URL_ENCODED)) {
//     res.status(400).send('Unsupported content type');
//     return;
//   }
// 
//   const grantType = req.body.grant_type as OAuthGrantType;
//   if (!grantType) {
//     sendTokenError(res, 'invalid_request', 'Missing grant_type');
//     return;
//   }
// 
//   switch (grantType) {
//     case OAuthGrantType.ClientCredentials:
//       await handleClientCredentials(req, res);
//       break;
//     case OAuthGrantType.AuthorizationCode:
//       await handleAuthorizationCode(req, res);
//       break;
//     case OAuthGrantType.RefreshToken:
//       await handleRefreshToken(req, res);
//       break;
//     case OAuthGrantType.TokenExchange:
//       await handleTokenExchange(req, res);
//       break;
//     case OAuthGrantType.PreAuthorizedCode:
//       await handlePreAuthorizedCode(req, res);
//       break;
//     default:
//       sendTokenError(res, 'invalid_request', 'Unsupported grant_type');
//   }
// };

/**
 * Handles the "Client Credentials" OAuth flow.
 * See: https://datatracker.ietf.org/doc/html/rfc6749#section-4.4
 * @param req - The HTTP request.
 * @param res - The HTTP response.
 */
async function handleClientCredentials(req: Request, res: Response): Promise<void> {
  const { clientId, clientSecret, error } = await getClientIdAndSecret(req);
  if (error) {
    sendTokenError(res, 'invalid_request', error);
    return;
  }

  if (!clientId) {
    sendTokenError(res, 'invalid_request', 'Missing client_id');
    return;
  }

  if (!clientSecret) {
    sendTokenError(res, 'invalid_request', 'Missing client_secret');
    return;
  }

  const systemRepo = getGlobalSystemRepo();
  let client: WithId<ClientApplication>;
  try {
    client = await systemRepo.readResource<ClientApplication>('ClientApplication', clientId);
  } catch {
    sendTokenError(res, 'invalid_request', 'Invalid client');
    return;
  }

  if (client.status && client.status !== 'active') {
    sendTokenError(res, 'invalid_request', 'Invalid client');
    return;
  }

  if (!(await validateClientIdAndSecret(res, client, clientSecret))) {
    return;
  }

  const membership = await getClientApplicationMembership(systemRepo, client, getProjectIdFromUrl(req.originalUrl));
  if (!membership) {
    sendTokenError(res, 'invalid_request', 'Invalid client');
    return;
  }

  const project = await systemRepo.readReference(membership.project);
  const inactiveReason = getInactiveReason(project, membership);
  if (inactiveReason) {
    sendTokenError(res, 'access_denied', inactiveReason);
    return;
  }

  const scope = (req.body.scope || 'openid') as string;

  if (scope.includes('patient/')) {
    throw new OperationOutcomeError(badRequest('Cannot use client credentials with patient scope'));
  }

  const login = await systemRepo.createResource<Login>({
    resourceType: 'Login',
    authMethod: 'client',
    user: createReference(client),
    client: createReference(client),
    membership: createReference(membership),
    authTime: new Date().toISOString(),
    granted: true,
    scope,
    remoteAddress: req.ip,
    userAgent: req.get('User-Agent'),
  });

  // TODO: build full AuthState object, including on-behalf-of

  try {
    const userConfig = await getUserConfiguration(systemRepo, project, membership);
    const accessPolicy = await getAccessPolicyForLogin({ project, login, membership, userConfig });
    await checkIpAccessRules(login, accessPolicy);
  } catch (err) {
    sendTokenError(res, 'invalid_request', normalizeErrorString(err));
    return;
  }

  await sendTokenResponse(req, res, login, client);
}

// old implementation, keep for reference
// 
//   const membership = await getClientApplicationMembership(systemRepo, client, getProjectIdFromUrl(req.originalUrl));
//   if (!membership) {
//     sendTokenError(res, 'invalid_request', 'Invalid client');
//     return;
//   }
// 
//   const project = await systemRepo.readReference(membership.project);
//   const inactiveReason = getInactiveReason(project, membership);
//   if (inactiveReason) {
//     sendTokenError(res, 'access_denied', inactiveReason);
//     return;
//   }
// 
//   const scope = (req.body.scope || 'openid') as string;
// 
//   if (scope.includes('patient/')) {
//     throw new OperationOutcomeError(badRequest('Cannot use client credentials with patient scope'));
//   }
// 
//   const login = await systemRepo.createResource<Login>({
//     resourceType: 'Login',
//     authMethod: 'client',
//     user: createReference(client),
//     client: createReference(client),
//     membership: createReference(membership),
//     authTime: new Date().toISOString(),
//     granted: true,
//     scope,
//     remoteAddress: req.ip,
//     userAgent: req.get('User-Agent'),
//   });
// 
//   // TODO: build full AuthState object, including on-behalf-of
// 
//   try {
//     const userConfig = await getUserConfiguration(systemRepo, project, membership);
//     const accessPolicy = await getAccessPolicyForLogin({ project, login, membership, userConfig });
//     await checkIpAccessRules(login, accessPolicy);
//   } catch (err) {
//     sendTokenError(res, 'invalid_request', normalizeErrorString(err));
//     return;
//   }
// 
//   await sendTokenResponse(req, res, login, client);
// }

/**
 * Handles the "Authorization Code Grant" flow.
 * See: https://datatracker.ietf.org/doc/html/rfc6749#section-4.1
 * @param req - The HTTP request.
 * @param res - The HTTP response.
 */
async function handleAuthorizationCode(req: Request, res: Response): Promise<void> {
  const { clientId, clientSecret, error } = await getClientIdAndSecret(req);
  if (error) {
    sendTokenError(res, 'invalid_request', error);
    return;
  }

  const code = req.body.code;
  if (!code) {
    sendTokenError(res, 'invalid_request', 'Missing code');
    return;
  }

  const systemRepo = getGlobalSystemRepo();
  const searchResult = await systemRepo.search({
    resourceType: 'Login',
    filters: [
      {
        code: 'code',
        operator: Operator.EQUALS,
        value: code,
      },
    ],
  });

  if (!searchResult.entry || searchResult.entry.length === 0) {
    sendTokenError(res, 'invalid_request', 'Invalid code');
    return;
  }

  const login = searchResult.entry[0].resource as WithId<Login>;

  if (clientId && login.client?.reference !== 'ClientApplication/' + clientId) {
    sendTokenError(res, 'invalid_request', 'Invalid client');
    return;
  }

  if (!login.membership) {
    sendTokenError(res, 'invalid_request', 'Invalid profile');
    return;
  }

  if (login.granted) {
    await revokeLogin(systemRepo, login);
    sendTokenError(res, 'invalid_grant', 'Token already granted');
    return;
  }

  if (login.revoked) {
    sendTokenError(res, 'invalid_grant', 'Token revoked');
    return;
  }

  const issuedAt = Date.parse(login.meta?.lastUpdated ?? '');
  if (!Number.isFinite(issuedAt) || Date.now() - issuedAt >= AUTH_CODE_EXPIRATION_MS) {
    sendTokenError(res, 'invalid_grant', 'Authorization code expired');
    return;
  }

  let client: ClientApplication | undefined;
  try {
    if (clientId) {
      client = await getClientApplication(clientId);
    } else if (login.client) {
      client = await getClientApplication(resolveId(login.client) as string);
    }
  } catch {
    sendTokenError(res, 'invalid_request', 'Invalid client');
    return;
  }

  if (!client?.pkceOptional) {
    if (login.codeChallenge) {
      const codeVerifier = req.body.code_verifier;
      if (!codeVerifier) {
        sendTokenError(res, 'invalid_request', 'Missing code verifier');
        return;
      }

      if (!verifyCode(login.codeChallenge, login.codeChallengeMethod as string, codeVerifier)) {
        sendTokenError(res, 'invalid_request', 'Invalid code verifier');
        return;
      }
    } else {
      sendTokenError(res, 'invalid_request', 'Missing verification context');
      return;
    }
  } else if (clientSecret) {
    if (!(await validateClientIdAndSecret(res, client, clientSecret))) {
      return;
    }
  }

  await sendTokenResponse(req, res, login, client);
}

// TODO: add logging
/**
 * Handles the "Refresh" flow.
 * See: https://datatracker.ietf.org/doc/html/rfc6749#section-6
 * @param req - The HTTP request.
 * @param res - The HTTP response.
 */
async function handleRefreshToken(req: Request, res: Response): Promise<void> {
  const refreshToken = req.body.refresh_token;
  if (!refreshToken) {
    sendTokenError(res, 'invalid_request', 'Invalid refresh token');
    return;
  }

  let claims: MedplumRefreshTokenClaims;
  try {
    claims = (await verifyJwt(refreshToken, getProjectScopedUrl(req.originalUrl, getConfig().issuer)))
      .payload as MedplumRefreshTokenClaims;
  } catch {
    sendTokenError(res, 'invalid_request', 'Invalid refresh token');
    return;
  }

  const systemRepo = getGlobalSystemRepo();
  const login = await systemRepo.readResource<Login>('Login', claims.login_id);

  if (login.refreshSecret === undefined || !claims.refresh_secret) {
    // This token does not have a refresh available
    sendTokenError(res, 'invalid_request', 'Invalid refresh token');
    return;
  }

  if (login.revoked) {
    sendTokenError(res, 'invalid_grant', 'Token revoked');
    return;
  }

  if (login.membership) {
    const membership = await systemRepo.readReference<ProjectMembership>(login.membership);
    const project = await systemRepo.readReference(membership.project);
    const inactiveReason = getInactiveReason(project, membership);
    if (inactiveReason) {
      sendTokenError(res, 'access_denied', inactiveReason);
      return;
    }
  }

  let client: ClientApplication | undefined;
  if (login.client) {
    const clientId = resolveId(login.client) ?? '';
    try {
      client = await systemRepo.readResource<ClientApplication>('ClientApplication', clientId);
    } catch {
      sendTokenError(res, 'invalid_request', 'Invalid client');
      return;
    }
  }

  const authHeader = req.headers.authorization;
  if (authHeader) {
    if (!authHeader.startsWith('Basic ')) {
      sendTokenError(res, 'invalid_request', 'Invalid authorization header');
      return;
    }
    const base64Credentials = authHeader.split(' ')[1];
    const credentials = Buffer.from(base64Credentials, 'base64').toString('ascii');
    const [clientId, clientSecret] = credentials.split(':');
    if (clientId !== resolveId(login.client)) {
      sendTokenError(res, 'invalid_grant', 'Incorrect client');
      return;
    }
    if (!clientSecret) {
      sendTokenError(res, 'invalid_grant', 'Incorrect client secret');
      return;
    }
    if (!(await validateClientIdAndSecret(res, client, clientSecret))) {
      return;
    }
  }

  // Use a timing-safe-equal here so that we don't expose timing information which could be
  // used to infer the secret value. A mismatch skips the rotation and goes straight to the
  // grace period and reuse checks below.
  const updatedLogin = timingSafeEqualStr(login.refreshSecret, claims.refresh_secret)
    ? await rotateLoginRefreshSecret(login, claims.refresh_secret, {
        remoteAddress: req.ip,
        userAgent: req.get('User-Agent'),
      })
    : undefined;

  if (updatedLogin) {
    await sendTokenResponse(req, res, updatedLogin, client);
    return;
  }

  // Re-read, because `login` is stale if this request lost a race with a concurrent refresh.
  const currentLogin = await systemRepo.readResource<Login>('Login', login.id);
  if (isWithinRefreshGracePeriod(currentLogin, claims.refresh_secret, req.ip)) {
    // The secret was rotated moments ago from the same IP, so this is most likely a retry after a
    // lost response or a concurrent refresh. Issue tokens for the current secret without rotating.
    await sendTokenResponse(req, res, currentLogin, client);
    return;
  }

  // `verifyJwt` proved this server minted the token for this login, so a stale secret outside the
  // grace period is treated as reuse. See the OAuth 2.0 Security BCP, 4.14.2.
  //
  // Patched rather than `revokeLogin`, which writes back the caller's snapshot and could restore a
  // superseded secret along with `revoked`.
  await systemRepo.patchResource<Login>('Login', login.id, [{ op: 'add', path: '/revoked', value: true }]);
  getLogger().warn('Refresh token reuse detected, login revoked', {
    login: login.id,
    remoteAddress: req.ip,
  });
  sendTokenError(res, 'invalid_grant', 'Token revoked');
}

/**
 * Returns true if the presented secret is the one replaced by the most recent rotation, and that
 * rotation happened within the grace period, from the same IP address as this request.
 * @param login - The current login, read after the rotation attempt failed.
 * @param presentedSecret - The refresh secret presented by the caller.
 * @param remoteAddress - The IP address of this request.
 * @returns True if the refresh should succeed with the current secret.
 */
function isWithinRefreshGracePeriod(login: Login, presentedSecret: string, remoteAddress: string | undefined): boolean {
  if (login.revoked || !login.refreshSecret || !login.previousRefreshSecret || !login.refreshSecretRotatedAt) {
    return false;
  }
  // The rotation records the IP it came from, so a replay from anywhere else is treated as reuse
  if (!remoteAddress || remoteAddress !== login.remoteAddress) {
    return false;
  }
  if (!timingSafeEqualStr(login.previousRefreshSecret, presentedSecret)) {
    return false;
  }
  const elapsed = Date.now() - new Date(login.refreshSecretRotatedAt).getTime();
  return elapsed >= 0 && elapsed < REFRESH_GRACE_PERIOD_MS;
}

/**
 * Consumes a login's refresh secret and rotates it, as one atomic step.
 *
 * The `test` operation makes this a compare-and-swap: `patchResource` reads the login from the
 * database inside its own transaction, so the test runs against the committed secret and the whole
 * patch is rejected if it has moved on. A concurrent caller writing the same row raises a
 * serialization failure, which `withTransaction` retries by re-running the callback; the retry
 * re-reads, fails the test, and so takes the same path as any other replay.
 *
 * The replaced secret and the rotation time are recorded so that a retry with the previous token
 * can be recognized within the grace period.
 *
 * The rotation is applied via `patchResource` rather than a full
 * `updateResource` of a `{ ...login }` snapshot. `patchResource` re-reads the
 * login inside its own transaction and mutates only the patched fields, so it
 * cannot drop fields that a concurrent request set after the caller's read — in
 * particular the single-use email-MFA challenge code on `login.emailMfa`, which
 * is written by `/send-email-challenge` and read by `/enroll`. A full overwrite
 * of a stale snapshot would clobber it, making the user's subsequent code
 * submission fail with a spurious "Invalid token" while enrolling in email MFA.
 *
 * @param login - The login to rotate; only its `id` is authoritative.
 * @param expectedSecret - The refresh secret presented by the caller.
 * @param details - Request metadata to record on the login.
 * @param details.remoteAddress - The client IP address to record, if any.
 * @param details.userAgent - The client user agent to record, if any.
 * @returns The updated login, or undefined if the presented secret was not the current one.
 */
export async function rotateLoginRefreshSecret(
  login: WithId<Login>,
  expectedSecret: string,
  details?: { remoteAddress?: string; userAgent?: string }
): Promise<WithId<Login> | undefined> {
  const systemRepo = getGlobalSystemRepo();
  const patch: Operation[] = [
    { op: 'test', path: '/refreshSecret', value: expectedSecret },
    { op: 'replace', path: '/refreshSecret', value: generateSecret(32) },
    { op: 'add', path: '/previousRefreshSecret', value: expectedSecret },
    { op: 'add', path: '/refreshSecretRotatedAt', value: new Date().toISOString() },
  ];
  if (details?.remoteAddress !== undefined) {
    patch.push({ op: 'add', path: '/remoteAddress', value: details.remoteAddress });
  }
  if (details?.userAgent !== undefined) {
    patch.push({ op: 'add', path: '/userAgent', value: details.userAgent });
  }

  try {
    return await systemRepo.patchResource<Login>('Login', login.id, patch);
  } catch (err) {
    // A 400 means the test operation failed, unless the presented secret is still current, in which
    // case the patch was rejected for some other reason. That, like a connection loss or an
    // exhausted retry, says nothing about reuse.
    if (err instanceof OperationOutcomeError && getStatus(err.outcome) === 400) {
      const current = await systemRepo.readResource<Login>('Login', login.id);
      if (!timingSafeEqualStr(current.refreshSecret, expectedSecret)) {
        return undefined;
      }
    }
    throw err;
  }
}

/**
 * Handles the "Exchange" flow.
 * See: https://datatracker.ietf.org/doc/html/rfc8693
 * @param req - The HTTP request.
 * @param res - The HTTP response.
 * @returns Promise to complete.
 */
async function handleTokenExchange(req: Request, res: Response): Promise<void> {
  return exchangeExternalAuthToken(
    req,
    res,
    req.body.client_id,
    req.body.subject_token,
    req.body.subject_token_type,
    req.body.membership_id
  );
}

// FIXME: handle error case properly
/**
 * Exchanges an existing token for a new set of tokens.
 * See: https://datatracker.ietf.org/doc/html/rfc8693
 * @param req - The HTTP request.
 * @param res - The HTTP response.
 * @param clientId - The client application ID.
 * @param subjectToken - The subject token. Only access tokens are currently supported.
 * @param subjectTokenType - The subject token type as defined in Section 3.  Only "urn:ietf:params:oauth:token-type:access_token" is currently supported.
 * @param membershipId - Optional membership ID to restrict the exchange to.
 */
export async function exchangeExternalAuthToken(
  req: Request,
  res: Response,
  clientId: string,
  subjectToken: string,
  subjectTokenType: OAuthTokenType,
  membershipId?: string
): Promise<void> {
  if (!validateExternalAuthTokenExchangeRequest(res, clientId, subjectToken, subjectTokenType)) {
    return;
  }

  const systemRepo = getGlobalSystemRepo();
  let client: ClientApplication | undefined;
  // Server external auth providers are selected before ClientApplication lookup.
  let idp = resolveExternalAuthProvider(clientId);
  const useServerExternalAuth = !!idp;

  if (!idp) {
    client = await tryReadTokenExchangeClient(systemRepo, clientId);
    if (!client) {
      sendTokenError(res, 'invalid_request', 'Invalid client');
      return;
    }

    idp = resolveExternalAuthProvider(clientId, client);
  }

  if (!idp) {
    sendTokenError(res, 'invalid_request', 'Invalid client');
    return;
  }

  let projectId: string | undefined;
  if (useServerExternalAuth) {
    if (membershipId) {
      let membership: ProjectMembership;
      try {
        membership = await systemRepo.readResource<ProjectMembership>('ProjectMembership', membershipId);
      } catch {
        sendTokenError(res, 'invalid_request', 'Invalid membership');
        return;
      }

      projectId = resolveId(membership.project);
      if (!projectId) {
        sendTokenError(res, 'invalid_request', 'Invalid membership');
        return;
      }
    }
  } else {
    projectId = await getProjectIdByClientId(clientId, undefined);
  }

  const userInfo = await tryGetExternalUserInfo(res, idp, subjectToken);
  if (!userInfo) {
    return;
  }

  const { email, externalId } = getExternalAuthLoginIdentity(idp, userInfo);
  const login = await tryLogin({
    authMethod: 'exchange',
    email,
    externalId,
    projectId,
    clientId: client?.id,
    scope: req.body.scope || 'openid offline_access',
    nonce: req.body.nonce || randomUUID(),
    remoteAddress: req.ip,
    userAgent: req.get('User-Agent'),
    forceUseFirstMembership: true,
    membershipId,
  });

  // Token exchange carries the same proof as the external auth callback, so verify on the
  // same terms.
  await systemRepo.patchResource<User>('User', resolveId(login.user) as string, [
    { op: 'add', path: '/emailVerified', value: true },
  ]);

  await sendTokenResponse(req, res, login, client);
}

// TODO: implement remaining handlers
