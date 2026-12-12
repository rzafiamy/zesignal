// Copyright 2026 zesignal contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Tells Zenie's session bus (zenie docs/bus.md) what happened in Signal, so
// ZeChat's event tasks and scripts can react without polling. The catalogue is
// in zenie docs/events.md. Fire and forget: no bus is not an error and nothing
// in Signal waits on it. Payloads carry what finds and filters a message, never
// its text: any local subscriber reads everything.

import { connect } from 'node:net';
import { join } from 'node:path';
import { ipcMain } from 'electron';

const APP = 'zesignal';
const TIMEOUT_MS = 2000;
const NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/;

/** `$ZENIE_BUS` (empty: off), else `$XDG_RUNTIME_DIR/zenie/bus.sock`. */
export function busSocket(
  env: Partial<Record<string, string>> = process.env
): string | undefined {
  if (env.ZENIE_BUS !== undefined) {
    return env.ZENIE_BUS || undefined;
  }
  return env.XDG_RUNTIME_DIR
    ? join(env.XDG_RUNTIME_DIR, 'zenie', 'bus.sock')
    : undefined;
}

/** Publishes `zesignal.<name>`; a bus that is absent or stuck is ignored. */
export function publish(
  name: string,
  payload: unknown,
  path = busSocket()
): void {
  if (!path || !NAME.test(name)) {
    return;
  }
  const socket = connect(path);
  socket.setTimeout(TIMEOUT_MS, () => socket.destroy());
  socket.on('error', () => socket.destroy());
  socket.end(
    `${JSON.stringify({ op: 'hello', app: APP })}\n${JSON.stringify({
      op: 'publish',
      topic: `${APP}.${name}`,
      payload,
    })}\n`
  );
}

/** From Signal's window (ts/zechat/ZenieBus.preload.ts). */
export function startZenieBus(): void {
  ipcMain.on('zesignal:bus', (_event, name: unknown, payload: unknown) => {
    if (typeof name === 'string') {
      publish(name, payload);
    }
  });
}
