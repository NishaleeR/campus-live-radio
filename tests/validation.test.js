'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

const TEST_DB_NAME = `campus_live_radio_val_test_${Date.now()}`;
const TEST_MONGO_URI = `mongodb://127.0.0.1:27017/${TEST_DB_NAME}`;

process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.ALLOWED_EMAIL_DOMAINS = 'tce.edu';
process.env.EMAIL_MODE = 'console';
process.env.COOKIE_SECURE = 'false';

const { connectDatabase, disconnectDatabase } = require('../server/config/db');
const { createServer } = require('../server/index');
const User = require('../server/models/User');
const { hashPassword } = require('../server/services/authService');

describe('Registration Validation, Registration Number Messages, & Legacy Login', () => {
  let server;
  let io;
  let baseUrl;

  before(async () => {
    await connectDatabase(TEST_MONGO_URI);
    await User.syncIndexes();
    ({ server, io } = createServer());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    io.close();
    await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
    }
    await disconnectDatabase();
  });

  const validPayload = () => ({
    name: 'Ananya Rao',
    studentId: 'REG2026Z',
    email: 'ananya@tce.edu',
    password: 'StrongPassword1!',
    confirmPassword: 'StrongPassword1!',
  });

  async function postRegister(body) {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  it('rejects every empty or whitespace-only field with clear messages', async () => {
    const cases = [
      { field: 'name', value: '   ', pattern: /Full Name is required/i },
      { field: 'studentId', value: '   ', pattern: /Registration Number is required/i },
      { field: 'email', value: '   ', pattern: /College Email is required/i },
      { field: 'password', value: '        ', pattern: /Password is required/i },
      { field: 'confirmPassword', value: '        ', pattern: /Confirm Password is required/i },
    ];

    for (const c of cases) {
      const payload = validPayload();
      payload[c.field] = c.value;
      const { status, body } = await postRegister(payload);
      assert.equal(status, 400, `Expected 400 for whitespace ${c.field}`);
      assert.equal(body.error.code, 'VALIDATION_ERROR');
      const matching = (body.error.details || []).find((d) => d.field === c.field);
      assert.ok(matching, `Expected field error detail for ${c.field}`);
      assert.match(matching.message, c.pattern);
    }
  });

  it('rejects each individual password rule violation and password mismatch', async () => {
    const cases = [
      { pw: 'Ab1!xyz', confirm: 'Ab1!xyz', field: 'password', pattern: /at least 8 characters/i },
      { pw: 'abcdef1!', confirm: 'abcdef1!', field: 'password', pattern: /uppercase/i },
      { pw: 'ABCDEF1!', confirm: 'ABCDEF1!', field: 'password', pattern: /lowercase/i },
      { pw: 'Abcdefg!', confirm: 'Abcdefg!', field: 'password', pattern: /number/i },
      { pw: 'Abcdefg1', confirm: 'Abcdefg1', field: 'password', pattern: /special character/i },
      { pw: 'StrongPassword1!', confirm: 'DifferentPassword1!', field: 'confirmPassword', pattern: /do not match/i },
    ];

    for (const c of cases) {
      const payload = validPayload();
      payload.password = c.pw;
      payload.confirmPassword = c.confirm;
      const { status, body } = await postRegister(payload);
      assert.equal(status, 400, `Expected 400 for password case ${c.pw}`);
      const matching = (body.error.details || []).find((d) => d.field === c.field && c.pattern.test(d.message));
      assert.ok(matching, `Expected detail matching ${c.pattern} for ${c.pw}, got ${JSON.stringify(body.error.details)}`);
    }
  });

  it('uses Registration Number in validation and duplicate errors while keeping studentId in DB', async () => {
    const shortReg = validPayload();
    shortReg.studentId = 'AB';
    const shortRes = await postRegister(shortReg);
    assert.equal(shortRes.status, 400);
    assert.match(shortRes.body.error.message, /Registration Number/i);

    const badChars = validPayload();
    badChars.studentId = 'BAD ID!';
    const badCharsRes = await postRegister(badChars);
    assert.equal(badCharsRes.status, 400);
    assert.match(badCharsRes.body.error.message, /Registration Number/i);

    // Valid registration stores studentId field in MongoDB
    const first = await postRegister(validPayload());
    assert.equal(first.status, 201);
    assert.equal(first.body.data.user.studentId, 'REG2026Z');

    // Duplicate Registration Number returns 409 mentioning Registration Number
    const dup = validPayload();
    dup.email = 'second@tce.edu';
    const dupRes = await postRegister(dup);
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error.code, 'STUDENT_ID_EXISTS');
    assert.match(dupRes.body.error.message, /Registration Number/i);
  });

  it('does NOT enforce new password complexity rules on student or admin login (legacy accounts still sign in)', async () => {
    await User.create({
      name: 'Legacy Student',
      studentId: 'LEGACY01',
      email: 'legacy@tce.edu',
      passwordHash: await hashPassword('oldsimple'),
      role: 'student',
      emailVerified: true,
    });
    await User.create({
      name: 'Legacy Admin',
      email: 'legacyadmin@gmail.com',
      passwordHash: await hashPassword('oldadmin'),
      role: 'admin',
      emailVerified: true,
    });

    const stuLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'legacy@tce.edu', password: 'oldsimple' }),
    });
    assert.equal(stuLogin.status, 200);

    const adminLogin = await fetch(`${baseUrl}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'legacyadmin@gmail.com', password: 'oldadmin' }),
    });
    assert.equal(adminLogin.status, 200);
  });
});
