'use strict';

const express = require('express');
const crypto = require('node:crypto');
const Broadcast = require('../models/Broadcast');
const { env } = require('../config/env');
const { requireAuth } = require('../middleware/auth');
const { createRadioToken } = require('../services/livekitService');
const { AppError } = require('../utils/errors');

const router = express.Router();

router.post('/token', requireAuth, async (req, res, next) => {
  try {
    const active = await Broadcast.findOne({ status: 'live' });
    const roomName = active?.livekitRoom || env.livekitRoomName;

    // Students can only subscribe when there is an active broadcast
    if (req.user.role !== 'admin' && !active) {
      return next(new AppError(409, 'OFF_AIR', 'THE RADIO IS CURRENTLY OFF AIR'));
    }

    const sessionSuffix = crypto.randomBytes(3).toString('hex');
    const result = await createRadioToken({
      user: {
        id: String(req.user._id),
        name: req.user.name,
        role: req.user.role,
      },
      roomName,
      sessionSuffix,
    });

    return res.json({ ok: true, data: result });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
