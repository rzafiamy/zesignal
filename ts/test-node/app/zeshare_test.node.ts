// Copyright 2026 zesignal contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  handleZeArgs,
  outbox,
  readPackage,
} from '../../../app/zeshare.node.ts';

describe('zeshare', () => {
  let dir: string;
  let box: string;
  const pkg = (id: string, items: Array<unknown>, extra = {}) => {
    const d = join(box, id);
    mkdirSync(d, { recursive: true });
    const p = join(d, 'package.json');
    writeFileSync(
      p,
      JSON.stringify({
        share: 1,
        from: 'zefinder',
        title: 't',
        items,
        ...extra,
      })
    );
    return p;
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'zesignal-share-'));
    box = join(dir, 'tmp', 'outbox');
    mkdirSync(box, { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('finds the outbox under ZESHARE_ROOT, else ~/.zeshare', () => {
    assert.strictEqual(outbox({ ZESHARE_ROOT: '/z' }), '/z/tmp/outbox');
    assert.match(outbox({}), /\.zeshare\/tmp\/outbox$/);
  });

  it('takes the files of a file package, not their texts said again', () => {
    const f = join(box, 'a', 'rapport.pdf');
    const p = pkg('a', [
      { type: 'application/pdf', path: f },
      { type: 'text/uri-list', text: `file://${f}` },
      { type: 'text/plain', text: f },
    ]);
    writeFileSync(f, '%PDF');
    const got = readPackage(p, box);
    assert.deepEqual(
      got.files.map(x => [x.name, x.type]),
      [['rapport.pdf', 'application/pdf']]
    );
    assert.strictEqual(got.text, '');
  });

  it('takes a text when it is the first form (a link, a note)', () => {
    const got = readPackage(
      pkg('b', [{ type: 'text/uri-list', text: 'https://example.org' }]),
      box
    );
    assert.strictEqual(got.text, 'https://example.org');
    assert.lengthOf(got.files, 0);
  });

  it('reads nothing outside the outbox', () => {
    const outside = join(dir, 'secret.txt');
    writeFileSync(outside, 'x');
    mkdirSync(join(box, 'c'));
    symlinkSync(outside, join(box, 'c', 'link.txt'));
    const p = pkg('c', [
      { type: 'text/plain', path: outside },
      { type: 'text/plain', path: join(box, 'c', 'link.txt') },
    ]);
    assert.throws(() => readPackage(p, box), /nothing in the package/);
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ share: 1, items: [{ type: 'text/plain', text: 'hi' }] })
    );
    assert.throws(() => readPackage(join(dir, 'package.json'), box), /outbox/);
    assert.throws(
      () => readPackage(pkg('d', [], { share: 2 }), box),
      /not a Zeshare package/
    );
  });

  it('hands the package or the conversation to the window, and an error as an error', () => {
    const sent: Array<[string, unknown]> = [];
    const win = {
      webContents: { send: (c: string, v: unknown) => sent.push([c, v]) },
    };
    const log = { info: () => undefined, warn: () => undefined };
    const p = pkg('e', [{ type: 'text/plain', text: 'bonjour' }]);
    process.env.ZESHARE_ROOT = dir;
    try {
      assert.isTrue(
        handleZeArgs(
          [
            'signal-desktop',
            `--zeshare-package=${p}`,
            '--ze-open=abc-1',
            '--ze-open=../x',
          ],
          () => win,
          log
        )
      );
      assert.isFalse(
        handleZeArgs(['signal-desktop', 'sgnl://x'], () => win, log)
      );
      handleZeArgs(
        [`--zeshare-package=${join(dir, 'nope.json')}`],
        () => win,
        log
      );
    } finally {
      delete process.env.ZESHARE_ROOT;
    }
    assert.deepEqual(
      sent.map(([c]) => c),
      ['zesignal:share', 'zesignal:open', 'zesignal:share-error']
    );
    const shared = sent[0]?.[1] as { text: string } | undefined;
    assert.strictEqual(shared?.text, 'bonjour');
  });
});
