// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import { allOk, badRequest, conflict, OperationOutcomeError } from '@medplum/core';
import type { FhirRequest, FhirResponse } from '@medplum/fhir-router';
import type {
  Encounter,
  Medication,
  MedicationAdministration,
  MedicationRequest,
  Patient,
  Practitioner,
  Reference,
} from '@medplum/fhirtypes';
import { getAuthenticatedContext } from '../../context';
import { DatabaseMode } from '../../database';
import { makeOperationDefinition } from './definitions';
import { forbiddenOutcome } from './utils/outcomes';
import {
  buildOutputParameters,
  makeOperationDefinitionParameter as param,
  parseInputParameters,
} from './utils/parameters';

const recordOperation = makeOperationDefinition(
  { scope: 'type', resource: 'MedicationAdministration' },
  {
    name: 'medication-administration-record',
    code: 'record',
    parameter: [
      param('in', 'resource', 'MedicationAdministration', 1, '1'),
      param('out', 'return', 'MedicationAdministration', 1, '1'),
    ],
  }
);

const updateOperation = makeOperationDefinition(
  { scope: 'type', resource: 'MedicationAdministration' },
  {
    name: 'medication-administration-update',
    code: 'update',
    parameter: [
      param('in', 'administration', 'Reference', 1, '1'),
      param('in', 'status', 'code', 1, '1'),
      param('in', 'reason', 'string', 1, '1'),
      param('out', 'return', 'MedicationAdministration', 1, '1'),
    ],
  }
);

