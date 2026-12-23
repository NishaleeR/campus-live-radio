'use strict';

const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function parseList(value, fallback = []) {
  if (!value) return fallback;
  return value
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function parseBool(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return value.toLowerCase() === 'true' || value === '1';
}

function parseIntSafe(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const defaultExternalUrl = process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000';

const env = {
  port: parseIntSafe(process.env.PORT, 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  appUrl: process.env.APP_URL || defaultExternalUrl,
  corsOrigin: process.env.CORS_ORIGIN || defaultExternalUrl,

  mongodbUri: process.env.MONGODB_URI || '',

  sessionSecret: process.env.SESSION_SECRET || '',
  cookieName: process.env.COOKIE_NAME || 'campus_radio_session',
  cookieSecure: parseBool(process.env.COOKIE_SECURE, process.env.NODE_ENV === 'production'),
  sessionExpiresDays: parseIntSafe(process.env.SESSION_EXPIRES_DAYS, 7),

  allowedEmailDomains: parseList(process.env.ALLOWED_EMAIL_DOMAINS, ['yourcollege.edu']),

  livekitUrl: process.env.LIVEKIT_URL || '',
  livekitApiKey: process.env.LIVEKIT_API_KEY || '',
  livekitApiSecret: process.env.LIVEKIT_API_SECRET || '',
  livekitRoomName: process.env.LIVEKIT_ROOM_NAME || 'campus-live-radio',

  emailMode: (process.env.EMAIL_MODE || 'console').toLowerCase(),
  emailVerificationTtlHours: parseIntSafe(process.env.EMAIL_VERIFICATION_TTL_HOURS, 24),
  brevoApiKey: process.env.BREVO_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || 'Campus Live Radio <no-reply@yourcollege.edu>',

  maxAudioUploadMb: parseIntSafe(process.env.MAX_AUDIO_UPLOAD_MB, 25),
  maxArtworkUploadMb: parseIntSafe(process.env.MAX_ARTWORK_UPLOAD_MB, 5),
};

function isRealValue(value, placeholderMarkers = []) {
  if (!value || !String(value).trim()) return false;
  return !placeholderMarkers.some((marker) => String(value).includes(marker));
}

function getConfigStatus() {
  const emailMode = (process.env.EMAIL_MODE || env.emailMode || 'console').toLowerCase();
  const brevoApiKey = process.env.BREVO_API_KEY ?? env.brevoApiKey;
  const emailFrom = process.env.EMAIL_FROM ?? env.emailFrom;

  return {
    nodeEnv: env.nodeEnv,
    mongodbConfigured: isRealValue(env.mongodbUri),
    sessionSecretConfigured: isRealValue(env.sessionSecret) && env.sessionSecret.length >= 16,
    livekitConfigured:
      isRealValue(env.livekitUrl, ['your-project.livekit.cloud']) &&
      isRealValue(env.livekitApiKey) &&
      isRealValue(env.livekitApiSecret),
    allowedEmailDomains: env.allowedEmailDomains,
    emailMode,
    brevoConfigured: isRealValue(brevoApiKey) && isRealValue(emailFrom, ['no-reply@yourcollege.edu']),
  };
}

module.exports = { env, getConfigStatus };
