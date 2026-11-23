// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import {
  allOk,
  badRequest,
  conflict,
  isNotFound,
  normalizeOperationOutcome,
  OperationOutcomeError,
  parseSearchRequest,
} from '@medplum/core';
import type { WithId } from '@medplum/core';
import type { FhirRequest, FhirResponse } from '@medplum/fhir-router';
import type {
  Appointment,
  Bundle,
  Encounter,
  HealthcareService,
  Organization,
  Patient,
  Practitioner,
  PractitionerRole,
  Reference,
  Schedule,
  Slot,
} from '@medplum/fhirtypes';
import { getAuthenticatedContext } from '../../context';
import { DatabaseMode } from '../../database';
import { findActiveAppointmentForSlot, findAppointmentConflict } from '../appointment-conflicts';
import type { Repository } from '../repo';
import { makeOperationDefinition } from './definitions';
import { appendAuditNote } from './utils/audit-notes';
import { forbiddenOutcome } from './utils/outcomes';
import {
  buildOutputParameters,
  makeOperationDefinitionParameter as param,
  parseInputParameters,
} from './utils/parameters';

const availableOperation = makeOperationDefinition(
  { scope: 'type', resource: 'Appointment' },
  {
    name: 'appointment-available',
    code: 'available',
    parameter: [param('in', 'service', 'Reference', 0, '1'), param('out', 'return', 'Bundle', 1, '1')],
  }
);

const bookOperation = makeOperationDefinition(
  { scope: 'type', resource: 'Appointment' },
  {
    name: 'appointment-book',
    code: 'book',
    parameter: [
      param('in', 'slot', 'Reference', 1, '1'),
      param('in', 'description', 'string', 0, '1'),
      param('in', 'service', 'Reference', 0, '1'),
      param('out', 'return', 'Appointment', 1, '1'),
    ],
  }
);

const cancelOperation = makeOperationDefinition(
  { scope: 'type', resource: 'Appointment' },
  {
    name: 'appointment-cancel',
    code: 'cancel',
    parameter: [param('in', 'appointment', 'Reference', 1, '1'), param('out', 'return', 'Appointment', 1, '1')],
  }
);

const staffCancelOperation = makeOperationDefinition(
  { scope: 'type', resource: 'Appointment' },
  {
    name: 'appointment-staff-cancel',
    code: 'staff-cancel',
    parameter: [
      param('in', 'appointment', 'Reference', 1, '1'),
      param('in', 'reason', 'string', 1, '1'),
      param('out', 'return', 'Appointment', 1, '1'),
    ],
  }
);

const rescheduleOperation = makeOperationDefinition(
  { scope: 'type', resource: 'Appointment' },
  {
    name: 'appointment-reschedule',
    code: 'reschedule',
    parameter: [
      param('in', 'appointment', 'Reference', 1, '1'),
      param('in', 'slot', 'Reference', 1, '1'),
      param('out', 'return', 'Appointment', 1, '1'),
    ],
  }
);

const checkInOperation = makeOperationDefinition(
  { scope: 'type', resource: 'Appointment' },
  {
    name: 'appointment-check-in',
    code: 'check-in',
    parameter: [
      param('in', 'appointment', 'Reference', 1, '1'),
      param('in', 'note', 'string', 0, '1'),
      param('out', 'return', 'Appointment', 1, '1'),
    ],
  }
);

const outcomeOperation = makeOperationDefinition(
  { scope: 'type', resource: 'Appointment' },
  {
    name: 'appointment-record-outcome',
    code: 'record-outcome',
    parameter: [
      param('in', 'appointment', 'Reference', 1, '1'),
      param('in', 'status', 'code', 1, '1'),
      param('in', 'reason', 'string', 1, '1'),
      param('out', 'return', 'Appointment', 1, '1'),
    ],
  }
);

const startEncounterOperation = makeOperationDefinition(
  { scope: 'type', resource: 'Appointment' },
  {
    name: 'appointment-start-encounter',
    code: 'start-encounter',
    parameter: [param('in', 'appointment', 'Reference', 1, '1'), param('out', 'return', 'Encounter', 1, '1')],
  }
);

const waitlistOperation = makeOperationDefinition(
  { scope: 'type', resource: 'Appointment' },
  {
    name: 'appointment-waitlist',
    code: 'waitlist',
    parameter: [
      param('in', 'service', 'Reference', 1, '1'),
      param('in', 'description', 'string', 0, '1'),
      param('in', 'preferredStartDate', 'date', 0, '1'),
      param('in', 'preferredEndDate', 'date', 0, '1'),
      param('in', 'timezone', 'string', 0, '1'),
      param('out', 'return', 'Appointment', 1, '1'),
    ],
  }
);

const offerWaitlistOperation = makeOperationDefinition(
  { scope: 'type', resource: 'Appointment' },
  {
    name: 'appointment-offer-waitlist',
    code: 'offer-waitlist',
    parameter: [
      param('in', 'appointment', 'Reference', 1, '1'),
      param('in', 'slot', 'Reference', 1, '1'),
      param('out', 'return', 'Appointment', 1, '1'),
    ],
  }
);

interface BookParameters {
  slot: Reference;
  description?: string;
  service?: Reference;
}

interface AvailabilityParameters {
  service?: Reference;
}

interface CancelParameters {
  appointment: Reference;
}

interface StaffCancelParameters {
  appointment: Reference;
  reason: string;
}

