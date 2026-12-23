'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { TokenVerifier, TrackSource } = require('livekit-server-sdk');

const { createRadioToken } = require('../server/services/livekitService');

const ROOT_DIR = path.resolve(__dirname, '..');

describe('Phase 2: Audio pipeline & LiveKit role-scoped tokens', () => {
  const ephemeralCredentials = {
    url: 'wss://example-test.livekit.cloud',
    apiKey: `devkey_${crypto.randomBytes(8).toString('hex')}`,
    apiSecret: crypto.randomBytes(24).toString('hex'),
  };

  it('mints audio-only publish token for admin', async () => {
    const res = await createRadioToken({
      user: { id: 'admin123', name: 'DJ Nova', role: 'admin' },
      roomName: 'test-room',
      credentials: ephemeralCredentials,
    });

    assert.equal(res.canPublish, true);
    assert.equal(res.roomName, 'test-room');

    const verifier = new TokenVerifier(ephemeralCredentials.apiKey, ephemeralCredentials.apiSecret);
    const claims = await verifier.verify(res.token);
    assert.equal(claims.video.room, 'test-room');
    assert.equal(claims.video.canPublish, true);
    assert.equal(claims.video.canSubscribe, true);
    assert.equal(claims.video.canPublishData, false);
    assert.deepEqual(claims.video.canPublishSources, ['microphone']);
    assert.ok(claims.sub.startsWith('rj-admin123'));
  });

  it('mints strictly subscribe-only token for student (no publish, no publishData)', async () => {
    const res = await createRadioToken({
      user: { id: 'stu456', name: 'Alex Student', role: 'student' },
      roomName: 'test-room',
      credentials: ephemeralCredentials,
    });

    assert.equal(res.canPublish, false);

    const verifier = new TokenVerifier(ephemeralCredentials.apiKey, ephemeralCredentials.apiSecret);
    const claims = await verifier.verify(res.token);
    assert.equal(claims.video.room, 'test-room');
    assert.equal(claims.video.canPublish, false);
    assert.equal(claims.video.canSubscribe, true);
    assert.equal(claims.video.canPublishData, false);
    assert.deepEqual(claims.video.canPublishSources, []);
    assert.ok(claims.sub.startsWith('student-stu456'));
  });

  it('audio engine implements required gain graph, modes, EC/NS, and feedback prevention', () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, 'public/js/audioEngine.js'), 'utf8');
    assert.ok(src.includes('this.micGain = this.ctx.createGain()'));
    assert.ok(src.includes('this.musicGain = this.ctx.createGain()'));
    assert.ok(src.includes('this.masterGain = this.ctx.createGain()'));
    assert.ok(src.includes('this.destination = this.ctx.createMediaStreamDestination()'));
    assert.ok(src.includes("'mic_only'") && src.includes("'music_only'") && src.includes("'mic_music'"));
    assert.ok(src.includes('echoCancellation') && src.includes('noiseSuppression'));
    assert.ok(src.includes('setTargetAtTime'));
    // Confirm micGain and masterGain are never connected to ctx.destination
    assert.ok(!/micGain\.connect\(this\.ctx\.destination\)/.test(src));
    assert.ok(!/masterGain\.connect\(this\.ctx\.destination\)/.test(src));
    assert.ok(src.includes('wakeLock'));
    assert.ok(src.includes('visibilitychange'));
  });

  it('publisher uses music preset with DTX disabled and subscriber attaches audio meter', () => {
    const pub = fs.readFileSync(path.join(ROOT_DIR, 'public/js/livekitPublisher.js'), 'utf8');
    assert.ok(pub.includes('dtx: false'));
    assert.ok(pub.includes('musicHighQualityStereo'));
    assert.ok(pub.includes('red: true'));

    const sub = fs.readFileSync(path.join(ROOT_DIR, 'public/js/livekitSubscriber.js'), 'utf8');
    assert.ok(sub.includes('autoSubscribe: true'));
    assert.ok(sub.includes('createAnalyser'));
    assert.ok(sub.includes('getAudioStats'));
  });
});
