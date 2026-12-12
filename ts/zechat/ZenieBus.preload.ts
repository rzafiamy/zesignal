// Copyright 2026 zesignal contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Signal's side of app/zenie_bus.main.ts: what to tell the session bus about a
// message. Never its text (zenie docs/events.md).

import { ipcRenderer } from 'electron';

import type { ConversationModel } from '../models/conversations.preload.ts';
import type { ReactionAttributesType } from '../messageModifiers/Reactions.preload.ts';
import type { MessageAttributesType } from '../model-types.std.ts';
import { getAuthor } from '../messages/sources.preload.ts';

/**
 * `by` of what send_message sent. The MCP server does not know its caller, and
 * ZeChat's tasks only skip the agents they know (AGENT_ACTORS in its tasks.rs):
 * anything else would let a task fire on its own send, and loop.
 */
export const BY_AGENT = 'zechat';

function publish(name: string, payload: unknown): void {
  ipcRenderer.send('zesignal:bus', name, payload);
}

function aboutConversation(conversation: ConversationModel) {
  return {
    conversationId: conversation.id,
    title: conversation.getTitle(),
    conversationType: conversation.get('type'),
    muted: conversation.isMuted(),
  };
}

function attachmentCount(message: Readonly<MessageAttributesType>): number {
  return message.attachments?.length ?? 0;
}

export function publishMessageReceived(
  message: Readonly<MessageAttributesType>,
  conversation: ConversationModel
): void {
  publish('message.received', {
    id: message.id,
    ...aboutConversation(conversation),
    from: getAuthor(message)?.getTitle() ?? null,
    attachments: attachmentCount(message),
    mentionsMe: Boolean(message.mentionsMe),
  });
}

/** Sent from here or from a linked device; `sent` means queued, not delivered. */
export function publishMessageSent(
  message: Readonly<MessageAttributesType>,
  conversation: ConversationModel,
  by = 'user'
): void {
  publish('message.sent', {
    id: message.id,
    ...aboutConversation(conversation),
    attachments: attachmentCount(message),
    by,
  });
}

export function publishReactionReceived(
  message: Readonly<MessageAttributesType>,
  conversation: ConversationModel,
  reaction: Readonly<ReactionAttributesType>
): void {
  publish('reaction.received', {
    id: message.id,
    ...aboutConversation(conversation),
    from:
      window.ConversationController.get(reaction.fromId)?.getTitle() ?? null,
    emoji: reaction.emoji,
  });
}
