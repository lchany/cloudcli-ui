import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import express from 'express';

import { createPublicLocalFilesRouter } from '../index.js';

async function withServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use('/api/local-files', createPublicLocalFilesRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

test('downloads an arbitrary absolute file without authentication', async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'cloudcli-local-file-'));
  const filePath = path.join(temporaryDirectory, '演示 deck.pptx');
  const expected = Buffer.from('pptx-test-content');
  await writeFile(filePath, expected);

  try {
    await withServer(async (baseUrl) => {
      const query = new URLSearchParams({ path: filePath });
      const response = await fetch(`${baseUrl}/api/local-files/download?${query}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
      assert.equal(response.headers.get('content-length'), String(expected.length));
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.match(response.headers.get('content-disposition') ?? '', /^attachment;/);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
    });
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test('HEAD returns download metadata without a body', async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'cloudcli-local-file-head-'));
  const filePath = path.join(temporaryDirectory, 'report.html');
  await writeFile(filePath, '<h1>report</h1>');

  try {
    await withServer(async (baseUrl) => {
      const query = new URLSearchParams({ path: filePath });
      const response = await fetch(`${baseUrl}/api/local-files/download?${query}`, { method: 'HEAD' });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'text/html');
      assert.match(response.headers.get('content-disposition') ?? '', /^attachment;/);
      assert.equal((await response.arrayBuffer()).byteLength, 0);
    });
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});

test('rejects missing, relative, and directory paths with stable errors', async () => {
  await withServer(async (baseUrl) => {
    const missing = await fetch(`${baseUrl}/api/local-files/download?${new URLSearchParams({ path: '/definitely-missing-cloudcli-file' })}`);
    assert.equal(missing.status, 404);

    const relative = await fetch(`${baseUrl}/api/local-files/download?${new URLSearchParams({ path: 'relative.txt' })}`);
    assert.equal(relative.status, 400);

    const directory = await fetch(`${baseUrl}/api/local-files/download?${new URLSearchParams({ path: os.tmpdir() })}`);
    assert.equal(directory.status, 400);

    const absent = await fetch(`${baseUrl}/api/local-files/download`);
    assert.equal(absent.status, 400);
  });
});
