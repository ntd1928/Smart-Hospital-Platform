// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import type { ProfileResource, WithId } from '@medplum/core';
import {
  append,
  createReference,
  flatMapFilter,
  getReferenceString,
  isResource,
  isResourceWithId,
  resolveId,
} from '@medplum/core';
import type {
  AuditEvent,
  AuditEventAgent,
  AuditEventAgentNetwork,
  AuditEventEntity,
  AuditEventEntityDetail,
  Bot,
  ClientApplication,
  Coding,
  Extension,
  Practitioner,
  Project,
  Reference,
  Resource,
  Subscription,
} from '@medplum/fhirtypes';
import { getConfig } from '../config/loader';
import { buildTracingExtension } from '../context';
import type { SystemRepository } from '../fhir/repo';
import { getProjectSystemRepo } from '../fhir/repo';
import { globalLogger } from '../logger';

/*
 * This file includes a collection of utility functions for working with AuditEvents.
 *
 * AuditEvent is a versatile resource that can be used to record a variety of events.
 * However, for core logging, we want to use a consistent set of event types.
 * This file includes a collection of best practices derived from examples from the HL7 FHIR website.
 */

/**
 * DICOM code system.
 * See: https://dicom.nema.org/medical/dicom/current/output/chtml/part16/chapter_D.html
 */
export const DicomCodeSystem = 'http://dicom.nema.org/resources/ontology/DCM';

/**
 * DICOM "Application" participant role, used to label an `AuditEvent.agent` that
 * represents the authenticating software/application rather than a human user.
 * See: https://dicom.nema.org/medical/dicom/current/output/chtml/part16/sect_CID_402.html
 */
export const ApplicationAgentType: Coding = {
  system: DicomCodeSystem,
  code: '110150',
  display: 'Application',
};

// old implementation, keep for reference
//   flatMapFilter,
//   getReferenceString,
//   isResource,
//   isResourceWithId,
//   resolveId,
// } from '@medplum/core';
// import type {
//   AuditEvent,
//   AuditEventAgent,
//   AuditEventAgentNetwork,
//   AuditEventEntity,
//   AuditEventEntityDetail,
//   Bot,
//   ClientApplication,
//   Coding,
//   Extension,
//   Practitioner,
//   Project,
//   Reference,
//   Resource,
//   Subscription,
// } from '@medplum/fhirtypes';
// import { getConfig } from '../config/loader';
// import { buildTracingExtension } from '../context';
// import type { SystemRepository } from '../fhir/repo';
// import { getProjectSystemRepo } from '../fhir/repo';
// import { globalLogger } from '../logger';
// 
// /*
//  * This file includes a collection of utility functions for working with AuditEvents.
//  *
//  * AuditEvent is a versatile resource that can be used to record a variety of events.
//  * However, for core logging, we want to use a consistent set of event types.
//  * This file includes a collection of best practices derived from examples from the HL7 FHIR website.
//  */
// 
// /**
//  * DICOM code system.
//  * See: https://dicom.nema.org/medical/dicom/current/output/chtml/part16/chapter_D.html
//  */
// export const DicomCodeSystem = 'http://dicom.nema.org/resources/ontology/DCM';
// 
// /**
//  * DICOM "Application" participant role, used to label an `AuditEvent.agent` that
//  * represents the authenticating software/application rather than a human user.
//  * See: https://dicom.nema.org/medical/dicom/current/output/chtml/part16/sect_CID_402.html
//  */
// export const ApplicationAgentType: Coding = {
//   system: DicomCodeSystem,
//   code: '110150',
//   display: 'Application',
// };

/**
 * AuditEvent type code system.
 * See: https://www.hl7.org/fhir/valueset-audit-event-type.html
 */
export const AuditEventTypeCodeSystem = 'http://terminology.hl7.org/CodeSystem/audit-event-type';

/**
 * RESTful operation code system.
 * See: https://hl7.org/fhir/codesystem-restful-interaction.html
 */
export const RestfulActionCodeSystem = 'http://hl7.org/fhir/restful-interaction';

/**
 * User authentication event type.
 * See examples:
 * Login: https://www.hl7.org/fhir/audit-event-example-login.json.html
 * Logout: https://www.hl7.org/fhir/audit-event-example-logout.json.html
 */
export const UserAuthenticationEvent: Coding = {
  system: DicomCodeSystem,
  code: '110114',
  display: 'User Authentication',
};

// TODO: add logging
// old implementation, keep for reference
//  * See: https://dicom.nema.org/medical/dicom/current/output/chtml/part16/sect_CID_402.html
//  */
// export const ApplicationAgentType: Coding = {
//   system: DicomCodeSystem,
//   code: '110150',
//   display: 'Application',
// };
// 
// /**
//  * AuditEvent type code system.
//  * See: https://www.hl7.org/fhir/valueset-audit-event-type.html
//  */
// export const AuditEventTypeCodeSystem = 'http://terminology.hl7.org/CodeSystem/audit-event-type';
// 
// /**
//  * RESTful operation code system.
//  * See: https://hl7.org/fhir/codesystem-restful-interaction.html
//  */
// export const RestfulActionCodeSystem = 'http://hl7.org/fhir/restful-interaction';
// 
// /**
//  * User authentication event type.
//  * See examples:
//  * Login: https://www.hl7.org/fhir/audit-event-example-login.json.html
//  * Logout: https://www.hl7.org/fhir/audit-event-example-logout.json.html
//  */
// export const UserAuthenticationEvent: Coding = {
//   system: DicomCodeSystem,
//   code: '110114',
//   display: 'User Authentication',
// };

