'use strict';

const User = require('../models/User');
const { env } = require('../config/env');
const { verifySessionToken } = require('../services/authService');
const { AppError } = require('../utils/errors');

function parseCookieHeader(cookieHeader = '') {
  const out = {};
  if (!cookieHeader) return out;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

async function resolveUserFromToken(token) {
  if (!token) return null;
  let payload;
  try {
    payload = verifySessionToken(token);
  } catch (err) {
    if (err instanceof AppError) throw err;
    return null;
  }
  if (!payload || !payload.sub) return null;
  const user = await User.findById(payload.sub);
  if (!user) return null;
  if (user.role === 'student' && !user.emailVerified) return null;
  return user;
}

async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.[env.cookieName];
    if (!token) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required. Please log in.'));
    }
    const user = await resolveUserFromToken(token);
    if (!user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Session expired or invalid. Please log in again.'));
    }
    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.'));
    }
    return next();
  };
}

module.exports = {
  parseCookieHeader,
  resolveUserFromToken,
  requireAuth,
  requireRole,
};
