// SPDX-License-Identifier: Apache-2.0
import { forbidden } from '@medplum/core';
import type { OperationOutcome } from '@medplum/fhirtypes';

/**
 * Returns a 403 OperationOutcome with a specific explanation.
 * The status is derived from the outcome id, so the id of the shared forbidden outcome is kept.
 * @param details - Human-readable reason shown to the caller.
 * @returns OperationOutcome mapped to HTTP 403.
 */
export function forbiddenOutcome(details: string): OperationOutcome {
  return { ...forbidden, issue: [{ severity: 'error', code: 'forbidden', details: { text: details } }] };
}