/**
 * RESTful operation event type.
 * See examples:
 * vread: https://www.hl7.org/fhir/audit-event-example-vread.json.html
 */
export const RestfulOperationType: Coding = {
  system: 'http://terminology.hl7.org/CodeSystem/audit-event-type',
  code: 'rest',
  display: 'Restful Operation',
};

// TODO: validate input
/*
 * UserAuthentication subtypes.
 * See: https://dicom.nema.org/medical/dicom/current/output/chtml/part16/chapter_D.html
 */

export const LoginEvent = { system: DicomCodeSystem, code: '110122', display: 'Login' } as const;
export const LogoutEvent = { system: DicomCodeSystem, code: '110123', display: 'Logout' } as const;

/*
 * Restful interactions.
 * See: https://hl7.org/fhir/codesystem-restful-interaction.html
 */
export const RestfulInteractions = {
  read: { system: RestfulActionCodeSystem, code: 'read', display: 'read' },
};

// TODO: refactor this later
// old implementation, keep for reference
//   system: DicomCodeSystem,
//   code: '110114',
//   display: 'User Authentication',
// };
// 
// /**
//  * RESTful operation event type.
//  * See examples:
//  * vread: https://www.hl7.org/fhir/audit-event-example-vread.json.html
//  */
// export const RestfulOperationType: Coding = {
//   system: 'http://terminology.hl7.org/CodeSystem/audit-event-type',
//   code: 'rest',
//   display: 'Restful Operation',
// };
// 
// /*
//  * UserAuthentication subtypes.
//  * See: https://dicom.nema.org/medical/dicom/current/output/chtml/part16/chapter_D.html
//  */
// 
// export const LoginEvent = { system: DicomCodeSystem, code: '110122', display: 'Login' } as const;
// export const LogoutEvent = { system: DicomCodeSystem, code: '110123', display: 'Logout' } as const;
// 
// /*
//  * Restful interactions.
//  * See: https://hl7.org/fhir/codesystem-restful-interaction.html
//  */
// export const RestfulInteractions = {
//   read: { system: RestfulActionCodeSystem, code: 'read', display: 'read' },
// };

export const ReadInteraction = { system: RestfulActionCodeSystem, code: 'read', display: 'read' } as const;
export const VreadInteraction = { system: RestfulActionCodeSystem, code: 'vread', display: 'vread' } as const;
export const UpdateInteraction = { system: RestfulActionCodeSystem, code: 'update', display: 'update' } as const;
export const PatchInteraction = { system: RestfulActionCodeSystem, code: 'patch', display: 'patch' } as const;
export const DeleteInteraction = { system: RestfulActionCodeSystem, code: 'delete', display: 'delete' } as const;
export const HistoryInteraction = { system: RestfulActionCodeSystem, code: 'history', display: 'history' } as const;
export const CreateInteraction = { system: RestfulActionCodeSystem, code: 'create', display: 'create' } as const;
export const SearchInteraction = { system: RestfulActionCodeSystem, code: 'search', display: 'search' } as const;
export const BatchInteraction = { system: RestfulActionCodeSystem, code: 'batch', display: 'batch' } as const;
export const TransactionInteraction = {
  system: RestfulActionCodeSystem,
  code: 'transaction',
  display: 'transaction',
} as const;
export const OperationInteraction = {
  system: RestfulActionCodeSystem,
  code: 'operation',
  display: 'operation',
} as const;

/* eslint-disable @typescript-eslint/no-duplicate-type-constituents */
export type AuditEventType = typeof UserAuthenticationEvent | typeof RestfulOperationType;

export type AuditEventSubtype =
  | typeof LoginEvent
  | typeof LogoutEvent
  | typeof ReadInteraction
  | typeof VreadInteraction
  | typeof UpdateInteraction
  | typeof PatchInteraction
  | typeof DeleteInteraction
  | typeof HistoryInteraction
  | typeof CreateInteraction
  | typeof SearchInteraction
  | typeof TransactionInteraction
  | typeof BatchInteraction
  | typeof OperationInteraction;
/* eslint-enable @typescript-eslint/no-duplicate-type-constituents */

/**
 * AuditEvent action code.
 * See: https://www.hl7.org/fhir/valueset-audit-event-action.html
 */
export const AuditEventAction = {
  Create: 'C',
  Read: 'R',
  Update: 'U',
  Delete: 'D',
  Execute: 'E',
} as const;
export type AuditEventAction = (typeof AuditEventAction)[keyof typeof AuditEventAction];

const AuditEventActionLookup: Record<AuditEventSubtype['code'], AuditEventAction | undefined> = {
  create: 'C',
  read: 'R',
  vread: 'R',
  history: 'R',
  search: 'R',
  update: 'U',
  patch: 'U',
  delete: 'D',
  batch: undefined,
  transaction: undefined,
  operation: undefined,
  110122: undefined,
  110123: undefined,
};

// TODO: implement remaining handlers
