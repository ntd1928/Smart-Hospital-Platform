// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import type { ProfileResource, WithId } from '@medplum/core';
import {
  badRequest,
  createReference,
  EMPTY,
  getReferenceString,
  getResourceTypes,
  isNotFound,
  isResource,
  isString,
  OperationOutcomeError,
  projectAdminResourceTypes,
  readInteractions,
  resolveId,
} from '@medplum/core';
import type {
  AccessPolicy,
  AccessPolicyIpAccessRule,
  AccessPolicyResource,
  Bot,
  ClientApplication,
  Project,
  ProjectMembership,
  ProjectMembershipAccess,
  Reference,
} from '@medplum/fhirtypes';
import { getLogger } from '../logger';
import type { AuthState } from '../oauth/middleware';
import type { SystemRepository } from './repo';
import { getGlobalSystemRepo, getProjectSystemRepo, Repository } from './repo';
import { PLACEHOLDER_SHARD_ID } from './sharding';
import { OPERATION_MANAGED_CLINICAL_RESOURCES } from './clinical-resources';
import { applySmartScopes } from './smart';

export type PopulatedAccessPolicy = AccessPolicy & { resource: AccessPolicyResource[] };

/**
 * Creates a repository object for the user auth state.
 * Individual instances of the Repository class manage access rights to resources.
 * Login instances contain details about user compartments.
 * This method ensures that the repository is setup correctly.
 * @param authState - The authentication state.
 * @param extendedMode - Optional flag to enable extended mode for custom Medplum properties.
 * @param remoteAddress - Optional current request IP, used for AuditEvents instead of `login.remoteAddress`
 *   (which is only as fresh as the last token issuance/refresh).
 * @returns A repository configured for the login details.
 */
export async function getRepoForLogin(
  authState: AuthState,
  extendedMode?: boolean,
  remoteAddress?: string
): Promise<Repository> {
  const { login, membership: realMembership, onBehalfOfMembership, project: realProject } = authState;
  const membership = onBehalfOfMembership ?? realMembership;
  const accessPolicy = await getAccessPolicyForLogin(authState);

  let profile: WithId<ProfileResource | Bot | ClientApplication> | undefined = authState.profile;
  if (!profile) {
    try {
      // project system repo since not all ProfileResource types are global
      const realProjectSystemRepo = await getProjectSystemRepo(realProject);
      profile = await realProjectSystemRepo.readReference<ProfileResource | Bot | ClientApplication>(
        realMembership.profile
      );
    } catch (err: unknown) {
      if (!(err instanceof OperationOutcomeError && isNotFound(err.outcome))) {
        throw err;
      }
    }
  }

  let project = realProject;
  let globalSystemRepo: SystemRepository | undefined;
  if (membership.project.reference !== realMembership.project.reference) {
    globalSystemRepo = getGlobalSystemRepo();
    project = await globalSystemRepo.readReference<Project>(membership.project);
  }

  const allowedProjects = await getAllowedProjects(project, globalSystemRepo);

  return new Repository({
    routing: { kind: 'project-shard', shardId: PLACEHOLDER_SHARD_ID },
    projects: allowedProjects,
    author: profile ? createReference(profile) : realMembership.profile,
    remoteAddress: remoteAddress ?? login.remoteAddress,
    superAdmin: project.superAdmin,
    projectAdmin: membership.admin,
    accessPolicy,
    strictMode: project.strictMode,
    extendedMode,
    checkReferencesOnWrite: project.checkReferencesOnWrite,
    validateTerminology: project.features?.includes('validate-terminology'),
    onBehalfOf: authState.onBehalfOf ? createReference(authState.onBehalfOf) : undefined,
    client: login.client,
  });
}

