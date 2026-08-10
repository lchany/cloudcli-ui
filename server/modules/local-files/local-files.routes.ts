import { pipeline } from 'node:stream/promises';

import express, { type NextFunction, type Request, type Response } from 'express';

import { openPublicLocalFile } from './local-files.service.js';

function readRequestedPath(request: Request): string | null {
  return typeof request.query.path === 'string' ? request.query.path : null;
}

function sendKnownError(response: Response, status: 400 | 403 | 404, message: string): void {
  response.status(status).json({ error: message });
}

async function downloadLocalFile(
  request: Request,
  response: Response,
  next: NextFunction,
  sendBody: boolean,
): Promise<void> {
  const requestedPath = readRequestedPath(request);
  if (requestedPath === null) {
    sendKnownError(response, 400, 'Absolute file path is required');
    return;
  }

  try {
    const localFile = await openPublicLocalFile(requestedPath);
    if (localFile.status === 'invalid' || localFile.status === 'not-file') {
      sendKnownError(response, 400, 'Path must reference an absolute regular file');
      return;
    }
    if (localFile.status === 'forbidden') {
      sendKnownError(response, 403, 'File is not readable');
      return;
    }
    if (localFile.status === 'missing') {
      sendKnownError(response, 404, 'File not found');
      return;
    }

    response.status(200);
    response.attachment(localFile.filename);
    response.setHeader('Content-Type', localFile.contentType);
    response.setHeader('Content-Length', String(localFile.size));
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    if (!sendBody) {
      await localFile.handle.close();
      response.end();
      return;
    }

    await pipeline(localFile.handle.createReadStream({ autoClose: true }), response);
  } catch (error) {
    if (response.headersSent) {
      response.destroy(error instanceof Error ? error : undefined);
      return;
    }
    next(error);
  }
}

/** Public router used by the server entrypoint for unauthenticated exact-path downloads. */
export function createPublicLocalFilesRouter(): express.Router {
  const router = express.Router();
  router.head('/download', (request, response, next) => {
    void downloadLocalFile(request, response, next, false);
  });
  router.get('/download', (request, response, next) => {
    void downloadLocalFile(request, response, next, true);
  });
  return router;
}
