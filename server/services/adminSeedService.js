'use strict';

const mongoose = require('mongoose');
const User = require('../models/User');
const { hashPassword, verifyPassword, isBcryptHash } = require('./authService');
const { logger } = require('../utils/logger');

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripLineBreaks(value) {
  return String(value ?? '').replace(/^[\r\n]+|[\r\n]+$/g, '');
}

/**
 * Ensures the admin (RJ) account defined in ADMIN_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD
 * exists in MongoDB. Safe and idempotent to call on every server startup (e.g. Render
 * free tier with no shell access).
 *
 * Security rules:
 * - Never applies ALLOWED_EMAIL_DOMAINS (admins may use any valid email domain).
 * - Never hardcodes credentials.
 * - Never prints passwords.
 * - Never elevates an existing student account to admin.
 */
async function ensureAdminFromEnv(overrides = null) {
  const name = stripLineBreaks(overrides?.name ?? process.env.ADMIN_NAME ?? '').trim();
  const email = stripLineBreaks(overrides?.email ?? process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const rawPassword = stripLineBreaks(overrides?.password ?? process.env.ADMIN_PASSWORD ?? '');
  const dbName = mongoose.connection?.name || 'unknown';

  if (!name || !email || !rawPassword) {
    logger.info('Startup admin seed skipped (ADMIN_NAME, ADMIN_EMAIL, or ADMIN_PASSWORD not set).', { dbName });
    return { action: 'skipped', reason: 'missing_env' };
  }

  if (rawPassword !== rawPassword.trim()) {
    logger.warn('ADMIN_PASSWORD contains leading or trailing spaces; verify your env value in Render/dashboard.');
  }

  if (rawPassword.length < 8) {
    logger.warn('Startup admin seed skipped: ADMIN_PASSWORD must be at least 8 characters.', { dbName });
    return { action: 'skipped', reason: 'weak_password' };
  }

  let existing = await User.findOne({ email }).select('+passwordHash');
  if (!existing) {
    // Handle manually inserted mixed-case email records in MongoDB
    existing = await User.findOne({
      email: { $regex: `^${escapeRegex(email)}$`, $options: 'i' },
    }).select('+passwordHash');
  }

  if (existing) {
    if (existing.role !== 'admin') {
      logger.warn(`Startup admin seed refused: ${email} belongs to a non-admin account.`, { dbName });
      return { action: 'refused', reason: 'role_mismatch' };
    }

    const hashValid = isBcryptHash(existing.passwordHash);
    const passwordMatches = hashValid ? await verifyPassword(rawPassword, existing.passwordHash) : false;
    const emailNormalized = existing.email === email;

    if (passwordMatches && existing.name === name && existing.emailVerified && emailNormalized) {
      logger.info(`Startup admin check OK (already up to date): ${email}`, { dbName });
      return { action: 'unchanged', email };
    }

    existing.name = name;
    existing.email = email;
    if (!passwordMatches) {
      existing.passwordHash = await hashPassword(rawPassword);
    }
    existing.emailVerified = true;
    await existing.save();
    logger.info(`Updated existing admin account from env: ${email}`, {
      dbName,
      rehashedPassword: !passwordMatches,
    });
    return { action: 'updated', email };
  }

  const passwordHash = await hashPassword(rawPassword);
  await User.create({
    name,
    email,
    passwordHash,
    role: 'admin',
    emailVerified: true,
  });
  logger.info(`Created admin account from env: ${email}`, { dbName });
  return { action: 'created', email };
}

module.exports = { ensureAdminFromEnv };
