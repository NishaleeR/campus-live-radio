'use strict';

const mongoose = require('mongoose');
const { Readable } = require('node:stream');
const { AppError } = require('../utils/errors');

const BUCKET_NAME = 'media';

const SAFE_MEDIA_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/ogg',
  'application/ogg',
  'audio/flac',
  'audio/x-flac',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/webm',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

function getBucket() {
  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError(503, 'DB_NOT_CONNECTED', 'Database connection is not ready.');
  }
  return new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET_NAME });
}

function toObjectId(id) {
  if (!id) return null;
  if (id instanceof mongoose.Types.ObjectId) return id;
  if (typeof id === 'string' && /^[a-fA-F0-9]{24}$/.test(id)) {
    return new mongoose.Types.ObjectId(id);
  }
  return null;
}

async function saveBufferToGridFS({ buffer, filename, contentType, metadata = {} }) {
  const bucket = getBucket();
  return new Promise((resolve, reject) => {
    const uploadStream = bucket.openUploadStream(filename, {
      contentType,
      metadata: {
        ...metadata,
        contentType,
      },
    });
    uploadStream.on('error', reject);
    uploadStream.on('finish', () => resolve(uploadStream.id));
    Readable.from(buffer).pipe(uploadStream);
  });
}

async function deleteFromGridFS(fileId) {
  const oid = toObjectId(fileId);
  if (!oid) return false;
  try {
    const bucket = getBucket();
    await bucket.delete(oid);
    return true;
  } catch (err) {
    // Ignore "File not found" during idempotent cleanup
    if (err && /File not found/i.test(err.message || '')) {
      return false;
    }
    throw err;
  }
}

async function findMediaFile(fileId) {
  const oid = toObjectId(fileId);
  if (!oid) return null;
  const bucket = getBucket();
  const docs = await bucket.find({ _id: oid }).limit(1).toArray();
  return docs[0] || null;
}

function parseRangeHeader(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) return null;
  const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, '').split('-');
  if (rawStart === '' && rawEnd === '') return null;

  let start;
  let end;
  if (rawStart === '') {
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number.parseInt(rawStart, 10);
    end = rawEnd === '' ? totalSize - 1 : Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return 'invalid';
    if (start < 0 || start >= totalSize || end < start) return 'invalid';
    end = Math.min(end, totalSize - 1);
  }
  return { start, end };
}

async function streamFromGridFS(req, res, fileId) {
  const fileDoc = await findMediaFile(fileId);
  if (!fileDoc) {
    throw new AppError(404, 'MEDIA_NOT_FOUND', 'Media file not found.');
  }

  const rawType = String(fileDoc.contentType || fileDoc.metadata?.contentType || '').toLowerCase();
  const contentType = SAFE_MEDIA_TYPES.has(rawType) ? rawType : 'application/octet-stream';
  const totalSize = fileDoc.length;

  res.setHeader('Content-Type', contentType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

  const bucket = getBucket();
  const range = parseRangeHeader(req.headers.range, totalSize);

  if (range === 'invalid') {
    res.setHeader('Content-Range', `bytes */${totalSize}`);
    return res.status(416).end();
  }

  if (range) {
    const { start, end } = range;
    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(chunkSize));
    const downloadStream = bucket.openDownloadStream(fileDoc._id, { start, end: end + 1 });
    downloadStream.on('error', (err) => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy(err);
    });
    return downloadStream.pipe(res);
  }

  res.status(200);
  res.setHeader('Content-Length', String(totalSize));
  const downloadStream = bucket.openDownloadStream(fileDoc._id);
  downloadStream.on('error', (err) => {
    if (!res.headersSent) res.status(500).end();
    else res.destroy(err);
  });
  return downloadStream.pipe(res);
}

module.exports = {
  BUCKET_NAME,
  saveBufferToGridFS,
  deleteFromGridFS,
  findMediaFile,
  streamFromGridFS,
};
