// Copyright 2026 zesignal contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Signal's side of the docked assistant Iraka (app/iraka.main.ts): makes
// room for it, tells it which conversation is open, and does the two things
// it may ask of this window — open a conversation, put a draft in the
// composer (never send it). It also sends what the person confirmed for the
// MCP server (app/mcp_server.main.ts), and saves or attaches files for it
// (McpFiles.preload.ts). Its style is injected here, not in
// manifest.css, to keep the fork out of Signal's stylesheets. Toggle: the
// ZeChat button in the conversation header, or Ctrl+Alt+Z.

// oxlint-disable signal-desktop/enforce-class-name-has-styles

import { ipcRenderer } from 'electron';

import { SafetyNumberChangeSource } from '../types/SafetyNumberChangeSource.std.ts';
import { getSelectedConversationId } from '../state/selectors/nav.std.ts';
import { blockSendUntilConversationsAreVerified } from '../util/blockSendUntilConversationsAreVerified.dom.ts';
import { drop } from '../util/drop.std.ts';
import { getRecipientsByConversation } from '../util/getRecipientsByConversation.dom.ts';
import { isConversationAccepted } from '../util/isConversationAccepted.preload.ts';
import { shouldShowInvalidMessageToast } from '../util/shouldShowInvalidMessageToast.preload.ts';
import { BY_AGENT } from './ZenieBus.preload.ts';
import type { AttachmentType } from '../types/Attachment.std.ts';
import { fileToAttachment, saveMessageAttachment } from './McpFiles.preload.ts';

/** Dispatched on `window` by the conversation header's ZeChat button. */
export const TOGGLE_EVENT = 'zesignal:toggle-zechat';

const STYLE = `
body.zechat-open #app-container { width: calc(100% - var(--zechat-width, 420px)); }
`;

function insertInComposer(text: string): boolean {
  const editor = document.querySelector<HTMLElement>(
    '.module-composition-input__quill .ql-editor'
  );
  if (!editor) {
    return false;
  }
  editor.focus();
  // Goes through Quill's own input handling, like typing.
  return document.execCommand('insertText', false, text);
}

// The composer's own checks (withPreSendChecks), then its send, without touching
// what the person is typing. A changed safety number shows Signal's own dialog.
async function sendText(
  conversationId: string,
  text: string,
  attachments: ReadonlyArray<AttachmentType> = []
): Promise<{ id: string; sentAt: number }> {
  const conversation = window.ConversationController.get(conversationId);
  if (!conversation) {
    throw new Error(`No conversation ${conversationId}`);
  }
  if (!isConversationAccepted(conversation.attributes)) {
    throw new Error('The message request of this conversation is not accepted');
  }
  const invalid = shouldShowInvalidMessageToast(conversation.attributes, text);
  if (invalid) {
    throw new Error(`Signal refuses this send: ${invalid.toastType}`);
  }
  const verified = await blockSendUntilConversationsAreVerified(
    getRecipientsByConversation([conversation.attributes]),
    SafetyNumberChangeSource.MessageSend
  );
  if (!verified) {
    throw new Error('The changed safety number was not accepted');
  }
  const sent = await conversation.enqueueMessageForSend(
    { body: text, attachments: [...attachments] },
    { dontClearDraft: true, sentBy: BY_AGENT }
  );
  if (!sent) {
    throw new Error('Signal cannot send to this conversation');
  }
  return { id: sent.id, sentAt: sent.sent_at };
}

export function mountZeChatHost(): void {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const toggle = () => drop(ipcRenderer.invoke('zechat:toggle'));
  window.addEventListener(TOGGLE_EVENT, toggle);
  document.addEventListener('keydown', event => {
    if (event.ctrlKey && event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      toggle();
    }
  });

  ipcRenderer.on(
    'zechat:layout',
    (_event, { open, width }: { open: boolean; width: number }) => {
      document.body.style.setProperty('--zechat-width', `${width}px`);
      document.body.classList.toggle('zechat-open', open);
      // Signal sizes some views on resize: tell them the room changed.
      window.dispatchEvent(new Event('resize'));
    }
  );
  ipcRenderer.on('zechat:open', (_event, conversationId: string) => {
    window.reduxActions.conversations.showConversation({ conversationId });
  });
  ipcRenderer.on(
    'zechat:insert',
    (_event, { id, text }: { id: number; text: string }) => {
      drop(
        ipcRenderer.invoke('zechat:insert-result', id, insertInComposer(text))
      );
    }
  );

  ipcRenderer.on(
    'zechat:send',
    async (
      _event,
      {
        id,
        conversationId,
        text,
      }: { id: number; conversationId: string; text: string }
    ) => {
      try {
        const sent = await sendText(conversationId, text);
        drop(ipcRenderer.invoke('zechat:send-result', id, { sent }));
      } catch (error) {
        drop(
          ipcRenderer.invoke('zechat:send-result', id, {
            error: error instanceof Error ? error.message : String(error),
          })
        );
      }
    }
  );

  // Same answer channel as zechat:send: main keeps one table of requests.
  const answer = (id: number, work: () => Promise<object>) => {
    drop(
      (async () => {
        try {
          await ipcRenderer.invoke('zechat:send-result', id, await work());
        } catch (error) {
          await ipcRenderer.invoke('zechat:send-result', id, {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })()
    );
  };
  ipcRenderer.on(
    'zechat:send-file',
    (
      _event,
      {
        id,
        conversationId,
        path,
        name,
        contentType,
        caption,
      }: {
        id: number;
        conversationId: string;
        path: string;
        name: string;
        contentType: string;
        caption: string;
      }
    ) =>
      answer(id, async () => {
        const attachment = await fileToAttachment({ path, name, contentType });
        return { sent: await sendText(conversationId, caption, [attachment]) };
      })
  );
  ipcRenderer.on(
    'zechat:save-attachment',
    (
      _event,
      {
        id,
        messageId,
        index,
        baseDir,
      }: { id: number; messageId: string; index: number; baseDir: string }
    ) =>
      answer(id, async () => ({
        saved: await saveMessageAttachment({ messageId, index, baseDir }),
      }))
  );

  // Keeps the main process told which conversation is open.
  let last: string | undefined;
  const report = () => {
    const id = getSelectedConversationId(window.reduxStore.getState());
    if (id !== last) {
      last = id;
      drop(ipcRenderer.invoke('zechat:view', id ?? null));
    }
  };
  report();
  window.reduxStore.subscribe(report);
}
