/**
 * Campus Live Radio — Admin LiveKit Publisher
 *
 * Publishes the SINGLE mixed MediaStreamDestination audio track to LiveKit
 * using a high-quality music preset with DTX disabled and RED enabled.
 */
(function (global) {
  'use strict';

  class LiveKitRadioPublisher {
    constructor() {
      this.room = null;
      this.publication = null;
      this.localTrack = null;
      this.connected = false;
      this.connectionState = 'disconnected';
      this._onStatus = null;
    }

    onStatus(cb) {
      this._onStatus = cb;
    }

    _emit(state, detail = '') {
      this.connectionState = state;
      if (this._onStatus) this._onStatus({ state, detail });
    }

    async connectAndPublish({ url, token, mixedTrack }) {
      const LK = global.LivekitClient;
      if (!LK) {
        throw new Error('LiveKit client SDK failed to load.');
      }
      if (!mixedTrack) {
        throw new Error('Mixed audio track is required before publishing.');
      }

      await this.disconnect();

      this.room = new LK.Room({
        adaptiveStream: false,
        dynacast: false,
        stopLocalTrackOnUnpublish: false,
      });

      this.room
        .on(LK.RoomEvent.Reconnecting, () => this._emit('reconnecting', 'Reconnecting to LiveKit…'))
        .on(LK.RoomEvent.Reconnected, () => this._emit('connected', 'Live audio reconnected'))
        .on(LK.RoomEvent.Disconnected, () => {
          this.connected = false;
          this._emit('disconnected', 'Disconnected from LiveKit');
        })
        .on(LK.RoomEvent.LocalTrackPublished, () => {
          this._emit('live', 'Publishing live mixed audio');
        });

      this._emit('connecting', 'Connecting to LiveKit…');
      await this.room.connect(url, token, { autoSubscribe: false });
      this.connected = true;

      // Wrap the single Web Audio destination track (never apply EC/NS here — already handled on raw mic!)
      this.localTrack = new LK.LocalAudioTrack(mixedTrack, {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      });
      this.localTrack.source = LK.Track.Source.Microphone;

      const audioPreset =
        LK.AudioPresets.musicHighQualityStereo ||
        LK.AudioPresets.musicHighQuality ||
        LK.AudioPresets.music;

      this.publication = await this.room.localParticipant.publishTrack(this.localTrack, {
        name: 'campus-radio-mix',
        source: LK.Track.Source.Microphone,
        dtx: false,
        red: true,
        audioPreset,
        stopMicTrackOnMute: false,
      });

      this._emit('live', 'Publishing live mixed audio');
      return { publicationSid: this.publication?.trackSid || null };
    }

    isLive() {
      return Boolean(this.connected && this.publication);
    }

    async disconnect() {
      if (this.room) {
        try {
          if (this.localTrack) {
            await this.room.localParticipant.unpublishTrack(this.localTrack, false).catch(() => {});
          }
          await this.room.disconnect();
        } catch (_err) {
          // ignore
        }
        this.room = null;
      }
      if (this.localTrack) {
        // Do NOT stop the underlying MediaStreamDestination track owned by RadioAudioEngine
        this.localTrack = null;
      }
      this.publication = null;
      this.connected = false;
      this._emit('disconnected', 'Stopped publishing');
    }
  }

  global.LiveKitRadioPublisher = LiveKitRadioPublisher;
})(window);