// old implementation, keep for reference
//     name: 'appointment-waitlist',
//     code: 'waitlist',
//     parameter: [
//       param('in', 'service', 'Reference', 1, '1'),
//       param('in', 'description', 'string', 0, '1'),
//       param('in', 'preferredStartDate', 'date', 0, '1'),
//       param('in', 'preferredEndDate', 'date', 0, '1'),
//       param('in', 'timezone', 'string', 0, '1'),
//       param('out', 'return', 'Appointment', 1, '1'),
//     ],
//   }
// );
// 
// const offerWaitlistOperation = makeOperationDefinition(
//   { scope: 'type', resource: 'Appointment' },
//   {
//     name: 'appointment-offer-waitlist',
//     code: 'offer-waitlist',
//     parameter: [
//       param('in', 'appointment', 'Reference', 1, '1'),
//       param('in', 'slot', 'Reference', 1, '1'),
//       param('out', 'return', 'Appointment', 1, '1'),
//     ],
//   }
// );
// 
// interface BookParameters {
//   slot: Reference;
//   description?: string;
//   service?: Reference;
// }
// 
// interface AvailabilityParameters {
//   service?: Reference;
// }
// 
// interface CancelParameters {
//   appointment: Reference;
// }
// 
// interface StaffCancelParameters {
//   appointment: Reference;
//   reason: string;
// }

interface RescheduleParameters {
  appointment: Reference;
  slot: Reference;
}

// old implementation, keep for reference
//     ],
//   }
// );
// 
// const startEncounterOperation = makeOperationDefinition(
//   { scope: 'type', resource: 'Appointment' },
//   {
//     name: 'appointment-start-encounter',
//     code: 'start-encounter',
//     parameter: [param('in', 'appointment', 'Reference', 1, '1'), param('out', 'return', 'Encounter', 1, '1')],
//   }
// );
// 
// const waitlistOperation = makeOperationDefinition(
//   { scope: 'type', resource: 'Appointment' },
//   {
//     name: 'appointment-waitlist',
//     code: 'waitlist',
//     parameter: [
//       param('in', 'service', 'Reference', 1, '1'),
//       param('in', 'description', 'string', 0, '1'),
//       param('in', 'preferredStartDate', 'date', 0, '1'),
//       param('in', 'preferredEndDate', 'date', 0, '1'),
//       param('in', 'timezone', 'string', 0, '1'),
//       param('out', 'return', 'Appointment', 1, '1'),
//     ],
//   }
// );
// 
// const offerWaitlistOperation = makeOperationDefinition(
//   { scope: 'type', resource: 'Appointment' },
//   {
//     name: 'appointment-offer-waitlist',
//     code: 'offer-waitlist',
//     parameter: [
//       param('in', 'appointment', 'Reference', 1, '1'),
//       param('in', 'slot', 'Reference', 1, '1'),
//       param('out', 'return', 'Appointment', 1, '1'),
//     ],
//   }
// );
// 
// interface BookParameters {
//   slot: Reference;
//   description?: string;
//   service?: Reference;
// }
// 
// interface AvailabilityParameters {
//   service?: Reference;
// }
// 
// interface CancelParameters {
//   appointment: Reference;
// }
// 
// interface StaffCancelParameters {
//   appointment: Reference;
//   reason: string;
// }
// 
// interface RescheduleParameters {
//   appointment: Reference;
//   slot: Reference;
// }

interface CheckInParameters {
  appointment: Reference;
  note?: string;
}

interface OutcomeParameters {
  appointment: Reference;
  status: 'fulfilled' | 'noshow';
  reason: string;
}

interface StartEncounterParameters {
  appointment: Reference;
}

interface WaitlistParameters {
  service: Reference;
  description?: string;
  preferredStartDate?: string;
  preferredEndDate?: string;
  timezone?: string;
}

interface OfferWaitlistParameters {
  appointment: Reference;
  slot: Reference;
}

const WAITLIST_PREFERENCE_URL = 'urn:smart-hospital:waitlist-preference';

