'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { io: ioClient } = require('socket.io-client');

// Configure isolated test environment before importing app/services
const TEST_DB_NAME = `campus_live_radio_test_${Date.now()}`;
const TEST_MONGO_URI = `mongodb://127.0.0.1:27017/${TEST_DB_NAME}`;
process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.ALLOWED_EMAIL_DOMAINS = 'yourcollege.edu';
process.env.EMAIL_MODE = 'console';
process.env.COOKIE_SECURE = 'false';

const { connectDatabase, disconnectDatabase } = require('../server/config/db');
const { createServer } = require('../server/index');
const User = require('../server/models/User');
const Song = require('../server/models/Song');
const Playlist = require('../server/models/Playlist');
const Broadcast = require('../server/models/Broadcast');
const Announcement = require('../server/models/Announcement');
const { hashPassword } = require('../server/services/authService');
const { ensureAdminFromEnv } = require('../server/services/adminSeedService');

function buildValidWavBuffer(durationSec = 2, sampleRate = 8000) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = sampleRate * durationSec;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = numSamples * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i += 1) {
    const sample = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.3;
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  return buf;
}

// Minimal valid 1x1 PNG buffer
function buildValidPngBuffer() {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
}

function getCookieFromResponse(res) {
  const raw = res.headers.getSetCookie?.() || [];
  const match = raw.find((c) => c.startsWith('campus_radio_session='));
  return match ? match.split(';')[0] : '';
}

