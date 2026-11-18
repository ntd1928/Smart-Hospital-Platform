// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import type { WithId } from '@medplum/core';
import { createReference, parseSearchRequest } from '@medplum/core';
import type {
  AccessPolicy,
  AccessPolicyResource,
  ClientApplication,
  Project,
  ProjectMembership,
  User,
} from '@medplum/fhirtypes';
import { bcryptHashPassword, createProfile, createProjectMembership } from './auth/utils';
import type { ServerConfig } from './config/utils';
import { r4ProjectId } from './constants';
import type { SystemRepository } from './fhir/repo';
import { getShardSystemRepo } from './fhir/repo';
import { getAllShardsExceptGlobal, GLOBAL_SHARD_ID } from './fhir/sharding';
import { globalLogger } from './logger';
import { rebuildR4SearchParameters } from './seeds/searchparameters';
import { rebuildR4StructureDefinitions } from './seeds/structuredefinitions';
import { rebuildR4ValueSets } from './seeds/valuesets';

/**
 * Seed the database including all shards
 *
 * On the global shard:
 * 1. Create R4 project
 * 2. Rebuild structure definitions, value sets, and search parameters
 * 3. Create super admin user, project, practitioner, projectmembership, clientapplication
 *
 * On each additional shard, if any:
 * 2. Rebuild structure definitions, value sets, and search parameters
 */

export async function seedDatabase(config: ServerConfig): Promise<void> {
  const globalShardRepo = getShardSystemRepo(GLOBAL_SHARD_ID, undefined, { skipBackgroundJobs: true });

  if (await globalShardRepo.searchOne({ resourceType: 'Practitioner' })) {
    globalLogger.info('Already seeded', { shardId: GLOBAL_SHARD_ID });
  } else {
    await createR4Project(globalShardRepo);

    await seedBaseDefinitions(globalShardRepo);

    await createSuperAdmin(globalShardRepo, config);
  }

  await reconcileDefaultMedicationPolicies(globalShardRepo);

  // Shards are seeded serially. Potential optimizations if seeding new shards becomes slow:
  // - Read and parse the base definition bundles once and share them across shards; today each shard
  //   re-reads every file via processBaseDefinitions.
  // - Add an insert-only mode to rebuildBaseDefinitions. The StructureDefinition check below means the shard
  //   has no base definitions, so replaceExisting's per-resource url search and delete are wasted.
  // - Batch the inserts instead of creating resources one at a time.
  // - Seed shards in parallel with Promise.allSettled (each shard is an independent database), then rethrow the
  //   first failure as initDatabase does. Seed log lines would need a shardId to stay readable.
  for (const shardConfig of getAllShardsExceptGlobal()) {
    const shardSystemRepo = getShardSystemRepo(shardConfig.id, undefined, { skipBackgroundJobs: true });
    if (!(await shardSystemRepo.searchOne({ resourceType: 'StructureDefinition' }))) {
      await seedBaseDefinitions(shardSystemRepo);
    }
    await reconcileDefaultMedicationPolicies(shardSystemRepo);
  }
}

