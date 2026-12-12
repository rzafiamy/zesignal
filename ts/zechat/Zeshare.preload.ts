// Copyright 2026 zesignal contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The window's side of app/zeshare.node.ts. A package another Ze app shared
// (ZeFinder, ZeMel…) opens Signal's own "Forward" dialog with its files
// attached and its text as the message: the person picks who gets it, may add
// words, and sends, or closes the dialog and nothing is sent. The files are
// copied into Signal's attachments first, as a file dropped on the composer is:
// Zeshare's outbox is emptied after a day.
//
// A ze://zesignal/<conversationId> link opens that conversation.

import { readFile } from 'node:fs/promises';
import { v7 as generateUuid } from 'uuid';

import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';
import type { AttachmentType } from '../types/Attachment.std.ts';
import { ForwardMessagesModalType } from '../components/ForwardMessagesModal.dom.tsx';
import { getPropsForAttachment } from '../state/selectors/message.preload.ts';
import { processAttachment } from '../util/processAttachment.preload.ts';
import { promoteDraftAttachment } from '../util/promoteDraftAttachment.preload.ts';
import { deleteDraftAttachment } from '../util/deleteDraftAttachment.preload.ts';
import { ToastType } from '../types/Toast.dom.tsx';

const log = createLogger('zeshare');

export type SharePackage = {
  from: string;
  title: string;
  files: ReadonlyArray<{ path: string; name: string; type: string }>;
  text: string;
};

/** Signal's state, once the window has loaded it (a minute at most). */
async function ready(): Promise<boolean> {
  for (let i = 0; i < 600; i += 1) {
    if (window.reduxActions?.globalModals && window.ConversationController) {
      return true;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return false;
}

function failed(why: string): void {
  log.warn(`refused: ${why}`);
  window.reduxActions?.toast?.showToast({
    toastType: ToastType.Error,
  });
}

async function attach(
  file: SharePackage['files'][number]
): Promise<AttachmentType | undefined> {
  const bytes = await readFile(file.path);
  const draft = await processAttachment(
    new File([bytes], file.name, { type: file.type }),
    {
      generateScreenshot: true,
      flags: null,
      clientUuid: generateUuid(),
    }
  );
  if (!draft) {
    return undefined; // too large to send: processAttachment said so
  }
  const kept = await promoteDraftAttachment(draft);
  await deleteDraftAttachment(draft);
  return kept;
}

export async function receiveShare(pkg: SharePackage): Promise<void> {
  if (!(await ready())) {
    return failed('Signal was not ready');
  }
  window.IPC.showWindow();
  try {
    const attachments: Array<AttachmentType> = [];
    for (const f of pkg.files) {
      // eslint-disable-next-line no-await-in-loop
      const a = await attach(f);
      if (a) {
        attachments.push(a);
      }
    }
    if (!attachments.length && !pkg.text.trim()) {
      return failed('nothing to send');
    }
    log.info(`from ${pkg.from || '?'}: ${attachments.length} attachment(s)`);
    window.reduxActions.globalModals.toggleForwardMessagesModal({
      type: ForwardMessagesModalType.ForwardAttachment,
      draft: {
        originalMessageId: null,
        hasContact: false,
        isSticker: false,
        attachments: attachments.map(a =>
          getPropsForAttachment(
            a,
            'attachment',
            { type: 'outgoing' },
            { hasMediaBackups: false }
          )
        ),
        messageBody: pkg.text || undefined,
        previews: [],
      },
    });
  } catch (e) {
    failed(Errors.toLogFormat(e));
  }
}

export async function receiveShareError(why: string): Promise<void> {
  if (await ready()) {
    failed(why);
  }
}

export async function openConversation(conversationId: string): Promise<void> {
  if (!(await ready())) {
    return;
  }
  window.IPC.showWindow();
  if (!window.ConversationController.get(conversationId)) {
    log.warn('ze-open: no such conversation');
    return;
  }
  window.reduxActions.conversations.showConversation({ conversationId });
}
