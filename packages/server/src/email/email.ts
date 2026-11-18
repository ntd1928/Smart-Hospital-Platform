// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import type { WithId } from '@medplum/core';
import { EMPTY, normalizeErrorString } from '@medplum/core';
import type { Binary, Project } from '@medplum/fhirtypes';
import { createTransport } from 'nodemailer';
import type Mail from 'nodemailer/lib/mailer';
import { getConfig } from '../config/loader';
import type { MedplumSmtpConfig } from '../config/types';
import type { Repository } from '../fhir/repo';
import { globalLogger } from '../logger';
import { getBinaryStorage } from '../storage/loader';
import { applyFromDisplayName, getFromAddress, getProjectAppName, getProjectSmtpConfig } from './utils';

/**
 * Sends via configured SMTP; skips delivery when SMTP is not configured.
 * @param repo - The user repository.
 * @param options - The MailComposer options.
 * @param project - Optional project for project-level SMTP configuration.
 */
export async function sendEmail(repo: Repository, options: Mail.Options, project?: WithId<Project>): Promise<void> {
  const config = getConfig();
  const projectSmtp = project ? getProjectSmtpConfig(project) : undefined;
  const fromAddress = getFromAddress(options, projectSmtp);

  // The envelope sender stays a bare address; only the visible From header
  // carries the project's app name.
  options.from = applyFromDisplayName(fromAddress, projectSmtp ? getProjectAppName(project) : undefined);
  options.sender = fromAddress;

  // Process attachments
  // For any FHIR Binary attachments, rewrite to a stream
  await processAttachments(repo, options.attachments);

  // Disable file access
  // "if set to true then fails with an error when a node tries to load content from a file"
  options.disableFileAccess = true;

  globalLogger.info('Sending email', { to: options.to, subject: options.subject, projectId: project?.id });

  if (projectSmtp) {
    await sendEmailViaSmtp(projectSmtp, options, project?.id);
  } else if (config.smtp) {
    await sendEmailViaSmtp(config.smtp, options);
  } else {
    globalLogger.warn('Email not configured — skipping send', { to: options.to, subject: options.subject });
  }
}

// old implementation, keep for reference
// import { EMPTY, normalizeErrorString } from '@medplum/core';
// import type { Binary, Project } from '@medplum/fhirtypes';
// import { createTransport } from 'nodemailer';
// import type Mail from 'nodemailer/lib/mailer';
// import { getConfig } from '../config/loader';
// import type { MedplumSmtpConfig } from '../config/types';
// import type { Repository } from '../fhir/repo';
// import { globalLogger } from '../logger';
// import { getBinaryStorage } from '../storage/loader';
// import { applyFromDisplayName, getFromAddress, getProjectAppName, getProjectSmtpConfig } from './utils';
// 
// /**
//  * Sends via configured SMTP; skips delivery when SMTP is not configured.
//  * @param repo - The user repository.
//  * @param options - The MailComposer options.
//  * @param project - Optional project for project-level SMTP configuration.
//  */
// export async function sendEmail(repo: Repository, options: Mail.Options, project?: WithId<Project>): Promise<void> {
//   const config = getConfig();
//   const projectSmtp = project ? getProjectSmtpConfig(project) : undefined;
//   const fromAddress = getFromAddress(options, projectSmtp);
// 
//   // The envelope sender stays a bare address; only the visible From header
//   // carries the project's app name.
//   options.from = applyFromDisplayName(fromAddress, projectSmtp ? getProjectAppName(project) : undefined);
//   options.sender = fromAddress;
// 
//   // Process attachments
//   // For any FHIR Binary attachments, rewrite to a stream
//   await processAttachments(repo, options.attachments);
// 
//   // Disable file access
//   // "if set to true then fails with an error when a node tries to load content from a file"
//   options.disableFileAccess = true;
// 
//   globalLogger.info('Sending email', { to: options.to, subject: options.subject, projectId: project?.id });
// 
//   if (projectSmtp) {
//     await sendEmailViaSmtp(projectSmtp, options, project?.id);
//   } else if (config.smtp) {
//     await sendEmailViaSmtp(config.smtp, options);
//   } else {
//     globalLogger.warn('Email not configured — skipping send', { to: options.to, subject: options.subject });
//   }
// }