// old implementation, keep for reference
//  *   (which is only as fresh as the last token issuance/refresh).
//  * @returns A repository configured for the login details.
//  */
// export async function getRepoForLogin(
//   authState: AuthState,
//   extendedMode?: boolean,
//   remoteAddress?: string
// ): Promise<Repository> {
//   const { login, membership: realMembership, onBehalfOfMembership, project: realProject } = authState;
//   const membership = onBehalfOfMembership ?? realMembership;
//   const accessPolicy = await getAccessPolicyForLogin(authState);
// 
//   let profile: WithId<ProfileResource | Bot | ClientApplication> | undefined = authState.profile;
//   if (!profile) {
//     try {
//       // project system repo since not all ProfileResource types are global
//       const realProjectSystemRepo = await getProjectSystemRepo(realProject);
//       profile = await realProjectSystemRepo.readReference<ProfileResource | Bot | ClientApplication>(
//         realMembership.profile
//       );
//     } catch (err: unknown) {
//       if (!(err instanceof OperationOutcomeError && isNotFound(err.outcome))) {
//         throw err;
//       }
//     }
//   }
// 
//   let project = realProject;
//   let globalSystemRepo: SystemRepository | undefined;
//   if (membership.project.reference !== realMembership.project.reference) {
//     globalSystemRepo = getGlobalSystemRepo();
//     project = await globalSystemRepo.readReference<Project>(membership.project);
//   }
// 
//   const allowedProjects = await getAllowedProjects(project, globalSystemRepo);
// 
//   return new Repository({
//     routing: { kind: 'project-shard', shardId: PLACEHOLDER_SHARD_ID },
//     projects: allowedProjects,
//     author: profile ? createReference(profile) : realMembership.profile,
//     remoteAddress: remoteAddress ?? login.remoteAddress,
//     superAdmin: project.superAdmin,
//     projectAdmin: membership.admin,
//     accessPolicy,
//     strictMode: project.strictMode,
//     extendedMode,
//     checkReferencesOnWrite: project.checkReferencesOnWrite,
//     validateTerminology: project.features?.includes('validate-terminology'),
//     onBehalfOf: authState.onBehalfOf ? createReference(authState.onBehalfOf) : undefined,
//     client: login.client,
//   });
// }

/**
 * Resolves a project and the projects it links to, which its members may read from.
 * @param project - The project whose links to resolve.
 * @param systemRepo - Optional system repository used to read projects
 * @returns The project followed by each linked project that could be read.
 */
export async function getAllowedProjects(
  project: WithId<Project>,
  systemRepo?: SystemRepository
): Promise<WithId<Project>[]> {
  const allowedProjects: WithId<Project>[] = [project];
  if (project.link) {
    const linkedProjectRefs: Reference<Project>[] = [];
    for (const link of project.link) {
      if (link.project) {
        linkedProjectRefs.push(link.project);
      }
    }

    const linkedProjectsOrError = await (systemRepo ?? getGlobalSystemRepo()).readReferences<Project>(
      linkedProjectRefs
    );
    for (let i = 0; i < linkedProjectsOrError.length; i++) {
      const linkedProjectOrError = linkedProjectsOrError[i];
      if (isResource(linkedProjectOrError)) {
        allowedProjects.push(linkedProjectOrError);
      } else {
        // Ignore missing; if a super admin creates a project link to a non-existent project,
        // searching it would be a no-op.
        getLogger().debug('Linked project not found', { project: linkedProjectRefs[i] });
      }
    }
  }
  return allowedProjects;
}

/**
 * Returns the access policy for the user auth state.
 * @param authState - The authentication state.
 * @returns The finalized access policy.
 */
export async function getAccessPolicyForLogin(authState: AuthState): Promise<AccessPolicy | undefined> {
  const { project, login } = authState;
  // Heal any drift between the admin flag and the default access policy before building.
  // If a member's admin flag was toggled without updating their (still-default) access policy,
  // this substitutes the correct role default so an upgraded admin isn't left half-restricted.
  const membership = reconcileDefaultAccessPolicy(project, authState.onBehalfOfMembership ?? authState.membership);

  let accessPolicy = await buildAccessPolicy(membership);

  const profileReference = getReferenceString(membership.profile);
  if (!membership.admin && profileReference?.startsWith('Practitioner/')) {
    accessPolicy = restrictPractitionerPatientAccess(accessPolicy, profileReference);
  } else if (!membership.admin && profileReference?.startsWith('Patient/')) {
    accessPolicy = restrictPatientSelfServiceAccess(accessPolicy, profileReference);
  }

  if (login.scope) {
    // If the login specifies SMART scopes,
    // then set the access policy to use those scopes
    accessPolicy = applySmartScopes(accessPolicy, authState);
  }

  // Apply project admin access policies
  // This includes ensuring no admin rights for non-admins
  // and restricted access for admins
  accessPolicy = applyProjectAdminAccessPolicy(project, membership, accessPolicy);
  accessPolicy = restrictClinicalWrites(accessPolicy);

  return accessPolicy;
}

