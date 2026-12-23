/**
 * Campus Live Radio — Student LiveKit Subscriber
 *
 * Subscribe-only audio receiver unlocked by the student's Listen button.
 * Includes local volume control, reconnect handling, and an AnalyserNode meter
 * so browsers and tests can verify real incoming audio levels.
 */
(function (global) {
  'use strict';

  class LiveKitRadioSubscriber {
    constructor(audioElement) {
      this.audioElement = audioElement || document.createElement('audio');
      this.audioElement.autoplay = true;
      this.audioElement.playsInline = true;

      this.room = null;
      this.activeTrack = null;
      this.connected = false;
      this.volume = 0.85;
      this.muted = false;
      this.audioElement.volume = this.volume;

      this._ctx = null;
      this._analyser = null;
      this._source = null;
      this._buf = null;
      this._levelTimer = null;
      this._peakLevel = 0;
      this._currentLevel = 0;
      this._currentRms = 0;

      this._onStatus = null;
      this._onLevel = null;
    }

    onStatus(cb) {
      this._onStatus = cb;
    }

    onLevel(cb) {
      this._onLevel = cb;
    }

    _emit(state, detail = '') {
      if (this._onStatus) this._onStatus({ state, detail });
    }

    async connectAndListen({ url, token }) {
      const LK = global.LivekitClient;
      if (!LK) {
        throw new Error('LiveKit client SDK failed to load.');
      }

      // Unlock browser audio context inside the Listen click gesture
      await this._ensureAnalyser();
      await this.disconnect();

      this.room = new LK.Room({
        adaptiveStream: false,
        dynacast: false,
      });

      this.room
        .on(LK.RoomEvent.TrackSubscribed, (track) => {
          if (track.kind === LK.Track.Kind.Audio) {
            this._attachTrack(track);
          }
        })
        .on(LK.RoomEvent.TrackUnsubscribed, (track) => {
          if (track === this.activeTrack) {
            this._detachTrack();
            this._emit('waiting', 'Waiting for RJ audio…');
          }
        })
        .on(LK.RoomEvent.Reconnecting, () => this._emit('reconnecting', 'Reconnecting stream…'))
        .on(LK.RoomEvent.Reconnected, () => this._emit('listening', 'Live audio connected'))
        .on(LK.RoomEvent.Disconnected, () => {
          this.connected = false;
          this._detachTrack();
          this._emit('disconnected', 'Disconnected');
        });

      this._emit('connecting', 'Connecting to live broadcast…');
      await this.room.connect(url, token, { autoSubscribe: true });
      this.connected = true;

      // Late-joiner check: attach any already-published audio track immediately
      let foundTrack = false;
      this.room.remoteParticipants.forEach((participant) => {
        participant.trackPublications.forEach((pub) => {
          if (pub.isSubscribed && pub.track && pub.track.kind === LK.Track.Kind.Audio) {
            this._attachTrack(pub.track);
            foundTrack = true;
          }
        });
      });

      if (!foundTrack) {
        this._emit('waiting', 'Connected — waiting for RJ audio stream…');
      }

      this._startLevelLoop();
    }

    _attachTrack(track) {
      this._detachTrack();
      this.activeTrack = track;
      track.attach(this.audioElement);
      this.audioElement.volume = this.muted ? 0 : this.volume;

      // Also feed read-only AnalyserNode for visualizer & incoming-audio verification
      if (this._ctx && this._analyser && track.mediaStreamTrack) {
        try {
          const stream = new MediaStream([track.mediaStreamTrack]);
          this._source = this._ctx.createMediaStreamSource(stream);
          this._source.connect(this._analyser);
        } catch (_err) {
          // Audio element playback still succeeds even if analyser cannot attach
        }
      }

      this.audioElement.play().catch(() => {
        this._emit('autoplay_blocked', 'Tap Listen to enable audio playback');
      });
      this._emit('listening', 'Live audio playing');
    }

    _detachTrack() {
      if (this._source) {
        try { this._source.disconnect(); } catch (_err) { /* ignore */ }
        this._source = null;
      }
      if (this.activeTrack) {
        try { this.activeTrack.detach(this.audioElement); } catch (_err) { /* ignore */ }
        this.activeTrack = null;
      }
      this._currentLevel = 0;
      this._currentRms = 0;
    }

    async _ensureAnalyser() {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this._ctx) {
        this._ctx = new AudioCtx();
        this._analyser = this._ctx.createAnalyser();
        this._analyser.fftSize = 512;
        this._buf = new Float32Array(this._analyser.fftSize);
      }
      if (this._ctx.state === 'suspended') {
        await this._ctx.resume().catch(() => {});
      }
    }

    _startLevelLoop() {
      if (this._levelTimer) clearInterval(this._levelTimer);
      this._levelTimer = setInterval(() => {
        if (!this._analyser || !this._buf || !this.activeTrack) {
          this._currentLevel = 0;
          this._currentRms = 0;
          if (this._onLevel) this._onLevel({ level: 0, rms: 0, peak: this._peakLevel });
          return;
        }
        this._analyser.getFloatTimeDomainData(this._buf);
        let sum = 0;
        for (let i = 0; i < this._buf.length; i += 1) {
          sum += this._buf[i] * this._buf[i];
        }
        const rms = Math.sqrt(sum / this._buf.length);
        const db = rms > 0.0001 ? 20 * Math.log10(rms) : -100;
        const level = Math.max(0, Math.min(1, (db + 55) / 55));
        this._currentRms = rms;
        this._currentLevel = level;
        if (rms > this._peakLevel) this._peakLevel = rms;
        if (this._onLevel) this._onLevel({ level, rms, peak: this._peakLevel });
      }, 90);
    }

    setVolume(value) {
      this.volume = Math.max(0, Math.min(1, Number(value) || 0));
      this.audioElement.volume = this.muted ? 0 : this.volume;
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
      this.audioElement.volume = this.muted ? 0 : this.volume;
    }

    getAudioStats() {
      return {
        connected: this.connected,
        hasActiveTrack: Boolean(this.activeTrack),
        rms: this._currentRms,
        level: this._currentLevel,
        peakRms: this._peakLevel,
        volume: this.volume,
        muted: this.muted,
      };
    }

    async disconnect() {
      if (this._levelTimer) {
        clearInterval(this._levelTimer);
        this._levelTimer = null;
      }
      this._detachTrack();
      if (this.room) {
        try { await this.room.disconnect(); } catch (_err) { /* ignore */ }
        this.room = null;
      }
      this.connected = false;
      this._emit('disconnected', 'Paused');
    }
  }

  global.LiveKitRadioSubscriber = LiveKitRadioSubscriber;
})(window);