/**
 * Validates an array of nodemailer attachments.
 * @param repo - The user repository.
 * @param attachments - Optional array of nodemailer attachments.
 */
async function processAttachments(repo: Repository, attachments: Mail.Attachment[] | undefined): Promise<void> {
  for (const attachment of attachments ?? EMPTY) {
    await processAttachment(repo, attachment);
  }
}

// TODO: validate input
// old implementation, keep for reference
// // SPDX-License-Identifier: Apache-2.0
// import type { WithId } from '@medplum/core';
// import { EMPTY, normalizeErrorString } from '@medplum/core';
// import type { Binary, Project } from '@medplum/fhirtypes';
// import { createTransport } from 'nodemailer';
// import type Mail from 'nodemailer/lib/mailer';
// import { getConfig } from '../config/loader';
// import type { MedplumSmtpConfig } from '../config/types';
// import type { Repository } from '../fhir/repo';
// import { globalLogger } from '../logger';
// import { getBinaryStorage } from '../storage/loader';
// import { applyFromDisplayName, getFromAddress, getProjectAppName, getProjectSmtpConfig } from './utils';
// 
// /**
//  * Sends via configured SMTP; skips delivery when SMTP is not configured.
//  * @param repo - The user repository.
//  * @param options - The MailComposer options.
//  * @param project - Optional project for project-level SMTP configuration.
//  */
// export async function sendEmail(repo: Repository, options: Mail.Options, project?: WithId<Project>): Promise<void> {
//   const config = getConfig();
//   const projectSmtp = project ? getProjectSmtpConfig(project) : undefined;
//   const fromAddress = getFromAddress(options, projectSmtp);
// 
//   // The envelope sender stays a bare address; only the visible From header
//   // carries the project's app name.
//   options.from = applyFromDisplayName(fromAddress, projectSmtp ? getProjectAppName(project) : undefined);
//   options.sender = fromAddress;
// 
//   // Process attachments
//   // For any FHIR Binary attachments, rewrite to a stream
//   await processAttachments(repo, options.attachments);
// 
//   // Disable file access
//   // "if set to true then fails with an error when a node tries to load content from a file"
//   options.disableFileAccess = true;
// 
//   globalLogger.info('Sending email', { to: options.to, subject: options.subject, projectId: project?.id });
// 
//   if (projectSmtp) {
//     await sendEmailViaSmtp(projectSmtp, options, project?.id);
//   } else if (config.smtp) {
//     await sendEmailViaSmtp(config.smtp, options);
//   } else {
//     globalLogger.warn('Email not configured — skipping send', { to: options.to, subject: options.subject });
//   }
// }
// 
// /**
//  * Validates an array of nodemailer attachments.
//  * @param repo - The user repository.
//  * @param attachments - Optional array of nodemailer attachments.
//  */
// async function processAttachments(repo: Repository, attachments: Mail.Attachment[] | undefined): Promise<void> {
//   for (const attachment of attachments ?? EMPTY) {
//     await processAttachment(repo, attachment);
//   }
// }

/**
 * Validates a nodemailer attachment.
 * @param repo - The user repository.
 * @param attachment - The nodemailer attachment.
 */
async function processAttachment(repo: Repository, attachment: Mail.Attachment): Promise<void> {
  // MailComposer/nodemailer has many different ways to specify attachments.
  // See: https://nodemailer.com/message/attachments/
  // We only support HTTPS URLs and embedded content.
  // The most risky case is when the attachment is a file path,
  // because nodemailer will attempt to read the file from disk.
  const path = attachment.path;
  if (!path || typeof path !== 'string') {
    // No path is specified, so this is probably embedded content.
    return;
  }

  if (path.startsWith('Binary/')) {
    // This is a reference to a binary resource.
    // Validate that the user can read it
    const binary = await repo.readReference<Binary>({ reference: path });

    // Then get the Readable stream from the storage service.
    attachment.content = await getBinaryStorage().readBinary(binary);

    // And then delete the original path
    delete attachment.path;
  }
}

// TODO: implement remaining handlers
