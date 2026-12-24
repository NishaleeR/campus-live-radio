'use strict';

const express = require('express');
const mongoose = require('mongoose');
const { z } = require('zod');
const User = require('../models/User');
const { env } = require('../config/env');
const { AppError } = require('../utils/errors');
const { logger } = require('../utils/logger');
const {
  isAllowedEmailDomain,
  getAllowedEmailDomains,
  hashPassword,
  verifyPassword,
  generateVerificationToken,
  hashToken,
  setSessionCookie,
  clearSessionCookie,
} = require('../services/authService');
const { sendVerificationEmail } = require('../services/emailService');
const { requireAuth } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const {
  loginLimiter,
  registerLimiter,
  verificationLimiter,
  resendVerificationLimiter,
} = require('../middleware/rateLimit');

const router = express.Router();

const registerSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Full Name is required.')
      .min(2, 'Full Name must be at least 2 characters.')
      .max(120, 'Full Name must be 120 characters or fewer.'),
    studentId: z
      .string()
      .trim()
      .min(1, 'Registration Number is required.')
      .min(3, 'Registration Number must be at least 3 characters.')
      .max(64, 'Registration Number must be 64 characters or fewer.')
      .regex(/^[A-Za-z0-9._-]+$/, 'Registration Number can only contain letters, numbers, dots, underscores, or hyphens.'),
    email: z
      .string()
      .trim()
      .min(1, 'College Email is required.')
      .email('Enter a valid college email address.')
      .max(180, 'College Email must be 180 characters or fewer.'),
    password: z
      .string()
      .regex(/\S/, 'Password is required.')
      .min(8, 'Password must be at least 8 characters.')
      .max(128, 'Password must be 128 characters or fewer.')
      .regex(/[A-Z]/, 'Password must include at least one uppercase letter.')
      .regex(/[a-z]/, 'Password must include at least one lowercase letter.')
      .regex(/[0-9]/, 'Password must include at least one number.')
      .regex(/[^A-Za-z0-9]/, 'Password must include at least one special character.'),
    confirmPassword: z
      .string()
      .refine((val) => val.trim().length > 0, 'Confirm Password is required.'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
});

const resendSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
});

