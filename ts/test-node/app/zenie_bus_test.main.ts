// Copyright 2026 zesignal contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { busSocket, publish } from '../../../app/zenie_bus.main.ts';

describe('zenie_bus', () => {
  describe('busSocket', () => {
    it('prefers ZENIE_BUS, and an empty one turns publishing off', () => {
      const XDG_RUNTIME_DIR = '/run/user/1000';
      assert.strictEqual(
        busSocket({ ZENIE_BUS: '/tmp/b.sock', XDG_RUNTIME_DIR }),
        '/tmp/b.sock'
      );
      assert.isUndefined(busSocket({ ZENIE_BUS: '', XDG_RUNTIME_DIR }));
    });

    it('falls back to the session runtime directory', () => {
      assert.strictEqual(
        busSocket({ XDG_RUNTIME_DIR: '/run/user/1000' }),
        '/run/user/1000/zenie/bus.sock'
      );
      assert.isUndefined(busSocket({}));
    });
  });

  describe('publish', () => {
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'zesignal-bus-'));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('says hello, then publishes under its own name', async () => {
      const path = join(dir, 'bus.sock');
      const received = new Promise<string>(resolve => {
        const server = createServer(connection => {
          let text = '';
          connection.setEncoding('utf8');
          connection.on('data', chunk => {
            text += String(chunk);
          });
          connection.on('end', () => {
            server.close();
            resolve(text);
          });
        });
        server.listen(path, () => {
          publish('message.received', { id: 'm1' }, path);
        });
      });

      const lines = (await received)
        .trim()
        .split('\n')
        .map(line => JSON.parse(line));
      assert.deepEqual(lines, [
        { op: 'hello', app: 'zesignal' },
        {
          op: 'publish',
          topic: 'zesignal.message.received',
          payload: { id: 'm1' },
        },
      ]);
    });

    it('ignores a missing bus and a malformed name', () => {
      publish('message.received', {}, join(dir, 'absent.sock'));
      publish('Not A Topic', {}, join(dir, 'absent.sock'));
      publish('message.received', {}, undefined);
    });
  });
});
