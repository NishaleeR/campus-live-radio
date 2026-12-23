'use strict';

const express = require('express');
const { z } = require('zod');
const { requireAuth } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');

const router = express.Router();

const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120),
});

router.get('/', requireAuth, (req, res) => {
  res.json({
    ok: true,
    data: { profile: req.user.toSafeJSON() },
  });
});

router.patch('/', requireAuth, validateBody(updateProfileSchema), async (req, res, next) => {
  try {
    req.user.name = req.validatedBody.name;
    await req.user.save();
    res.json({
      ok: true,
      data: { profile: req.user.toSafeJSON() },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