// old implementation, keep for reference
// import type {
//   AccessPolicy,
//   AccessPolicyResource,
//   ClientApplication,
//   Project,
//   ProjectMembership,
//   User,
// } from '@medplum/fhirtypes';
// import { bcryptHashPassword, createProfile, createProjectMembership } from './auth/utils';
// import type { ServerConfig } from './config/utils';
// import { r4ProjectId } from './constants';
// import type { SystemRepository } from './fhir/repo';
// import { getShardSystemRepo } from './fhir/repo';
// import { getAllShardsExceptGlobal, GLOBAL_SHARD_ID } from './fhir/sharding';
// import { globalLogger } from './logger';
// import { rebuildR4SearchParameters } from './seeds/searchparameters';
// import { rebuildR4StructureDefinitions } from './seeds/structuredefinitions';
// import { rebuildR4ValueSets } from './seeds/valuesets';
// 
// /**
//  * Seed the database including all shards
//  *
//  * On the global shard:
//  * 1. Create R4 project
//  * 2. Rebuild structure definitions, value sets, and search parameters
//  * 3. Create super admin user, project, practitioner, projectmembership, clientapplication
//  *
//  * On each additional shard, if any:
//  * 2. Rebuild structure definitions, value sets, and search parameters
//  */
// 
// export async function seedDatabase(config: ServerConfig): Promise<void> {
//   const globalShardRepo = getShardSystemRepo(GLOBAL_SHARD_ID, undefined, { skipBackgroundJobs: true });
// 
//   if (await globalShardRepo.searchOne({ resourceType: 'Practitioner' })) {
//     globalLogger.info('Already seeded', { shardId: GLOBAL_SHARD_ID });
//   } else {
//     await createR4Project(globalShardRepo);
// 
//     await seedBaseDefinitions(globalShardRepo);
// 
//     await createSuperAdmin(globalShardRepo, config);
//   }
// 
//   await reconcileDefaultMedicationPolicies(globalShardRepo);
// 
//   // Shards are seeded serially. Potential optimizations if seeding new shards becomes slow:
//   // - Read and parse the base definition bundles once and share them across shards; today each shard
//   //   re-reads every file via processBaseDefinitions.
//   // - Add an insert-only mode to rebuildBaseDefinitions. The StructureDefinition check below means the shard
//   //   has no base definitions, so replaceExisting's per-resource url search and delete are wasted.
//   // - Batch the inserts instead of creating resources one at a time.
//   // - Seed shards in parallel with Promise.allSettled (each shard is an independent database), then rethrow the
//   //   first failure as initDatabase does. Seed log lines would need a shardId to stay readable.
//   for (const shardConfig of getAllShardsExceptGlobal()) {
//     const shardSystemRepo = getShardSystemRepo(shardConfig.id, undefined, { skipBackgroundJobs: true });
//     if (!(await shardSystemRepo.searchOne({ resourceType: 'StructureDefinition' }))) {
//       await seedBaseDefinitions(shardSystemRepo);
//     }
//     await reconcileDefaultMedicationPolicies(shardSystemRepo);
//   }
// }

/** Keep Patient compartment policies scoped and restrict direct Practitioner clinical/directory writes. */
async function reconcileDefaultMedicationPolicies(systemRepo: SystemRepository): Promise<void> {
  await systemRepo.processAllResources<Project>({ resourceType: 'Project' }, async (project) => {
    await reconcilePatientClinicalPolicy(systemRepo, project);
    await reconcilePractitionerRestrictedWritePolicy(systemRepo, project);
  });
}

// old implementation, keep for reference
//   } else {
//     await createR4Project(globalShardRepo);
// 
//     await seedBaseDefinitions(globalShardRepo);
// 
//     await createSuperAdmin(globalShardRepo, config);
//   }
// 
//   await reconcileDefaultMedicationPolicies(globalShardRepo);
// 
//   // Shards are seeded serially. Potential optimizations if seeding new shards becomes slow:
//   // - Read and parse the base definition bundles once and share them across shards; today each shard
//   //   re-reads every file via processBaseDefinitions.
//   // - Add an insert-only mode to rebuildBaseDefinitions. The StructureDefinition check below means the shard
//   //   has no base definitions, so replaceExisting's per-resource url search and delete are wasted.
//   // - Batch the inserts instead of creating resources one at a time.
//   // - Seed shards in parallel with Promise.allSettled (each shard is an independent database), then rethrow the
//   //   first failure as initDatabase does. Seed log lines would need a shardId to stay readable.
//   for (const shardConfig of getAllShardsExceptGlobal()) {
//     const shardSystemRepo = getShardSystemRepo(shardConfig.id, undefined, { skipBackgroundJobs: true });
//     if (!(await shardSystemRepo.searchOne({ resourceType: 'StructureDefinition' }))) {
//       await seedBaseDefinitions(shardSystemRepo);
//     }
//     await reconcileDefaultMedicationPolicies(shardSystemRepo);
//   }
// }
// 
// /** Keep Patient compartment policies scoped and restrict direct Practitioner clinical/directory writes. */
// async function reconcileDefaultMedicationPolicies(systemRepo: SystemRepository): Promise<void> {
//   await systemRepo.processAllResources<Project>({ resourceType: 'Project' }, async (project) => {
//     await reconcilePatientClinicalPolicy(systemRepo, project);
//     await reconcilePractitionerRestrictedWritePolicy(systemRepo, project);
//   });
// }

