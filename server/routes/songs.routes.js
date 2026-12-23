'use strict';

const express = require('express');
const path = require('node:path');
const { z } = require('zod');
const { v4: uuidv4 } = require('uuid');
const Song = require('../models/Song');
const Playlist = require('../models/Playlist');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateObjectId } = require('../middleware/validate');
const { uploadLimiter } = require('../middleware/rateLimit');
const { songUpload, validateUploadedFiles } = require('../middleware/upload');
const { extractAudioDuration } = require('../services/audioMetaService');
const { saveBufferToGridFS, deleteFromGridFS } = require('../services/mediaStorage');
const { AppError } = require('../utils/errors');

const router = express.Router();

const metaSchema = z.object({
  title: z.string().trim().min(1, 'Song title is required.').max(160),
  artist: z.string().trim().min(1, 'Artist name is required.').max(160),
});

function runUpload(req, res, next) {
  songUpload(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new AppError(400, 'FILE_TOO_LARGE', 'Uploaded file exceeds maximum allowed size.'));
      }
      return next(err);
    }
    return next();
  });
}

function safeStoredName(originalName, fallbackExt) {
  const ext = path.extname(originalName || '').toLowerCase() || fallbackExt;
  return `${uuidv4()}${ext}`;
}

router.get('/', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const filter = q
      ? {
          $or: [
            { title: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
            { artist: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
          ],
        }
      : {};
    const songs = await Song.find(filter).sort({ createdAt: -1 });
    res.json({
      ok: true,
      data: { songs: songs.map((s) => s.toSafeJSON()) },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requireAuth, requireRole('admin'), validateObjectId('id'), async (req, res, next) => {
  try {
    const song = await Song.findById(req.params.id);
    if (!song) return next(new AppError(404, 'SONG_NOT_FOUND', 'Song not found.'));
    res.json({ ok: true, data: { song: song.toSafeJSON() } });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, requireRole('admin'), uploadLimiter, runUpload, async (req, res, next) => {
  let savedAudioId = null;
  let savedArtworkId = null;
  try {
    const { audioFile, artworkFile } = validateUploadedFiles(req);
    if (!audioFile) {
      return next(new AppError(400, 'AUDIO_REQUIRED', 'An audio file is required.'));
    }

    const parsed = metaSchema.safeParse(req.body);
    if (!parsed.success) {
      return next(
        new AppError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid song metadata.')
      );
    }

    const duration = await extractAudioDuration(audioFile.buffer, audioFile.mimetype);

    savedAudioId = await saveBufferToGridFS({
      buffer: audioFile.buffer,
      filename: safeStoredName(audioFile.originalname, '.mp3'),
      contentType: audioFile.mimetype,
      metadata: { kind: 'audio', uploadedBy: String(req.user._id) },
    });

    if (artworkFile) {
      savedArtworkId = await saveBufferToGridFS({
        buffer: artworkFile.buffer,
        filename: safeStoredName(artworkFile.originalname, '.png'),
        contentType: artworkFile.mimetype,
        metadata: { kind: 'artwork', uploadedBy: String(req.user._id) },
      });
    }

    const song = await Song.create({
      title: parsed.data.title,
      artist: parsed.data.artist,
      audioFileId: savedAudioId,
      audioFileUrl: `/api/media/${savedAudioId}`,
      artworkFileId: savedArtworkId,
      albumArtwork: savedArtworkId ? `/api/media/${savedArtworkId}` : '/assets/default-artwork.svg',
      duration,
      mimeType: audioFile.mimetype,
      fileSize: audioFile.size,
      uploadedBy: req.user._id,
    });

    res.status(201).json({ ok: true, data: { song: song.toSafeJSON() } });
  } catch (err) {
    if (savedAudioId) await deleteFromGridFS(savedAudioId).catch(() => {});
    if (savedArtworkId) await deleteFromGridFS(savedArtworkId).catch(() => {});
    next(err);
  }
});

router.patch(
  '/:id',
  requireAuth,
  requireRole('admin'),
  validateObjectId('id'),
  uploadLimiter,
  runUpload,
  async (req, res, next) => {
    let newAudioId = null;
    let newArtworkId = null;
    try {
      const { audioFile, artworkFile } = validateUploadedFiles(req);
      const song = await Song.findById(req.params.id);
      if (!song) {
        return next(new AppError(404, 'SONG_NOT_FOUND', 'Song not found.'));
      }

      if (req.body.title !== undefined) {
        const title = String(req.body.title).trim();
        if (!title || title.length > 160) {
          return next(new AppError(400, 'VALIDATION_ERROR', 'Title must be 1–160 characters.'));
        }
        song.title = title;
      }

      if (req.body.artist !== undefined) {
        const artist = String(req.body.artist).trim();
        if (!artist || artist.length > 160) {
          return next(new AppError(400, 'VALIDATION_ERROR', 'Artist must be 1–160 characters.'));
        }
        song.artist = artist;
      }

      let oldAudioId = null;
      let oldArtworkId = null;

      if (audioFile) {
        newAudioId = await saveBufferToGridFS({
          buffer: audioFile.buffer,
          filename: safeStoredName(audioFile.originalname, '.mp3'),
          contentType: audioFile.mimetype,
          metadata: { kind: 'audio', uploadedBy: String(req.user._id) },
        });
        oldAudioId = song.audioFileId;
        song.audioFileId = newAudioId;
        song.audioFileUrl = `/api/media/${newAudioId}`;
        song.mimeType = audioFile.mimetype;
        song.fileSize = audioFile.size;
        song.duration = await extractAudioDuration(audioFile.buffer, audioFile.mimetype);
      }

      if (artworkFile) {
        newArtworkId = await saveBufferToGridFS({
          buffer: artworkFile.buffer,
          filename: safeStoredName(artworkFile.originalname, '.png'),
          contentType: artworkFile.mimetype,
          metadata: { kind: 'artwork', uploadedBy: String(req.user._id) },
        });
        oldArtworkId = song.artworkFileId;
        song.artworkFileId = newArtworkId;
        song.albumArtwork = `/api/media/${newArtworkId}`;
      }

      await song.save();
      if (oldAudioId) await deleteFromGridFS(oldAudioId).catch(() => {});
      if (oldArtworkId) await deleteFromGridFS(oldArtworkId).catch(() => {});

      res.json({ ok: true, data: { song: song.toSafeJSON() } });
    } catch (err) {
      if (newAudioId) await deleteFromGridFS(newAudioId).catch(() => {});
      if (newArtworkId) await deleteFromGridFS(newArtworkId).catch(() => {});
      next(err);
    }
  }
);

router.delete('/:id', requireAuth, requireRole('admin'), validateObjectId('id'), async (req, res, next) => {
  try {
    const song = await Song.findByIdAndDelete(req.params.id);
    if (!song) return next(new AppError(404, 'SONG_NOT_FOUND', 'Song not found.'));

    // Remove from main playlist
    const playlist = await Playlist.findOne({ slug: 'main' });
    if (playlist) {
      playlist.songIds = playlist.songIds.filter((id) => String(id) !== String(song._id));
      if (playlist.currentSong && String(playlist.currentSong) === String(song._id)) {
        playlist.currentSong = playlist.songIds[0] || null;
      }
      await playlist.save();
    }

    if (song.audioFileId) await deleteFromGridFS(song.audioFileId).catch(() => {});
    if (song.artworkFileId) await deleteFromGridFS(song.artworkFileId).catch(() => {});

    if (req.app.locals.broadcastState) {
      await req.app.locals.broadcastState.refreshAndEmit();
    }

    res.json({ ok: true, data: { deletedId: String(song._id) } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
