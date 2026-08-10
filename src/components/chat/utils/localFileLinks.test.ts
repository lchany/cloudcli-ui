import assert from 'node:assert/strict';
import test from 'node:test';

import { absoluteFilePathFromHref, publicLocalFileDownloadHref } from './localFileLinks.js';

test('recognizes POSIX and file URL absolute paths', () => {
  assert.equal(absoluteFilePathFromHref('/home/user/演示 deck.pptx'), '/home/user/演示 deck.pptx');
  assert.equal(absoluteFilePathFromHref('/home/user/演示%20deck.pptx'), '/home/user/演示 deck.pptx');
  assert.equal(absoluteFilePathFromHref('file:///home/user/report.html'), '/home/user/report.html');
});

test('recognizes Windows paths and ignores relative or external links', () => {
  assert.equal(absoluteFilePathFromHref('C:\\Users\\demo\\report.pptx'), 'C:\\Users\\demo\\report.pptx');
  assert.equal(absoluteFilePathFromHref('src/report.ts'), null);
  assert.equal(absoluteFilePathFromHref('https://example.com/report.pptx'), null);
  assert.equal(absoluteFilePathFromHref('#section'), null);
});

test('builds an encoded same-origin download URL', () => {
  assert.equal(
    publicLocalFileDownloadHref('/home/user/演示 deck.pptx'),
    '/api/local-files/download?path=%2Fhome%2Fuser%2F%E6%BC%94%E7%A4%BA%20deck.pptx',
  );
});
