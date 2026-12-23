'use strict';

const nodemailer = require('nodemailer');
const { env, getConfigStatus } = require('../config/env');
const { logger } = require('../utils/logger');

let cachedTransporter = null;

function getTransporter() {
  if (cachedTransporter) return cachedTransporter;
  cachedTransporter = nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.secure,
    auth: {
      user: env.smtp.user,
      pass: env.smtp.pass,
    },
  });
  return cachedTransporter;
}

async function sendVerificationEmail({ to, name, verifyUrl }) {
  const mode = (process.env.EMAIL_MODE || env.emailMode || 'console').toLowerCase();

  if (mode === 'smtp') {
    const status = getConfigStatus();
    if (!status.smtpConfigured) {
      logger.warn('EMAIL_MODE=smtp but SMTP credentials are missing; falling back to console log');
    } else {
      const transporter = getTransporter();
      await transporter.sendMail({
        from: env.smtp.from,
        to,
        subject: 'Verify your Campus Live Radio email',
        text: `Hi ${name},\n\nVerify your Campus Live Radio account by opening this link:\n${verifyUrl}\n\nThis link expires in ${env.emailVerificationTtlHours} hours.\n`,
        html: `<p>Hi ${escapeHtmlBasic(name)},</p><p>Verify your Campus Live Radio account by clicking the link below:</p><p><a href="${encodeURI(verifyUrl)}">Verify Email Address</a></p><p>This link expires in ${env.emailVerificationTtlHours} hours.</p>`,
      });
      logger.info('Verification email sent via SMTP', { to });
      return { mode: 'smtp', sent: true };
    }
  }

  logger.info('=== EMAIL VERIFICATION LINK (console mode) ===');
  logger.info(`To: ${to} | Name: ${name}`);
  logger.info(`Verify URL: ${verifyUrl}`);
  logger.info('==============================================');
  return { mode: 'console', sent: true };
}

function escapeHtmlBasic(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = { sendVerificationEmail };
