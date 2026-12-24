'use strict';

const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

const TEST_DB_NAME = `campus_live_radio_email_test_${Date.now()}`;
const TEST_MONGO_URI = `mongodb://127.0.0.1:27017/${TEST_DB_NAME}`;

process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.ALLOWED_EMAIL_DOMAINS = 'tce.edu';
process.env.EMAIL_VERIFICATION_TTL_HOURS = '24';
process.env.COOKIE_SECURE = 'false';

const { connectDatabase, disconnectDatabase } = require('../server/config/db');
const { createServer } = require('../server/index');
const User = require('../server/models/User');
const { generateVerificationToken } = require('../server/services/authService');
const {
  BREVO_API_URL,
  parseEmailFrom,
  sendVerificationEmail,
} = require('../server/services/emailService');
const { logger } = require('../server/utils/logger');

describe('Brevo HTTPS Email Verification, Tightened Resend & Single-Use 24h Tokens', () => {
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
    process.env.EMAIL_VERIFICATION_TTL_HOURS = '24';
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
      assert.ok(body.htmlContent.includes(`href="${verifyUrl}"`));
      assert.ok(body.htmlContent.includes('Verify Email Address'));
      assert.ok(body.htmlContent.includes("If the button doesn't open, copy this link and paste it into your browser."));
      assert.ok(body.htmlContent.includes('Confirm my email'));
      assert.ok(body.textContent.includes("If the button doesn't open, copy this link and paste it into your browser."));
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
    assert.equal(exists, null);
  });

  it('handles all 4 resend cases, mixed case, Brevo failure rollback, token isolation, expiry, reuse, old link, cooldown, and IP rate limit', async () => {
    process.env.EMAIL_MODE = 'brevo';
    process.env.BREVO_API_KEY = 'fake_key_for_flow';

    let shouldFailBrevo = false;
    const sentEmails = [];
    globalThis.fetch = async (url, options) => {
      if (String(url).startsWith(BREVO_API_URL)) {
        if (shouldFailBrevo) {
          return new Response(JSON.stringify({ code: 'server_error' }), { status: 500 });
        }
        const payload = JSON.parse(options.body);
        const match = payload.textContent.match(/token=([a-f0-9]+)/);
        sentEmails.push({ to: payload.to[0].email, token: match ? match[1] : null });
        return new Response(JSON.stringify({ messageId: '<ok@brevo>' }), { status: 201 });
      }
      return origFetch(url, options);
    };

    const postResend = (body, ip = '10.0.0.10') =>
      origFetch(`${baseUrl}/api/auth/resend-verification`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify(body),
      });

    // Register Student A and Student B (ensures token isolation check)
    const regA = await origFetch(`${baseUrl}/api/auth/register`, {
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
    assert.equal(regA.status, 201);
    const regABody = await regA.json();
    assert.ok(!JSON.stringify(regABody).includes('token='), 'Register response must never expose token');

    const regB = await origFetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Divya Student',
        studentId: 'TCE2026B',
        email: 'divya@tce.edu',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(regB.status, 201);
    assert.equal(sentEmails.length, 2);
    const tokenA1 = sentEmails[0].token;
    const beforeUserA = await User.findOne({ studentId: 'TCE2026A' }).select('+verificationTokenHash');

    // CASE 2: Registration Number exists, email differs -> send nothing, no token created
    const case2 = await postResend(
      { studentId: 'tce2026a', email: 'wrongperson@tce.edu' },
      '10.0.0.11'
    );
    assert.equal(case2.status, 400);
    const case2Body = await case2.json();
    assert.equal(case2Body.error.code, 'EMAIL_MISMATCH');
    assert.equal(
      case2Body.error.message,
      'Invalid email address. Please enter the email address used during registration.'
    );
    assert.equal(sentEmails.length, 2, 'Case 2 must not send any email');
    const afterCase2UserA = await User.findOne({ studentId: 'TCE2026A' }).select('+verificationTokenHash');
    assert.equal(afterCase2UserA.verificationTokenHash, beforeUserA.verificationTokenHash, 'Case 2 must not rotate token');

    // CASE 3: Email belongs to no student (and Case 2 does not apply) -> send nothing
    const case3 = await postResend(
      { studentId: 'NOPE999', email: 'ghost@tce.edu' },
      '10.0.0.12'
    );
    assert.equal(case3.status, 404);
    const case3Body = await case3.json();
    assert.equal(case3Body.error.code, 'ACCOUNT_NOT_FOUND');
    assert.equal(case3Body.error.message, 'No registered account found with this email address.');
    assert.equal(sentEmails.length, 2, 'Case 3 must not send any email');

    // Wrong Registration Number paired with a real registered email -> send nothing
    const wrongReg = await postResend(
      { studentId: 'WRONGREG', email: 'karthik@tce.edu' },
      '10.0.0.13'
    );
    assert.equal(wrongReg.status, 400);
    assert.equal((await wrongReg.json()).error.code, 'REGISTRATION_NUMBER_MISMATCH');
    assert.equal(sentEmails.length, 2);

    // 60-second per-account cooldown -> 429 RESEND_COOLDOWN, sends nothing
    const cooldownRes = await postResend(
      { studentId: 'TCE2026A', email: 'karthik@tce.edu' },
      '10.0.0.14'
    );
    assert.equal(cooldownRes.status, 429);
    assert.equal((await cooldownRes.json()).error.code, 'RESEND_COOLDOWN');
    assert.equal(sentEmails.length, 2, 'Cooldown must suppress email');

    // Advance past 60s cooldown, test Brevo failure rollback on resend (must return error, NOT success, and keep old token!)
    await User.updateOne(
      { studentId: 'TCE2026A' },
      { $set: { lastVerificationSentAt: new Date(Date.now() - 120_000) } }
    );
    shouldFailBrevo = true;
    const brevoFailRes = await postResend(
      { studentId: 'tce2026a', email: '  KARTHIK@TCE.EDU  ' },
      '10.0.0.15'
    );
    shouldFailBrevo = false;
    assert.equal(brevoFailRes.status, 502);
    const afterFailUserA = await User.findOne({ studentId: 'TCE2026A' }).select('+verificationTokenHash');
    assert.equal(
      afterFailUserA.verificationTokenHash,
      beforeUserA.verificationTokenHash,
      'Brevo failure must restore previous valid token hash'
    );

    // Expire tokenA1 to test TOKEN_EXPIRED message
    await User.updateOne(
      { studentId: 'TCE2026A' },
      { $set: { verificationExpiresAt: new Date(Date.now() - 60_000) } }
    );
    const expiredRes = await origFetch(`${baseUrl}/api/auth/verify-email?token=${tokenA1}`);
    assert.equal(expiredRes.status, 400);
    assert.equal((await expiredRes.json()).error.code, 'TOKEN_EXPIRED');

    // CASE 1: Matching studentId & email with DIFFERENT LETTER CASE & spaces -> sends ONLY to stored DB email
    const case1 = await postResend(
      { studentId: '  tce2026a  ', email: '  KaRtHiK@TcE.eDu  ' },
      '10.0.0.16'
    );
    assert.equal(case1.status, 200);
    const case1Body = await case1.json();
    assert.equal(
      case1Body.data.message,
      'Verification link has been sent to your registered email address.'
    );
    assert.ok(!JSON.stringify(case1Body).includes('token='), 'Resend response must never expose token');
    assert.equal(sentEmails.length, 3);
    assert.equal(sentEmails[2].to, 'karthik@tce.edu', 'Email must go exclusively to DB-stored lowercase address');
    const tokenA2 = sentEmails[2].token;
    assert.notEqual(tokenA2, tokenA1);

    // Old token invalidated by new resend -> INVALID_TOKEN
    const oldTokenRes = await origFetch(`${baseUrl}/api/auth/verify-email?token=${tokenA1}`);
    assert.equal(oldTokenRes.status, 400);
    assert.equal((await oldTokenRes.json()).error.code, 'INVALID_TOKEN');

    // Mail-scanner simulation: GET must validate read-only WITHOUT verifying Student A or consuming tokenA2
    const scannerGet = await origFetch(`${baseUrl}/api/auth/verify-email?token=${tokenA2}`);
    assert.equal(scannerGet.status, 200);
    const scannerBody = await scannerGet.json();
    assert.equal(scannerBody.data.requiresConfirmation, true);
    assert.equal((await User.findOne({ studentId: 'TCE2026A' })).emailVerified, false, 'GET must never consume token');

    // Confirm tap (POST) -> verifies ONLY Student A, leaves Student B unverified
    const verifyOk = await origFetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: tokenA2 }),
    });
    assert.equal(verifyOk.status, 200);
    const userA = await User.findOne({ studentId: 'TCE2026A' });
    const userB = await User.findOne({ studentId: 'TCE2026B' });
    assert.equal(userA.emailVerified, true);
    assert.equal(userB.emailVerified, false, 'Student A token must never verify Student B');

    // Reuse tokenA2 (both GET and POST) -> TOKEN_ALREADY_USED
    const reuseRes = await origFetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: tokenA2 }),
    });
    assert.equal(reuseRes.status, 400);
    assert.equal((await reuseRes.json()).error.code, 'TOKEN_ALREADY_USED');
    const reuseGet = await origFetch(`${baseUrl}/api/auth/verify-email?token=${tokenA2}`);
    assert.equal(reuseGet.status, 400);
    assert.equal((await reuseGet.json()).error.code, 'TOKEN_ALREADY_USED');

    // CASE 4: Matching account already verified -> send nothing, return ALREADY_VERIFIED
    const case4 = await postResend(
      { studentId: 'tce2026a', email: 'KARTHIK@TCE.EDU' },
      '10.0.0.17'
    );
    assert.equal(case4.status, 409);
    const case4Body = await case4.json();
    assert.equal(case4Body.error.code, 'ALREADY_VERIFIED');
    assert.match(case4Body.error.message, /already verified/i);
    assert.equal(sentEmails.length, 3, 'Case 4 must not send any email');

    // IP rate limit: 3 allowed per 15 min from same IP -> 4th returns 429 RATE_LIMITED
    for (let i = 0; i < 3; i += 1) {
      const r = await postResend({ studentId: 'NOPE999', email: 'ghost@tce.edu' }, '10.0.0.99');
      assert.equal(r.status, 404);
    }
    const rl4 = await postResend({ studentId: 'NOPE999', email: 'ghost@tce.edu' }, '10.0.0.99');
    assert.equal(rl4.status, 429);
    assert.equal((await rl4.json()).error.code, 'RATE_LIMITED');

    // Configurable TTL check
    process.env.EMAIL_VERIFICATION_TTL_HOURS = '12';
    const customTtl = generateVerificationToken();
    const diffHours = (customTtl.expiresAt.getTime() - Date.now()) / (60 * 60 * 1000);
    assert.ok(diffHours > 11.9 && diffHours < 12.1);
  });
});
