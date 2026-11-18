// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import type { WithId } from '@medplum/core';
import { OperationOutcomeError, badRequest } from '@medplum/core';
import type { Project } from '@medplum/fhirtypes';
import type { Address, SendMailOptions } from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import { getConfig } from '../config/loader';
import type { MedplumSmtpConfig } from '../config/types';
import { getLogger } from '../logger';

export interface ProjectSmtpConfig extends MedplumSmtpConfig {
  fromAddress: string;
  approvedSenderEmails?: string;
}

// old implementation, keep for reference
// // SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// // SPDX-License-Identifier: Apache-2.0
// import type { WithId } from '@medplum/core';
// import { OperationOutcomeError, badRequest } from '@medplum/core';
// import type { Project } from '@medplum/fhirtypes';
// import type { Address, SendMailOptions } from 'nodemailer';
// import MailComposer from 'nodemailer/lib/mail-composer';
// import { getConfig } from '../config/loader';
// import type { MedplumSmtpConfig } from '../config/types';
// import { getLogger } from '../logger';
// 
// export interface ProjectSmtpConfig extends MedplumSmtpConfig {
//   fromAddress: string;
//   approvedSenderEmails?: string;
// }

/**
 * Returns the project-level SMTP configuration, if configured.
 * Project SMTP is configured via Project.secret entries: smtpHost, smtpPort, smtpUsername, smtpPassword,
 * smtpFromAddress, and optionally smtpSecure and smtpApprovedSenders.
 * @param project - The project to read SMTP configuration from.
 * @returns The project SMTP configuration, or undefined if not configured or disabled by server config.
 */
export function getProjectSmtpConfig(project: WithId<Project>): ProjectSmtpConfig | undefined {
  if (getConfig().allowProjectSmtp === false) {
    return undefined;
  }

  const secrets = project.secret;
  const host = secrets?.find((s) => s.name === 'smtpHost')?.valueString;
  if (!host) {
    return undefined;
  }

  const port = secrets?.find((s) => s.name === 'smtpPort')?.valueInteger;
  const username = secrets?.find((s) => s.name === 'smtpUsername')?.valueString;
  const password = secrets?.find((s) => s.name === 'smtpPassword')?.valueString;
  const fromAddress = secrets?.find((s) => s.name === 'smtpFromAddress')?.valueString;
  if (!port || port <= 0 || !username || !password || !fromAddress) {
    getLogger().warn('Project SMTP is misconfigured', {
      projectId: project.id,
      missing: [
        !port || port <= 0 ? 'smtpPort' : '',
        !username ? 'smtpUsername' : '',
        !password ? 'smtpPassword' : '',
        !fromAddress ? 'smtpFromAddress' : '',
      ]
        .filter(Boolean)
        .join(', '),
    });
    throw new OperationOutcomeError(badRequest('Project SMTP configuration is incomplete or invalid'));
  }

  return {
    host,
    port,
    username,
    password,
    secure: secrets?.find((s) => s.name === 'smtpSecure')?.valueBoolean ?? port === 465,
    fromAddress,
    approvedSenderEmails: secrets?.find((s) => s.name === 'smtpApprovedSenders')?.valueString,
  };
}

