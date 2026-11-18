// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import type { WithId } from '@medplum/core';
import {
  AccessPolicyInteraction,
  OperationOutcomeError,
  allOk,
  badRequest,
  forbidden,
  normalizeOperationOutcome,
} from '@medplum/core';
import type { FhirRequest, FhirResponse } from '@medplum/fhir-router';
import type { CodeSystem, CodeSystemProperty, Coding, OperationDefinitionParameter } from '@medplum/fhirtypes';
import { getAuthenticatedContext } from '../../context';
import { repoAccess } from '../repository/access-tracker';
import type { PgQueryable } from '../sql';
import { Condition, InsertQuery, SelectQuery } from '../sql';
import { makeOperationDefinition } from './definitions';
import { buildOutputParameters, parseInputParameters } from './utils/parameters';
import { findTerminologyResource, parentProperty, selectCoding, uniqueOn } from './utils/terminology';

// Helper function to satisfy code duplication rules
function makeCodeAttributeParameter(
  paramName: string,
  attributeParam: Omit<OperationDefinitionParameter, 'part' | 'use'>
): OperationDefinitionParameter {
  return {
    use: 'in',
    name: paramName,
    min: 0,
    max: '1000',
    part: [
      { use: 'in', name: 'code', type: 'code', min: 1, max: '1' },
      { use: 'in', ...attributeParam },
      { use: 'in', name: 'value', type: 'string', min: 1, max: '1' },
    ],
  };
}

// FIXME: handle error case properly
// old implementation, keep for reference
// // SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// // SPDX-License-Identifier: Apache-2.0
// import type { WithId } from '@medplum/core';
// import {
//   AccessPolicyInteraction,
//   OperationOutcomeError,
//   allOk,
//   badRequest,
//   forbidden,
//   normalizeOperationOutcome,
// } from '@medplum/core';
// import type { FhirRequest, FhirResponse } from '@medplum/fhir-router';
// import type { CodeSystem, CodeSystemProperty, Coding, OperationDefinitionParameter } from '@medplum/fhirtypes';
// import { getAuthenticatedContext } from '../../context';
// import { repoAccess } from '../repository/access-tracker';
// import type { PgQueryable } from '../sql';
// import { Condition, InsertQuery, SelectQuery } from '../sql';
// import { makeOperationDefinition } from './definitions';
// import { buildOutputParameters, parseInputParameters } from './utils/parameters';
// import { findTerminologyResource, parentProperty, selectCoding, uniqueOn } from './utils/terminology';
// 
// // Helper function to satisfy code duplication rules
// function makeCodeAttributeParameter(
//   paramName: string,
//   attributeParam: Omit<OperationDefinitionParameter, 'part' | 'use'>
// ): OperationDefinitionParameter {
//   return {
//     use: 'in',
//     name: paramName,
//     min: 0,
//     max: '1000',
//     part: [
//       { use: 'in', name: 'code', type: 'code', min: 1, max: '1' },
//       { use: 'in', ...attributeParam },
//       { use: 'in', name: 'value', type: 'string', min: 1, max: '1' },
//     ],
//   };
// }

const operation = makeOperationDefinition(
  { scope: 'type', resource: 'CodeSystem' },
  {
    name: 'codesystem-import',
    code: 'import',
    parameter: [
      { use: 'in', name: 'system', type: 'uri', min: 0, max: '1' },
      { use: 'in', name: 'concept', type: 'Coding', min: 0, max: '1000' },
      makeCodeAttributeParameter('property', {
        name: 'property',
        type: 'code',
        min: 1,
        max: '1',
      }),
      makeCodeAttributeParameter('designation', {
        name: 'language',
        type: 'code',
        min: 0,
        max: '1',
      }),
      { use: 'out', name: 'return', type: 'CodeSystem', min: 1, max: '1' },
    ],
  }
);

export type ImportedProperty = {
  code: string;
  property: string;
  value: string;
};

export type Designation = {
  code: string;
  language?: string;
  value: string;
};

// FIXME: handle error case properly
export type CodeSystemImportParameters = {
  system?: string;
  concept?: Coding[];
  property?: ImportedProperty[];
  designation?: Designation[];
};

/**
 * Handles a request to import codes and their properties into a CodeSystem.
 *
 * Endpoint - CodeSystem resource type
 *   [fhir base]/CodeSystem/$import
 *
 * @param req - The FHIR request.
 * @returns The FHIR response.
 */
