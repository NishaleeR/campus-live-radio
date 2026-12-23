'use strict';

const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

const TEST_DB_NAME = `campus_live_radio_email_test_${Date.now()}`;
const TEST_MONGO_URI = `mongodb://127.0.0.1:27017/${TEST_DB_NAME}`;

process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.ALLOWED_EMAIL_DOMAINS = 'tce.edu';
process.env.COOKIE_SECURE = 'false';

const { connectDatabase, disconnectDatabase } = require('../server/config/db');
const { createServer } = require('../server/index');
const User = require('../server/models/User');
const { generateVerificationToken, hashToken } = require('../server/services/authService');
const {
  BREVO_API_URL,
  parseEmailFrom,
  sendVerificationEmail,
} = require('../server/services/emailService');
const { logger } = require('../server/utils/logger');

describe('Brevo HTTPS Email Verification & Single-Use 24h Tokens', () => {
  let server;
  let io;
  let baseUrl;
  let origFetch;
  let origEmailMode;
  let origBrevoKey;
  let origEmailFrom;

  before(async () => {
    origFetch = globalThis.fetch;
    origEmailMode = process.env.EMAIL_MODE;
    origBrevoKey = process.env.BREVO_API_KEY;
    origEmailFrom = process.env.EMAIL_FROM;

    await connectDatabase(TEST_MONGO_URI);
    await User.syncIndexes();
    ({ server, io } = createServer());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    globalThis.fetch = origFetch;
    if (origEmailMode === undefined) delete process.env.EMAIL_MODE;
    else process.env.EMAIL_MODE = origEmailMode;
    if (origBrevoKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = origBrevoKey;
    if (origEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = origEmailFrom;

    io.close();
    await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
    }
    await disconnectDatabase();
  });

  beforeEach(() => {
    process.env.EMAIL_MODE = 'console';
    delete process.env.BREVO_API_KEY;
    process.env.EMAIL_FROM = 'Campus Live Radio <radio@tce.edu>';
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('parseEmailFrom supports display-name and bare addresses', () => {
    assert.deepEqual(parseEmailFrom('"Campus Live Radio <sender@tce.edu>"'), {
      name: 'Campus Live Radio',
      email: 'sender@tce.edu',
    });
    assert.deepEqual(parseEmailFrom('sender@tce.edu'), {
      name: 'Campus Live Radio',
      email: 'sender@tce.edu',
    });
    assert.equal(parseEmailFrom('not-an-email'), null);
  });

  it('sends via Brevo HTTPS API and never logs API key or verification link', async () => {
    const fakeKey = 'test_brevo_key_should_never_be_logged_987654';
    const verifyUrl = 'https://radio.example.com/verify-email.html?token=secret_token_abcdef123456';
    process.env.EMAIL_MODE = 'brevo';
    process.env.BREVO_API_KEY = fakeKey;
    process.env.EMAIL_FROM = 'Campus Live Radio <verified@tce.edu>';

    const logs = [];
    const origInfo = logger.info;
    const origWarn = logger.warn;
    const origError = logger.error;
    logger.info = (msg, meta) => logs.push(JSON.stringify({ msg, meta }));
    logger.warn = (msg, meta) => logs.push(JSON.stringify({ msg, meta }));
    logger.error = (msg, meta) => logs.push(JSON.stringify({ msg, meta }));

    let capturedUrl;
    let capturedOptions;
    const mockFetch = async (url, options) => {
      capturedUrl = url;
      capturedOptions = options;
      return new Response(JSON.stringify({ messageId: '<msg-123@brevo>' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    };

    try {
      const result = await sendVerificationEmail({
        to: 'student@tce.edu',
        name: 'Priya',
        verifyUrl,
        fetchImpl: mockFetch,
      });

      assert.equal(result.mode, 'brevo');
      assert.equal(result.sent, true);
      assert.equal(capturedUrl, BREVO_API_URL);
      assert.equal(capturedOptions.method, 'POST');
      assert.equal(capturedOptions.headers['api-key'], fakeKey);

      const body = JSON.parse(capturedOptions.body);
      assert.deepEqual(body.sender, { name: 'Campus Live Radio', email: 'verified@tce.edu' });
      assert.deepEqual(body.to, [{ email: 'student@tce.edu', name: 'Priya' }]);
      assert.ok(body.htmlContent.includes(verifyUrl));
      assert.ok(body.textContent.includes(verifyUrl));
      assert.ok(body.textContent.includes('24 hours'));

      const combinedLogs = logs.join('\n');
      assert.ok(!combinedLogs.includes(fakeKey), 'API key must NEVER be logged');
      assert.ok(!combinedLogs.includes('secret_token_abcdef123456'), 'Verification link must NEVER be logged in brevo mode');
    } finally {
      logger.info = origInfo;
      logger.warn = origWarn;
      logger.error = origError;
    }
  });

  it('throws 503 when BREVO_API_KEY missing and 502 when Brevo rejects without leaking secrets', async () => {
    const fakeKey = 'test_brevo_bad_key_112233';
    const verifyUrl = 'https://radio.example.com/verify-email.html?token=secret_fail_token_999999';
    process.env.EMAIL_MODE = 'brevo';
    delete process.env.BREVO_API_KEY;

    await assert.rejects(
      () => sendVerificationEmail({ to: 'a@tce.edu', name: 'A', verifyUrl }),
      (err) => err.statusCode === 503 && err.code === 'EMAIL_NOT_CONFIGURED'
    );

    process.env.BREVO_API_KEY = fakeKey;
    const logs = [];
    const origError = logger.error;
    logger.error = (msg, meta) => logs.push(JSON.stringify({ msg, meta }));

    try {
      await assert.rejects(
        () =>
          sendVerificationEmail({
            to: 'a@tce.edu',
            name: 'A',
            verifyUrl,
            fetchImpl: async () =>
              new Response(JSON.stringify({ code: 'unauthorized', message: fakeKey }), {
                status: 401,
              }),
          }),
        (err) => err.statusCode === 502 && err.code === 'EMAIL_SEND_FAILED'
      );

      const combinedLogs = logs.join('\n');
      assert.ok(!combinedLogs.includes(fakeKey), 'API key must NEVER be logged on failure');
      assert.ok(!combinedLogs.includes('secret_fail_token_999999'), 'Link must NEVER be logged on failure');
    } finally {
      logger.error = origError;
    }
  });

  it('rolls back user if Brevo fails during registration', async () => {
    process.env.EMAIL_MODE = 'brevo';
    process.env.BREVO_API_KEY = 'fake_key_for_rollback';
    globalThis.fetch = async (url, options) => {
      if (String(url).startsWith(BREVO_API_URL)) {
        return new Response(JSON.stringify({ code: 'server_error' }), { status: 500 });
      }
      return origFetch(url, options);
    };

    const res = await origFetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Rollback Student',
        studentId: 'ROLLBACK1',
        email: 'rollback@tce.edu',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(res.status, 502);
    const exists = await User.findOne({ email: 'rollback@tce.edu' });
    assert.equal(exists, null, 'Unverified user should be deleted when initial email send fails');
  });

  it('enforces 24h expiry, single-use TOKEN_ALREADY_USED vs TOKEN_EXPIRED messages, and resend cooldown + rate limit', async () => {
    process.env.EMAIL_MODE = 'brevo';
    process.env.BREVO_API_KEY = 'fake_key_for_flow';

    const sentLinks = [];
    globalThis.fetch = async (url, options) => {
      if (String(url).startsWith(BREVO_API_URL)) {
        const payload = JSON.parse(options.body);
        const match = payload.textContent.match(/token=([a-f0-9]+)/);
        if (match) sentLinks.push(match[1]);
        return new Response(JSON.stringify({ messageId: '<ok@brevo>' }), { status: 201 });
      }
      return origFetch(url, options);
    };

    // Register student (triggers Brevo API call #1)
    const reg = await origFetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Karthik Student',
        studentId: 'TCE2026A',
        email: 'karthik@tce.edu',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(reg.status, 201);
    assert.equal(sentLinks.length, 1);
    const firstToken = sentLinks[0];

    // Expire the first token manually to verify TOKEN_EXPIRED message
    await User.updateOne(
      { email: 'karthik@tce.edu' },
      { $set: { verificationExpiresAt: new Date(Date.now() - 60_000) } }
    );
    const expiredRes = await origFetch(`${baseUrl}/api/auth/verify-email?token=${firstToken}`);
    assert.equal(expiredRes.status, 400);
    const expiredBody = await expiredRes.json();
    assert.equal(expiredBody.error.code, 'TOKEN_EXPIRED');
    assert.match(expiredBody.error.message, /expired/i);

    // Resend immediately hits 60s per-email cooldown (generic 200, no extra email sent)
    const cooldownRes = await origFetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'karthik@tce.edu' }),
    });
    assert.equal(cooldownRes.status, 200);
    assert.equal(sentLinks.length, 1, 'Cooldown should suppress duplicate send within 60s');

    // Advance past cooldown and resend (triggers Brevo API call #2)
    await User.updateOne(
      { email: 'karthik@tce.edu' },
      { $set: { lastVerificationSentAt: new Date(Date.now() - 120_000) } }
    );
    const resendOk = await origFetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'karthik@tce.edu' }),
    });
    assert.equal(resendOk.status, 200);
    assert.equal(sentLinks.length, 2);
    const secondToken = sentLinks[1];
    assert.notEqual(secondToken, firstToken);

    // Use the new token (succeeds once)
    const verifyOk = await origFetch(`${baseUrl}/api/auth/verify-email?token=${secondToken}`);
    assert.equal(verifyOk.status, 200);

    // Reuse the SAME token -> clear TOKEN_ALREADY_USED message
    const reuseRes = await origFetch(`${baseUrl}/api/auth/verify-email?token=${secondToken}`);
    assert.equal(reuseRes.status, 400);
    const reuseBody = await reuseRes.json();
    assert.equal(reuseBody.error.code, 'TOKEN_ALREADY_USED');
    assert.match(reuseBody.error.message, /already been used/i);

    // IP rate limit on /resend-verification (3 allowed per 15 min -> 3rd succeeded earlier, next is 429)
    const rl3 = await origFetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'karthik@tce.edu' }),
    });
    assert.equal(rl3.status, 200);
    const rl4 = await origFetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'karthik@tce.edu' }),
    });
    assert.equal(rl4.status, 429);
    assert.equal((await rl4.json()).error.code, 'RATE_LIMITED');

    // Old token replaced by resend reports INVALID_TOKEN
    const oldTokenRes = await origFetch(`${baseUrl}/api/auth/verify-email?token=${firstToken}`);
    assert.equal(oldTokenRes.status, 400);
    assert.equal((await oldTokenRes.json()).error.code, 'INVALID_TOKEN');

    // Confirm generateVerificationToken TTL defaults to 24 hours
    const { expiresAt } = generateVerificationToken();
    const hoursDiff = (expiresAt.getTime() - Date.now()) / (60 * 60 * 1000);
    assert.ok(hoursDiff > 23.9 && hoursDiff < 24.1);
  });
});
