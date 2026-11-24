import type { Annotation, Extension } from '@medplum/fhirtypes';

/** Extension URL the server uses for attributed audit notes on Encounter and Appointment. */
export const AUDIT_NOTE_URL = 'urn:smart-hospital:audit-note';

/** Returns the attributed audit notes stored on a resource, oldest first. */
export function getAuditNotes(resource: { extension?: Extension[] }): Annotation[] {
  return (resource.extension ?? []).flatMap((extension) =>
    extension.url === AUDIT_NOTE_URL && extension.valueAnnotation ? [extension.valueAnnotation] : []
  );
}