describe('Phases 3–5 Integration: Auth, DB, GridFS, Playlist, Broadcast & Socket.IO', () => {
  let server;
  let io;
  let baseUrl;
  let adminCookie;
  let student1Cookie;
  let student2Cookie;
  let student1Id;
  let uploadedAudioUrls = [];
  let createdSongIds = [];

  before(async () => {
    await connectDatabase(TEST_MONGO_URI);
    await User.syncIndexes();
    await Broadcast.syncIndexes();

    const adminRes = await ensureAdminFromEnv({
      name: 'DJ Orion',
      email: 'rj@yourcollege.edu',
      password: 'AdminPass123!',
    });
    assert.equal(adminRes.action, 'created');
    // Second run must be idempotent
    const adminRes2 = await ensureAdminFromEnv({
      name: 'DJ Orion',
      email: 'rj@yourcollege.edu',
      password: 'AdminPass123!',
    });
    assert.equal(adminRes2.action, 'unchanged');

    ({ server, io } = createServer());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    io.close();
    await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
    }
    await disconnectDatabase();
  });

  it('rejects student registration with disallowed email domain', async () => {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Bad Domain',
        studentId: 'STU001',
        email: 'user@gmail.com',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, 'EMAIL_DOMAIN_NOT_ALLOWED');
  });

  it('registers students, enforces unique email/studentId, verifies email, and requires verification before login', async () => {
    const reg1 = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Maya Student',
        studentId: 'STU2026A',
        email: 'maya@yourcollege.edu',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(reg1.status, 201);
    const reg1Body = await reg1.json();
    student1Id = reg1Body.data.user.id;
    assert.equal(reg1Body.data.user.emailVerified, false);

    // Duplicate studentId rejected
    const dupId = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Clone',
        studentId: 'STU2026A',
        email: 'other@yourcollege.edu',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(dupId.status, 409);

    // Login before verification rejected
    const unverifiedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'maya@yourcollege.edu', password: 'Password123!' }),
    });
    assert.equal(unverifiedLogin.status, 403);
    assert.equal((await unverifiedLogin.json()).error.code, 'EMAIL_NOT_VERIFIED');

    // Verify Maya via hashed token update (mirrors clicking email link)
    const { generateVerificationToken } = require('../server/services/authService');
    const { rawToken, tokenHash, expiresAt } = generateVerificationToken();
    await User.updateOne(
      { _id: student1Id },
      { $set: { verificationTokenHash: tokenHash, verificationExpiresAt: expiresAt } }
    );
    // GET is read-only so mail scanners can never consume the token
    const checkRes = await fetch(`${baseUrl}/api/auth/verify-email?token=${rawToken}`);
    assert.equal(checkRes.status, 200);
    const checkBody = await checkRes.json();
    assert.equal(checkBody.data.requiresConfirmation, true);
    assert.equal((await User.findById(student1Id)).emailVerified, false);

    // POST confirms and consumes the token once
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: rawToken }),
    });
    assert.equal(verifyRes.status, 200);

    // Student login now succeeds and sets httpOnly cookie
    const login1 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'maya@yourcollege.edu', password: 'Password123!' }),
    });
    assert.equal(login1.status, 200);
    const setCookieHeader = (login1.headers.getSetCookie?.() || []).join(';');
    assert.match(setCookieHeader, /HttpOnly/i);
    student1Cookie = getCookieFromResponse(login1);
    assert.ok(student1Cookie);

    // Register & verify second student directly for multi-listener tests
    const s2Hash = await hashPassword('Password123!');
    await User.create({
      name: 'Liam Listener',
      studentId: 'STU2026B',
      email: 'liam@yourcollege.edu',
      passwordHash: s2Hash,
      role: 'student',
      emailVerified: true,
    });
    const login2 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'liam@yourcollege.edu', password: 'Password123!' }),
    });
    assert.equal(login2.status, 200);
    student2Cookie = getCookieFromResponse(login2);
  });

  it('enforces separate admin login (any email domain), returns USE_ADMIN_LOGIN on student tab with correct password, repairs bad hashes', async () => {
    // Wrong password on student endpoint stays 401 (no account enumeration)
    const wrongPassStudentTab = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'rj@yourcollege.edu', password: 'WrongPassword!' }),
    });
    assert.equal(wrongPassStudentTab.status, 401);

    // Correct password on student endpoint tells admin to switch tabs (403 USE_ADMIN_LOGIN)
    const wrongEndpoint = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'rj@yourcollege.edu', password: 'AdminPass123!' }),
    });
    assert.equal(wrongEndpoint.status, 403);
    assert.equal((await wrongEndpoint.json()).error.code, 'USE_ADMIN_LOGIN');

    const stuOnAdmin = await fetch(`${baseUrl}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'maya@yourcollege.edu', password: 'Password123!' }),
    });
    assert.equal(stuOnAdmin.status, 401);

    const adminLogin = await fetch(`${baseUrl}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'rj@yourcollege.edu', password: 'AdminPass123!' }),
    });
    assert.equal(adminLogin.status, 200);
    adminCookie = getCookieFromResponse(adminLogin);
    assert.ok(adminCookie);

    // Non-college admin email (e.g. gmail.com) with trailing newline in env var still seeds & logs in
    const extRes = await ensureAdminFromEnv({
      name: 'External Admin',
      email: 'BossAdmin@gmail.com\r\n',
      password: 'ExtAdminPass1!\r\n',
    });
    assert.equal(extRes.action, 'created');

    // Simulate manually inserted mixed-case email + corrupted non-bcrypt passwordHash in DB
    await User.collection.updateOne(
      { email: 'bossadmin@gmail.com' },
      { $set: { email: 'BossAdmin@Gmail.com', passwordHash: 'not-a-bcrypt-hash' } }
    );
    const { verifyPassword } = require('../server/services/authService');
    assert.equal(await verifyPassword('ExtAdminPass1!', 'not-a-bcrypt-hash'), false);
    assert.equal(await verifyPassword('ExtAdminPass1!', null), false);

    // ensureAdminFromEnv repairs both mixed-case email and corrupted hash cleanly
    const repairRes = await ensureAdminFromEnv({
      name: 'External Admin',
      email: 'bossadmin@gmail.com',
      password: 'ExtAdminPass1!',
    });
    assert.equal(repairRes.action, 'updated');

    const extLogin = await fetch(`${baseUrl}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'BOSSADMIN@GMAIL.COM', password: 'ExtAdminPass1!' }),
    });
    assert.equal(extLogin.status, 200);
  });

  it('blocks students from calling admin API endpoints and rejects fake audio uploads', async () => {
    const studentStart = await fetch(`${baseUrl}/api/broadcast/start`, {
      method: 'POST',
      headers: { cookie: student1Cookie },
    });
    assert.equal(studentStart.status, 403);

    const studentSongs = await fetch(`${baseUrl}/api/songs`, {
      headers: { cookie: student1Cookie },
    });
    assert.equal(studentSongs.status, 403);

    // Fake .mp3 containing plain text must fail magic-byte validation
    const fakeForm = new FormData();
    fakeForm.append('title', 'Malicious Fake');
    fakeForm.append('artist', 'Tester');
    fakeForm.append('audio', new Blob(['not real audio bytes'], { type: 'audio/mpeg' }), 'fake.mp3');
    const badUpload = await fetch(`${baseUrl}/api/songs`, {
      method: 'POST',
      headers: { cookie: adminCookie },
      body: fakeForm,
    });
    assert.equal(badUpload.status, 400);
    assert.equal((await badUpload.json()).error.code, 'INVALID_AUDIO_CONTENT');
  });

  it('uploads real WAV songs with auto duration, manages playlist CRUD/reorder, and cleans up on delete', async () => {
    const wav = buildValidWavBuffer(2);

    const makeSong = async (title, artist) => {
      const form = new FormData();
      form.append('title', title);
      form.append('artist', artist);
      form.append('audio', new Blob([wav], { type: 'audio/wav' }), `${title}.wav`);
      const res = await fetch(`${baseUrl}/api/songs`, {
        method: 'POST',
        headers: { cookie: adminCookie },
        body: form,
      });
      assert.equal(res.status, 201);
      const song = (await res.json()).data.song;
      assert.equal(song.duration, 2);
      uploadedAudioUrls.push(song.audioFileUrl);
      createdSongIds.push(song.id);
      return song;
    };

    const s1 = await makeSong('Midnight Synth', 'Campus Crew');
    const s2 = await makeSong('Electric Horizon', 'Lab Beats');

    // Add both to playlist
    const addRes = await fetch(`${baseUrl}/api/playlist/items`, {
      method: 'POST',
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ songIds: [s1.id, s2.id] }),
    });
    assert.equal(addRes.status, 200);
    const added = (await addRes.json()).data.playlist;
    assert.deepEqual(added.songIds, [s1.id, s2.id]);

    // Reorder playlist
    const reorderRes = await fetch(`${baseUrl}/api/playlist/reorder`, {
      method: 'PUT',
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ songIds: [s2.id, s1.id] }),
    });
    assert.equal(reorderRes.status, 200);
    assert.deepEqual((await reorderRes.json()).data.playlist.songIds, [s2.id, s1.id]);

    // Edit song title
    const editForm = new FormData();
    editForm.append('title', 'Midnight Synth (Remix)');
    const editRes = await fetch(`${baseUrl}/api/songs/${s1.id}`, {
      method: 'PATCH',
      headers: { cookie: adminCookie },
      body: editForm,
    });
    assert.equal(editRes.status, 200);
    assert.equal((await editRes.json()).data.song.title, 'Midnight Synth (Remix)');
  });

  it('enforces single active broadcast, counts unique listeners across tabs, blocks student socket admin events, and handles OFF AIR', async () => {
    const start1 = await fetch(`${baseUrl}/api/broadcast/start`, {
      method: 'POST',
      headers: { cookie: adminCookie },
    });
    assert.equal(start1.status, 201);
    const start1Body = await start1.json();
    assert.equal(start1Body.data.status, 'live');

    // Second concurrent broadcast rejected with 409
    const start2 = await fetch(`${baseUrl}/api/broadcast/start`, {
      method: 'POST',
      headers: { cookie: adminCookie },
    });
    assert.equal(start2.status, 409);

    // Connect Maya with TWO tabs (must count as 1 unique listener!) + Liam with 1 tab (= 2 total)
    const connectSocket = (cookie) =>
      ioClient(baseUrl, {
        transports: ['websocket'],
        extraHeaders: { cookie },
      });

    const waitEvent = (sock, event) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), 4000);
        sock.once(event, (data) => {
          clearTimeout(timer);
          resolve(data);
        });
      });

    const s1TabA = connectSocket(student1Cookie);
    const s1TabB = connectSocket(student1Cookie);
    const s2TabA = connectSocket(student2Cookie);
    const adminSock = connectSocket(adminCookie);

    try {
      const [initialState] = await Promise.all([
        waitEvent(s1TabA, 'broadcast:state'),
        waitEvent(s1TabB, 'broadcast:state'),
        waitEvent(s2TabA, 'broadcast:state'),
        waitEvent(adminSock, 'broadcast:state'),
      ]);
      assert.equal(initialState.status, 'live');

      // Give event loop a beat for all 3 student sockets to register
      await new Promise((r) => setTimeout(r, 80));
      const stateRes = await fetch(`${baseUrl}/api/broadcast/state`, {
        headers: { cookie: student1Cookie },
      });
      const stateBody = await stateRes.json();
      assert.equal(stateBody.data.listenerCount, 2, 'Two tabs for Maya + one tab for Liam must equal 2 unique listeners');

      // Student attempting admin socket event is rejected
      const forbiddenAck = await new Promise((resolve) => {
        s1TabA.emit('admin:set-mode', { mode: 'mic_only' }, (ack) => resolve(ack));
      });
      assert.equal(forbiddenAck.ok, false);
      assert.equal(forbiddenAck.error.code, 'FORBIDDEN');

      // Admin sends announcement -> student receives it live
      const annPromise = waitEvent(s1TabA, 'announcement:new');
      const annRes = await fetch(`${baseUrl}/api/announcements`, {
        method: 'POST',
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'Welcome to tonight’s live show!' }),
      });
      assert.equal(annRes.status, 201);
      const annEvent = await annPromise;
      assert.equal(annEvent.message, 'Welcome to tonight’s live show!');

      // Ending broadcast emits broadcast:ended and returns OFF AIR everywhere
      const endedPromise = waitEvent(s2TabA, 'broadcast:ended');
      const endRes = await fetch(`${baseUrl}/api/broadcast/end`, {
        method: 'POST',
        headers: { cookie: adminCookie },
      });
      assert.equal(endRes.status, 200);
      const endedPayload = await endedPromise;
      assert.equal(endedPayload.offlineMessage, 'THE RADIO IS CURRENTLY OFF AIR');

      const pubRes = await fetch(`${baseUrl}/api/broadcast/public-status`);
      const pubBody = await pubRes.json();
      assert.equal(pubBody.data.status, 'offline');
      assert.equal(pubBody.data.offlineMessage, 'THE RADIO IS CURRENTLY OFF AIR');

      // Broadcast history persists the ended show
      const histRes = await fetch(`${baseUrl}/api/history`, {
        headers: { cookie: student1Cookie },
      });
      assert.equal(histRes.status, 200);
      const histBody = await histRes.json();
      assert.ok(histBody.data.broadcasts.length >= 1);
      assert.equal(histBody.data.broadcasts[0].status, 'ended');
      assert.equal(histBody.data.broadcasts[0].peakListeners, 2);

      // Student requesting LiveKit token while offline gets 409 OFF_AIR
      const lkRes = await fetch(`${baseUrl}/api/livekit/token`, {
        method: 'POST',
        headers: { cookie: student1Cookie },
      });
      assert.equal(lkRes.status, 409);
      assert.equal((await lkRes.json()).error.code, 'OFF_AIR');

      // Delete song cleans playlist references AND GridFS media blob
      const delRes = await fetch(`${baseUrl}/api/songs/${createdSongIds[0]}`, {
        method: 'DELETE',
        headers: { cookie: adminCookie },
      });
      assert.equal(delRes.status, 200);
      const deletedMediaRes = await fetch(`${baseUrl}${uploadedAudioUrls[0]}`);
      assert.equal(deletedMediaRes.status, 404, 'Deleted song audio must be purged from GridFS');

      const plRes = await fetch(`${baseUrl}/api/playlist`, {
        headers: { cookie: student1Cookie },
      });
      const plBody = await plRes.json();
      assert.ok(!plBody.data.playlist.songIds.includes(createdSongIds[0]));

      // ensureAdminFromEnv refuses to elevate an existing student account
      const refuseRes = await ensureAdminFromEnv({
        name: 'Hijack',
        email: 'maya@yourcollege.edu',
        password: 'NewPassword123!',
      });
      assert.equal(refuseRes.action, 'refused');
      assert.equal(refuseRes.reason, 'role_mismatch');
    } finally {
      s1TabA.close();
      s1TabB.close();
      s2TabA.close();
      adminSock.close();
    }
  });
});
