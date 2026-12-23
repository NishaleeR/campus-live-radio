'use strict';

const rateLimit = require('express-rate-limit');

function makeLimiter({ windowMs, max, message, skipInTest = false }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => skipInTest && process.env.DISABLE_RATE_LIMIT === 'true',
    handler(req, res) {
      res.status(429).json({
        ok: false,
        error: {
          code: 'RATE_LIMITED',
          message,
        },
      });
    },
  });
}

const loginLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: 'Too many login attempts. Please wait 15 minutes and try again.',
});

const registerLimiter = makeLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: 'Too many registration requests. Please try again later.',
});

const verificationLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many verification requests. Please try again later.',
});

const uploadLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many uploads. Please slow down.',
});

module.exports = {
  loginLimiter,
  registerLimiter,
  verificationLimiter,
  uploadLimiter,
};
