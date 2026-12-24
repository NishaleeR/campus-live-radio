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
    .min(1, 'Registered Email Address is required.')
    .email('Enter a valid email address.')
    .max(180, 'Registered Email Address must be 180 characters or fewer.'),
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

    const verifyUrl = buildVerifyUrl(rawToken);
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

function buildVerifyUrl(rawToken) {
  const rawBase = String(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || env.appUrl || '').trim();
  const baseUrl = rawBase.replace(/\/+$/, '');
  return `${baseUrl}/verify-email.html?token=${encodeURIComponent(rawToken)}`;
}

async function checkVerificationToken(rawToken) {
  const cleaned = String(rawToken || '').trim();
  if (!cleaned || cleaned.length < 20) {
    throw new AppError(400, 'INVALID_TOKEN', 'This verification link is invalid or incomplete.');
  }

  const tokenHash = hashToken(cleaned);
  const activeMatch = await User.findOne({
    verificationTokenHash: tokenHash,
  }).select('+verificationTokenHash +verificationExpiresAt');

  if (activeMatch) {
    if (activeMatch.emailVerified) {
      throw new AppError(
        400,
        'TOKEN_ALREADY_USED',
        'This verification link has already been used. Your email is already verified — you can log in now.'
      );
    }

    if (!activeMatch.verificationExpiresAt || activeMatch.verificationExpiresAt.getTime() <= Date.now()) {
      throw new AppError(
        400,
        'TOKEN_EXPIRED',
        'This verification link has expired (links are valid for 24 hours). Please request a new verification link below.'
      );
    }

    return { user: activeMatch, tokenHash };
  }

  const usedMatch = await User.findOne({
    lastUsedVerificationTokenHash: tokenHash,
  }).select('emailVerified');

  if (usedMatch) {
    throw new AppError(
      400,
      'TOKEN_ALREADY_USED',
      'This verification link has already been used. Your email is already verified — you can log in now.'
    );
  }

  throw new AppError(
    400,
    'INVALID_TOKEN',
    'This verification link is invalid or was replaced by a newer link. Please request a fresh verification link below.'
  );
}

// Read-only token check so email scanners / prefetchers can NEVER consume a verification link.
router.get('/verify-email', verificationLimiter, async (req, res, next) => {
  try {
    await checkVerificationToken(req.query.token);
    return res.json({
      ok: true,
      data: {
        valid: true,
        requiresConfirmation: true,
        message: 'Tap "Confirm my email" below to verify your account.',
      },
    });
  } catch (err) {
    return next(err);
  }
});

// Actual single-use verification ONLY happens when the student taps "Confirm my email" (POST).
router.post('/verify-email', verificationLimiter, async (req, res, next) => {
  try {
    const rawToken = req.body?.token;
    const { user: activeMatch, tokenHash } = await checkVerificationToken(rawToken);

    // Atomic single-use transition prevents race conditions on double-tap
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
        verified: true,
        message: 'Your email has been verified. You can now log in to Campus Live Radio.',
      },
    });
  } catch (err) {
    return next(err);
  }
});

const RESEND_COOLDOWN_MS = 60 * 1000;

async function findStudentByStudentId(normalizedStudentId) {
  const exact = await User.findOne({ studentId: normalizedStudentId, role: 'student' }).select(
    '+verificationTokenHash +verificationExpiresAt +lastVerificationSentAt'
  );
  if (exact) return exact;
  return User.findOne({
    studentId: { $regex: `^${escapeRegex(normalizedStudentId)}$`, $options: 'i' },
    role: 'student',
  }).select('+verificationTokenHash +verificationExpiresAt +lastVerificationSentAt');
}

