import { open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

import mime from 'mime-types';

type ReadyLocalFile = {
  status: 'ready';
  handle: FileHandle;
  filename: string;
  contentType: string;
  size: number;
};

type LocalFileOpenResult =
  | ReadyLocalFile
  | { status: 'invalid' }
  | { status: 'missing' }
  | { status: 'forbidden' }
  | { status: 'not-file' };

function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : '';
}

/**
 * Opens an exact absolute path for the public local-files route and its tests.
 * The caller owns the returned handle and must close it or create an auto-closing stream.
 */
export async function openPublicLocalFile(requestedPath: string): Promise<LocalFileOpenResult> {
  if (!requestedPath || requestedPath.includes('\0') || !path.isAbsolute(requestedPath)) {
    return { status: 'invalid' };
  }

  let handle: FileHandle;
  try {
    handle = await open(requestedPath, 'r');
  } catch (error) {
    const code = errorCode(error);
    if (code === 'EACCES' || code === 'EPERM') {
      return { status: 'forbidden' };
    }
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { status: 'missing' };
    }
    if (code === 'EINVAL' || code === 'ENAMETOOLONG' || code === 'ELOOP') {
      return { status: 'invalid' };
    }
    throw error;
  }

  try {
    const fileStat = await handle.stat();
    if (!fileStat.isFile()) {
      await handle.close();
      return { status: 'not-file' };
    }

    return {
      status: 'ready',
      handle,
      filename: path.basename(requestedPath),
      contentType: mime.lookup(requestedPath) || 'application/octet-stream',
      size: fileStat.size,
    };
  } catch (error) {
    await handle.close().catch(() => undefined);
    const code = errorCode(error);
    if (code === 'EACCES' || code === 'EPERM') {
      return { status: 'forbidden' };
    }
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { status: 'missing' };
    }
    throw error;
  }
}