/** Keeps clinical record writes behind server-side operations for every project user. */
function restrictClinicalWrites(accessPolicy: PopulatedAccessPolicy): PopulatedAccessPolicy {
  const resourcePolicies: AccessPolicyResource[] = [];
  for (const rule of accessPolicy.resource) {
    const resourceTypes = rule.resourceType === '*' ? getResourceTypes() : [rule.resourceType];
    for (const resourceType of resourceTypes) {
      const scopedRule: AccessPolicyResource = {
        ...rule,
        resourceType,
        criteria: rule.criteria?.replace(/^\*\?/, `${resourceType}?`),
      };
      if (OPERATION_MANAGED_CLINICAL_RESOURCES.has(resourceType)) {
        const interactions = scopedRule.interaction ?? [...readInteractions, 'create', 'update', 'delete'];
        scopedRule.readonly = true;
        scopedRule.interaction = interactions.filter(
          (interaction) => !['create', 'update', 'delete'].includes(interaction)
        );
      }
      resourcePolicies.push(scopedRule);
    }
  }
  return { ...accessPolicy, resource: resourcePolicies };
}

// TODO: refactor this later
// old implementation, keep for reference
//  * @returns The finalized access policy.
//  */
// export async function getAccessPolicyForLogin(authState: AuthState): Promise<AccessPolicy | undefined> {
//   const { project, login } = authState;
//   // Heal any drift between the admin flag and the default access policy before building.
//   // If a member's admin flag was toggled without updating their (still-default) access policy,
//   // this substitutes the correct role default so an upgraded admin isn't left half-restricted.
//   const membership = reconcileDefaultAccessPolicy(project, authState.onBehalfOfMembership ?? authState.membership);
// 
//   let accessPolicy = await buildAccessPolicy(membership);
// 
//   const profileReference = getReferenceString(membership.profile);
//   if (!membership.admin && profileReference?.startsWith('Practitioner/')) {
//     accessPolicy = restrictPractitionerPatientAccess(accessPolicy, profileReference);
//   } else if (!membership.admin && profileReference?.startsWith('Patient/')) {
//     accessPolicy = restrictPatientSelfServiceAccess(accessPolicy, profileReference);
//   }
// 
//   if (login.scope) {
//     // If the login specifies SMART scopes,
//     // then set the access policy to use those scopes
//     accessPolicy = applySmartScopes(accessPolicy, authState);
//   }
// 
//   // Apply project admin access policies
//   // This includes ensuring no admin rights for non-admins
//   // and restricted access for admins
//   accessPolicy = applyProjectAdminAccessPolicy(project, membership, accessPolicy);
//   accessPolicy = restrictClinicalWrites(accessPolicy);
// 
//   return accessPolicy;
// }
// 
// /** Keeps clinical record writes behind server-side operations for every project user. */
// function restrictClinicalWrites(accessPolicy: PopulatedAccessPolicy): PopulatedAccessPolicy {
//   const resourcePolicies: AccessPolicyResource[] = [];
//   for (const rule of accessPolicy.resource) {
//     const resourceTypes = rule.resourceType === '*' ? getResourceTypes() : [rule.resourceType];
//     for (const resourceType of resourceTypes) {
//       const scopedRule: AccessPolicyResource = {
//         ...rule,
//         resourceType,
//         criteria: rule.criteria?.replace(/^\*\?/, `${resourceType}?`),
//       };
//       if (OPERATION_MANAGED_CLINICAL_RESOURCES.has(resourceType)) {
//         const interactions = scopedRule.interaction ?? [...readInteractions, 'create', 'update', 'delete'];
//         scopedRule.readonly = true;
//         scopedRule.interaction = interactions.filter(
//           (interaction) => !['create', 'update', 'delete'].includes(interaction)
//         );
//       }
//       resourcePolicies.push(scopedRule);
//     }
//   }
//   return { ...accessPolicy, resource: resourcePolicies };
// }

