'use strict';

const User = require('../models/User');
const { hashPassword, verifyPassword } = require('./authService');
const { logger } = require('../utils/logger');

/**
 * Ensures the admin (RJ) account defined in ADMIN_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD
 * exists in MongoDB. Safe and idempotent to call on every server startup (e.g. Render
 * free tier with no shell access).
 *
 * Security rules:
 * - Never hardcodes credentials.
 * - Never prints passwords.
 * - Never elevates an existing student account to admin.
 */
async function ensureAdminFromEnv(overrides = null) {
  const name = String(overrides?.name ?? process.env.ADMIN_NAME ?? '').trim();
  const email = String(overrides?.email ?? process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = String(overrides?.password ?? process.env.ADMIN_PASSWORD ?? '');

  if (!name || !email || !password) {
    logger.info('Startup admin seed skipped (ADMIN_NAME, ADMIN_EMAIL, or ADMIN_PASSWORD not set).');
    return { action: 'skipped', reason: 'missing_env' };
  }

  if (password.length < 8) {
    logger.warn('Startup admin seed skipped: ADMIN_PASSWORD must be at least 8 characters.');
    return { action: 'skipped', reason: 'weak_password' };
  }

  const existing = await User.findOne({ email }).select('+passwordHash');

  if (existing) {
    if (existing.role !== 'admin') {
      logger.warn(`Startup admin seed refused: ${email} belongs to a non-admin account.`);
      return { action: 'refused', reason: 'role_mismatch' };
    }

    const passwordMatches = await verifyPassword(password, existing.passwordHash);
    if (passwordMatches && existing.name === name && existing.emailVerified) {
      logger.info(`Startup admin check OK (already up to date): ${email}`);
      return { action: 'unchanged', email };
    }

    existing.name = name;
    if (!passwordMatches) {
      existing.passwordHash = await hashPassword(password);
    }
    existing.emailVerified = true;
    await existing.save();
    logger.info(`Updated existing admin account from env: ${email}`);
    return { action: 'updated', email };
  }

  const passwordHash = await hashPassword(password);
  await User.create({
    name,
    email,
    passwordHash,
    role: 'admin',
    emailVerified: true,
  });
  logger.info(`Created admin account from env: ${email}`);
  return { action: 'created', email };
}

module.exports = { ensureAdminFromEnv };
