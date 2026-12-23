'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { Server } = require('socket.io');

const { env, getConfigStatus } = require('./config/env');
const { connectDatabase, disconnectDatabase } = require('./config/db');
const { BroadcastStateService } = require('./services/broadcastState');
const { ensureAdminFromEnv } = require('./services/adminSeedService');
const { setupSockets } = require('./sockets');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const { logger } = require('./utils/logger');

const authRoutes = require('./routes/auth.routes');
const profileRoutes = require('./routes/profile.routes');
const livekitRoutes = require('./routes/livekit.routes');
const broadcastRoutes = require('./routes/broadcast.routes');
const songsRoutes = require('./routes/songs.routes');
const mediaRoutes = require('./routes/media.routes');
const playlistRoutes = require('./routes/playlist.routes');
const announcementsRoutes = require('./routes/announcements.routes');
const historyRoutes = require('./routes/history.routes');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');

function resolveLivekitClientBundle() {
  const distDir = path.join(ROOT_DIR, 'node_modules', 'livekit-client', 'dist');
  const candidates = ['livekit-client.umd.min.js', 'livekit-client.umd.js'];
  for (const filename of candidates) {
    const fullPath = path.join(distDir, filename);
    if (fs.existsSync(fullPath)) {
      return fullPath;
    }
  }
  return null;
}

function getAllowedOrigins() {
  const raw =
    process.env.CORS_ORIGIN ||
    process.env.RENDER_EXTERNAL_URL ||
    env.corsOrigin ||
    'http://localhost:3000';
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:', 'mediastream:'],
          connectSrc: ["'self'", 'ws:', 'wss:', 'https:'],
          objectSrc: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'same-origin' },
    })
  );

  const allowedOrigins = getAllowedOrigins();
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());

  // Local vendor bundle for livekit-client (no CDN dependency)
  const livekitBundlePath = resolveLivekitClientBundle();
  app.get('/vendor/livekit-client.umd.js', (req, res) => {
    if (!livekitBundlePath) {
      return res.status(404).send('livekit-client bundle not found');
    }
    return res.sendFile(livekitBundlePath);
  });

  // Serve crisp station icon as favicon so browsers never log a 404 console error
  app.get('/favicon.ico', (req, res) => {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(path.join(PUBLIC_DIR, 'assets', 'default-artwork.svg'));
  });

  // Legacy local uploads static mount (kept only if pre-existing local files exist)
  app.use(
    '/uploads',
    (req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Accept-Ranges', 'bytes');
      next();
    },
    express.static(UPLOADS_DIR, { dotfiles: 'ignore', index: false })
  );

  // Health & setup readiness endpoint (never exposes secrets)
  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      data: {
        service: 'campus-live-radio',
        version: '1.0.0',
        storage: 'mongodb-gridfs',
        uptimeSec: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
        config: getConfigStatus(),
      },
    });
  });

  // API Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/profile', profileRoutes);
  app.use('/api/livekit', livekitRoutes);
  app.use('/api/broadcast', broadcastRoutes);
  app.use('/api/songs', songsRoutes);
  app.use('/api/media', mediaRoutes);
  app.use('/api/playlist', playlistRoutes);
  app.use('/api/announcements', announcementsRoutes);
  app.use('/api/history', historyRoutes);

  // Frontend static files (clean URLs supported via extensions: ['html'])
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

function createServer() {
  const app = createApp();
  const server = http.createServer(app);
  const allowedOrigins = getAllowedOrigins();

  const io = new Server(server, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
  });

  const broadcastState = new BroadcastStateService(io);
  app.locals.broadcastState = broadcastState;
  app.locals.io = io;

  setupSockets(io, broadcastState);

  return { app, server, io, broadcastState };
}

async function startServer() {
  await connectDatabase();
  // Create/sync admin automatically from ADMIN_* env vars (required for shell-less Render free tier)
  await ensureAdminFromEnv();

  const { server, io, broadcastState } = createServer();
  await broadcastState.initFromDatabase();

  const port = Number(process.env.PORT || env.port || 3000);
  await new Promise((resolve) => server.listen(port, '0.0.0.0', resolve));

  logger.info(`Campus Live Radio server listening on ${env.appUrl}`, {
    port,
    host: '0.0.0.0',
    storage: 'mongodb-gridfs',
    config: getConfigStatus(),
  });

  const shutdown = async (signal) => {
    logger.info(`Received ${signal}, shutting down gracefully…`);
    io.close();
    server.close();
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return { server, io, broadcastState };
}

if (require.main === module) {
  startServer().catch((err) => {
    logger.error(`Failed to start server: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { createApp, createServer, startServer };
