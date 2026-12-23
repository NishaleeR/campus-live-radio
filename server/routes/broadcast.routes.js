'use strict';

const express = require('express');
const { z } = require('zod');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');

const router = express.Router();

const playbackSchema = z.object({
  action: z.enum(['play', 'pause', 'resume', 'skip', 'select', 'seek']),
  songId: z.string().regex(/^[a-fA-F0-9]{24}$/).nullable().optional(),
  positionSec: z.number().min(0).finite().optional(),
});

const modeSchema = z.object({
  mode: z.enum(['mic_only', 'music_only', 'mic_music']).optional(),
  micMuted: z.boolean().optional(),
});

// Safe public status for landing page (no private user data)
router.get('/public-status', (req, res) => {
  const bs = req.app.locals.broadcastState;
  res.json({
    ok: true,
    data: bs.getPublicSummary(),
  });
});

router.get('/state', requireAuth, async (req, res, next) => {
  try {
    const snapshot = await req.app.locals.broadcastState.buildSnapshot();
    res.json({ ok: true, data: snapshot });
  } catch (err) {
    next(err);
  }
});

router.post('/start', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const snapshot = await req.app.locals.broadcastState.startBroadcast(req.user);
    res.status(201).json({ ok: true, data: snapshot });
  } catch (err) {
    next(err);
  }
});

router.post('/end', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const snapshot = await req.app.locals.broadcastState.endBroadcast();
    res.json({ ok: true, data: snapshot });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/playback',
  requireAuth,
  requireRole('admin'),
  validateBody(playbackSchema),
  async (req, res, next) => {
    try {
      const snapshot = await req.app.locals.broadcastState.updatePlayback(req.validatedBody);
      res.json({ ok: true, data: snapshot });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/mode',
  requireAuth,
  requireRole('admin'),
  validateBody(modeSchema),
  async (req, res, next) => {
    try {
      const snapshot = await req.app.locals.broadcastState.setMode(req.validatedBody);
      res.json({ ok: true, data: snapshot });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