function dateInTimeZone(value: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function getWaitlistPreference(
  startDate?: string,
  endDate?: string,
  timezone?: string
): NonNullable<Appointment['extension']>[number] | undefined {
  if (!startDate && !endDate) return undefined;
  if (!startDate || !endDate || !timezone || timezone.length > 100)
    throw new OperationOutcomeError(badRequest('Both preferred dates and a valid local timezone are required.'));
  const startTime = Date.parse(`${startDate}T00:00:00.000Z`);
  const endTime = Date.parse(`${endDate}T00:00:00.000Z`);
  if (
    !Number.isFinite(startTime) ||
    !Number.isFinite(endTime) ||
    new Date(startTime).toISOString().slice(0, 10) !== startDate ||
    new Date(endTime).toISOString().slice(0, 10) !== endDate ||
    endTime < startTime ||
    endTime - startTime > 366 * 24 * 60 * 60 * 1000
  ) {
    throw new OperationOutcomeError(
      badRequest('Preferred dates must be a valid upcoming range no longer than one year.')
    );
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format();
  } catch {
    throw new OperationOutcomeError(badRequest('A valid IANA timezone is required for preferred dates.'));
  }
  if (endDate < dateInTimeZone(new Date(), timezone)) {
    throw new OperationOutcomeError(
      badRequest('The preferred date range must include today or a future date in the selected timezone.')
    );
  }
  return {
    url: WAITLIST_PREFERENCE_URL,
    extension: [
      { url: 'start-date', valueDate: startDate },
      { url: 'end-date', valueDate: endDate },
      { url: 'timezone', valueString: timezone },
    ],
  };
}

function slotMatchesWaitlistPreference(appointment: Appointment, slot: Slot): boolean {
  const preference = appointment.extension?.find((extension) => extension.url === WAITLIST_PREFERENCE_URL);
  if (!preference) return true;
  const startDate = preference.extension?.find((extension) => extension.url === 'start-date')?.valueDate;
  const endDate = preference.extension?.find((extension) => extension.url === 'end-date')?.valueDate;
  const timezone = preference.extension?.find((extension) => extension.url === 'timezone')?.valueString;
  if (!startDate || !endDate || !timezone || !slot.start) return false;
  try {
    const localDate = dateInTimeZone(new Date(slot.start), timezone);
    return localDate >= startDate && localDate <= endDate;
  } catch {
    return false;
  }
}

// FIXME: check null values
/** Creates or updates one Patient waitlist Appointment per active HealthcareService. */
export async function appointmentWaitlistHandler(req: FhirRequest): Promise<FhirResponse> {
  const ctx = getAuthenticatedContext();
  const patientId = getPatientId();
  const params = parseInputParameters<WaitlistParameters>(waitlistOperation, req);
  const serviceId = getHealthcareServiceId(params.service);
  if (!serviceId) return [badRequest('A HealthcareService reference is required.')];
  const description = params.description?.trim();
  if (description && description.length > 200) return [badRequest('Description must be 200 characters or fewer.')];
  const preference = getWaitlistPreference(params.preferredStartDate, params.preferredEndDate, params.timezone);

  const appointment = await ctx.systemRepo.ensureInTransaction(
    async (txRepo) => {
      await txRepo.executeRawSql(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${ctx.project.id}:Appointment:waitlist:${patientId}:${serviceId}`],
        {
          resourceTypes: 'Appointment',
          operation: 'write',
          mode: DatabaseMode.WRITER,
          source: 'appointment.waitlistLock',
        }
      );
      const patient = await txRepo.readResource<Patient>('Patient', patientId);
      if (patient.active === false)
        throw new OperationOutcomeError(forbiddenOutcome('Inactive Patients cannot join a waitlist.'));
      const service = await txRepo.readResource<HealthcareService>('HealthcareService', serviceId);
      if (
        service.meta?.project !== ctx.project.id ||
        service.active === false ||
        !(await hasActiveProviderForService(txRepo, service, ctx.project.id))
      ) {
        throw new OperationOutcomeError(conflict('The selected HealthcareService is not accepting waitlist requests.'));
      }
      const existing = await txRepo.search<Appointment>(
        parseSearchRequest<Appointment>(
          `Appointment?actor=Patient/${encodeURIComponent(patientId)}&status=waitlist&_count=100`
        )
      );
      const duplicate = (existing.entry ?? [])
        .map((entry) => entry.resource)
        .find(
          (resource) =>
            resource?.meta?.project === ctx.project.id &&
            resource.participant?.some(
              (participant) => participant.actor?.reference === `HealthcareService/${serviceId}`
            )
        );
      if (duplicate) {
        const updated = {
          ...duplicate,
          description: description || undefined,
          extension: appendAuditNote(
            [
              ...(duplicate.extension ?? []).filter((extension) => extension.url !== WAITLIST_PREFERENCE_URL),
              ...(preference ? [preference] : []),
            ],
            {
              time: new Date().toISOString(),
              authorReference: { reference: `Patient/${patientId}` },
              text: 'Bệnh nhân đã cập nhật khoảng ngày mong muốn cho danh sách chờ.',
            }
          ),
        };
        return txRepo.updateResource(
          updated,
          duplicate.meta?.versionId ? { ifMatch: duplicate.meta.versionId } : undefined
        );
      }
      const serviceType = service.type?.length ? service.type : [{ text: service.name }];
      return txRepo.createResource<Appointment>({
        resourceType: 'Appointment',
        meta: { project: ctx.project.id },
        status: 'waitlist',
        description: description || undefined,
        extension: preference ? [preference] : undefined,
        serviceType,
        participant: [
          { actor: { reference: `Patient/${patientId}` }, status: 'accepted' },
          { actor: { reference: `HealthcareService/${serviceId}` }, status: 'accepted' },
        ],
      });
    },
    {
      resourceTypes: [
        'Appointment',
        'HealthcareService',
        'PractitionerRole',
        'Practitioner',
        'Organization',
        'Patient',
      ],
      source: 'appointment.waitlist',
    }
  );
  return [allOk, buildOutputParameters(waitlistOperation, { return: appointment })];
}

/** Assigns a waiting Patient to a free Slot in their selected service atomically. */
export async function appointmentOfferWaitlistHandler(req: FhirRequest): Promise<FhirResponse> {
  const ctx = getAuthenticatedContext();
  const staffPractitionerId = /^Practitioner\/([^/]+)$/.exec(ctx.profile.reference ?? '')?.[1];
  if (!staffPractitionerId)
    throw new OperationOutcomeError(
      forbiddenOutcome('Only authenticated Practitioner staff may assign waitlist appointments.')
    );
  const params = parseInputParameters<OfferWaitlistParameters>(offerWaitlistOperation, req);
  const appointmentId = /^Appointment\/([^/]+)$/.exec(params.appointment.reference ?? '')?.[1];
  const slotId = /^Slot\/([^/]+)$/.exec(params.slot.reference ?? '')?.[1];
  if (!appointmentId || !slotId) return [badRequest('Appointment and Slot references are required.')];
  const staffPractitioner = await ctx.systemRepo.readResource<Practitioner>('Practitioner', staffPractitionerId);
  if (staffPractitioner.active === false)
    throw new OperationOutcomeError(forbiddenOutcome('Inactive Practitioners cannot assign appointments.'));

  const appointment = await ctx.repo.ensureInTransaction(
    async (txRepo) => {
      const current = await txRepo.readResource<Appointment>('Appointment', appointmentId);
      if (current.meta?.project !== ctx.project.id)
        throw new OperationOutcomeError(forbiddenOutcome('Waitlist Appointment belongs to another project.'));
      if (current.status !== 'waitlist')
        throw new OperationOutcomeError(conflict('The Appointment is no longer waiting.'));
      const patientParticipant = current.participant?.find((participant) =>
        participant.actor?.reference?.startsWith('Patient/')
      );
      const serviceId = current.participant
        ?.map((participant) => getHealthcareServiceId(participant.actor))
        .find(Boolean);
      if (!patientParticipant?.actor || !serviceId)
        throw new OperationOutcomeError(
          badRequest('Waitlist Appointment must reference a Patient and HealthcareService.')
        );
      const slot = await txRepo.readResource<Slot>('Slot', slotId);
      if (slot.meta?.project !== ctx.project.id || slot.status !== 'free' || !isFutureInterval(slot))
        throw new OperationOutcomeError(conflict('The selected Slot is no longer available.'));
      if (!slotMatchesWaitlistPreference(current, slot))
        throw new OperationOutcomeError(conflict("The selected Slot is outside the Patient's preferred date range."));
      const scheduleId = /^Schedule\/([^/]+)$/.exec(slot.schedule?.reference ?? '')?.[1];
      if (!scheduleId) throw new OperationOutcomeError(badRequest('The Slot is not attached to a valid Schedule.'));
      const schedule = await txRepo.readResource<Schedule>('Schedule', scheduleId);
      if (schedule.meta?.project !== ctx.project.id || schedule.active === false)
        throw new OperationOutcomeError(conflict('The Schedule is no longer active.'));
      const practitionerRefs = schedule.actor
        ?.map((actor) => actor.reference)
        .filter((reference): reference is string => /^Practitioner\/[^/]+$/.test(reference ?? ''));
      if (practitionerRefs?.length !== 1)
        throw new OperationOutcomeError(badRequest('The Schedule must have exactly one Practitioner.'));
      const practitionerId = practitionerRefs[0].slice('Practitioner/'.length);
      const practitioner = await txRepo.readResource<Practitioner>('Practitioner', practitionerId);
      if (
        practitioner.meta?.project !== ctx.project.id ||
        practitioner.active === false ||
        !(await isAssignedToService(txRepo, practitionerId, serviceId, ctx.project.id))
      ) {
        throw new OperationOutcomeError(
          conflict('The selected Practitioner is not available for this HealthcareService.')
        );
      }
      if (await findActiveAppointmentForSlot(txRepo, slotId))
        throw new OperationOutcomeError(conflict('The Slot is already assigned.'));
      const updated: Appointment = {
        ...current,
        status: 'booked',
        start: slot.start,
        end: slot.end,
        slot: [{ reference: `Slot/${slotId}` }],
        participant: [
          { ...patientParticipant, status: 'accepted' },
          ...(current.participant ?? []).filter(
            (participant) => getHealthcareServiceId(participant.actor) === serviceId
          ),
          { actor: { reference: `Practitioner/${practitionerId}` }, status: 'accepted' },
        ],
        extension: appendAuditNote(current.extension, {
          time: new Date().toISOString(),
          authorReference: { reference: `Practitioner/${staffPractitionerId}` },
          text: 'Yêu cầu chờ đã được ghép với khung giờ trống.',
        }),
      };
      const conflictAppointment = await findAppointmentConflict(txRepo, updated, current.id);
      if (conflictAppointment)
        throw new OperationOutcomeError(conflict('The Practitioner has an overlapping Appointment.'));
      await txRepo.updateResource({ ...slot, status: 'busy' });
      return txRepo.updateResource<Appointment>(
        updated,
        current.meta?.versionId ? { ifMatch: current.meta.versionId } : undefined
      );
    },
    {
      resourceTypes: [
        'Appointment',
        'Slot',
        'Schedule',
        'Practitioner',
        'PractitionerRole',
        'HealthcareService',
        'Organization',
      ],
      source: 'appointment.offerWaitlist',
    }
  );
  return [allOk, buildOutputParameters(offerWaitlistOperation, { return: appointment })];
}

// NOTE: temporary workaround
/** Marks an upcoming appointment as arrived and records the authenticated staff member. */
export async function appointmentCheckInHandler(req: FhirRequest): Promise<FhirResponse> {
  const ctx = getAuthenticatedContext();
  const practitionerId = /^Practitioner\/([^/]+)$/.exec(ctx.profile.reference ?? '')?.[1];
  if (!practitionerId)
    throw new OperationOutcomeError(
      forbiddenOutcome('Only authenticated Practitioner staff may check in appointments.')
    );
  const params = parseInputParameters<CheckInParameters>(checkInOperation, req);
  const appointmentId = /^Appointment\/([^/]+)$/.exec(params.appointment.reference ?? '')?.[1];
  if (!appointmentId) return [badRequest('An Appointment reference is required.')];
  const note = params.note?.trim();
  if (note && note.length > 500) return [badRequest('Check-in note must be 500 characters or fewer.')];
  const practitioner = await ctx.systemRepo.readResource<Practitioner>('Practitioner', practitionerId);
  if (practitioner.active === false)
    throw new OperationOutcomeError(forbiddenOutcome('Inactive Practitioners cannot check in appointments.'));

  const appointment = await ctx.repo.ensureInTransaction(
    async (txRepo) => {
      const current = await txRepo.readResource<Appointment>('Appointment', appointmentId);
      if (current.status === 'arrived') return current;
      if (!['booked', 'pending', 'waitlist'].includes(current.status ?? '')) {
        throw new OperationOutcomeError(conflict('Only scheduled appointments can be checked in.'));
      }
      const start = current.start ? new Date(current.start).getTime() : Number.NaN;
      const end = current.end ? new Date(current.end).getTime() : start + 60 * 60 * 1000;
      const now = Date.now();
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        end <= start ||
        now < start - 4 * 60 * 60 * 1000 ||
        now > end
      ) {
        throw new OperationOutcomeError(
          conflict('Check-in is available from four hours before the appointment until it ends.')
        );
      }
      const checkInNote = {
        time: new Date(now).toISOString(),
        authorReference: { reference: `Practitioner/${practitionerId}` },
        text: `Bệnh nhân đã đến${note ? `: ${note}` : '.'}`,
      };
      return txRepo.updateResource<Appointment>(
        {
          ...current,
          status: 'arrived',
          extension: appendAuditNote(current.extension, checkInNote),
        },
        current.meta?.versionId ? { ifMatch: current.meta.versionId } : undefined
      );
    },
    { resourceTypes: ['Appointment', 'Practitioner'], source: 'appointment.checkIn' }
  );
  return [allOk, buildOutputParameters(checkInOperation, { return: appointment })];
}

// old implementation, keep for reference
//   const appointment = await ctx.repo.ensureInTransaction(
//     async (txRepo) => {
//       const current = await txRepo.readResource<Appointment>('Appointment', appointmentId);
//       if (current.status === 'arrived') return current;
//       if (!['booked', 'pending', 'waitlist'].includes(current.status ?? '')) {
//         throw new OperationOutcomeError(conflict('Only scheduled appointments can be checked in.'));
//       }
//       const start = current.start ? new Date(current.start).getTime() : Number.NaN;
//       const end = current.end ? new Date(current.end).getTime() : start + 60 * 60 * 1000;
//       const now = Date.now();
//       if (
//         !Number.isFinite(start) ||
//         !Number.isFinite(end) ||
//         end <= start ||
//         now < start - 4 * 60 * 60 * 1000 ||
//         now > end
//       ) {
//         throw new OperationOutcomeError(
//           conflict('Check-in is available from four hours before the appointment until it ends.')
//         );
//       }
//       const checkInNote = {
//         time: new Date(now).toISOString(),
//         authorReference: { reference: `Practitioner/${practitionerId}` },
//         text: `Bệnh nhân đã đến${note ? `: ${note}` : '.'}`,
//       };
//       return txRepo.updateResource<Appointment>(
//         {
//           ...current,
//           status: 'arrived',
//           extension: appendAuditNote(current.extension, checkInNote),
//         },
//         current.meta?.versionId ? { ifMatch: current.meta.versionId } : undefined
//       );
//     },
//     { resourceTypes: ['Appointment', 'Practitioner'], source: 'appointment.checkIn' }
//   );
//   return [allOk, buildOutputParameters(checkInOperation, { return: appointment })];
// }

/** Records an audited appointment outcome for authorized staff under a per-Appointment lock. */
export async function appointmentRecordOutcomeHandler(req: FhirRequest): Promise<FhirResponse> {
  const ctx = getAuthenticatedContext();
  const practitionerId = /^Practitioner\/([^/]+)$/.exec(ctx.profile.reference ?? '')?.[1];
  if (!ctx.membership.admin && !practitionerId) {
    throw new OperationOutcomeError(forbiddenOutcome('Only authenticated staff may record an Appointment outcome.'));
  }
  const params = parseInputParameters<OutcomeParameters>(outcomeOperation, req);
  const appointmentId = /^Appointment\/([^/]+)$/.exec(params.appointment.reference ?? '')?.[1];
  const reason = params.reason.trim();
  if (!appointmentId) return [badRequest('An Appointment reference is required.')];
  if (params.status !== 'fulfilled' && params.status !== 'noshow')
    return [badRequest('Outcome must be fulfilled or noshow.')];
  if (!reason || reason.length > 500)
    return [badRequest('Outcome reason is required and must be 500 characters or fewer.')];

  const appointment = await ctx.repo.ensureInTransaction(
    async (txRepo) => {
      await txRepo.executeRawSql(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${ctx.project.id}:Appointment:outcome:${appointmentId}`],
        {
          resourceTypes: ['Appointment'],
          operation: 'write',
          mode: DatabaseMode.WRITER,
          source: 'appointment.recordOutcomeLock',
        }
      );
      const current = await txRepo.readResource<Appointment>('Appointment', appointmentId);
      if (current.meta?.project !== ctx.project.id)
        throw new OperationOutcomeError(forbiddenOutcome('Appointment belongs to another project.'));
      if (!['proposed', 'pending', 'booked', 'arrived', 'checked-in', 'waitlist'].includes(current.status ?? '')) {
        throw new OperationOutcomeError(conflict('This Appointment already has a terminal outcome.'));
      }
      const startsAt = current.start ? new Date(current.start).getTime() : Number.NaN;
      const endsAt = current.end ? new Date(current.end).getTime() : Number.NaN;
      if (!Number.isFinite(startsAt) || startsAt > Date.now()) {
        throw new OperationOutcomeError(conflict('Appointment outcome can only be recorded after its start time.'));
      }
      if (params.status === 'noshow' && (!Number.isFinite(endsAt) || endsAt > Date.now())) {
        throw new OperationOutcomeError(conflict('No-show can only be recorded after the Appointment has ended.'));
      }
      if (practitionerId && !ctx.membership.admin) {
        const practitioner = await txRepo.readResource<Practitioner>('Practitioner', practitionerId);
        if (practitioner.meta?.project !== ctx.project.id || practitioner.active === false) {
          throw new OperationOutcomeError(
            forbiddenOutcome('Inactive or out-of-project Practitioners cannot record outcomes.')
          );
        }
        if (
          !(current.participant ?? []).some(
            (participant) => participant.actor?.reference === `Practitioner/${practitionerId}`
          )
        ) {
          throw new OperationOutcomeError(
            forbiddenOutcome('Only the Practitioner assigned to this Appointment may record its outcome.')
          );
        }
      }
      const at = new Date().toISOString();
      const actor = practitionerId ? `Practitioner/${practitionerId}` : 'Project Admin';
      return txRepo.updateResource<Appointment>(
        {
          ...current,
          status: params.status,
          comment: [current.comment, `[${at} · ${actor}] ${params.status}: ${reason}`].filter(Boolean).join('\n'),
        },
        current.meta?.versionId ? { ifMatch: current.meta.versionId } : undefined
      );
    },
    { resourceTypes: ['Appointment', 'Practitioner'], source: 'appointment.recordOutcome' }
  );
  return [allOk, buildOutputParameters(outcomeOperation, { return: appointment })];
}

