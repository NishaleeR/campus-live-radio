'use strict';

const { AccessToken, RoomServiceClient, TrackSource } = require('livekit-server-sdk');
const { env, getConfigStatus } = require('../config/env');
const { AppError } = require('../utils/errors');
const { logger } = require('../utils/logger');

function assertLivekitConfigured(overrides = null) {
  const apiKey = overrides?.apiKey ?? env.livekitApiKey;
  const apiSecret = overrides?.apiSecret ?? env.livekitApiSecret;
  const url = overrides?.url ?? env.livekitUrl;
  const status = getConfigStatus();

  if (!overrides && !status.livekitConfigured) {
    throw new AppError(
      503,
      'LIVEKIT_NOT_CONFIGURED',
      'LiveKit Cloud credentials are not configured. Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET in .env.'
    );
  }
  if (!apiKey || !apiSecret || !url) {
    throw new AppError(
      503,
      'LIVEKIT_NOT_CONFIGURED',
      'Missing LiveKit URL, API key, or API secret.'
    );
  }
  return { url, apiKey, apiSecret };
}

function getHttpUrl(wsUrl) {
  return wsUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
}

/**
 * Generates a role-scoped LiveKit AccessToken.
 * - admin: publish audio ONLY (MICROPHONE source), subscribe, NO publishData
 * - student: subscribe ONLY (canPublish: false, canPublishData: false)
 */
async function createRadioToken({
  user,
  roomName = env.livekitRoomName,
  ttlSeconds = 60 * 60 * 2,
  sessionSuffix = '',
  credentials = null,
}) {
  if (!user || !user.id || !user.role) {
    throw new AppError(400, 'INVALID_USER', 'User identity and role are required for token generation.');
  }

  const { url, apiKey, apiSecret } = assertLivekitConfigured(credentials);
  const isAdmin = user.role === 'admin';
  const identityBase = isAdmin ? `rj-${user.id}` : `student-${user.id}`;
  const identity = sessionSuffix ? `${identityBase}-${sessionSuffix}` : identityBase;

  const token = new AccessToken(apiKey, apiSecret, {
    identity,
    name: user.name || (isAdmin ? 'Campus RJ' : 'Student Listener'),
    ttl: ttlSeconds,
    metadata: JSON.stringify({ role: user.role, userId: String(user.id) }),
  });

  if (isAdmin) {
    token.addGrant({
      room: roomName,
      roomJoin: true,
      roomCreate: true,
      canPublish: true,
      canPublishSources: [TrackSource.MICROPHONE],
      canSubscribe: true,
      canPublishData: false,
      hidden: false,
    });
  } else {
    token.addGrant({
      room: roomName,
      roomJoin: true,
      roomCreate: false,
      canPublish: false,
      canPublishSources: [],
      canSubscribe: true,
      canPublishData: false,
      hidden: false,
    });
  }

  const jwt = await token.toJwt();
  return {
    token: jwt,
    url,
    roomName,
    identity,
    role: user.role,
    canPublish: isAdmin,
  };
}

/**
 * Closes a LiveKit room on broadcast end. Fails softly if LiveKit isn't configured
 * or the room has already been closed.
 */
async function closeRoom(roomName = env.livekitRoomName) {
  if (!getConfigStatus().livekitConfigured) {
    logger.warn('Skipping LiveKit closeRoom: LiveKit credentials not configured', { roomName });
    return { closed: false, reason: 'not_configured' };
  }
  try {
    const client = new RoomServiceClient(
      getHttpUrl(env.livekitUrl),
      env.livekitApiKey,
      env.livekitApiSecret
    );
    await client.deleteRoom(roomName);
    logger.info('Closed LiveKit room', { roomName });
    return { closed: true };
  } catch (err) {
    const msg = err?.message || String(err);
    if (/not found|404/i.test(msg)) {
      return { closed: true, alreadyGone: true };
    }
    logger.warn('Failed to delete LiveKit room', { roomName, error: msg });
    return { closed: false, reason: msg };
  }
}

module.exports = {
  createRadioToken,
  closeRoom,
  assertLivekitConfigured,
  getHttpUrl,
};
