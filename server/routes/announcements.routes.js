'use strict';

const express = require('express');
const { z } = require('zod');
const Announcement = require('../models/Announcement');
const Broadcast = require('../models/Broadcast');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');

const router = express.Router();

const createSchema = z.object({
  message: z.string().trim().min(1, 'Announcement message cannot be empty.').max(500),
});

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const active = await Broadcast.findOne({ status: 'live' });
    const filter = active ? { broadcastId: active._id } : {};
    const docs = await Announcement.find(filter).sort({ createdAt: -1 }).limit(30);
    res.json({
      ok: true,
      data: { announcements: docs.map((d) => d.toSafeJSON()) },
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/',
  requireAuth,
  requireRole('admin'),
  validateBody(createSchema),
  async (req, res, next) => {
    try {
      const created = await req.app.locals.broadcastState.addAnnouncement(
        req.user,
        req.validatedBody.message
      );
      res.status(201).json({ ok: true, data: { announcement: created } });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
