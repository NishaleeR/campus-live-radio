'use strict';

const express = require('express');
const { z } = require('zod');
const Playlist = require('../models/Playlist');
const Song = require('../models/Song');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody, validateObjectId } = require('../middleware/validate');
const { AppError } = require('../utils/errors');

const router = express.Router();

const addItemsSchema = z.object({
  songIds: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/)).min(1),
});

const reorderSchema = z.object({
  songIds: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/)),
});

const currentSchema = z.object({
  songId: z.string().regex(/^[a-fA-F0-9]{24}$/).nullable(),
});

async function getOrCreateMainPlaylist() {
  let playlist = await Playlist.findOne({ slug: 'main' });
  if (!playlist) {
    playlist = await Playlist.create({ slug: 'main', songIds: [], currentSong: null });
  }
  return playlist;
}

async function serializePlaylist(playlist) {
  const populated = await Playlist.findById(playlist._id)
    .populate('songIds')
    .populate('currentSong');
  const songs = (populated?.songIds || []).filter(Boolean).map((s) => s.toSafeJSON());
  const currentSong = populated?.currentSong ? populated.currentSong.toSafeJSON() : null;
  return {
    id: String(playlist._id),
    songs,
    songIds: songs.map((s) => s.id),
    currentSong,
    updatedAt: populated?.updatedAt || playlist.updatedAt,
  };
}

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const playlist = await getOrCreateMainPlaylist();
    const data = await serializePlaylist(playlist);
    res.json({ ok: true, data: { playlist: data } });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/items',
  requireAuth,
  requireRole('admin'),
  validateBody(addItemsSchema),
  async (req, res, next) => {
    try {
      const playlist = await getOrCreateMainPlaylist();
      const validSongs = await Song.find({ _id: { $in: req.validatedBody.songIds } }).select('_id');
      const validSet = new Set(validSongs.map((s) => String(s._id)));
      const existingSet = new Set(playlist.songIds.map((id) => String(id)));

      for (const id of req.validatedBody.songIds) {
        if (validSet.has(id) && !existingSet.has(id)) {
          playlist.songIds.push(id);
          existingSet.add(id);
        }
      }

      if (!playlist.currentSong && playlist.songIds.length > 0) {
        playlist.currentSong = playlist.songIds[0];
      }

      await playlist.save();
      if (req.app.locals.broadcastState) {
        await req.app.locals.broadcastState.refreshAndEmit();
      }
      res.json({ ok: true, data: { playlist: await serializePlaylist(playlist) } });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/items/:songId',
  requireAuth,
  requireRole('admin'),
  validateObjectId('songId'),
  async (req, res, next) => {
    try {
      const playlist = await getOrCreateMainPlaylist();
      const target = req.params.songId;
      playlist.songIds = playlist.songIds.filter((id) => String(id) !== target);
      if (playlist.currentSong && String(playlist.currentSong) === target) {
        playlist.currentSong = playlist.songIds[0] || null;
      }
      await playlist.save();
      if (req.app.locals.broadcastState) {
        await req.app.locals.broadcastState.refreshAndEmit();
      }
      res.json({ ok: true, data: { playlist: await serializePlaylist(playlist) } });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/reorder',
  requireAuth,
  requireRole('admin'),
  validateBody(reorderSchema),
  async (req, res, next) => {
    try {
      const playlist = await getOrCreateMainPlaylist();
      const validSongs = await Song.find({ _id: { $in: req.validatedBody.songIds } }).select('_id');
      const validSet = new Set(validSongs.map((s) => String(s._id)));
      const deduped = [];
      const seen = new Set();
      for (const id of req.validatedBody.songIds) {
        if (validSet.has(id) && !seen.has(id)) {
          deduped.push(id);
          seen.add(id);
        }
      }
      playlist.songIds = deduped;
      if (playlist.currentSong && !seen.has(String(playlist.currentSong))) {
        playlist.currentSong = deduped[0] || null;
      }
      await playlist.save();
      if (req.app.locals.broadcastState) {
        await req.app.locals.broadcastState.refreshAndEmit();
      }
      res.json({ ok: true, data: { playlist: await serializePlaylist(playlist) } });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/current',
  requireAuth,
  requireRole('admin'),
  validateBody(currentSchema),
  async (req, res, next) => {
    try {
      const playlist = await getOrCreateMainPlaylist();
      const { songId } = req.validatedBody;
      if (songId) {
        const exists = await Song.findById(songId);
        if (!exists) return next(new AppError(404, 'SONG_NOT_FOUND', 'Song not found.'));
        playlist.currentSong = exists._id;
        if (!playlist.songIds.some((id) => String(id) === songId)) {
          playlist.songIds.push(exists._id);
        }
      } else {
        playlist.currentSong = null;
      }
      await playlist.save();
      if (req.app.locals.broadcastState) {
        await req.app.locals.broadcastState.refreshAndEmit();
      }
      res.json({ ok: true, data: { playlist: await serializePlaylist(playlist) } });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