async function reconcilePatientClinicalPolicy(systemRepo: SystemRepository, project: WithId<Project>): Promise<void> {
  const patientPolicyRef = project.defaultAccessPolicies?.find(
    (policy) => policy.profileType === 'Patient'
  )?.accessPolicy;
  const policyId = patientPolicyRef?.reference?.match(/^AccessPolicy\/([^/]+)$/)?.[1];
  if (!policyId) return;
  const policy = await systemRepo.readResource<AccessPolicy>('AccessPolicy', policyId);
  if (
    policy.name !== 'Default Patient Access Policy' ||
    policy.compartment?.reference !== '%patient' ||
    policy.meta?.project !== project.id
  )
    return;

  const allowed: NonNullable<AccessPolicyResource['interaction']> = ['read', 'search'];
  const appointmentRule = policy.resource?.find((rule) => rule.resourceType === 'Appointment');
  const administrationRule = policy.resource?.find((rule) => rule.resourceType === 'MedicationAdministration');
  const appointmentInteraction = appointmentRule?.interaction;
  const administrationInteraction = administrationRule?.interaction;
  const appointmentRestricted =
    !appointmentRule ||
    Boolean(
      appointmentInteraction &&
      appointmentInteraction.length === allowed.length &&
      allowed.every((value) => appointmentInteraction.includes(value))
    );
  const administrationRestricted = Boolean(
    administrationRule?.criteria === 'MedicationAdministration?_compartment=%patient' &&
    administrationInteraction &&
    administrationInteraction.length === allowed.length &&
    allowed.every((value) => administrationInteraction.includes(value))
  );
  if (appointmentRestricted && administrationRestricted) return;

  await systemRepo.updateResource<AccessPolicy>({
    ...policy,
    resource: [
      ...(policy.resource ?? []).map((rule) => {
        if (rule === appointmentRule) return { ...rule, interaction: allowed };
        if (rule === administrationRule) {
          return {
            ...rule,
            criteria: 'MedicationAdministration?_compartment=%patient',
            interaction: allowed,
          };
        }
        return rule;
      }),
      ...(administrationRule
        ? []
        : [
            {
              resourceType: 'MedicationAdministration' as const,
              criteria: 'MedicationAdministration?_compartment=%patient',
              interaction: allowed,
            },
          ]),
    ],
  });
  globalLogger.info('Reconciled default Patient clinical policy', { projectId: project.id });
}

// NOTE: temporary workaround
// old implementation, keep for reference
//   });
// }
// 
// async function reconcilePatientClinicalPolicy(systemRepo: SystemRepository, project: WithId<Project>): Promise<void> {
//   const patientPolicyRef = project.defaultAccessPolicies?.find(
//     (policy) => policy.profileType === 'Patient'
//   )?.accessPolicy;
//   const policyId = patientPolicyRef?.reference?.match(/^AccessPolicy\/([^/]+)$/)?.[1];
//   if (!policyId) return;
//   const policy = await systemRepo.readResource<AccessPolicy>('AccessPolicy', policyId);
//   if (
//     policy.name !== 'Default Patient Access Policy' ||
//     policy.compartment?.reference !== '%patient' ||
//     policy.meta?.project !== project.id
//   )
//     return;
// 
//   const allowed: NonNullable<AccessPolicyResource['interaction']> = ['read', 'search'];
//   const appointmentRule = policy.resource?.find((rule) => rule.resourceType === 'Appointment');
//   const administrationRule = policy.resource?.find((rule) => rule.resourceType === 'MedicationAdministration');
//   const appointmentInteraction = appointmentRule?.interaction;
//   const administrationInteraction = administrationRule?.interaction;
//   const appointmentRestricted =
//     !appointmentRule ||
//     Boolean(
//       appointmentInteraction &&
//       appointmentInteraction.length === allowed.length &&
//       allowed.every((value) => appointmentInteraction.includes(value))
//     );
//   const administrationRestricted = Boolean(
//     administrationRule?.criteria === 'MedicationAdministration?_compartment=%patient' &&
//     administrationInteraction &&
//     administrationInteraction.length === allowed.length &&
//     allowed.every((value) => administrationInteraction.includes(value))
//   );
//   if (appointmentRestricted && administrationRestricted) return;
// 
//   await systemRepo.updateResource<AccessPolicy>({
//     ...policy,
//     resource: [
//       ...(policy.resource ?? []).map((rule) => {
//         if (rule === appointmentRule) return { ...rule, interaction: allowed };
//         if (rule === administrationRule) {
//           return {
//             ...rule,
//             criteria: 'MedicationAdministration?_compartment=%patient',
//             interaction: allowed,
//           };
//         }
//         return rule;
//       }),
//       ...(administrationRule
//         ? []
//         : [
//             {
//               resourceType: 'MedicationAdministration' as const,
//               criteria: 'MedicationAdministration?_compartment=%patient',
//               interaction: allowed,
//             },
//           ]),
//     ],
//   });
//   globalLogger.info('Reconciled default Patient clinical policy', { projectId: project.id });
// }

