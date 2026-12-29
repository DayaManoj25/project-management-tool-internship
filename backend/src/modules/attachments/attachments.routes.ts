import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { AppError, badRequest } from '../../lib/errors';
import { dbId } from '../../lib/schemas';
import { authenticate } from '../../middleware/authenticate';
import { parseOrThrow } from '../../middleware/validate';
import {
  MAX_FILE_BYTES,
  addAttachment,
  assertCanUpload,
  deleteAttachment,
  getAttachmentFile,
  listAttachments,
} from './attachments.service';
import { ALLOWED_EXTENSIONS, SNIFF_BYTES, cleanFilename, contentDisposition, detectFileType } from './file-types';
import { ensureUploadDirs, readHead, removeFile, tmpDir } from './storage';

// /api/v1/tasks/:taskId/attachments
//   GET    /                list
//   POST   /                upload (multipart/form-data, one file in the field "file")
//   GET    /:attachmentId   download
//   DELETE /:attachmentId   delete

const taskParams = z.object({ taskId: dbId });
const attachmentParams = z.object({ taskId: dbId, attachmentId: dbId });

// MULTER reads the multipart form and streams the file to disk, so a 10 MB
// upload never sits in memory. The limits stop oversized or odd requests
// while they're still arriving.
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, done) => done(null, tmpDir()),
    filename: (_req, _file, done) => done(null, randomUUID()), // never the user's name
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 0, parts: 1 },
  // Browsers send the file name as UTF-8; multer's default (latin1) would
  // turn "Résumé.pdf" into "RÃ©sumÃ©.pdf"
  defParamCharset: 'utf8',
}).single('file');

// Multer reports problems through a callback; turn them into our JSON errors
// (and multer deletes any partly written file itself)
const receiveFile: RequestHandler = (req, res, next) => {
  upload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return next(new AppError(413, 'FILE_TOO_LARGE', 'Files can be at most 10 MB'));
      return next(badRequest(`Upload refused: ${err.message} (send one file in the field "file")`));
    }
    next(err);
  });
};

export function createAttachmentsRouter() {
  ensureUploadDirs();
  // mergeParams: see :taskId from the path this router is mounted on
  const router = Router({ mergeParams: true });
  router.use(authenticate);

  router.get('/', async (req: Request, res: Response) => {
    const { taskId } = parseOrThrow(taskParams, req.params);
    res.json({ attachments: await listAttachments(req.user!, taskId) });
  });

  router.post(
    '/',
    // 1. Permission BEFORE reading the body: no file is stored for someone who may not upload
    async (req: Request, _res: Response, next: NextFunction) => {
      await assertCanUpload(req.user!, parseOrThrow(taskParams, req.params).taskId);
      next();
    },
    // 2. Receive the file into tmp/ (size limit enforced while it streams in)
    receiveFile,
    // 3. Check what the file REALLY is, then store it
    async (req: Request, res: Response) => {
      const { taskId } = parseOrThrow(taskParams, req.params);
      const file = req.file;
      if (!file) throw badRequest('Send one file in the form field "file"');
      try {
        if (file.size === 0) throw badRequest('The file is empty');
        const filename = cleanFilename(file.originalname);
        const type = detectFileType(filename, await readHead(file.path, SNIFF_BYTES));
        if (!type) {
          throw new AppError(
            415,
            'UNSUPPORTED_FILE_TYPE',
            `This type of file is not allowed (or its content doesn't match its name). Allowed: ${ALLOWED_EXTENSIONS.join(', ')}`,
          );
        }
        const attachment = await addAttachment(req.user!, taskId, { tmpPath: file.path, filename, mimeType: type.mime, size: file.size });
        res.status(201).json({ attachment });
      } finally {
        await removeFile(file.path); // refused uploads leave nothing behind (no-op once moved)
      }
    },
  );

  router.get('/:attachmentId', async (req: Request, res: Response) => {
    const { taskId, attachmentId } = parseOrThrow(attachmentParams, req.params);
    const file = await getAttachmentFile(req.user!, taskId, attachmentId);
    res.set({
      'Content-Type': file.mimeType, // the type WE detected at upload, not what the uploader claimed
      'Content-Length': String(file.size),
      'Content-Disposition': contentDisposition(file.filename), // always "save as", never opened as a page
      'Cache-Control': 'private, no-store', // personal data: no shared caches
      // Belt and braces: even if a browser rendered it, no scripts, no loading anything
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    await pipeline(createReadStream(file.path), res);
  });

  router.delete('/:attachmentId', async (req: Request, res: Response) => {
    const { taskId, attachmentId } = parseOrThrow(attachmentParams, req.params);
    await deleteAttachment(req.user!, taskId, attachmentId);
    res.status(204).end();
  });

  return router;
}
