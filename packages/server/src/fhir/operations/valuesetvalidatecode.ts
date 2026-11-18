// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import type { WithId } from '@medplum/core';
import { OperationOutcomeError, allOk, badRequest } from '@medplum/core';
import type { FhirRequest, FhirResponse } from '@medplum/fhir-router';
import type {
  CodeSystem,
  CodeSystemProperty,
  CodeableConcept,
  Coding,
  ValueSet,
  ValueSetComposeInclude,
  ValueSetComposeIncludeFilter,
} from '@medplum/fhirtypes';
import { getAuthenticatedContext } from '../../context';
import type { Repository } from '../repo';
import { repoAccess } from '../repository/access-tracker';
import { Column, SelectQuery, SqlFunction } from '../sql';
import { validateCoding } from './codesystemvalidatecode';
import { getOperationDefinition } from './definitions';
import { hydrateCodeSystemProperties } from './expand';
import { buildOutputParameters, parseInputParameters } from './utils/parameters';
import {
  addPropertyFilter,
  findAncestor,
  findTerminologyResource,
  getParentProperty,
  selectCoding,
} from './utils/terminology';

const operation = getOperationDefinition('ValueSet', 'validate-code');

type ValueSetValidateCodeParameters = {
  url?: string;
  code?: string;
  system?: string;
  coding?: Coding;
  codeableConcept?: CodeableConcept;
  display?: string;
  abstract?: boolean;
};

// TODO: add logging
// old implementation, keep for reference
// import type { FhirRequest, FhirResponse } from '@medplum/fhir-router';
// import type {
//   CodeSystem,
//   CodeSystemProperty,
//   CodeableConcept,
//   Coding,
//   ValueSet,
//   ValueSetComposeInclude,
//   ValueSetComposeIncludeFilter,
// } from '@medplum/fhirtypes';
// import { getAuthenticatedContext } from '../../context';
// import type { Repository } from '../repo';
// import { repoAccess } from '../repository/access-tracker';
// import { Column, SelectQuery, SqlFunction } from '../sql';
// import { validateCoding } from './codesystemvalidatecode';
// import { getOperationDefinition } from './definitions';
// import { hydrateCodeSystemProperties } from './expand';
// import { buildOutputParameters, parseInputParameters } from './utils/parameters';
// import {
//   addPropertyFilter,
//   findAncestor,
//   findTerminologyResource,
//   getParentProperty,
//   selectCoding,
// } from './utils/terminology';
// 
// const operation = getOperationDefinition('ValueSet', 'validate-code');
// 
// type ValueSetValidateCodeParameters = {
//   url?: string;
//   code?: string;
//   system?: string;
//   coding?: Coding;
//   codeableConcept?: CodeableConcept;
//   display?: string;
//   abstract?: boolean;
// };

// Implements FHIR "Value Set Validation"
// http://hl7.org/fhir/R4/valueset-operation-validate-code.html

export async function valueSetValidateOperation(req: FhirRequest): Promise<FhirResponse> {
  const params = parseInputParameters<ValueSetValidateCodeParameters>(operation, req);
  const repo = getAuthenticatedContext().repo;

  let valueSet: ValueSet;
  if (req.params.id) {
    valueSet = await repo.readResource<ValueSet>('ValueSet', req.params.id);
  } else if (params.url) {
    valueSet = await findTerminologyResource<ValueSet>(repo, 'ValueSet', params.url);
  } else {
    return [badRequest('No ValueSet specified')];
  }

  const codings: Coding[] = [];
  if (params.system && params.code) {
    codings.push({ system: params.system, code: params.code, display: params.display });
  } else if (params.coding) {
    codings.push(params.coding);
  } else if (params.codeableConcept?.coding) {
    codings.push(...params.codeableConcept.coding);
  } else {
    return [badRequest('No coding specified')];
  }

  const found = await validateCodingInValueSet(repo, valueSet, codings);

  const output = {
    result: Boolean(found) && (!params.display || found?.display === params.display),
    display: found?.display,
  };

  return [allOk, buildOutputParameters(operation, output)];
}

// FIXME: handle error case properly
// old implementation, keep for reference
// 
//   let valueSet: ValueSet;
//   if (req.params.id) {
//     valueSet = await repo.readResource<ValueSet>('ValueSet', req.params.id);
//   } else if (params.url) {
//     valueSet = await findTerminologyResource<ValueSet>(repo, 'ValueSet', params.url);
//   } else {
//     return [badRequest('No ValueSet specified')];
//   }
// 
//   const codings: Coding[] = [];
//   if (params.system && params.code) {
//     codings.push({ system: params.system, code: params.code, display: params.display });
//   } else if (params.coding) {
//     codings.push(params.coding);
//   } else if (params.codeableConcept?.coding) {
//     codings.push(...params.codeableConcept.coding);
//   } else {
//     return [badRequest('No coding specified')];
//   }
// 
//   const found = await validateCodingInValueSet(repo, valueSet, codings);
// 
//   const output = {
//     result: Boolean(found) && (!params.display || found?.display === params.display),
//     display: found?.display,
//   };
// 
//   return [allOk, buildOutputParameters(operation, output)];
// }