async function findStudentByEmail(normalizedEmail) {
  const exact = await User.findOne({ email: normalizedEmail, role: 'student' }).select(
    '+verificationTokenHash +verificationExpiresAt +lastVerificationSentAt'
  );
  if (exact) return exact;
  return User.findOne({
    email: { $regex: `^${escapeRegex(normalizedEmail)}$`, $options: 'i' },
    role: 'student',
  }).select('+verificationTokenHash +verificationExpiresAt +lastVerificationSentAt');
}

router.post(
  '/resend-verification',
  resendVerificationLimiter,
  validateBody(resendSchema),
  async (req, res, next) => {
    try {
      const normalizedStudentId = req.validatedBody.studentId.trim().toUpperCase();
      const normalizedEmail = req.validatedBody.email.trim().toLowerCase();

      const userByStudentId = await findStudentByStudentId(normalizedStudentId);

      // Case 2: Registration Number exists, but email differs -> send nothing
      if (userByStudentId && userByStudentId.email.trim().toLowerCase() !== normalizedEmail) {
        return next(
          new AppError(
            400,
            'EMAIL_MISMATCH',
            'Invalid email address. Please enter the email address used during registration.'
          )
        );
      }

      if (!userByStudentId) {
        const userByEmail = await findStudentByEmail(normalizedEmail);
        // Case 3: Email belongs to no student (and Case 2 does not apply) -> send nothing
        if (!userByEmail) {
          return next(
            new AppError(
              404,
              'ACCOUNT_NOT_FOUND',
              'No registered account found with this email address.'
            )
          );
        }
        // Email belongs to a student, but Registration Number does not match -> send nothing
        return next(
          new AppError(
            400,
            'REGISTRATION_NUMBER_MISMATCH',
            'Invalid Registration Number. Please enter the Registration Number used during registration.'
          )
        );
      }

      // Case 4: Matching account is already verified -> send nothing and offer login
      if (userByStudentId.emailVerified) {
        return next(
          new AppError(
            409,
            'ALREADY_VERIFIED',
            'Your email is already verified. Please log in to your account.'
          )
        );
      }

      // Enforce per-account 60-second cooldown before creating a new token
      const lastSentMs = userByStudentId.lastVerificationSentAt
        ? userByStudentId.lastVerificationSentAt.getTime()
        : 0;
      const elapsedMs = Date.now() - lastSentMs;
      if (lastSentMs > 0 && elapsedMs < RESEND_COOLDOWN_MS) {
        const waitSec = Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - elapsedMs) / 1000));
        return next(
          new AppError(
            429,
            'RESEND_COOLDOWN',
            `Please wait ${waitSec} seconds before requesting another verification link.`
          )
        );
      }

      // Save previous token metadata so a Brevo failure restores prior state cleanly
      const prevTokenHash = userByStudentId.verificationTokenHash;
      const prevExpiresAt = userByStudentId.verificationExpiresAt;
      const prevSentAt = userByStudentId.lastVerificationSentAt;

      // Create token ONLY after all validation & cooldown checks pass
      const { rawToken, tokenHash, expiresAt } = generateVerificationToken();
      userByStudentId.verificationTokenHash = tokenHash;
      userByStudentId.verificationExpiresAt = expiresAt;
      userByStudentId.lastVerificationSentAt = new Date();
      await userByStudentId.save();

      const verifyUrl = buildVerifyUrl(rawToken);

      try {
        // Send EXCLUSIVELY to the email stored in MongoDB, never directly from req.body
        await sendVerificationEmail({
          to: userByStudentId.email,
          name: userByStudentId.name,
          verifyUrl,
        });
      } catch (emailErr) {
        userByStudentId.verificationTokenHash = prevTokenHash;
        userByStudentId.verificationExpiresAt = prevExpiresAt;
        userByStudentId.lastVerificationSentAt = prevSentAt;
        await userByStudentId.save().catch(() => {});
        return next(emailErr);
      }

      // Case 1: Sent successfully (never return any token or link in response)
      return res.json({
        ok: true,
        data: {
          message: 'Verification link has been sent to your registered email address.',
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
