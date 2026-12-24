'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const { AppError } = require('../utils/errors');

const BCRYPT_ROUNDS = 12;

function getSessionSecret() {
  const secret = process.env.SESSION_SECRET || env.sessionSecret || '';
  if (!secret || secret.length < 16) {
    throw new AppError(
      503,
      'SESSION_NOT_CONFIGURED',
      'SESSION_SECRET is not configured in .env (must be at least 16 characters; generate with: openssl rand -hex 32).'
    );
  }
  return secret;
}

function getAllowedEmailDomains() {
  const raw = process.env.ALLOWED_EMAIL_DOMAINS;
  if (raw) {
    return raw
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
  }
  return env.allowedEmailDomains;
}

function isAllowedEmailDomain(email) {
  const normalized = String(email || '').trim().toLowerCase();
  const atIdx = normalized.lastIndexOf('@');
  if (atIdx < 1) return false;
  const domain = normalized.slice(atIdx + 1);
  return getAllowedEmailDomains().includes(domain);
}

async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

function isBcryptHash(value) {
  return typeof value === 'string' && /^\$2[aby]\$\d{2}\$.{53}$/.test(value);
}

async function verifyPassword(password, passwordHash) {
  if (typeof password !== 'string' || !password) return false;
  if (!isBcryptHash(passwordHash)) return false;
  return bcrypt.compare(password, passwordHash);
}

function generateVerificationToken() {
  const parsedTtl = Number.parseFloat(process.env.EMAIL_VERIFICATION_TTL_HOURS);
  const ttlHours =
    Number.isFinite(parsedTtl) && parsedTtl > 0
      ? parsedTtl
      : env.emailVerificationTtlHours || 24;
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
  return { rawToken, tokenHash, expiresAt };
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function signSessionToken(user) {
  const secret = getSessionSecret();
  return jwt.sign(
    {
      sub: String(user._id || user.id),
      role: user.role,
      name: user.name,
      email: user.email,
    },
    secret,
    { expiresIn: `${env.sessionExpiresDays}d` }
  );
}

function verifySessionToken(token) {
  const secret = getSessionSecret();
  return jwt.verify(token, secret);
}

function getCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true' || env.cookieSecure,
    maxAge: env.sessionExpiresDays * 24 * 60 * 60 * 1000,
    path: '/',
  };
}

function setSessionCookie(res, user) {
  const token = signSessionToken(user);
  res.cookie(env.cookieName, token, getCookieOptions());
  return token;
}

function clearSessionCookie(res) {
  res.clearCookie(env.cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true' || env.cookieSecure,
    path: '/',
  });
}

module.exports = {
  getSessionSecret,
  getAllowedEmailDomains,
  isAllowedEmailDomain,
  isBcryptHash,
  hashPassword,
  verifyPassword,
  generateVerificationToken,
  hashToken,
  signSessionToken,
  verifySessionToken,
  setSessionCookie,
  clearSessionCookie,
};