async function reconcilePractitionerRestrictedWritePolicy(
  systemRepo: SystemRepository,
  project: WithId<Project>
): Promise<void> {
  const practitionerPolicyRef = project.defaultAccessPolicies?.find(
    (policy) => policy.profileType === 'Practitioner'
  )?.accessPolicy;
  const policyId = practitionerPolicyRef?.reference?.match(/^AccessPolicy\/([^/]+)$/)?.[1];
  if (!policyId) return;
  const policy = await systemRepo.readResource<AccessPolicy>('AccessPolicy', policyId);
  if (policy.name !== 'Default Practitioner Access Policy' || policy.meta?.project !== project.id) return;
  const restrictedTypes = new Set([
    'MedicationAdministration',
    'Organization',
    'HealthcareService',
    'PractitionerRole',
  ]);
  const resource = policy.resource?.filter((rule) => !restrictedTypes.has(rule.resourceType ?? ''));
  if (resource?.length === policy.resource?.length) return;
  await systemRepo.updateResource<AccessPolicy>({ ...policy, resource });
  globalLogger.info('Restricted direct Practitioner clinical and directory writes', { projectId: project.id });
}

// TODO: validate input
// old implementation, keep for reference
//     administrationInteraction &&
//     administrationInteraction.length === allowed.length &&
//     allowed.every((value) => administrationInteraction.includes(value))
//   );
//   if (appointmentRestricted && administrationRestricted) return;
// 
//   await systemRepo.updateResource<AccessPolicy>({
//     ...policy,
//     resource: [
//       ...(policy.resource ?? []).map((rule) => {
//         if (rule === appointmentRule) return { ...rule, interaction: allowed };
//         if (rule === administrationRule) {
//           return {
//             ...rule,
//             criteria: 'MedicationAdministration?_compartment=%patient',
//             interaction: allowed,
//           };
//         }
//         return rule;
//       }),
//       ...(administrationRule
//         ? []
//         : [
//             {
//               resourceType: 'MedicationAdministration' as const,
//               criteria: 'MedicationAdministration?_compartment=%patient',
//               interaction: allowed,
//             },
//           ]),
//     ],
//   });
//   globalLogger.info('Reconciled default Patient clinical policy', { projectId: project.id });
// }
// 
// async function reconcilePractitionerRestrictedWritePolicy(
//   systemRepo: SystemRepository,
//   project: WithId<Project>
// ): Promise<void> {
//   const practitionerPolicyRef = project.defaultAccessPolicies?.find(
//     (policy) => policy.profileType === 'Practitioner'
//   )?.accessPolicy;
//   const policyId = practitionerPolicyRef?.reference?.match(/^AccessPolicy\/([^/]+)$/)?.[1];
//   if (!policyId) return;
//   const policy = await systemRepo.readResource<AccessPolicy>('AccessPolicy', policyId);
//   if (policy.name !== 'Default Practitioner Access Policy' || policy.meta?.project !== project.id) return;
//   const restrictedTypes = new Set([
//     'MedicationAdministration',
//     'Organization',
//     'HealthcareService',
//     'PractitionerRole',
//   ]);
//   const resource = policy.resource?.filter((rule) => !restrictedTypes.has(rule.resourceType ?? ''));
//   if (resource?.length === policy.resource?.length) return;
//   await systemRepo.updateResource<AccessPolicy>({ ...policy, resource });
//   globalLogger.info('Restricted direct Practitioner clinical and directory writes', { projectId: project.id });
// }

async function createR4Project(systemRepo: SystemRepository): Promise<WithId<Project>> {
  let r4Project = await systemRepo.searchOne<Project>(parseSearchRequest(`Project?_id=${r4ProjectId}`));
  r4Project ??= await systemRepo.createResource<Project>(
    { resourceType: 'Project', id: r4ProjectId, name: 'FHIR R4' },
    { assignedId: true }
  );
  return r4Project;
}

// TODO: implement remaining handlers