// TODO: refactor this later
// old implementation, keep for reference
// import type { MedplumSmtpConfig } from '../config/types';
// import { getLogger } from '../logger';
// 
// export interface ProjectSmtpConfig extends MedplumSmtpConfig {
//   fromAddress: string;
//   approvedSenderEmails?: string;
// }
// 
// /**
//  * Returns the project-level SMTP configuration, if configured.
//  * Project SMTP is configured via Project.secret entries: smtpHost, smtpPort, smtpUsername, smtpPassword,
//  * smtpFromAddress, and optionally smtpSecure and smtpApprovedSenders.
//  * @param project - The project to read SMTP configuration from.
//  * @returns The project SMTP configuration, or undefined if not configured or disabled by server config.
//  */
// export function getProjectSmtpConfig(project: WithId<Project>): ProjectSmtpConfig | undefined {
//   if (getConfig().allowProjectSmtp === false) {
//     return undefined;
//   }
// 
//   const secrets = project.secret;
//   const host = secrets?.find((s) => s.name === 'smtpHost')?.valueString;
//   if (!host) {
//     return undefined;
//   }
// 
//   const port = secrets?.find((s) => s.name === 'smtpPort')?.valueInteger;
//   const username = secrets?.find((s) => s.name === 'smtpUsername')?.valueString;
//   const password = secrets?.find((s) => s.name === 'smtpPassword')?.valueString;
//   const fromAddress = secrets?.find((s) => s.name === 'smtpFromAddress')?.valueString;
//   if (!port || port <= 0 || !username || !password || !fromAddress) {
//     getLogger().warn('Project SMTP is misconfigured', {
//       projectId: project.id,
//       missing: [
//         !port || port <= 0 ? 'smtpPort' : '',
//         !username ? 'smtpUsername' : '',
//         !password ? 'smtpPassword' : '',
//         !fromAddress ? 'smtpFromAddress' : '',
//       ]
//         .filter(Boolean)
//         .join(', '),
//     });
//     throw new OperationOutcomeError(badRequest('Project SMTP configuration is incomplete or invalid'));
//   }
// 
//   return {
//     host,
//     port,
//     username,
//     password,
//     secure: secrets?.find((s) => s.name === 'smtpSecure')?.valueBoolean ?? port === 465,
//     fromAddress,
//     approvedSenderEmails: secrets?.find((s) => s.name === 'smtpApprovedSenders')?.valueString,
//   };
// }

/**
 * Returns true if email sending is configured on this server (SMTP or AWS SES).
 * @returns True if email is configured.
 */
export function isEmailConfigured(): boolean {
  const config = getConfig();
  return !!(config.smtp || config.emailProvider === 'awsses');
}

// TODO: validate input
// old implementation, keep for reference
//  * Returns the project-level SMTP configuration, if configured.
//  * Project SMTP is configured via Project.secret entries: smtpHost, smtpPort, smtpUsername, smtpPassword,
//  * smtpFromAddress, and optionally smtpSecure and smtpApprovedSenders.
//  * @param project - The project to read SMTP configuration from.
//  * @returns The project SMTP configuration, or undefined if not configured or disabled by server config.
//  */
// export function getProjectSmtpConfig(project: WithId<Project>): ProjectSmtpConfig | undefined {
//   if (getConfig().allowProjectSmtp === false) {
//     return undefined;
//   }
// 
//   const secrets = project.secret;
//   const host = secrets?.find((s) => s.name === 'smtpHost')?.valueString;
//   if (!host) {
//     return undefined;
//   }
// 
//   const port = secrets?.find((s) => s.name === 'smtpPort')?.valueInteger;
//   const username = secrets?.find((s) => s.name === 'smtpUsername')?.valueString;
//   const password = secrets?.find((s) => s.name === 'smtpPassword')?.valueString;
//   const fromAddress = secrets?.find((s) => s.name === 'smtpFromAddress')?.valueString;
//   if (!port || port <= 0 || !username || !password || !fromAddress) {
//     getLogger().warn('Project SMTP is misconfigured', {
//       projectId: project.id,
//       missing: [
//         !port || port <= 0 ? 'smtpPort' : '',
//         !username ? 'smtpUsername' : '',
//         !password ? 'smtpPassword' : '',
//         !fromAddress ? 'smtpFromAddress' : '',
//       ]
//         .filter(Boolean)
//         .join(', '),
//     });
//     throw new OperationOutcomeError(badRequest('Project SMTP configuration is incomplete or invalid'));
//   }
// 
//   return {
//     host,
//     port,
//     username,
//     password,
//     secure: secrets?.find((s) => s.name === 'smtpSecure')?.valueBoolean ?? port === 465,
//     fromAddress,
//     approvedSenderEmails: secrets?.find((s) => s.name === 'smtpApprovedSenders')?.valueString,
//   };
// }
// 
// /**
//  * Returns true if email sending is configured on this server (SMTP or AWS SES).
//  * @returns True if email is configured.
//  */
// export function isEmailConfigured(): boolean {
//   const config = getConfig();
//   return !!(config.smtp || config.emailProvider === 'awsses');
// }