const practitionerPatientCriteria: Record<string, string[]> = {
  Patient: ['general-practitioner'],
  AllergyIntolerance: ['patient:Patient.general-practitioner'],
  Appointment: ['actor:Patient.general-practitioner'],
  Condition: ['patient:Patient.general-practitioner'],
  Encounter: ['patient:Patient.general-practitioner'],
  MedicationAdministration: ['patient:Patient.general-practitioner'],
  MedicationRequest: ['patient:Patient.general-practitioner'],
  MedicationStatement: ['patient:Patient.general-practitioner'],
  Observation: ['patient:Patient.general-practitioner'],
};

// old implementation, keep for reference
//   return accessPolicy;
// }
// 
// /** Keeps clinical record writes behind server-side operations for every project user. */
// function restrictClinicalWrites(accessPolicy: PopulatedAccessPolicy): PopulatedAccessPolicy {
//   const resourcePolicies: AccessPolicyResource[] = [];
//   for (const rule of accessPolicy.resource) {
//     const resourceTypes = rule.resourceType === '*' ? getResourceTypes() : [rule.resourceType];
//     for (const resourceType of resourceTypes) {
//       const scopedRule: AccessPolicyResource = {
//         ...rule,
//         resourceType,
//         criteria: rule.criteria?.replace(/^\*\?/, `${resourceType}?`),
//       };
//       if (OPERATION_MANAGED_CLINICAL_RESOURCES.has(resourceType)) {
//         const interactions = scopedRule.interaction ?? [...readInteractions, 'create', 'update', 'delete'];
//         scopedRule.readonly = true;
//         scopedRule.interaction = interactions.filter(
//           (interaction) => !['create', 'update', 'delete'].includes(interaction)
//         );
//       }
//       resourcePolicies.push(scopedRule);
//     }
//   }
//   return { ...accessPolicy, resource: resourcePolicies };
// }
// 
// const practitionerPatientCriteria: Record<string, string[]> = {
//   Patient: ['general-practitioner'],
//   AllergyIntolerance: ['patient:Patient.general-practitioner'],
//   Appointment: ['actor:Patient.general-practitioner'],
//   Condition: ['patient:Patient.general-practitioner'],
//   Encounter: ['patient:Patient.general-practitioner'],
//   MedicationAdministration: ['patient:Patient.general-practitioner'],
//   MedicationRequest: ['patient:Patient.general-practitioner'],
//   MedicationStatement: ['patient:Patient.general-practitioner'],
//   Observation: ['patient:Patient.general-practitioner'],
// };

/**
 * Applies assignment-based restrictions to Practitioner repositories. Access policies are additive,
 * so wildcard grants must be expanded before criteria are applied to patient-specific resources.
 * @param accessPolicy - The populated access policy for the login.
 * @param practitionerReference - The authenticated Practitioner reference.
 * @returns An access policy restricted to assigned patient records and their clinical resources.
 */
