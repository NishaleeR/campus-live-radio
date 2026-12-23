'use strict';

const express = require('express');
const Broadcast = require('../models/Broadcast');
const Announcement = require('../models/Announcement');
const { requireAuth } = require('../middleware/auth');
const { validateObjectId } = require('../middleware/validate');
const { AppError } = require('../utils/errors');

const router = express.Router();

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const broadcasts = await Broadcast.find()
      .sort({ startedAt: -1 })
      .limit(50)
      .populate('currentSong');

    const data = broadcasts.map((b) => {
      const endMs = b.endedAt ? b.endedAt.getTime() : Date.now();
      const durationSec = Math.max(0, Math.round((endMs - b.startedAt.getTime()) / 1000));
      return {
        id: String(b._id),
        rjName: b.rjName,
        status: b.status,
        startedAt: b.startedAt,
        endedAt: b.endedAt,
        durationSec,
        peakListeners: b.peakListeners || 0,
        songsCount: (b.songsPlayed || []).length,
        songsPlayed: (b.songsPlayed || []).map((s) => ({
          title: s.title,
          artist: s.artist,
          albumArtwork: s.albumArtwork || '/assets/default-artwork.svg',
          duration: s.duration || 0,
          playedAt: s.playedAt,
        })),
      };
    });

    res.json({ ok: true, data: { broadcasts: data } });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requireAuth, validateObjectId('id'), async (req, res, next) => {
  try {
    const b = await Broadcast.findById(req.params.id);
    if (!b) return next(new AppError(404, 'BROADCAST_NOT_FOUND', 'Broadcast not found.'));

    const announcements = await Announcement.find({ broadcastId: b._id }).sort({ createdAt: 1 });
    const endMs = b.endedAt ? b.endedAt.getTime() : Date.now();

    res.json({
      ok: true,
      data: {
        broadcast: {
          id: String(b._id),
          rjName: b.rjName,
          status: b.status,
          startedAt: b.startedAt,
          endedAt: b.endedAt,
          durationSec: Math.max(0, Math.round((endMs - b.startedAt.getTime()) / 1000)),
          peakListeners: b.peakListeners || 0,
          songsPlayed: (b.songsPlayed || []).map((s) => ({
            title: s.title,
            artist: s.artist,
            albumArtwork: s.albumArtwork || '/assets/default-artwork.svg',
            duration: s.duration || 0,
            playedAt: s.playedAt,
          })),
          announcements: announcements.map((a) => a.toSafeJSON()),
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
