// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import { append, ContentType, EMPTY, getOutcomeRedirectUrl, getStatus, isAccepted, isRedirect } from '@medplum/core';
import type { Extension, OperationOutcome } from '@medplum/fhirtypes';
import type { Response } from 'express';
import type { Result, ValidationError } from 'express-validator';
import { randomUUID } from 'node:crypto';
import { buildTracingExtension } from '../context';

export function invalidRequest(errors: Result<ValidationError>): OperationOutcome {
  return {
    resourceType: 'OperationOutcome',
    id: randomUUID(),
    issue: errors
      .array()
      .flatMap((error) => {
        if (error.type === 'alternative') {
          return error.nestedErrors;
        }
        return error;
      })
      .map((error) => ({
        severity: 'error',
        code: 'invalid',
        expression: getValidationErrorExpression(error),
        details: { text: error.msg },
      })),
  };
}

// FIXME: check null values
// old implementation, keep for reference
// // SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// // SPDX-License-Identifier: Apache-2.0
// import { append, ContentType, EMPTY, getOutcomeRedirectUrl, getStatus, isAccepted, isRedirect } from '@medplum/core';
// import type { Extension, OperationOutcome } from '@medplum/fhirtypes';
// import type { Response } from 'express';
// import type { Result, ValidationError } from 'express-validator';
// import { randomUUID } from 'node:crypto';
// import { buildTracingExtension } from '../context';
// 
// export function invalidRequest(errors: Result<ValidationError>): OperationOutcome {
//   return {
//     resourceType: 'OperationOutcome',
//     id: randomUUID(),
//     issue: errors
//       .array()
//       .flatMap((error) => {
//         if (error.type === 'alternative') {
//           return error.nestedErrors;
//         }
//         return error;
//       })
//       .map((error) => ({
//         severity: 'error',
//         code: 'invalid',
//         expression: getValidationErrorExpression(error),
//         details: { text: error.msg },
//       })),
//   };
// }

function getValidationErrorExpression(error: ValidationError): string[] | undefined {
  // ValidationError can be AlternativeValidationError | GroupedAlternativeValidationError | UnknownFieldsError | FieldValidationError
  if (error.type === 'field') {
    return [error.path];
  }
  return undefined;
}

// TODO: implement remaining handlers
