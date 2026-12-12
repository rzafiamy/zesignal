// Copyright 2026 zesignal contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The window's side of the MCP server's attachment tools
// (app/mcp_server.main.ts): saves a received attachment to a folder, fetching
// it from Signal's servers first if it is not downloaded yet, and turns a file
// into an attachment to send. The main process has already checked the path
// and asked the person to confirm a send; this only does Signal's part.

import { readFile } from 'node:fs/promises';
import { v7 as generateUuid } from 'uuid';

import type { AttachmentType } from '../types/Attachment.std.ts';
import { AttachmentDownloadUrgency } from '../types/AttachmentDownload.std.ts';
import * as Attachment from '../util/Attachment.std.ts';
import { getMessageById } from '../messages/getMessageById.preload.ts';
import { isFileDangerous } from '../util/isFileDangerous.std.ts';
import { queueAttachmentDownloads } from '../util/queueAttachmentDownloads.preload.ts';
import {
  getUnusedFilename,
  readAttachmentData,
  saveAttachmentToDisk,
} from '../util/migrations.preload.ts';
import { processAttachment } from '../util/processAttachment.preload.ts';
import { promoteDraftAttachment } from '../util/promoteDraftAttachment.preload.ts';
import { deleteDraftAttachment } from '../util/deleteDraftAttachment.preload.ts';
import { drop } from '../util/drop.std.ts';

const DOWNLOAD_WAIT_MS = 150_000;

export type SavedAttachment = {
  path: string;
  fileName: string | null;
  contentType: string;
  size: number;
};

async function attachmentOf(
  messageId: string,
  index: number
): Promise<AttachmentType> {
  const message = await getMessageById(messageId);
  if (!message) {
    throw new Error(`No message ${messageId}`);
  }
  const attachment = message.get('attachments')?.[index];
  if (!attachment) {
    throw new Error(`Message ${messageId} has no attachment ${index}`);
  }
  return attachment;
}

/** The attachment, downloaded: asks Signal for it and waits if needed. */
async function downloaded(
  messageId: string,
  index: number
): Promise<AttachmentType> {
  let attachment = await attachmentOf(messageId, index);
  if (Attachment.isDownloaded(attachment)) {
    return attachment;
  }
  const message = await getMessageById(messageId);
  if (message && !Attachment.isDownloading(attachment)) {
    // What a click on the attachment's download button does.
    const changed = await queueAttachmentDownloads(message, {
      urgency: AttachmentDownloadUrgency.IMMEDIATE,
      isManualDownload: true,
    });
    if (changed) {
      drop(window.MessageCache.saveMessage(message.attributes));
    }
  }
  const until = Date.now() + DOWNLOAD_WAIT_MS;
  while (Date.now() < until) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => setTimeout(resolve, 1000));
    // eslint-disable-next-line no-await-in-loop
    attachment = await attachmentOf(messageId, index);
    if (Attachment.isDownloaded(attachment)) {
      return attachment;
    }
    if (Attachment.hasFailed(attachment) && !attachment.pending) {
      throw new Error(
        'Signal could not download this attachment (expired or unavailable)'
      );
    }
  }
  throw new Error(
    'The attachment is still downloading; try again in a moment'
  );
}

export async function saveMessageAttachment({
  messageId,
  index,
  baseDir,
}: {
  messageId: string;
  index: number;
  baseDir: string;
}): Promise<SavedAttachment> {
  const attachment = await downloaded(messageId, index);
  const message = await getMessageById(messageId);
  const name =
    attachment.fileName ||
    Attachment.getSuggestedFilename({ attachment, index: index + 1 });
  // Signal's own Save refuses these too.
  if (isFileDangerous(name)) {
    throw new Error(`Signal does not save this file type: ${name}`);
  }
  const path = await Attachment.save({
    attachment,
    index: index + 1,
    getUnusedFilename,
    readAttachmentData,
    saveAttachmentToDisk,
    timestamp: message?.get('sent_at'),
    baseDir,
  });
  if (!path) {
    throw new Error('The attachment was not saved');
  }
  return {
    path,
    fileName: attachment.fileName ?? null,
    contentType: attachment.contentType,
    size: attachment.size,
  };
}

/** A file on disk as an attachment kept by Signal, as Zeshare does it. */
export async function fileToAttachment({
  path,
  name,
  contentType,
}: {
  path: string;
  name: string;
  contentType: string;
}): Promise<AttachmentType> {
  const bytes = await readFile(path);
  const draft = await processAttachment(
    new File([bytes], name, { type: contentType }),
    { generateScreenshot: true, flags: null, clientUuid: generateUuid() }
  );
  if (!draft) {
    throw new Error('Signal refuses this file (too large to send?)');
  }
  const kept = await promoteDraftAttachment(draft);
  await deleteDraftAttachment(draft);
  if (!kept) {
    throw new Error('Signal could not keep this file as an attachment');
  }
  return kept;
}