/** Starts an Encounter for an arrived or fulfilled Appointment, avoiding duplicate links. */
export async function appointmentStartEncounterHandler(req: FhirRequest): Promise<FhirResponse> {
  const ctx = getAuthenticatedContext();
  const practitionerId = /^Practitioner\/([^/]+)$/.exec(ctx.profile.reference ?? '')?.[1];
  if (!practitionerId)
    throw new OperationOutcomeError(forbiddenOutcome('Only authenticated Practitioner staff may start an Encounter.'));
  const params = parseInputParameters<StartEncounterParameters>(startEncounterOperation, req);
  const appointmentId = /^Appointment\/([^/]+)$/.exec(params.appointment.reference ?? '')?.[1];
  if (!appointmentId) return [badRequest('An Appointment reference is required.')];

  const encounter = await ctx.systemRepo.ensureInTransaction(
    async (txRepo) => {
      await txRepo.executeRawSql(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${ctx.project.id}:Encounter:write:Appointment:${appointmentId}`],
        {
          resourceTypes: ['Appointment', 'Encounter'],
          operation: 'write',
          mode: DatabaseMode.WRITER,
          source: 'appointment.startEncounterLock',
        }
      );
      const appointment = await txRepo.readResource<Appointment>('Appointment', appointmentId);
      if (appointment.meta?.project !== ctx.project.id)
        throw new OperationOutcomeError(forbiddenOutcome('Appointment belongs to another project.'));
      if (!['arrived', 'fulfilled'].includes(appointment.status ?? '')) {
        throw new OperationOutcomeError(conflict('Check in the Patient before starting an Encounter.'));
      }
      const patientReferences = [
        ...new Set(
          (appointment.participant ?? [])
            .map((participant) => participant.actor?.reference)
            .filter((reference): reference is string => /^Patient\/[^/]+$/.test(reference ?? ''))
        ),
      ];
      if (patientReferences.length !== 1)
        throw new OperationOutcomeError(badRequest('Appointment must reference exactly one Patient.'));
      const patient = await txRepo.readResource<Patient>('Patient', patientReferences[0].slice('Patient/'.length));
      if (patient.meta?.project !== ctx.project.id)
        throw new OperationOutcomeError(forbiddenOutcome('Patient belongs to another project.'));
      const staff = await txRepo.readResource<Practitioner>('Practitioner', practitionerId);
      if (staff.meta?.project !== ctx.project.id || staff.active === false) {
        throw new OperationOutcomeError(
          forbiddenOutcome('Inactive or out-of-project Practitioners cannot start an Encounter.')
        );
      }
      if (
        !ctx.membership.admin &&
        !(appointment.participant ?? []).some(
          (participant) => participant.actor?.reference === `Practitioner/${practitionerId}`
        )
      ) {
        throw new OperationOutcomeError(
          forbiddenOutcome('Only the Practitioner assigned to this Appointment may start its Encounter.')
        );
      }

      const linked = await txRepo.search<Encounter>(
        parseSearchRequest<Encounter>(
          `Encounter?appointment=Appointment/${encodeURIComponent(appointmentId)}&_count=100`
        )
      );
      const existing = (linked.entry ?? [])
        .map((entry) => entry.resource)
        .find(
          (resource) =>
            resource?.meta?.project === ctx.project.id &&
            resource.status !== 'cancelled' &&
            resource.status !== 'entered-in-error'
        );
      if (existing) return existing as Encounter;

      const now = new Date().toISOString();
      return txRepo.createResource<Encounter>({
        resourceType: 'Encounter',
        meta: { project: ctx.project.id },
        status: 'in-progress',
        class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB', display: 'ambulatory' },
        subject: { reference: patientReferences[0] },
        appointment: [{ reference: `Appointment/${appointmentId}` }],
        participant: [{ individual: { reference: `Practitioner/${practitionerId}` } }],
        period: { start: now },
        reasonCode: [
          {
            text:
              appointment.description?.trim() ||
              appointment.serviceType
                ?.map((item) => item.text ?? item.coding?.[0]?.display)
                .filter(Boolean)
                .join(', ') ||
              'Khám theo lịch hẹn',
          },
        ],
      });
    },
    { resourceTypes: ['Appointment', 'Encounter', 'Patient', 'Practitioner'], source: 'appointment.startEncounter' }
  );
  return [allOk, buildOutputParameters(startEncounterOperation, { return: encounter })];
}

/** Returns a bounded list of public availability and minimal provider identity for Patient booking. */
export async function appointmentAvailableHandler(req: FhirRequest): Promise<FhirResponse> {
  const ctx = getAuthenticatedContext();
  const patientId = getPatientId();
  const params = parseInputParameters<AvailabilityParameters>(availableOperation, req);
  const selectedServiceId = getHealthcareServiceId(params.service);
  const now = new Date();
  const horizon = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
  const search = parseSearchRequest<Slot>(
    `Slot?status=free&start=ge${encodeURIComponent(now.toISOString())}&start=lt${encodeURIComponent(horizon.toISOString())}&_sort=start&_count=500`
  );
  const matches = await ctx.systemRepo.search<Slot>(search);
  const slots = (matches.entry ?? [])
    .map((entry) => entry.resource)
    .filter(
      (resource): resource is WithId<Slot> =>
        resource?.resourceType === 'Slot' && resource.meta?.project === ctx.project.id
    );
  const schedules = new Map<string, Schedule>();
  const practitioners = new Map<string, Practitioner>();
  const entries: NonNullable<Bundle['entry']> = [];
  const included = new Set<string>();
  const roleByPractitioner = new Map<string, PractitionerRole[]>();
  const serviceById = new Map<string, HealthcareService>();
  const publicServiceIds = new Set<string>();
  const roles: PractitionerRole[] = [];
  await ctx.systemRepo.processAllResources<PractitionerRole>(
    parseSearchRequest<PractitionerRole>('PractitionerRole', { active: 'true' }),
    async (role) => {
      roles.push(role);
    }
  );
  for (const role of roles) {
    if (role.meta?.project !== ctx.project.id) continue;
    const practitionerId = /^Practitioner\/([^/]+)$/.exec(role.practitioner?.reference ?? '')?.[1];
    if (!practitionerId || role.active === false) continue;
    const current = roleByPractitioner.get(practitionerId) ?? [];
    current.push(role);
    roleByPractitioner.set(practitionerId, current);
    for (const reference of role.healthcareService ?? []) {
      const serviceId = getHealthcareServiceId(reference);
      if (serviceId && !serviceById.has(serviceId)) {
        const service = await ctx.systemRepo
          .readResource<HealthcareService>('HealthcareService', serviceId)
          .catch((error) => {
            if (isNotFound(normalizeOperationOutcome(error))) return undefined;
            throw error;
          });
        if (service && service.active !== false && service.meta?.project === ctx.project.id)
          serviceById.set(serviceId, service);
      }
    }
  }
  for (const [serviceId, service] of serviceById) {
    const departmentId = /^Organization\/([^/]+)$/.exec(service.providedBy?.reference ?? '')?.[1];
    if (!departmentId) continue;
    const department = await ctx.systemRepo.readResource<Organization>('Organization', departmentId).catch((error) => {
      if (isNotFound(normalizeOperationOutcome(error))) return undefined;
      throw error;
    });
    if (!department || department.active === false || department.meta?.project !== ctx.project.id) continue;
    const assignedRoles = roles.filter(
      (role) =>
        role.organization?.reference === service.providedBy?.reference &&
        role.healthcareService?.some((reference) => getHealthcareServiceId(reference) === serviceId)
    );
    let hasActiveProvider = false;
    for (const role of assignedRoles) {
      const practitionerId = /^Practitioner\/([^/]+)$/.exec(role.practitioner?.reference ?? '')?.[1];
      if (!practitionerId) continue;
      const practitioner = await ctx.systemRepo
        .readResource<Practitioner>('Practitioner', practitionerId)
        .catch((error) => {
          if (isNotFound(normalizeOperationOutcome(error))) return undefined;
          throw error;
        });
      if (practitioner && practitioner.active !== false && practitioner.meta?.project === ctx.project.id)
        hasActiveProvider = true;
    }
    if (hasActiveProvider) {
      publicServiceIds.add(serviceId);
      entries.push({ resource: toPublicHealthcareService(service) });
    }
  }

  for (const slot of slots) {
    if (!slot.id || !isFutureInterval(slot)) continue;
    const scheduleId = /^Schedule\/([^/]+)$/.exec(slot.schedule?.reference ?? '')?.[1];
    if (!scheduleId) continue;
    let schedule = schedules.get(scheduleId);
    if (!schedule) {
      schedule = await ctx.systemRepo.readResource<Schedule>('Schedule', scheduleId).catch((error) => {
        if (isNotFound(normalizeOperationOutcome(error))) return undefined;
        throw error;
      });
      if (!schedule || schedule.meta?.project !== ctx.project.id) continue;
      schedules.set(scheduleId, schedule);
    }
    if (schedule.active === false) continue;
    const practitionerRefs = schedule.actor
      ?.map((actor) => actor.reference)
      .filter((reference): reference is string => /^Practitioner\/[^/]+$/.test(reference ?? ''));
    if (practitionerRefs?.length !== 1) continue;
    const practitionerId = practitionerRefs[0].slice('Practitioner/'.length);
    let practitioner = practitioners.get(practitionerId);
    if (!practitioner) {
      practitioner = await ctx.systemRepo.readResource<Practitioner>('Practitioner', practitionerId).catch((error) => {
        if (isNotFound(normalizeOperationOutcome(error))) return undefined;
        throw error;
      });
      if (!practitioner || practitioner.meta?.project !== ctx.project.id) continue;
      practitioners.set(practitionerId, practitioner);
    }
    if (practitioner.active === false) continue;
    const serviceRoles = roleByPractitioner.get(practitionerId) ?? [];
    const assignedServiceIds = new Set(
      serviceRoles.flatMap((role) =>
        (role.healthcareService ?? [])
          .map(getHealthcareServiceId)
          .filter(
            (id): id is string =>
              id !== undefined &&
              publicServiceIds.has(id) &&
              serviceById.get(id)?.providedBy?.reference === role.organization?.reference
          )
      )
    );
    if (selectedServiceId && (!publicServiceIds.has(selectedServiceId) || !assignedServiceIds.has(selectedServiceId)))
      continue;

    entries.push({
      resource: {
        resourceType: 'Slot',
        id: slot.id,
        status: 'free',
        start: slot.start,
        end: slot.end,
        schedule: { reference: `Schedule/${scheduleId}` },
      },
    });
    const scheduleKey = `Schedule/${scheduleId}`;
    if (!included.has(scheduleKey)) {
      included.add(scheduleKey);
      entries.push({
        resource: {
          resourceType: 'Schedule',
          id: scheduleId,
          actor: [{ reference: `Practitioner/${practitionerId}` }],
        },
      });
    }
    const practitionerKey = `Practitioner/${practitionerId}`;
    if (!included.has(practitionerKey)) {
      included.add(practitionerKey);
      entries.push({ resource: toPublicPractitioner(practitioner) });
    }
  }

  const patientAppointments = await ctx.systemRepo.search<Appointment>(
    parseSearchRequest<Appointment>(`Appointment?actor=Patient/${encodeURIComponent(patientId)}&_sort=-date&_count=100`)
  );
  for (const entry of patientAppointments.entry ?? []) {
    const appointment = entry.resource;
    if (appointment?.meta?.project !== ctx.project.id) continue;
    const practitionerId = appointment?.participant
      ?.map((participant) => /^Practitioner\/([^/]+)$/.exec(participant.actor?.reference ?? '')?.[1])
      .find((id): id is string => Boolean(id));
    if (!practitionerId || included.has(`Practitioner/${practitionerId}`)) continue;
    const practitioner = await ctx.systemRepo
      .readResource<Practitioner>('Practitioner', practitionerId)
      .catch((error) => {
        if (isNotFound(normalizeOperationOutcome(error))) return undefined;
        throw error;
      });
    if (!practitioner || practitioner.meta?.project !== ctx.project.id) continue;
    included.add(`Practitioner/${practitionerId}`);
    entries.push({ resource: toPublicPractitioner(practitioner) });
  }

  const bundle: Bundle = { resourceType: 'Bundle', type: 'collection', entry: entries };
  return [allOk, buildOutputParameters(availableOperation, { return: bundle })];
}

/** Books one currently free Slot for the authenticated Patient in a guarded FHIR transaction. */
export async function appointmentBookHandler(req: FhirRequest): Promise<FhirResponse> {
  const ctx = getAuthenticatedContext();
  const patientId = getPatientId();
  const params = parseInputParameters<BookParameters>(bookOperation, req);
  const slotId = /^Slot\/([^/]+)$/.exec(params.slot.reference ?? '')?.[1];
  if (!slotId) return [badRequest('A Slot reference is required.')];
  const description = params.description?.trim();
  const serviceId = getHealthcareServiceId(params.service);
  if (params.service && !serviceId) return [badRequest('A HealthcareService reference is required.')];
  if (description && description.length > 200)
    return [badRequest('Appointment description must be 200 characters or fewer.')];

  const appointment = await ctx.systemRepo.ensureInTransaction(
    async (txRepo) => {
      const slot = await txRepo.readResource<Slot>('Slot', slotId);
      if (slot.meta?.project !== ctx.project.id || slot.status !== 'free' || !isFutureInterval(slot)) {
        throw new OperationOutcomeError(conflict('The selected Slot is no longer available.'));
      }
      const scheduleId = /^Schedule\/([^/]+)$/.exec(slot.schedule?.reference ?? '')?.[1];
      if (!scheduleId) throw new OperationOutcomeError(badRequest('The Slot is not attached to a valid Schedule.'));
      const schedule = await txRepo.readResource<Schedule>('Schedule', scheduleId);
      if (schedule.meta?.project !== ctx.project.id || schedule.active === false)
        throw new OperationOutcomeError(conflict('The Schedule is no longer active.'));
      const practitionerRefs = schedule.actor
        ?.map((actor) => actor.reference)
        .filter((reference): reference is string => /^Practitioner\/[^/]+$/.test(reference ?? ''));
      if (practitionerRefs?.length !== 1) {
        throw new OperationOutcomeError(badRequest('The Schedule must have exactly one Practitioner.'));
      }
      const practitionerId = practitionerRefs[0].slice('Practitioner/'.length);
      const practitioner = await txRepo.readResource<Practitioner>('Practitioner', practitionerId);
      if (practitioner.meta?.project !== ctx.project.id || practitioner.active === false)
        throw new OperationOutcomeError(conflict('The Practitioner is not active.'));
      let healthcareService: HealthcareService | undefined;
      if (serviceId && !(await isAssignedToService(txRepo, practitionerId, serviceId, ctx.project.id))) {
        throw new OperationOutcomeError(
          conflict('The Practitioner is not assigned to the selected HealthcareService.')
        );
      }
      if (serviceId) healthcareService = await txRepo.readResource<HealthcareService>('HealthcareService', serviceId);
      if (await findActiveAppointmentForSlot(txRepo, slotId)) {
        throw new OperationOutcomeError(conflict('An active Appointment already references this Slot.'));
      }

      const serviceType = healthcareService?.type?.length
        ? healthcareService.type
        : healthcareService
          ? [{ text: healthcareService.name }]
          : undefined;
      const newAppointment: Appointment = {
        resourceType: 'Appointment',
        meta: { project: ctx.project.id },
        status: 'booked',
        description: description || undefined,
        serviceType,
        start: slot.start,
        end: slot.end,
        slot: [{ reference: `Slot/${slotId}` }],
        participant: [
          { actor: { reference: `Patient/${patientId}` }, status: 'accepted' },
          { actor: { reference: `Practitioner/${practitionerId}` }, status: 'accepted' },
          ...(serviceId
            ? [{ actor: { reference: `HealthcareService/${serviceId}` }, status: 'accepted' as const }]
            : []),
        ],
      };
      const conflictAppointment = await findAppointmentConflict(txRepo, newAppointment);
      if (conflictAppointment)
        throw new OperationOutcomeError(conflict('The Practitioner has an overlapping Appointment.'));

      await txRepo.updateResource({ ...slot, status: 'busy' });
      return txRepo.createResource<Appointment>(newAppointment);
    },
    { resourceTypes: ['Appointment', 'Slot', 'Schedule', 'Practitioner'], source: 'appointment.book' }
  );

  return [allOk, buildOutputParameters(bookOperation, { return: appointment })];
}

// TODO: implement remaining handlers
