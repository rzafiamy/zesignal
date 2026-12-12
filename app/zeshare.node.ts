// Copyright 2026 zesignal contributors
// SPDX-License-Identifier: AGPL-3.0-only

// The Ze Family's share sheet (Zeshare, zeaudit docs/share.md) and ze:// links,
// on Signal's side. The launcher (utility/launcher.sh) answers `sharing` and
// `events` itself and turns `receive --package P --accept send --gui` into
// `--zeshare-package=P`, `open <id>` into `--ze-open=<id>`: arguments that reach
// this process at start or, Signal already running, through 'second-instance'.
//
// A package is read only from Zeshare's outbox, and only its files that are in
// that outbox. Nothing is sent from here: the window opens Signal's own
// "Forward" dialog with the files attached (ts/zechat/Zeshare.preload.ts), and
// the person chooses who gets them, or closes it.

import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, sep } from 'node:path';

export const PACKAGE_ARG = '--zeshare-package=';
export const OPEN_ARG = '--ze-open=';
const MAX_FILES = 32;
const ID = /^[A-Za-z0-9._-]{1,128}$/;

export type ShareFile = { path: string; name: string; type: string };
export type SharePackage = {
  from: string;
  title: string;
  files: Array<ShareFile>;
  text: string;
};

/** `$ZESHARE_ROOT/tmp/outbox`, else `~/.zeshare/tmp/outbox`. */
export function outbox(
  env: Partial<Record<string, string>> = process.env
): string {
  return join(env.ZESHARE_ROOT || join(homedir(), '.zeshare'), 'tmp', 'outbox');
}

function inside(path: string, root: string): string | undefined {
  try {
    const real = realpathSync(path);
    const top = realpathSync(root);
    return real.startsWith(top + sep) ? real : undefined;
  } catch {
    return undefined;
  }
}

const TEXT = new Set(['text/plain', 'text/uri-list', 'text/markdown']);

/**
 * The package at `path`, as Signal takes it: its files (each a regular file of
 * the outbox), and a text only when the sender's first form is a text (a link,
 * a note): the other texts of a file package are the same file said again.
 */
export function readPackage(path: string, box = outbox()): SharePackage {
  const real = inside(path, box);
  if (!real) {
    throw new Error("the package is not in Zeshare's outbox");
  }
  const v = JSON.parse(readFileSync(real, 'utf8'));
  if (v?.share !== 1 || !Array.isArray(v.items)) {
    throw new Error('not a Zeshare package');
  }
  const files: Array<ShareFile> = [];
  for (const it of v.items) {
    if (typeof it?.path !== 'string' || files.length >= MAX_FILES) {
      continue;
    }
    const p = inside(it.path, box);
    if (!p || !statSync(p).isFile()) {
      continue;
    }
    const name =
      typeof it.name === 'string' && it.name.trim()
        ? basename(it.name)
        : basename(p);
    files.push({
      path: p,
      name,
      type: typeof it.type === 'string' ? it.type : 'application/octet-stream',
    });
  }
  const first = v.items[0];
  const firstIsText = typeof first?.text === 'string' && TEXT.has(first.type);
  const text =
    firstIsText || !files.length
      ? String(
          v.items.find(
            (it: { type?: string; text?: unknown }) =>
              typeof it?.text === 'string' && TEXT.has(it.type ?? '')
          )?.text ?? ''
        )
      : '';
  if (!files.length && !text.trim()) {
    throw new Error(
      'nothing in the package Signal can send (a file or a text)'
    );
  }
  return {
    from: typeof v.from === 'string' ? v.from : '',
    title: typeof v.title === 'string' ? v.title : '',
    files,
    text: text.slice(0, 64 * 1024),
  };
}

type Window =
  | {
      webContents: { send: (channel: string, ...args: Array<unknown>) => void };
    }
  | undefined;

/**
 * What the arguments ask of the window: a package to show in the Forward
 * dialog, or a conversation to open. Errors go to the window as a toast and to
 * the log; never a crash.
 */
export function handleZeArgs(
  argv: ReadonlyArray<string>,
  getWindow: () => Window,
  log: { info: (msg: string) => void; warn: (msg: string) => void }
): boolean {
  let handled = false;
  for (const arg of argv) {
    if (arg.startsWith(PACKAGE_ARG)) {
      handled = true;
      const win = getWindow();
      try {
        const pkg = readPackage(arg.slice(PACKAGE_ARG.length));
        log.info(
          `zeshare: package from ${pkg.from || '?'} (${pkg.files.length} file(s))`
        );
        win?.webContents.send('zesignal:share', pkg);
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        log.warn(`zeshare: refused: ${why}`);
        win?.webContents.send('zesignal:share-error', why);
      }
    } else if (arg.startsWith(OPEN_ARG)) {
      handled = true;
      const id = arg.slice(OPEN_ARG.length);
      if (ID.test(id)) {
        getWindow()?.webContents.send('zesignal:open', id);
      } else {
        log.warn('ze-open: not a conversation id');
      }
    }
  }
  return handled;
}
