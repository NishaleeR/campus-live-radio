'use strict';

const { env } = require('../config/env');
const { AppError } = require('../utils/errors');
const { logger } = require('../utils/logger');

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';
const DEFAULT_SENDER_NAME = 'Campus Live Radio';

function stripLineBreaks(value) {
  return String(value ?? '').replace(/^[\r\n]+|[\r\n]+$/g, '').trim();
}

/**
 * Parses EMAIL_FROM formatted as either:
 *   "Campus Live Radio <sender@domain.com>"
 *   or "sender@domain.com"
 */
function parseEmailFrom(rawFrom) {
  const cleaned = stripLineBreaks(rawFrom).replace(/^["']|["']$/g, '');
  if (!cleaned) return null;

  const angleMatch = cleaned.match(/^([^<]+)<([^>]+)>$/);
  if (angleMatch) {
    const name = angleMatch[1].trim().replace(/^["']|["']$/g, '') || DEFAULT_SENDER_NAME;
    const email = angleMatch[2].trim().toLowerCase();
    if (!email.includes('@')) return null;
    return { name, email };
  }

  const email = cleaned.toLowerCase();
  if (!email.includes('@')) return null;
  return { name: DEFAULT_SENDER_NAME, email };
}

function escapeHtmlBasic(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildVerificationEmailContent({ name, verifyUrl, ttlHours }) {
  const safeName = escapeHtmlBasic(name);
  const safeHref = escapeHtmlBasic(verifyUrl);

  const textContent = [
    `Hi ${name},`,
    '',
    'Thanks for registering for Campus Live Radio.',
    'Open the link below and tap "Confirm my email" to verify your college email address:',
    '',
    "If the button doesn't open, copy this link and paste it into your browser.",
    verifyUrl,
    '',
    `This link can only be used once and expires in ${ttlHours} hours.`,
    'If you did not create this account, you can safely ignore this email.',
  ].join('\n');

  const htmlContent = `
    <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; background: #0a1024; color: #f1f5f9; padding: 32px; border-radius: 12px; border: 1px solid #1e293b;">
      <h2 style="margin: 0 0 12px; color: #67e8f9;">Campus Live Radio</h2>
      <p style="margin: 0 0 16px; color: #e2e8f0;">Hi ${safeName},</p>
      <p style="margin: 0 0 24px; color: #cbd5e1; line-height: 1.5;">
        Thanks for registering! Tap the button below and then choose <strong>Confirm my email</strong> to activate your listener account.
      </p>
      <p style="margin: 0 0 24px;">
        <a href="${safeHref}" style="display: inline-block; padding: 12px 24px; border-radius: 8px; background: #3b82f6; color: #ffffff; text-decoration: none; font-weight: bold;">
          Verify Email Address
        </a>
      </p>
      <p style="margin: 0 0 8px; font-size: 13px; color: #94a3b8;">
        If the button doesn't open, copy this link and paste it into your browser.
      </p>
      <p style="margin: 0 0 20px; font-size: 12px; word-break: break-all; color: #67e8f9; user-select: all;">
        ${safeHref}
      </p>
      <p style="margin: 0; font-size: 12px; color: #94a3b8;">
        This link works once and expires in ${ttlHours} hours. If you did not create this account, you can ignore this email.
      </p>
    </div>
  `.trim();

  return {
    subject: 'Verify your Campus Live Radio email',
    textContent,
    htmlContent,
  };
}

/**
 * Sends a verification email using either:
 *   - EMAIL_MODE=brevo   (HTTPS API — works on Render free plan, never logs API key or link)
 *   - EMAIL_MODE=console (local dev/testing — logs link to server console)
 */
async function sendVerificationEmail({ to, name, verifyUrl, fetchImpl = null }) {
  const mode = stripLineBreaks(process.env.EMAIL_MODE || env.emailMode || 'console').toLowerCase();
  const ttlHours = env.emailVerificationTtlHours || 24;

  if (mode === 'brevo') {
    const apiKey = stripLineBreaks(process.env.BREVO_API_KEY ?? env.brevoApiKey);
    const sender = parseEmailFrom(process.env.EMAIL_FROM ?? env.emailFrom);

    if (!apiKey) {
      logger.error('EMAIL_MODE=brevo but BREVO_API_KEY is missing.');
      throw new AppError(
        503,
        'EMAIL_NOT_CONFIGURED',
        'Email service is not configured yet. Please contact the radio admin.'
      );
    }

    if (!sender) {
      logger.error('EMAIL_MODE=brevo but EMAIL_FROM is missing or invalid.');
      throw new AppError(
        503,
        'EMAIL_NOT_CONFIGURED',
        'Sender email address is not configured yet. Please contact the radio admin.'
      );
    }

    const { subject, textContent, htmlContent } = buildVerificationEmailContent({
      name,
      verifyUrl,
      ttlHours,
    });

    const httpFetch = fetchImpl || globalThis.fetch;
    let response;
    try {
      response = await httpFetch(BREVO_API_URL, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'api-key': apiKey,
        },
        body: JSON.stringify({
          sender,
          to: [{ email: to, name }],
          subject,
          textContent,
          htmlContent,
        }),
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      // Never log apiKey or verifyUrl
      logger.error('Brevo API request failed', { error: err?.name || 'FetchError' });
      throw new AppError(
        502,
        'EMAIL_SEND_FAILED',
        'Unable to send verification email right now. Please try again shortly.'
      );
    }

    if (!response.ok) {
      let errorCode = 'unknown';
      try {
        const errBody = await response.json();
        if (errBody && typeof errBody.code === 'string') {
          errorCode = errBody.code;
        }
      } catch (_err) {
        // Ignore non-JSON error body
      }
      // Never log apiKey, verifyUrl, or raw body
      logger.error('Brevo API rejected verification email', {
        status: response.status,
        code: errorCode,
      });
      throw new AppError(
        502,
        'EMAIL_SEND_FAILED',
        'Unable to send verification email right now. Please try again shortly.'
      );
    }

    let messageId = null;
    try {
      const data = await response.json();
      messageId = data?.messageId || null;
    } catch (_err) {
      // Optional response field
    }

    // Never log apiKey or verifyUrl in brevo mode
    logger.info('Verification email sent via Brevo', { to, messageId });
    return { mode: 'brevo', sent: true, messageId };
  }

  if (mode !== 'console') {
    logger.error('Unsupported EMAIL_MODE configured', { mode });
    throw new AppError(
      503,
      'EMAIL_NOT_CONFIGURED',
      'Email service mode is invalid. Use EMAIL_MODE=brevo or EMAIL_MODE=console.'
    );
  }

  logger.info('=== EMAIL VERIFICATION LINK (console mode) ===');
  logger.info(`To: ${to} | Name: ${name}`);
  logger.info(`Verify URL: ${verifyUrl}`);
  logger.info(`Expires in: ${ttlHours} hours (single-use)`);
  logger.info('==============================================');
  return { mode: 'console', sent: true };
}

module.exports = {
  BREVO_API_URL,
  parseEmailFrom,
  buildVerificationEmailContent,
  sendVerificationEmail,
};
