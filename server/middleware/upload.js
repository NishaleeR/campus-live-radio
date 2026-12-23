'use strict';

const path = require('node:path');
const multer = require('multer');
const { env } = require('../config/env');
const { AppError } = require('../utils/errors');

const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac', '.webm']);
const ALLOWED_AUDIO_MIMES = new Set([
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
]);

const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function fileFilter(req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = String(file.mimetype || '').toLowerCase();

  if (file.fieldname === 'audio') {
    if (!ALLOWED_AUDIO_EXTS.has(ext) || !ALLOWED_AUDIO_MIMES.has(mime)) {
      return cb(
        new AppError(
          400,
          'INVALID_AUDIO_TYPE',
          'Unsupported audio file. Allowed formats: MP3, WAV, OGG, FLAC, M4A, AAC, WEBM.'
        )
      );
    }
    return cb(null, true);
  }

  if (file.fieldname === 'artwork') {
    if (!ALLOWED_IMAGE_EXTS.has(ext) || !ALLOWED_IMAGE_MIMES.has(mime)) {
      return cb(
        new AppError(
          400,
          'INVALID_IMAGE_TYPE',
          'Unsupported artwork image. Allowed formats: PNG, JPG, WEBP.'
        )
      );
    }
    return cb(null, true);
  }

  return cb(new AppError(400, 'INVALID_FIELD', `Unexpected upload field: ${file.fieldname}`));
}

const maxUploadBytes = Math.max(env.maxAudioUploadMb, env.maxArtworkUploadMb) * 1024 * 1024;

// Memory storage avoids relying on ephemeral local disk (uploads go directly into MongoDB GridFS)
const songUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: {
    fileSize: maxUploadBytes,
    files: 2,
  },
}).fields([
  { name: 'audio', maxCount: 1 },
  { name: 'artwork', maxCount: 1 },
]);

function isValidImageMagicBuffer(buf) {
  if (!buf || buf.length < 12) return false;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  return false;
}

function isValidAudioMagicBuffer(buf) {
  if (!buf || buf.length < 4) return false;
  const ascii4 = buf.subarray(0, 4).toString('ascii');
  // MP3 with ID3 tag
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
  // MP3 / AAC ADTS frame sync
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
  // WAV: RIFF....WAVE
  if (ascii4 === 'RIFF' && buf.length >= 12 && buf.subarray(8, 12).toString('ascii') === 'WAVE') return true;
  // OGG: OggS
  if (ascii4 === 'OggS') return true;
  // FLAC: fLaC
  if (ascii4 === 'fLaC') return true;
  // M4A / MP4: ....ftyp
  if (buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp') return true;
  // WEBM / Matroska: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
  return false;
}

function validateUploadedFiles(req) {
  const audioFile = req.files?.audio?.[0] || null;
  const artworkFile = req.files?.artwork?.[0] || null;

  if (audioFile) {
    if (audioFile.size > env.maxAudioUploadMb * 1024 * 1024) {
      throw new AppError(
        400,
        'AUDIO_TOO_LARGE',
        `Audio file exceeds ${env.maxAudioUploadMb} MB limit.`
      );
    }
    if (!isValidAudioMagicBuffer(audioFile.buffer)) {
      throw new AppError(
        400,
        'INVALID_AUDIO_CONTENT',
        'Uploaded audio file content does not match a valid audio format.'
      );
    }
  }

  if (artworkFile) {
    if (artworkFile.size > env.maxArtworkUploadMb * 1024 * 1024) {
      throw new AppError(
        400,
        'ARTWORK_TOO_LARGE',
        `Artwork image exceeds ${env.maxArtworkUploadMb} MB limit.`
      );
    }
    if (!isValidImageMagicBuffer(artworkFile.buffer)) {
      throw new AppError(
        400,
        'INVALID_IMAGE_CONTENT',
        'Uploaded artwork content does not match a valid PNG, JPG, or WEBP image.'
      );
    }
  }

  return { audioFile, artworkFile };
}

module.exports = {
  songUpload,
  validateUploadedFiles,
  isValidAudioMagicBuffer,
  isValidImageMagicBuffer,
};
