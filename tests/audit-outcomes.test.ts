import { getStatus } from '@medplum/core';
import type { Encounter } from '@medplum/fhirtypes';
import { describe, expect, it } from 'vitest';
import { getAuditNotes } from '../packages/app/src/audit-notes';
import { appendAuditNote, AUDIT_NOTE_URL } from '../packages/server/src/fhir/operations/utils/audit-notes';
import { forbiddenOutcome } from '../packages/server/src/fhir/operations/utils/outcomes';

describe('operation outcomes', () => {
  it('keeps HTTP 403 while carrying a specific reason', () => {
    const outcome = forbiddenOutcome('Only the assigned Practitioner may manage diagnoses.');
    expect(getStatus(outcome)).toBe(403);
    expect(outcome.issue[0]).toMatchObject({
      code: 'forbidden',
      details: { text: 'Only the assigned Practitioner may manage diagnoses.' },
    });
  });
});

describe('audit notes on resources without an R4 note element', () => {
  it('appends notes as repeating extensions that the app reads back in order', () => {
    const waitlist = { url: 'urn:smart-hospital:waitlist-preference', valueString: 'kept' };
    const first = appendAuditNote([waitlist], { text: '[progress] first', time: '2026-12-01T00:00:00Z' });
    const encounter: Encounter = {
      resourceType: 'Encounter',
      status: 'in-progress',
      class: { code: 'AMB' },
      extension: appendAuditNote(first, { text: '[plan] second' }),
    };
    expect(encounter.extension?.[0]).toEqual(waitlist);
    expect(encounter.extension?.filter((item) => item.url === AUDIT_NOTE_URL)).toHaveLength(2);
    expect(getAuditNotes(encounter).map((note) => note.text)).toEqual(['[progress] first', '[plan] second']);
  });
});