/** Records an administration outcome after verifying the Patient, order, Encounter and authenticated Practitioner. */
export async function medicationAdministrationRecordHandler(req: FhirRequest): Promise<FhirResponse> {
  const ctx = getAuthenticatedContext();
  const practitionerId = /^Practitioner\/([^/]+)$/.exec(ctx.profile.reference ?? '')?.[1];
  if (!practitionerId) {
    throw new OperationOutcomeError(
      forbiddenOutcome('Only authenticated Practitioner profiles may record medication administration.')
    );
  }
  const params = parseInputParameters<{ resource: MedicationAdministration }>(recordOperation, req);
  const input = params.resource;
  const patientId = getId(input.subject, 'Patient');
  const effectiveTime = input.effectiveDateTime ? new Date(input.effectiveDateTime).getTime() : Number.NaN;
  if (!patientId) return [badRequest('MedicationAdministration must reference a Patient subject.')];
  if (
    !['completed', 'not-done'].includes(input.status ?? '') ||
    !Number.isFinite(effectiveTime) ||
    effectiveTime > Date.now()
  ) {
    return [
      badRequest('Medication administration status must be completed or not-done with a valid past or current time.'),
    ];
  }
  const statusReason = input.statusReason?.[0]?.text?.trim();
  if (input.status === 'not-done' && (!statusReason || statusReason.length > 500)) {
    return [badRequest('A reason of 1–500 characters is required when medication was not administered.')];
  }
  if (
    !input.medicationCodeableConcept?.text &&
    !input.medicationCodeableConcept?.coding?.length &&
    !input.medicationReference?.reference
  ) {
    return [badRequest('A medication code or reference is required.')];
  }
  const dose = input.dosage?.dose?.value;
  if (dose !== undefined && (!Number.isFinite(dose) || dose <= 0))
    return [badRequest('Medication dose must be a positive quantity.')];
  if (input.status === 'not-done' && input.dosage)
    return [badRequest('A not-done MedicationAdministration cannot contain an administered dosage.')];

  const administration = await ctx.systemRepo.ensureInTransaction(
    async (txRepo) => {
      const patient = await txRepo.readResource<Patient>('Patient', patientId);
      verifyProject(patient.meta?.project, ctx.project.id);
      if (patient.active === false)
        throw new OperationOutcomeError(badRequest('Cannot record medication for an inactive Patient.'));
      const practitioner = await txRepo.readResource<Practitioner>('Practitioner', practitionerId);
      verifyProject(practitioner.meta?.project, ctx.project.id);
      if (practitioner.active === false)
        throw new OperationOutcomeError(
          forbiddenOutcome('Inactive Practitioners cannot record medication administration.')
        );
      if (
        !ctx.membership.admin &&
        !patient.generalPractitioner?.some((reference) => reference.reference === `Practitioner/${practitionerId}`)
      ) {
        throw new OperationOutcomeError(
          forbiddenOutcome('Only the Practitioner assigned to this Patient may record medication administration.')
        );
      }

      const requestId = getId(input.request, 'MedicationRequest');
      if (input.request && !requestId)
        throw new OperationOutcomeError(badRequest('The medication request reference is invalid.'));
      if (requestId) {
        await txRepo.executeRawSql(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`${ctx.project.id}:MedicationRequest:${requestId}`],
          {
            resourceTypes: ['MedicationRequest'],
            operation: 'write',
            mode: DatabaseMode.WRITER,
            source: 'medicationadministration.requestLock',
          }
        );
        const request = await txRepo.readResource<MedicationRequest>('MedicationRequest', requestId);
        verifyProject(request.meta?.project, ctx.project.id);
        if (request.subject?.reference !== `Patient/${patientId}` || request.status !== 'active') {
          throw new OperationOutcomeError(
            conflict('The linked MedicationRequest must be active and belong to the same Patient.')
          );
        }
        if (
          request.medicationReference?.reference &&
          request.medicationReference.reference !== input.medicationReference?.reference
        ) {
          throw new OperationOutcomeError(
            conflict('The administered Medication must match the linked MedicationRequest.')
          );
        }
        if (
          request.medicationCodeableConcept &&
          !matchesMedication(request.medicationCodeableConcept, input.medicationCodeableConcept)
        ) {
          throw new OperationOutcomeError(
            conflict('The administered medication must match the linked MedicationRequest.')
          );
        }
      }

      const medicationId = getId(input.medicationReference, 'Medication');
      if (input.medicationReference && !medicationId) {
        throw new OperationOutcomeError(badRequest('The Medication reference is invalid.'));
      }
      if (medicationId) {
        const medication = await txRepo.readResource<Medication>('Medication', medicationId);
        verifyProject(medication.meta?.project, ctx.project.id);
      }

      const encounterId = getId(input.context, 'Encounter');
      if (input.context && !encounterId)
        throw new OperationOutcomeError(badRequest('The Encounter reference is invalid.'));
      if (encounterId) {
        const encounter = await txRepo.readResource<Encounter>('Encounter', encounterId);
        verifyProject(encounter.meta?.project, ctx.project.id);
        if (
          encounter.subject?.reference !== `Patient/${patientId}` ||
          !['in-progress', 'finished'].includes(encounter.status ?? '')
        ) {
          throw new OperationOutcomeError(
            conflict('The linked Encounter must belong to the same Patient and be open or finished.')
          );
        }
      }

      const at = new Date().toISOString();
      const saved: MedicationAdministration = {
        ...input,
        status: input.status,
        statusReason: input.status === 'not-done' && statusReason ? [{ text: statusReason }] : undefined,
        performer:
          input.status === 'completed' ? [{ actor: { reference: `Practitioner/${practitionerId}` } }] : undefined,
        note: [
          ...(input.note ?? []).map((note) => ({
            ...note,
            authorReference: { reference: `Practitioner/${practitionerId}` },
          })),
          {
            time: at,
            text:
              input.status === 'not-done'
                ? `MedicationAdministration not done by Practitioner/${practitionerId}: ${statusReason}`
                : `MedicationAdministration completed by Practitioner/${practitionerId}.`,
            authorReference: { reference: `Practitioner/${practitionerId}` },
          },
        ],
      };
      delete saved.id;
      saved.meta = { project: ctx.project.id };
      return txRepo.createResource<MedicationAdministration>(saved);
    },
    {
      resourceTypes: [
        'MedicationAdministration',
        'MedicationRequest',
        'Medication',
        'Encounter',
        'Patient',
        'Practitioner',
      ],
      source: 'medicationadministration.record',
    }
  );

  return [allOk, buildOutputParameters(recordOperation, { return: administration })];
}

// TODO: implement remaining handlers