function restrictPractitionerPatientAccess(
  accessPolicy: PopulatedAccessPolicy,
  practitionerReference: string
): PopulatedAccessPolicy {
  const resourcePolicies: AccessPolicyResource[] = [];
  for (const rule of accessPolicy.resource) {
    const resourceTypes = rule.resourceType === '*' ? getResourceTypes() : [rule.resourceType];
    for (const resourceType of resourceTypes) {
      const scopedSearchParameters = practitionerPatientCriteria[resourceType];
      const criteriaFragments = scopedSearchParameters?.map(
        (parameter) => `${parameter}=${encodeURIComponent(practitionerReference)}`
      );
      const baseCriteria = rule.criteria?.replace(/^\*\?/, `${resourceType}?`);
      const queryIndex = baseCriteria?.indexOf('?') ?? -1;
      const baseQuery = queryIndex >= 0 ? baseCriteria?.slice(queryIndex + 1) : undefined;
      const compartment = rule.compartment ? resolveId(rule.compartment) : undefined;
      const existingCriteria = [
        baseQuery,
        ...(compartment ? [`_compartment=${encodeURIComponent(compartment)}`] : []),
      ].filter(Boolean);
      const scopedRule: AccessPolicyResource = {
        ...rule,
        resourceType,
        criteria: existingCriteria.length ? `${resourceType}?${existingCriteria.join('&')}` : undefined,
        compartment: undefined,
      };
      if (scopedSearchParameters) {
        scopedRule.readonlyFields = [
          ...new Set([
            ...(scopedRule.readonlyFields ?? []),
            ...(resourceType === 'Patient' ? ['generalPractitioner'] : []),
          ]),
        ];
        if (
          resourceType === 'MedicationStatement' ||
          resourceType === 'MedicationRequest' ||
          resourceType === 'AllergyIntolerance' ||
          resourceType === 'Condition' ||
          resourceType === 'Observation'
        ) {
          scopedRule.readonly = true;
          const interactions = scopedRule.interaction ?? [...readInteractions, 'create', 'update', 'delete'];
          scopedRule.interaction = interactions.filter(
            (interaction) => interaction !== 'create' && interaction !== 'update' && interaction !== 'delete'
          );
        }
        if (resourceType === 'Patient' && !scopedRule.readonly) {
          const interactions = scopedRule.interaction ?? [...readInteractions, 'create', 'update', 'delete'];
          scopedRule.interaction = interactions.filter(
            (interaction) => interaction !== 'create' && interaction !== 'delete'
          );
        }
        for (const criteria of criteriaFragments ?? []) {
          resourcePolicies.push({
            ...scopedRule,
            criteria: `${resourceType}?${[...existingCriteria, criteria].join('&')}`,
          });
        }
      } else {
        resourcePolicies.push(scopedRule);
      }
    }
  }
  return { ...accessPolicy, resource: resourcePolicies };
}

const patientSelfServiceReadonlyFields = [
  'resourceType',
  'id',
  '_id',
  'meta',
  'implicitRules',
  '_implicitRules',
  'language',
  '_language',
  'text',
  'contained',
  'extension',
  'modifierExtension',
  'identifier',
  'active',
  '_active',
  'name',
  '_name',
  'gender',
  '_gender',
  'birthDate',
  '_birthDate',
  'deceasedBoolean',
  '_deceasedBoolean',
  'deceasedDateTime',
  '_deceasedDateTime',
  'maritalStatus',
  '_maritalStatus',
  'multipleBirthBoolean',
  '_multipleBirthBoolean',
  'multipleBirthInteger',
  '_multipleBirthInteger',
  'photo',
  'contact',
  'communication',
  'generalPractitioner',
  'managingOrganization',
  'link',
];

/**
 * Restricts Patient edits to contact details and keeps medication/allergy history read-only.
 * @param accessPolicy - The populated access policy for the login.
 * @param patientReference - The authenticated Patient reference.
 * @returns An access policy limited to reading/searching clinical medication/allergy data and updating the patient's contact data.
 */