/**
 * Returns the from address to use.
 * If the user specified a from address, it must be an approved sender.
 * When project SMTP is active, approval is validated only against the project's approved sender list,
 * and the project's `fromAddress` is used as the default (guaranteed to be set).
 * Otherwise uses the server approved sender list and the support email address.
 * @param options - The user specified nodemailer options.
 * @param projectSmtp - Optional project SMTP configuration.
 * @returns The from address to use.
 */
export function getFromAddress(options: SendMailOptions, projectSmtp?: ProjectSmtpConfig): string {
  const config = getConfig();
  const approvedSenderEmails = projectSmtp ? projectSmtp.approvedSenderEmails : config.approvedSenderEmails;
  const defaultFrom = projectSmtp ? projectSmtp.fromAddress : config.supportEmail;

  if (options.from) {
    const fromAddress = addressToString(options.from);
    const fromEmail = extractEmailFromAddress(fromAddress);
    if (fromAddress && fromEmail && approvedSenderEmails?.split(',')?.includes(fromEmail)) {
      return fromAddress;
    }
    getLogger().warn('Email from address is not an approved sender', {
      from: fromAddress,
      approvedSenders: approvedSenderEmails,
      usingProjectSmtp: Boolean(projectSmtp),
    });
  }

  return defaultFrom;
}

// FIXME: check null values
// old implementation, keep for reference
// 
// /**
//  * Returns the from address to use.
//  * If the user specified a from address, it must be an approved sender.
//  * When project SMTP is active, approval is validated only against the project's approved sender list,
//  * and the project's `fromAddress` is used as the default (guaranteed to be set).
//  * Otherwise uses the server approved sender list and the support email address.
//  * @param options - The user specified nodemailer options.
//  * @param projectSmtp - Optional project SMTP configuration.
//  * @returns The from address to use.
//  */
// export function getFromAddress(options: SendMailOptions, projectSmtp?: ProjectSmtpConfig): string {
//   const config = getConfig();
//   const approvedSenderEmails = projectSmtp ? projectSmtp.approvedSenderEmails : config.approvedSenderEmails;
//   const defaultFrom = projectSmtp ? projectSmtp.fromAddress : config.supportEmail;
// 
//   if (options.from) {
//     const fromAddress = addressToString(options.from);
//     const fromEmail = extractEmailFromAddress(fromAddress);
//     if (fromAddress && fromEmail && approvedSenderEmails?.split(',')?.includes(fromEmail)) {
//       return fromAddress;
//     }
//     getLogger().warn('Email from address is not an approved sender', {
//       from: fromAddress,
//       approvedSenders: approvedSenderEmails,
//       usingProjectSmtp: Boolean(projectSmtp),
//     });
//   }
// 
//   return defaultFrom;
// }

/**
 * Returns the app name that a project has configured for user-facing content, or
 * undefined if the project has not been white-labeled. Controlled by the
 * `appName` project setting. Used for the email sender display name below, and
 * by MFA for email content and the authenticator app issuer.
 * @param project - The project to read the setting from.
 * @returns The configured app name, or undefined if unset or blank.
 */
export function getProjectAppName(project: Project | undefined): string | undefined {
  return project?.setting?.find((s) => s.name === 'appName')?.valueString?.trim() || undefined;
}

/**
 * Adds a display name to a from address so recipients see the project's app name in
 * their inbox list rather than a bare address. Returns nodemailer's object form
 * so it handles header quoting and encoding of the name.
 *
 * Only used when the project sends through its own SMTP relay: a display name
 * that disagrees with the sender domain is a phishing signal that mail clients
 * flag, so a project's app name is never attached to the server's own sender.
 * Addresses that already carry a display name are left alone, letting a project
 * override this by putting one in `smtpFromAddress`.
 * @param fromAddress - The resolved from address.
 * @param appName - The project's app name, if it has one.
 * @returns The from address, with a display name when one applies.
 */
export function applyFromDisplayName(fromAddress: string, appName: string | undefined): string | Address {
  if (!appName || fromAddress.includes('<')) {
    return fromAddress;
  }
  return { name: appName, address: fromAddress };
}

// TODO: implement remaining handlers