export async function validateCodingInValueSet(
  repo: Repository,
  valueSet: ValueSet,
  codings: Coding[]
): Promise<Coding | undefined> {
  let found: Coding | undefined;
  if (valueSet.expansion && !valueSet.expansion.parameter) {
    found = valueSet.expansion.contains?.find((e) => codings.some((c) => e.system === c.system && e.code === c.code));
  } else if (valueSet.compose) {
    for (const include of valueSet.compose.include) {
      found = await findIncludedCode(repo, include, ...codings);
      if (found) {
        break;
      }
    }
  }

  const systemUrl = found?.system ?? valueSet.compose?.include?.[0]?.system;
  if (found && systemUrl) {
    const codeSystem = await findTerminologyResource<CodeSystem>(repo, 'CodeSystem', systemUrl).catch(() => undefined);
    return validateCoding(repo, codeSystem && codeSystem.content !== 'example' ? codeSystem : systemUrl, found);
  }
  return undefined;
}

// old implementation, keep for reference
// 
// // Implements FHIR "Value Set Validation"
// // http://hl7.org/fhir/R4/valueset-operation-validate-code.html
// 
// export async function valueSetValidateOperation(req: FhirRequest): Promise<FhirResponse> {
//   const params = parseInputParameters<ValueSetValidateCodeParameters>(operation, req);
//   const repo = getAuthenticatedContext().repo;
// 
//   let valueSet: ValueSet;
//   if (req.params.id) {
//     valueSet = await repo.readResource<ValueSet>('ValueSet', req.params.id);
//   } else if (params.url) {
//     valueSet = await findTerminologyResource<ValueSet>(repo, 'ValueSet', params.url);
//   } else {
//     return [badRequest('No ValueSet specified')];
//   }
// 
//   const codings: Coding[] = [];
//   if (params.system && params.code) {
//     codings.push({ system: params.system, code: params.code, display: params.display });
//   } else if (params.coding) {
//     codings.push(params.coding);
//   } else if (params.codeableConcept?.coding) {
//     codings.push(...params.codeableConcept.coding);
//   } else {
//     return [badRequest('No coding specified')];
//   }
// 
//   const found = await validateCodingInValueSet(repo, valueSet, codings);
// 
//   const output = {
//     result: Boolean(found) && (!params.display || found?.display === params.display),
//     display: found?.display,
//   };
// 
//   return [allOk, buildOutputParameters(operation, output)];
// }
// 
// export async function validateCodingInValueSet(
//   repo: Repository,
//   valueSet: ValueSet,
//   codings: Coding[]
// ): Promise<Coding | undefined> {
//   let found: Coding | undefined;
//   if (valueSet.expansion && !valueSet.expansion.parameter) {
//     found = valueSet.expansion.contains?.find((e) => codings.some((c) => e.system === c.system && e.code === c.code));
//   } else if (valueSet.compose) {
//     for (const include of valueSet.compose.include) {
//       found = await findIncludedCode(repo, include, ...codings);
//       if (found) {
//         break;
//       }
//     }
//   }
// 
//   const systemUrl = found?.system ?? valueSet.compose?.include?.[0]?.system;
//   if (found && systemUrl) {
//     const codeSystem = await findTerminologyResource<CodeSystem>(repo, 'CodeSystem', systemUrl).catch(() => undefined);
//     return validateCoding(repo, codeSystem && codeSystem.content !== 'example' ? codeSystem : systemUrl, found);
//   }
//   return undefined;
// }

async function findIncludedCode(
  repo: Repository,
  include: ValueSetComposeInclude,
  ...codings: Coding[]
): Promise<Coding | undefined> {
  if (!include.system) {
    throw new OperationOutcomeError(
      badRequest('Missing system URL for ValueSet include', 'ValueSet.compose.include.system')
    );
  }

  const candidates = codings.filter((c) => c.code && (!c.system || c.system === include.system)) as (Coding & {
    code: string;
  })[];
  if (!candidates.length) {
    return undefined;
  }

  let found: (Coding & { code: string }) | undefined;
  if (include.concept) {
    found = candidates.find((c) => include.concept?.some((i) => i.code === c.code));
  } else if (include.filter) {
    const codeSystem = await findTerminologyResource<CodeSystem>(repo, 'CodeSystem', include.system);
    // used on non resource type tables derived from CodeSystem
    const db = repo.getDatabaseClient(
      repoAccess.sqlRead('CodeSystem', { source: 'valuesetvalidatecode.includeHasCoding' })
    );
    await hydrateCodeSystemProperties(db, codeSystem);

    // Validate every candidate code against all filters in a single query, rather than one query per candidate
    // (and previously one per filter). The first candidate present in the result, in input order, is the match.
    const query = buildFilterQuery(
      candidates.map((c) => c.code),
      include.filter,
      codeSystem
    );
    if (query) {
      const results = await query.execute(db);
      const matched = results.map((row) => row.code);
      found = candidates.find((c) => matched.includes(c.code));
    }
  } else {
    found = candidates[0]; // Default pass when any code from system is acceptable
  }

  // A candidate may carry no system of its own; stamp the matching include's system so the caller sees the correct CodeSystem
  return found ? { ...found, system: include.system } : undefined;
}

// TODO: implement remaining handlers
