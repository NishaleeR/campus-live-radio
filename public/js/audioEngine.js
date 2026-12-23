/**
 * Campus Live Radio — Web Audio API Mixer Engine
 *
 * Signal Graph:
 *   Mic -> micSource -> micGain -+-> micAnalyser (RJ speaking & VU)
 *                                +-> masterGain -> masterAnalyser (Program VU)
 *                                               -> MediaStreamDestination (1 mixed track)
 *   Music <audio> -> musicSource -> musicGain -+-> musicAnalyser (Music VU)
 *                                              +-> masterGain
 *                                              +-> monitorGain -> ctx.destination (OPTIONAL local music-only monitor, default 0)
 *
 * Feedback Prevention:
 *   micGain and masterGain NEVER connect to audioCtx.destination.
 *   The RJ never hears their own microphone audio.
 *
 * Seamless Modes:
 *   'mic_only' | 'music_only' | 'mic_music' ramp gains smoothly via setTargetAtTime.
 *   The single outgoing MediaStreamDestination track is NEVER replaced or republished.
 */
(function (global) {
  'use strict';

  const VALID_MODES = ['mic_only', 'music_only', 'mic_music'];
  const RAMP_SEC = 0.035;

  function computeRms(analyser, buf) {
    if (!analyser || !buf) return 0;
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i += 1) {
      sum += buf[i] * buf[i];
    }
    return Math.sqrt(sum / buf.length);
  }

  function rmsToNormalized(rms) {
    if (!rms || rms <= 0.0001) return 0;
    const db = 20 * Math.log10(rms);
    return Math.max(0, Math.min(1, (db + 55) / 55));
  }

  class RadioAudioEngine {
    constructor(audioElement) {
      if (!audioElement) {
        throw new Error('RadioAudioEngine requires an HTMLAudioElement for the music deck.');
      }
      this.audioElement = audioElement;
      this.audioElement.crossOrigin = 'anonymous';
      this.audioElement.preload = 'auto';

      this.ctx = null;
      this.micStream = null;
      this.micSource = null;
      this.musicSource = null;
      this.micGain = null;
      this.musicGain = null;
      this.masterGain = null;
      this.monitorGain = null;
      this.destination = null;

      this.micAnalyser = null;
      this.musicAnalyser = null;
      this.masterAnalyser = null;
      this.micBuf = null;
      this.musicBuf = null;
      this.masterBuf = null;

      this.keepaliveOsc = null;
      this.keepaliveGain = null;
      this.wakeLock = null;

      this.mode = 'music_only';
      this.micMuted = false;
      this.micVolume = 0.85;
      this.musicVolume = 0.8;
      this.masterVolume = 1.0;
      this.monitorVolume = 0.0;
      this.echoCancellation = true;
      this.noiseSuppression = true;
      this.micAvailable = false;
      this.micError = null;

      this._meterTimer = null;
      this._onMeters = null;
      this._onMicStateChange = null;
      this._onVisibilityWarning = null;
      this._boundVisibility = this._handleVisibilityChange.bind(this);
      this._initialized = false;
    }

    async init() {
      if (this._initialized) {
        await this.ensureContextRunning();
        return this.getMixedTrack();
      }

      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error('Web Audio API is not supported in this browser.');
      }

      this.ctx = new AudioCtx({ latencyHint: 'interactive', sampleRate: 48000 });

      // Core gain nodes
      this.micGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.masterGain = this.ctx.createGain();
      this.monitorGain = this.ctx.createGain();

      // Analysers (read-only taps)
      this.micAnalyser = this.ctx.createAnalyser();
      this.musicAnalyser = this.ctx.createAnalyser();
      this.masterAnalyser = this.ctx.createAnalyser();
      this.micAnalyser.fftSize = 512;
      this.musicAnalyser.fftSize = 512;
      this.masterAnalyser.fftSize = 512;
      this.micBuf = new Float32Array(this.micAnalyser.fftSize);
      this.musicBuf = new Float32Array(this.musicAnalyser.fftSize);
      this.masterBuf = new Float32Array(this.masterAnalyser.fftSize);

      // Single mixed output destination
      this.destination = this.ctx.createMediaStreamDestination();

      // Wire Music deck -> musicGain -> masterGain -> destination
      this.musicSource = this.ctx.createMediaElementSource(this.audioElement);
      this.musicSource.connect(this.musicGain);
      this.musicGain.connect(this.musicAnalyser);
      this.musicGain.connect(this.masterGain);

      // Optional local headphone monitor for MUSIC ONLY (mic NEVER routes here)
      this.musicGain.connect(this.monitorGain);
      this.monitorGain.connect(this.ctx.destination);
      this.monitorGain.gain.value = this.monitorVolume;

      // Wire Mic gain -> masterGain -> destination (NO connection to ctx.destination!)
      this.micGain.connect(this.micAnalyser);
      this.micGain.connect(this.masterGain);

      // Master -> analyser + MediaStreamDestination (published to LiveKit)
      this.masterGain.connect(this.masterAnalyser);
      this.masterGain.connect(this.destination);

      // Ultra-low-level keepalive oscillator so Chromium keeps the Web Audio clock running
      // even when the track is quiet or the RJ briefly backgrounds the tab.
      this.keepaliveOsc = this.ctx.createOscillator();
      this.keepaliveGain = this.ctx.createGain();
      this.keepaliveOsc.frequency.value = 30;
      this.keepaliveGain.gain.value = 0.00001;
      this.keepaliveOsc.connect(this.keepaliveGain);
      this.keepaliveGain.connect(this.destination);
      this.keepaliveOsc.start();

      // Hint to encoders that this mixed stream carries music
      const mixedTrack = this.getMixedTrack();
      if (mixedTrack && 'contentHint' in mixedTrack) {
        mixedTrack.contentHint = 'music';
      }

      document.addEventListener('visibilitychange', this._boundVisibility);

      this._initialized = true;
      this._applyGains(true);
      await this.ensureContextRunning();
      this._startMeterLoop();
      return mixedTrack;
    }

    async ensureContextRunning() {
      if (this.ctx && this.ctx.state === 'suspended') {
        try {
          await this.ctx.resume();
        } catch (_err) {
          // Will retry on next user gesture
        }
      }
      return this.ctx ? this.ctx.state : 'closed';
    }

    async enableMicrophone() {
      await this.ensureContextRunning();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.micAvailable = false;
        this.micError = 'Microphone capture is unavailable (requires HTTPS or localhost).';
        this._emitMicState();
        return { ok: false, error: this.micError };
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: this.echoCancellation,
            noiseSuppression: this.noiseSuppression,
            autoGainControl: false,
            channelCount: 1,
            sampleRate: 48000,
          },
          video: false,
        });

        this._attachMicStream(stream);
        this.micAvailable = true;
        this.micError = null;
        this._applyGains();
        this._emitMicState();
        return { ok: true };
      } catch (err) {
        const name = err?.name || 'MicrophoneError';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          this.micError = 'Microphone permission was denied. You can still broadcast in Music Only mode.';
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          this.micError = 'No microphone detected. Broadcasting in Music Only mode.';
        } else {
          this.micError = err?.message || 'Unable to access microphone.';
        }
        this.micAvailable = false;
        if (this.mode === 'mic_only' || this.mode === 'mic_music') {
          this.mode = 'music_only';
        }
        this._applyGains();
        this._emitMicState();
        return { ok: false, error: this.micError };
      }
    }

    _attachMicStream(newStream) {
      // Tear down old upstream mic source without touching micGain or destination!
      if (this.micSource) {
        try {
          this.micSource.disconnect();
        } catch (_err) {
          // ignore
        }
        this.micSource = null;
      }
      if (this.micStream) {
        this.micStream.getTracks().forEach((t) => t.stop());
      }

      this.micStream = newStream;
      this.micSource = this.ctx.createMediaStreamSource(newStream);
      this.micSource.connect(this.micGain);

      // Watch for mic disconnection / revocation
      const audioTrack = newStream.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.addEventListener('ended', () => {
          this.micAvailable = false;
          this.micError = 'Microphone stream ended or was disconnected.';
          this._emitMicState();
        });
      }
    }

    async setMicProcessing({ echoCancellation, noiseSuppression }) {
      if (typeof echoCancellation === 'boolean') this.echoCancellation = echoCancellation;
      if (typeof noiseSuppression === 'boolean') this.noiseSuppression = noiseSuppression;

      const track = this.micStream?.getAudioTracks?.()[0];
      if (!track) return { ok: true, applied: 'saved_for_next_capture' };

      try {
        await track.applyConstraints({
          echoCancellation: this.echoCancellation,
          noiseSuppression: this.noiseSuppression,
        });
        return { ok: true, applied: 'constraints' };
      } catch (_err) {
        // Fallback: hot-swap ONLY the upstream mic stream (never republish LiveKit track!)
        const res = await this.enableMicrophone();
        return { ok: res.ok, applied: 'hotswap', error: res.error };
      }
    }

    setMode(mode) {
      if (!VALID_MODES.includes(mode)) {
        throw new Error(`Invalid mixer mode: ${mode}`);
      }
      this.mode = mode;
      this._applyGains();
      return this.mode;
    }

    setMicMuted(muted) {
      this.micMuted = Boolean(muted);
      this._applyGains();
      return this.micMuted;
    }

    setMicVolume(value) {
      this.micVolume = Math.max(0, Math.min(1.5, Number(value) || 0));
      this._applyGains();
    }

    setMusicVolume(value) {
      this.musicVolume = Math.max(0, Math.min(1.5, Number(value) || 0));
      this._applyGains();
    }

    setMasterVolume(value) {
      this.masterVolume = Math.max(0, Math.min(1.5, Number(value) || 0));
      this._applyGains();
    }

    setLocalMonitorVolume(value) {
      this.monitorVolume = Math.max(0, Math.min(1.0, Number(value) || 0));
      if (this.monitorGain && this.ctx) {
        this.monitorGain.gain.setTargetAtTime(this.monitorVolume, this.ctx.currentTime, RAMP_SEC);
      }
    }

    _applyGains(immediate = false) {
      if (!this.ctx || !this.micGain || !this.musicGain || !this.masterGain) return;

      const micActive =
        this.micAvailable &&
        !this.micMuted &&
        (this.mode === 'mic_only' || this.mode === 'mic_music');
      const musicActive =
        this.mode === 'music_only' || this.mode === 'mic_music';

      const targetMic = micActive ? this.micVolume : 0;
      const targetMusic = musicActive ? this.musicVolume : 0;
      const targetMaster = this.masterVolume;

      const now = this.ctx.currentTime;
      if (immediate) {
        this.micGain.gain.setValueAtTime(targetMic, now);
        this.musicGain.gain.setValueAtTime(targetMusic, now);
        this.masterGain.gain.setValueAtTime(targetMaster, now);
      } else {
        this.micGain.gain.setTargetAtTime(targetMic, now, RAMP_SEC);
        this.musicGain.gain.setTargetAtTime(targetMusic, now, RAMP_SEC);
        this.masterGain.gain.setTargetAtTime(targetMaster, now, RAMP_SEC);
      }
    }

    getMixedTrack() {
      if (!this.destination) return null;
      return this.destination.stream.getAudioTracks()[0] || null;
    }

    getMixedStream() {
      return this.destination ? this.destination.stream : null;
    }

    getLevels() {
      const micRms = computeRms(this.micAnalyser, this.micBuf);
      const musicRms = computeRms(this.musicAnalyser, this.musicBuf);
      const masterRms = computeRms(this.masterAnalyser, this.masterBuf);
      const micLevel = rmsToNormalized(micRms);
      const musicLevel = rmsToNormalized(musicRms);
      const masterLevel = rmsToNormalized(masterRms);
      const micEnabled =
        this.micAvailable &&
        !this.micMuted &&
        (this.mode === 'mic_only' || this.mode === 'mic_music');

      return {
        micLevel,
        musicLevel,
        masterLevel,
        micRms,
        musicRms,
        masterRms,
        speaking: micEnabled && micRms > 0.02,
      };
    }

    onMeters(cb) {
      this._onMeters = cb;
    }

    onMicStateChange(cb) {
      this._onMicStateChange = cb;
    }

    onVisibilityWarning(cb) {
      this._onVisibilityWarning = cb;
    }

    _emitMicState() {
      if (this._onMicStateChange) {
        this._onMicStateChange({
          available: this.micAvailable,
          muted: this.micMuted,
          error: this.micError,
          mode: this.mode,
          echoCancellation: this.echoCancellation,
          noiseSuppression: this.noiseSuppression,
        });
      }
    }

    _startMeterLoop() {
      if (this._meterTimer) clearInterval(this._meterTimer);
      this._meterTimer = setInterval(() => {
        if (this._onMeters) {
          this._onMeters(this.getLevels());
        }
      }, 90);
    }

    async requestWakeLock() {
      if (!('wakeLock' in navigator)) return false;
      try {
        this.wakeLock = await navigator.wakeLock.request('screen');
        return true;
      } catch (_err) {
        return false;
      }
    }

    releaseWakeLock() {
      if (this.wakeLock) {
        this.wakeLock.release().catch(() => {});
        this.wakeLock = null;
      }
    }

    async _handleVisibilityChange() {
      if (document.hidden) {
        if (this._onVisibilityWarning) {
          this._onVisibilityWarning({ hidden: true });
        }
      } else {
        await this.ensureContextRunning();
        if (this.wakeLock === null && this._initialized) {
          this.requestWakeLock().catch(() => {});
        }
        if (this._onVisibilityWarning) {
          this._onVisibilityWarning({ hidden: false, ctxState: this.ctx?.state });
        }
      }
    }

    getState() {
      return {
        mode: this.mode,
        micMuted: this.micMuted,
        micVolume: this.micVolume,
        musicVolume: this.musicVolume,
        masterVolume: this.masterVolume,
        monitorVolume: this.monitorVolume,
        echoCancellation: this.echoCancellation,
        noiseSuppression: this.noiseSuppression,
        micAvailable: this.micAvailable,
        micError: this.micError,
        contextState: this.ctx?.state || 'uninitialized',
      };
    }

    dispose() {
      document.removeEventListener('visibilitychange', this._boundVisibility);
      if (this._meterTimer) {
        clearInterval(this._meterTimer);
        this._meterTimer = null;
      }
      this.releaseWakeLock();
      if (this.keepaliveOsc) {
        try { this.keepaliveOsc.stop(); } catch (_err) { /* ignore */ }
        this.keepaliveOsc = null;
      }
      if (this.micStream) {
        this.micStream.getTracks().forEach((t) => t.stop());
        this.micStream = null;
      }
      if (this.ctx) {
        this.ctx.close().catch(() => {});
        this.ctx = null;
      }
      this._initialized = false;
    }
  }

  global.RadioAudioEngine = RadioAudioEngine;
})(window);