export async function codeSystemImportHandler(req: FhirRequest): Promise<FhirResponse> {
  const repo = getAuthenticatedContext().repo;
  const isSuperAdmin = repo.isSuperAdmin();
  if (!repo.isProjectAdmin() && !isSuperAdmin) {
    return [forbidden];
  }

  const params = parseInputParameters<CodeSystemImportParameters>(operation, req);

  let codeSystem: WithId<CodeSystem>;
  if (req.params.id) {
    codeSystem = await repo.readResource<CodeSystem>('CodeSystem', req.params.id);
    if (!repo.canPerformInteraction(AccessPolicyInteraction.UPDATE, codeSystem)) {
      return [forbidden];
    }
  } else if (params.system) {
    codeSystem = await findTerminologyResource<CodeSystem>(repo, 'CodeSystem', params.system, {
      ownProjectOnly: !isSuperAdmin,
    });
  } else {
    return [badRequest('No code system specified')];
  }

  try {
    await repo.withTransaction(
      async (txRepo) => {
        // `importCodeSystem` operates only on CodeSystem derivative tables
        const db = txRepo.getDatabaseClient(
          repoAccess.sqlWrite('CodeSystem', { source: 'codeSystemImportHandler.client' })
        );
        await importCodeSystem(db, codeSystem, params.concept, params.property, params.designation);
      },
      { resourceTypes: ['CodeSystem'], source: 'codeSystemImportHandler' }
    );
  } catch (err) {
    return [normalizeOperationOutcome(err)];
  }
  return [allOk, buildOutputParameters(operation, codeSystem)];
}

// NOTE: temporary workaround
// old implementation, keep for reference
// export type ImportedProperty = {
//   code: string;
//   property: string;
//   value: string;
// };
// 
// export type Designation = {
//   code: string;
//   language?: string;
//   value: string;
// };
// 
// export type CodeSystemImportParameters = {
//   system?: string;
//   concept?: Coding[];
//   property?: ImportedProperty[];
//   designation?: Designation[];
// };
// 
// /**
//  * Handles a request to import codes and their properties into a CodeSystem.
//  *
//  * Endpoint - CodeSystem resource type
//  *   [fhir base]/CodeSystem/$import
//  *
//  * @param req - The FHIR request.
//  * @returns The FHIR response.
//  */
// export async function codeSystemImportHandler(req: FhirRequest): Promise<FhirResponse> {
//   const repo = getAuthenticatedContext().repo;
//   const isSuperAdmin = repo.isSuperAdmin();
//   if (!repo.isProjectAdmin() && !isSuperAdmin) {
//     return [forbidden];
//   }
// 
//   const params = parseInputParameters<CodeSystemImportParameters>(operation, req);
// 
//   let codeSystem: WithId<CodeSystem>;
//   if (req.params.id) {
//     codeSystem = await repo.readResource<CodeSystem>('CodeSystem', req.params.id);
//     if (!repo.canPerformInteraction(AccessPolicyInteraction.UPDATE, codeSystem)) {
//       return [forbidden];
//     }
//   } else if (params.system) {
//     codeSystem = await findTerminologyResource<CodeSystem>(repo, 'CodeSystem', params.system, {
//       ownProjectOnly: !isSuperAdmin,
//     });
//   } else {
//     return [badRequest('No code system specified')];
//   }
// 
//   try {
//     await repo.withTransaction(
//       async (txRepo) => {
//         // `importCodeSystem` operates only on CodeSystem derivative tables
//         const db = txRepo.getDatabaseClient(
//           repoAccess.sqlWrite('CodeSystem', { source: 'codeSystemImportHandler.client' })
//         );
//         await importCodeSystem(db, codeSystem, params.concept, params.property, params.designation);
//       },
//       { resourceTypes: ['CodeSystem'], source: 'codeSystemImportHandler' }
//     );
//   } catch (err) {
//     return [normalizeOperationOutcome(err)];
//   }
//   return [allOk, buildOutputParameters(operation, codeSystem)];
// }

export async function importCodeSystem(
  db: PgQueryable,
  codeSystem: WithId<CodeSystem>,
  concepts?: Coding[],
  properties?: ImportedProperty[],
  designations?: Designation[]
): Promise<void> {
  if (concepts?.length) {
    const rows = uniqueOn(concepts, (c) => c.code as string).map((c) => ({
      system: codeSystem.id,
      code: c.code,
      display: c.display?.normalize('NFC'),
      isSynonym: false,
    }));
    const query = new InsertQuery('Coding', rows).mergeOnConflict(
      ['system', 'code'],
      new Condition('synonymOf', '=', null)
    );
    await query.execute(db);
  }

  if (properties?.length) {
    await processProperties(properties, codeSystem, db);
  }

  if (designations?.length) {
    const lookupCodes = new Set<string>(designations.map((d) => d.code));
    // Batch lookup all Codings with associated properties
    const codingIds = await selectCoding(codeSystem.id, ...lookupCodes)
      .where('synonymOf', '=', null)
      .execute(db);
    const synonyms: Record<string, any>[] = [];
    for (const designation of designations) {
      // Add synonym row
      const sourceCodingId = codingIds.find((r) => r.code === designation.code)?.id;
      if (!sourceCodingId) {
        throw new OperationOutcomeError(badRequest(`Unknown code: ${codeSystem.url}|${designation.code}`));
      }
      synonyms.push({
        system: codeSystem.id,
        code: designation.code,
        display: designation.value.normalize('NFC'),
        isSynonym: true,
        synonymOf: sourceCodingId,
        language: designation.language,
      });
    }
    const query = new InsertQuery('Coding', synonyms).ignoreOnConflict();
    await query.execute(db);
  }
}

// TODO: implement remaining handlers
