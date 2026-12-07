// SPDX-License-Identifier: Apache-2.0
import type { Annotation, Extension } from '@medplum/fhirtypes';

/**
 * Extension URL for attributed audit notes on resources whose R4 definition has no `note` element
 * (Encounter, Appointment). Each note is stored as one repeating extension with `valueAnnotation`.
 */
export const AUDIT_NOTE_URL = 'urn:smart-hospital:audit-note';

/**
 * Returns a new extension list with one audit note appended.
 * @param extension - Existing extensions of the resource.
 * @param note - Attributed note to append.
 * @returns Extension list containing the existing entries followed by the note.
 */
export function appendAuditNote(extension: Extension[] | undefined, note: Annotation): Extension[] {
  return [...(extension ?? []), { url: AUDIT_NOTE_URL, valueAnnotation: note }];
}