router.post('/register', registerLimiter, validateBody(registerSchema), async (req, res, next) => {
  try {
    const { name, studentId, email, password } = req.validatedBody;
    const normalizedEmail = email.toLowerCase();
    const normalizedStudentId = studentId.toUpperCase();

    if (!isAllowedEmailDomain(normalizedEmail)) {
      const allowed = getAllowedEmailDomains().join(', ');
      return next(
        new AppError(
          400,
          'EMAIL_DOMAIN_NOT_ALLOWED',
          `Only college emails from ${allowed} are allowed to register.`
        )
      );
    }

    const existing = await User.findOne({
      $or: [{ email: normalizedEmail }, { studentId: normalizedStudentId }],
    });
    if (existing) {
      if (existing.email === normalizedEmail) {
        return next(new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.'));
      }
      return next(new AppError(409, 'STUDENT_ID_EXISTS', 'An account with this Registration Number already exists.'));
    }

    const passwordHash = await hashPassword(password);
    const { rawToken, tokenHash, expiresAt } = generateVerificationToken();

    const user = await User.create({
      name,
      studentId: normalizedStudentId,
      email: normalizedEmail,
      passwordHash,
      role: 'student',
      emailVerified: false,
      verificationTokenHash: tokenHash,
      verificationExpiresAt: expiresAt,
      lastVerificationSentAt: new Date(),
    });

    const baseUrl = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || env.appUrl;
    const verifyUrl = `${baseUrl.replace(/\/$/, '')}/verify-email.html?token=${rawToken}`;
    try {
      await sendVerificationEmail({ to: normalizedEmail, name, verifyUrl });
    } catch (emailErr) {
      // Avoid leaving a dead unverified account if the email API fails on signup
      await User.deleteOne({ _id: user._id }).catch(() => {});
      return next(emailErr);
    }

    return res.status(201).json({
      ok: true,
      data: {
        message: 'Registration successful! Please check your inbox for the verification link (expires in 24 hours).',
        user: user.toSafeJSON(),
      },
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return next(new AppError(409, 'DUPLICATE_ACCOUNT', 'Email or Registration Number is already registered.'));
    }
    return next(err);
  }
});

router.get('/verify-email', verificationLimiter, async (req, res, next) => {
  try {
    const rawToken = String(req.query.token || '').trim();
    if (!rawToken || rawToken.length < 20) {
      return next(new AppError(400, 'INVALID_TOKEN', 'This verification link is invalid or incomplete.'));
    }

    const tokenHash = hashToken(rawToken);
    const activeMatch = await User.findOne({
      verificationTokenHash: tokenHash,
    }).select('+verificationTokenHash +verificationExpiresAt');

    if (activeMatch) {
      if (activeMatch.emailVerified) {
        return next(
          new AppError(
            400,
            'TOKEN_ALREADY_USED',
            'This verification link has already been used. Your email is already verified — you can log in now.'
          )
        );
      }

      if (!activeMatch.verificationExpiresAt || activeMatch.verificationExpiresAt.getTime() <= Date.now()) {
        return next(
          new AppError(
            400,
            'TOKEN_EXPIRED',
            'This verification link has expired (links are valid for 24 hours). Please request a new verification link below.'
          )
        );
      }

      // Atomic single-use transition prevents race conditions on double-click
      const updated = await User.findOneAndUpdate(
        {
          _id: activeMatch._id,
          verificationTokenHash: tokenHash,
          emailVerified: false,
          verificationExpiresAt: { $gt: new Date() },
        },
        {
          $set: {
            emailVerified: true,
            verificationTokenHash: null,
            verificationExpiresAt: null,
            lastUsedVerificationTokenHash: tokenHash,
          },
        },
        { new: true }
      );

      if (!updated) {
        return next(
          new AppError(
            400,
            'TOKEN_ALREADY_USED',
            'This verification link has already been used. Your email is already verified — you can log in now.'
          )
        );
      }

      return res.json({
        ok: true,
        data: {
          message: 'Your email has been verified. You can now log in to Campus Live Radio.',
        },
      });
    }

    const usedMatch = await User.findOne({
      lastUsedVerificationTokenHash: tokenHash,
    }).select('emailVerified');

    if (usedMatch) {
      return next(
        new AppError(
          400,
          'TOKEN_ALREADY_USED',
          'This verification link has already been used. Your email is already verified — you can log in now.'
        )
      );
    }

    return next(
      new AppError(
        400,
        'INVALID_TOKEN',
        'This verification link is invalid or was replaced by a newer link. Please request a fresh verification link below.'
      )
    );
  } catch (err) {
    return next(err);
  }
});

const RESEND_COOLDOWN_MS = 60 * 1000;

router.post(
  '/resend-verification',
  resendVerificationLimiter,
  validateBody(resendSchema),
  async (req, res, next) => {
    try {
      const normalizedEmail = req.validatedBody.email.toLowerCase();
      const user = await User.findOne({ email: normalizedEmail, role: 'student' }).select(
        '+lastVerificationSentAt'
      );

      if (user && !user.emailVerified) {
        const lastSentMs = user.lastVerificationSentAt ? user.lastVerificationSentAt.getTime() : 0;
        if (Date.now() - lastSentMs >= RESEND_COOLDOWN_MS) {
          const { rawToken, tokenHash, expiresAt } = generateVerificationToken();
          user.verificationTokenHash = tokenHash;
          user.verificationExpiresAt = expiresAt;
          user.lastVerificationSentAt = new Date();
          await user.save();

          const baseUrl = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || env.appUrl;
          const verifyUrl = `${baseUrl.replace(/\/$/, '')}/verify-email.html?token=${rawToken}`;
          await sendVerificationEmail({ to: user.email, name: user.name, verifyUrl });
        }
      }

      // Generic message prevents account enumeration
      return res.json({
        ok: true,
        data: {
          message: 'If that unverified student account exists, a new verification link has been sent (valid for 24 hours).',
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function findUserByEmail(normalizedEmail) {
  const exact = await User.findOne({ email: normalizedEmail }).select('+passwordHash');
  if (exact) return exact;
  return User.findOne({
    email: { $regex: `^${escapeRegex(normalizedEmail)}$`, $options: 'i' },
  }).select('+passwordHash');
}

router.post('/login', loginLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const normalizedEmail = req.validatedBody.email.toLowerCase();
    const user = await findUserByEmail(normalizedEmail);

    if (!user) {
      return next(new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.'));
    }

    const valid = await verifyPassword(req.validatedBody.password, user.passwordHash);
    if (!valid) {
      return next(new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.'));
    }

    // Password matched an admin account submitted on the Student Login tab
    if (user.role !== 'student') {
      return next(
        new AppError(
          403,
          'USE_ADMIN_LOGIN',
          'This is an admin account. Please sign in using the RJ Admin Login tab.'
        )
      );
    }

    if (!user.emailVerified) {
      return next(
        new AppError(
          403,
          'EMAIL_NOT_VERIFIED',
          'Please verify your email address before logging in. Check your inbox or server console.'
        )
      );
    }

    setSessionCookie(res, user);
    return res.json({
      ok: true,
      data: { user: user.toSafeJSON() },
    });
  } catch (err) {
    return next(err);
  }
});

// Admin login intentionally does NOT apply ALLOWED_EMAIL_DOMAINS (admins may use any domain).
router.post('/admin/login', loginLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const normalizedEmail = req.validatedBody.email.toLowerCase();
    const dbName = mongoose.connection?.name || 'unknown';
    const user = await findUserByEmail(normalizedEmail);

    if (!user) {
      logger.warn('Admin login failed: user not found', { email: normalizedEmail, dbName });
      return next(new AppError(401, 'INVALID_CREDENTIALS', 'Invalid admin email or password.'));
    }

    if (user.role !== 'admin') {
      logger.warn('Admin login failed: account is not admin', { email: normalizedEmail, role: user.role, dbName });
      return next(new AppError(401, 'INVALID_CREDENTIALS', 'Invalid admin email or password.'));
    }

    if (!user.passwordHash) {
      logger.warn('Admin login failed: missing passwordHash on admin record', { email: normalizedEmail, dbName });
      return next(new AppError(401, 'INVALID_CREDENTIALS', 'Invalid admin email or password.'));
    }

    const valid = await verifyPassword(req.validatedBody.password, user.passwordHash);
    if (!valid) {
      logger.warn('Admin login failed: password mismatch', {
        email: normalizedEmail,
        dbName,
        inputHasOuterSpace: req.validatedBody.password !== req.validatedBody.password.trim(),
      });
      return next(new AppError(401, 'INVALID_CREDENTIALS', 'Invalid admin email or password.'));
    }

    setSessionCookie(res, user);
    return res.json({
      ok: true,
      data: { user: user.toSafeJSON() },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true, data: { message: 'Logged out successfully.' } });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ ok: true, data: { user: req.user.toSafeJSON() } });
});

module.exports = router;