function restrictPatientSelfServiceAccess(
  accessPolicy: PopulatedAccessPolicy,
  patientReference: string
): PopulatedAccessPolicy {
  const resourcePolicies: AccessPolicyResource[] = [];
  for (const rule of accessPolicy.resource) {
    const resourceTypes = rule.resourceType === '*' ? getResourceTypes() : [rule.resourceType];
    for (const resourceType of resourceTypes) {
      if (resourceType !== 'Patient') {
        const readonlyClinicalResources = [
          'AllergyIntolerance',
          'Condition',
          'MedicationRequest',
          'MedicationStatement',
          'Observation',
        ];
        resourcePolicies.push({
          ...rule,
          resourceType,
          criteria: rule.criteria?.replace(/^\*\?/, `${resourceType}?`),
          ...(readonlyClinicalResources.includes(resourceType) ? { readonly: true } : {}),
          ...(readonlyClinicalResources.includes(resourceType) && !rule.readonly
            ? {
                interaction: (rule.interaction ?? [...readInteractions, 'create', 'update', 'delete']).filter(
                  (interaction) => interaction !== 'create' && interaction !== 'update' && interaction !== 'delete'
                ),
              }
            : {}),
        });
        continue;
      }
      const baseCriteria = rule.criteria?.replace(/^\*\?/, 'Patient?');
      const queryIndex = baseCriteria?.indexOf('?') ?? -1;
      const baseQuery = queryIndex >= 0 ? baseCriteria?.slice(queryIndex + 1) : undefined;
      const compartment = rule.compartment ? resolveId(rule.compartment) : undefined;
      const criteria = [
        baseQuery,
        ...(compartment ? [`_compartment=${encodeURIComponent(compartment)}`] : []),
        `_id=${encodeURIComponent(resolveId({ reference: patientReference }) ?? '')}`,
      ]
        .filter(Boolean)
        .join('&');
      const selfRule: AccessPolicyResource = {
        ...rule,
        resourceType: 'Patient',
        criteria: `Patient?${criteria}`,
        compartment: undefined,
        readonlyFields: [...new Set([...(rule.readonlyFields ?? []), ...patientSelfServiceReadonlyFields])],
      };
      if (!selfRule.readonly) {
        const interactions = selfRule.interaction ?? [...readInteractions, 'create', 'update', 'delete'];
        selfRule.interaction = interactions.filter(
          (interaction) => interaction !== 'create' && interaction !== 'delete'
        );
      }
      resourcePolicies.push(selfRule);
    }
  }
  return { ...accessPolicy, resource: resourcePolicies };
}

// FIXME: check null values
/**
 * Reconciles a project membership's default access policy with its admin flag.
 *
 * The `admin` flag does not bypass the access policy, so toggling it without also swapping the
 * access policy leaves a member "half-upgraded" (e.g. an admin still blocked from editing knowledge
 * resources by the Practitioner default). This keeps the two in sync: when the membership's current
 * access policy is exactly the *other* role's recognized project default, it is swapped to the
 * default that matches the current admin flag. Custom (non-default) access policies are left
 * untouched, and the operation is idempotent.
 * @param project - The project, which holds the recognized role defaults in `defaultAccessPolicies`.
 * @param membership - The project membership to reconcile.
 * @returns The membership, with its `accessPolicy` swapped to the matching role default if needed.
 */
export function reconcileDefaultAccessPolicy<T extends ProjectMembership>(project: Project, membership: T): T {
  const defaults = project.defaultAccessPolicies;
  const currentPolicy = membership.accessPolicy?.reference;
  if (!defaults || !currentPolicy) {
    return membership;
  }

  const practitionerDefault = defaults.find((p) => p.profileType === 'Practitioner')?.accessPolicy;
  const adminDefault = defaults.find((p) => p.profileType === 'Admin')?.accessPolicy;

  if (membership.admin && adminDefault && currentPolicy === practitionerDefault?.reference) {
    return { ...membership, accessPolicy: adminDefault };
  }
  if (!membership.admin && practitionerDefault && currentPolicy === adminDefault?.reference) {
    return { ...membership, accessPolicy: practitionerDefault };
  }
  return membership;
}

