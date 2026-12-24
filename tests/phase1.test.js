'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { io: ioClient } = require('socket.io-client');

const { createServer } = require('../server/index');

const ROOT_DIR = path.resolve(__dirname, '..');

describe('Phase 1: Setup & folder structure', () => {
  let server;
  let io;
  let baseUrl;

  before(async () => {
    ({ server, io } = createServer());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    io.close();
    await new Promise((resolve) => server.close(resolve));
  });

  it('has all required directories and starter files', () => {
    const requiredPaths = [
      'package.json',
      '.gitignore',
      '.env.example',
      'docker-compose.yml',
      'server/index.js',
      'server/config/env.js',
      'server/models',
      'server/middleware/errorHandler.js',
      'server/services',
      'server/routes',
      'server/sockets',
      'server/scripts',
      'server/utils/errors.js',
      'server/utils/logger.js',
      'public/index.html',
      'public/admin',
      'public/css',
      'public/js',
      'public/assets/default-artwork.svg',
      'uploads/audio',
      'uploads/artwork',
      'tests/e2e',
    ];

    for (const rel of requiredPaths) {
      assert.ok(
        fs.existsSync(path.join(ROOT_DIR, rel)),
        `Expected ${rel} to exist`
      );
    }
  });

  it('.env.example defines required keys with no hardcoded secrets', () => {
    const content = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
    const requiredKeys = [
      'PORT=',
      'MONGODB_URI=',
      'SESSION_SECRET=',
      'ALLOWED_EMAIL_DOMAINS=yourcollege.edu',
      'LIVEKIT_URL=',
      'LIVEKIT_API_KEY=',
      'LIVEKIT_API_SECRET=',
      'EMAIL_MODE=console',
      'BREVO_API_KEY=',
      'EMAIL_FROM=',
      'ADMIN_EMAIL=',
      'ADMIN_PASSWORD=',
    ];
    for (const key of requiredKeys) {
      assert.ok(content.includes(key), `Missing ${key} in .env.example`);
    }
    assert.match(content, /^LIVEKIT_API_KEY=\s*$/m);
    assert.match(content, /^LIVEKIT_API_SECRET=\s*$/m);
    assert.match(content, /^SESSION_SECRET=\s*$/m);
    assert.match(content, /^BREVO_API_KEY=\s*$/m);
    assert.match(content, /^ADMIN_PASSWORD=\s*$/m);
  });

  it('GET /api/health returns 200 with structured payload and no secrets', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.data.service, 'campus-live-radio');
    assert.equal(body.data.version, '1.0.0');
    assert.ok(
      Array.isArray(body.data.config.allowedEmailDomains) &&
        body.data.config.allowedEmailDomains.length > 0,
      'Expected allowedEmailDomains to be a non-empty array'
    );
    assert.ok(['console', 'brevo'].includes(body.data.config.emailMode));
    // Ensure secret fields are never serialized
    const raw = JSON.stringify(body);
    assert.ok(!raw.includes('livekitApiSecret'));
    assert.ok(!raw.includes('sessionSecret"'));
    assert.ok(!raw.includes('mongodbUri'));
  });

  it('unknown /api/* route returns consistent 404 JSON error', async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, 'NOT_FOUND');
    assert.equal(typeof body.error.message, 'string');
  });

  it('GET / serves the landing page HTML with security headers', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    assert.ok(res.headers.get('x-content-type-options') === 'nosniff');
    const html = await res.text();
    assert.ok(html.includes('Campus Live Radio'));
  });

  it('serves local vendor livekit-client UMD bundle without CDN', async () => {
    const res = await fetch(`${baseUrl}/vendor/livekit-client.umd.js`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(text.length > 50_000, 'Expected livekit-client bundle to be non-trivial');
  });

  it('rejects unauthenticated Socket.IO handshake with UNAUTHORIZED', async () => {
    const client = ioClient(baseUrl, { transports: ['websocket'], reconnection: false });
    try {
      const err = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Socket timeout')), 4000);
        client.on('connect', () => {
          clearTimeout(timer);
          reject(new Error('Unauthenticated socket should not connect'));
        });
        client.on('connect_error', (e) => {
          clearTimeout(timer);
          resolve(e);
        });
      });
      assert.equal(err.message, 'UNAUTHORIZED');
    } finally {
      client.close();
    }
  });
});
