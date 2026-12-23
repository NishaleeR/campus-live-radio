'use strict';

const { env } = require('../config/env');
const { parseCookieHeader, resolveUserFromToken } = require('../middleware/auth');
const { logger } = require('../utils/logger');

function setupSockets(io, broadcastState) {
  // Authenticate every Socket.IO connection via httpOnly session cookie
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers?.cookie || '');
      const token = cookies[env.cookieName];
      if (!token) {
        return next(new Error('UNAUTHORIZED'));
      }
      const user = await resolveUserFromToken(token);
      if (!user) {
        return next(new Error('UNAUTHORIZED'));
      }
      socket.user = user;
      return next();
    } catch (_err) {
      return next(new Error('UNAUTHORIZED'));
    }
  });

  function requireSocketAdmin(socket, ack) {
    if (!socket.user || socket.user.role !== 'admin') {
      const err = { code: 'FORBIDDEN', message: 'Admin privileges required for this event.' };
      socket.emit('admin:error', err);
      if (typeof ack === 'function') ack({ ok: false, error: err });
      return false;
    }
    return true;
  }

  io.on('connection', async (socket) => {
    const user = socket.user;
    logger.info('Socket connected', { socketId: socket.id, userId: String(user._id), role: user.role });

    broadcastState.registerConnection(socket, user);

    // Always send the true server broadcast state on every connect & reconnect
    try {
      const snapshot = await broadcastState.buildSnapshot();
      socket.emit('broadcast:state', snapshot);
    } catch (err) {
      logger.error(`Failed to send initial broadcast state: ${err.message}`);
    }

    // Client can explicitly request state re-sync on reconnect
    socket.on('broadcast:sync', async (ack) => {
      try {
        const snapshot = await broadcastState.buildSnapshot();
        socket.emit('broadcast:state', snapshot);
        if (typeof ack === 'function') ack({ ok: true, data: snapshot });
      } catch (_err) {
        if (typeof ack === 'function') ack({ ok: false });
      }
    });

    // Admin-only: speaking indicator (throttled client-side ~150ms)
    socket.on('rj:speaking', (payload = {}, ack) => {
      if (!requireSocketAdmin(socket, ack)) return;
      broadcastState.setRjSpeaking({
        speaking: Boolean(payload.speaking),
        level: Number(payload.level) || 0,
      });
      if (typeof ack === 'function') ack({ ok: true });
    });

    // Admin-only: mixer mode & mic mute sync
    socket.on('admin:set-mode', async (payload = {}, ack) => {
      if (!requireSocketAdmin(socket, ack)) return;
      try {
        const snapshot = await broadcastState.setMode({
          mode: payload.mode,
          micMuted: typeof payload.micMuted === 'boolean' ? payload.micMuted : undefined,
        });
        if (typeof ack === 'function') ack({ ok: true, data: snapshot });
      } catch (err) {
        const error = { code: err.code || 'MODE_ERROR', message: err.message };
        socket.emit('admin:error', error);
        if (typeof ack === 'function') ack({ ok: false, error });
      }
    });

    // Admin-only: lightweight playback progress heartbeat for RJ page refresh recovery
    socket.on('admin:playback-state', (payload = {}, ack) => {
      if (!requireSocketAdmin(socket, ack)) return;
      broadcastState.setPlaybackSync({
        playing: payload.playing,
        songId: payload.songId,
        positionSec: payload.positionSec,
        duration: payload.duration,
      });
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('disconnect', (reason) => {
      logger.info('Socket disconnected', { socketId: socket.id, userId: String(user._id), reason });
      broadcastState.unregisterConnection(socket, user);
    });
  });
}

module.exports = { setupSockets };