// old implementation, keep for reference
//         `_id=${encodeURIComponent(resolveId({ reference: patientReference }) ?? '')}`,
//       ]
//         .filter(Boolean)
//         .join('&');
//       const selfRule: AccessPolicyResource = {
//         ...rule,
//         resourceType: 'Patient',
//         criteria: `Patient?${criteria}`,
//         compartment: undefined,
//         readonlyFields: [...new Set([...(rule.readonlyFields ?? []), ...patientSelfServiceReadonlyFields])],
//       };
//       if (!selfRule.readonly) {
//         const interactions = selfRule.interaction ?? [...readInteractions, 'create', 'update', 'delete'];
//         selfRule.interaction = interactions.filter(
//           (interaction) => interaction !== 'create' && interaction !== 'delete'
//         );
//       }
//       resourcePolicies.push(selfRule);
//     }
//   }
//   return { ...accessPolicy, resource: resourcePolicies };
// }
// 
// /**
//  * Reconciles a project membership's default access policy with its admin flag.
//  *
//  * The `admin` flag does not bypass the access policy, so toggling it without also swapping the
//  * access policy leaves a member "half-upgraded" (e.g. an admin still blocked from editing knowledge
//  * resources by the Practitioner default). This keeps the two in sync: when the membership's current
//  * access policy is exactly the *other* role's recognized project default, it is swapped to the
//  * default that matches the current admin flag. Custom (non-default) access policies are left
//  * untouched, and the operation is idempotent.
//  * @param project - The project, which holds the recognized role defaults in `defaultAccessPolicies`.
//  * @param membership - The project membership to reconcile.
//  * @returns The membership, with its `accessPolicy` swapped to the matching role default if needed.
//  */
// export function reconcileDefaultAccessPolicy<T extends ProjectMembership>(project: Project, membership: T): T {
//   const defaults = project.defaultAccessPolicies;
//   const currentPolicy = membership.accessPolicy?.reference;
//   if (!defaults || !currentPolicy) {
//     return membership;
//   }
// 
//   const practitionerDefault = defaults.find((p) => p.profileType === 'Practitioner')?.accessPolicy;
//   const adminDefault = defaults.find((p) => p.profileType === 'Admin')?.accessPolicy;
// 
//   if (membership.admin && adminDefault && currentPolicy === practitionerDefault?.reference) {
//     return { ...membership, accessPolicy: adminDefault };
//   }
//   if (!membership.admin && practitionerDefault && currentPolicy === adminDefault?.reference) {
//     return { ...membership, accessPolicy: practitionerDefault };
//   }
//   return membership;
// }

/**
 * Builds a parameterized compound access policy.
 * @param membership - The user project membership.
 * @returns The parameterized compound access policy.
 */
export async function buildAccessPolicy(membership: ProjectMembership): Promise<PopulatedAccessPolicy> {
  const access: ProjectMembershipAccess[] = [];
  if (membership.accessPolicy) {
    access.push({ policy: membership.accessPolicy });
  }
  if (membership.access) {
    access.push(...membership.access);
  }

  const systemRepo = await getProjectSystemRepo(membership.project);
  let compartment: Reference | undefined = undefined;
  const resourcePolicies: AccessPolicyResource[] = [];
  const ipAccessRules: AccessPolicyIpAccessRule[] = [];
  const accessPolicyMap = new Map<string, AccessPolicy>();
  for (const entry of access) {
    const replaced = await buildAccessPolicyResources(
      systemRepo,
      entry,
      membership.profile as Reference<ProfileResource>,
      accessPolicyMap
    );
    if (replaced.compartment) {
      compartment = replaced.compartment;
    }
    for (const resourcePolicy of replaced.resource ?? EMPTY) {
      if (!resourcePolicy.interaction && resourcePolicy.readonly) {
        resourcePolicy.interaction = ['search', 'read', 'history', 'vread'];
      }
      resourcePolicies.push(resourcePolicy);
    }
    if (replaced.ipAccessRule) {
      ipAccessRules.push(...replaced.ipAccessRule);
    }
  }

  if (!membership?.access?.length && !membership.accessPolicy) {
    // Preserve legacy behavior of null access policy
    // TODO: This should be removed in future release when access policies are required
    resourcePolicies.push({ resourceType: '*' });
  }

  addDefaultResourceTypes(resourcePolicies);

  return {
    resourceType: 'AccessPolicy',
    basedOn: access.map((a) => a.policy),
    compartment,
    resource: resourcePolicies,
    ipAccessRule: ipAccessRules.length ? ipAccessRules : undefined,
  };
}

// TODO: implement remaining handlers
