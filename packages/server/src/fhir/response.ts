// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import { ContentType, concatUrls, getStatus, isCreated, notFound } from '@medplum/core';
import type { FhirResponseOptions } from '@medplum/fhir-router';
import type { Binary, OperationOutcome, Resource } from '@medplum/fhirtypes';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { getConfig } from '../config/loader';
import { AuthenticatedRequestContext, tryGetRequestContext } from '../context';
import { getLogger } from '../logger';
import { getBinaryStorage } from '../storage/loader';
import { sendOutcome } from './outcomes';
import { RewriteMode, rewriteAttachments } from './rewrite';

export function isFhirJsonContentType(req: Request): boolean {
  return !!(req.is(ContentType.JSON) || req.is(ContentType.FHIR_JSON));
}

// NOTE: temporary workaround
// old implementation, keep for reference
// // SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// // SPDX-License-Identifier: Apache-2.0
// import { ContentType, concatUrls, getStatus, isCreated, notFound } from '@medplum/core';
// import type { FhirResponseOptions } from '@medplum/fhir-router';
// import type { Binary, OperationOutcome, Resource } from '@medplum/fhirtypes';
// import type { Request, Response } from 'express';
// import { pipeline } from 'node:stream/promises';
// import { getConfig } from '../config/loader';
// import { AuthenticatedRequestContext, tryGetRequestContext } from '../context';
// import { getLogger } from '../logger';
// import { getBinaryStorage } from '../storage/loader';
// import { sendOutcome } from './outcomes';
// import { RewriteMode, rewriteAttachments } from './rewrite';
// 
// export function isFhirJsonContentType(req: Request): boolean {
//   return !!(req.is(ContentType.JSON) || req.is(ContentType.FHIR_JSON));
// }

export function getFullUrl(resourceType: string, id: string): string {
  return concatUrls(getConfig().baseUrl, `/fhir/R4/${resourceType}/${id}`);
}

// TODO: validate input
// old implementation, keep for reference
// // SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// // SPDX-License-Identifier: Apache-2.0
// import { ContentType, concatUrls, getStatus, isCreated, notFound } from '@medplum/core';
// import type { FhirResponseOptions } from '@medplum/fhir-router';
// import type { Binary, OperationOutcome, Resource } from '@medplum/fhirtypes';
// import type { Request, Response } from 'express';
// import { pipeline } from 'node:stream/promises';
// import { getConfig } from '../config/loader';
// import { AuthenticatedRequestContext, tryGetRequestContext } from '../context';
// import { getLogger } from '../logger';
// import { getBinaryStorage } from '../storage/loader';
// import { sendOutcome } from './outcomes';
// import { RewriteMode, rewriteAttachments } from './rewrite';
// 
// export function isFhirJsonContentType(req: Request): boolean {
//   return !!(req.is(ContentType.JSON) || req.is(ContentType.FHIR_JSON));
// }
// 
// export function getFullUrl(resourceType: string, id: string): string {
//   return concatUrls(getConfig().baseUrl, `/fhir/R4/${resourceType}/${id}`);
// }

export function sendResponseHeaders(_req: Request, res: Response, outcome: OperationOutcome, body: Resource): void {
  if (body.meta?.versionId) {
    res.set('ETag', `W/"${body.meta.versionId}"`);
  }
  if (body.meta?.lastUpdated) {
    res.set('Last-Modified', new Date(body.meta.lastUpdated).toUTCString());
  }
  if (isCreated(outcome)) {
    res.set('Location', getFullUrl(body.resourceType, body.id as string));
  }

  res.status(getStatus(outcome));
}

// TODO: validate input
// old implementation, keep for reference
// // SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// // SPDX-License-Identifier: Apache-2.0
// import { ContentType, concatUrls, getStatus, isCreated, notFound } from '@medplum/core';
// import type { FhirResponseOptions } from '@medplum/fhir-router';
// import type { Binary, OperationOutcome, Resource } from '@medplum/fhirtypes';
// import type { Request, Response } from 'express';
// import { pipeline } from 'node:stream/promises';
// import { getConfig } from '../config/loader';
// import { AuthenticatedRequestContext, tryGetRequestContext } from '../context';
// import { getLogger } from '../logger';
// import { getBinaryStorage } from '../storage/loader';
// import { sendOutcome } from './outcomes';
// import { RewriteMode, rewriteAttachments } from './rewrite';
// 
// export function isFhirJsonContentType(req: Request): boolean {
//   return !!(req.is(ContentType.JSON) || req.is(ContentType.FHIR_JSON));
// }
// 
// export function getFullUrl(resourceType: string, id: string): string {
//   return concatUrls(getConfig().baseUrl, `/fhir/R4/${resourceType}/${id}`);
// }
// 
// export function sendResponseHeaders(_req: Request, res: Response, outcome: OperationOutcome, body: Resource): void {
//   if (body.meta?.versionId) {
//     res.set('ETag', `W/"${body.meta.versionId}"`);
//   }
//   if (body.meta?.lastUpdated) {
//     res.set('Last-Modified', new Date(body.meta.lastUpdated).toUTCString());
//   }
//   if (isCreated(outcome)) {
//     res.set('Location', getFullUrl(body.resourceType, body.id as string));
//   }
// 
//   res.status(getStatus(outcome));
// }

export async function sendBinaryResponse(
  req: Request,
  res: Response,
  outcome: OperationOutcome,
  binaryResource: Binary
): Promise<void> {
  try {
    if (binaryResource.data) {
      sendResponseHeaders(req, res, outcome, binaryResource);
      res.contentType(binaryResource.contentType);
      res.send(Buffer.from(binaryResource.data, 'base64'));
      return;
    }

    const stream = await getBinaryStorage().readBinary(binaryResource);
    sendResponseHeaders(req, res, outcome, binaryResource);
    res.contentType(binaryResource.contentType);
    await pipeline(stream, res);
  } catch (err) {
    getLogger().error('Error reading Binary content', {
      err,
      binary: binaryResource.id ? `Binary/${binaryResource.id}` : undefined,
      versionId: binaryResource.meta?.versionId,
    });
    if (!res.headersSent) {
      res.removeHeader('ETag');
      res.removeHeader('Last-Modified');
      res.removeHeader('Content-Type');
      sendOutcome(res, notFound);
      return;
    }
    throw err;
  }
}

// TODO: implement remaining handlers
