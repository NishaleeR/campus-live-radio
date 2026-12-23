'use strict';

const Broadcast = require('../models/Broadcast');
const Playlist = require('../models/Playlist');
const Song = require('../models/Song');
const Announcement = require('../models/Announcement');
const { env } = require('../config/env');
const { closeRoom } = require('./livekitService');
const { AppError } = require('../utils/errors');
const { logger } = require('../utils/logger');

const OFFLINE_MESSAGE = 'THE RADIO IS CURRENTLY OFF AIR';

class BroadcastStateService {
  constructor(io) {
    this.io = io;
    // Map<userId, Set<socketId>> — counts UNIQUE authenticated listeners, NOT tabs
    this.listenerSockets = new Map();
    // Set<socketId> for connected admin sockets (handles RJ refresh grace state)
    this.adminSockets = new Set();

    this.activeBroadcast = null;
    this.mode = 'music_only';
    this.micMuted = false;
    this.rjSpeaking = false;
    this.rjSpeakingLevel = 0;
    this.playback = {
      playing: false,
      songId: null,
      positionSec: 0,
      duration: 0,
      updatedAt: Date.now(),
    };
    this._snapshotCache = null;
  }

  async initFromDatabase() {
    this.activeBroadcast = await Broadcast.findOne({ status: 'live' }).populate('currentSong');
    if (this.activeBroadcast && this.activeBroadcast.currentSong) {
      const song = this.activeBroadcast.currentSong;
      this.playback.songId = String(song._id);
      this.playback.duration = song.duration || 0;
    }
    this._snapshotCache = await this.buildSnapshot();
    logger.info('BroadcastState initialized', {
      status: this.activeBroadcast ? 'live' : 'offline',
      broadcastId: this.activeBroadcast ? String(this.activeBroadcast._id) : null,
    });
    return this._snapshotCache;
  }

  getListenerCount() {
    return this.listenerSockets.size;
  }

  isRjConnected() {
    return this.adminSockets.size > 0;
  }

  registerConnection(socket, user) {
    const userId = String(user._id);
    if (user.role === 'admin') {
      this.adminSockets.add(socket.id);
      if (this.io) {
        this.io.emit('rj:connection', { connected: true });
      }
      return;
    }

    let set = this.listenerSockets.get(userId);
    if (!set) {
      set = new Set();
      this.listenerSockets.set(userId, set);
    }
    set.add(socket.id);

    const count = this.getListenerCount();
    if (this.activeBroadcast && count > (this.activeBroadcast.peakListeners || 0)) {
      this.activeBroadcast.peakListeners = count;
      Broadcast.updateOne(
        { _id: this.activeBroadcast._id, peakListeners: { $lt: count } },
        { $set: { peakListeners: count } }
      ).catch(() => {});
    }
    this.emitListenerCount();
  }

  unregisterConnection(socket, user) {
    if (!user) return;
    const userId = String(user._id);
    if (user.role === 'admin') {
      this.adminSockets.delete(socket.id);
      if (this.adminSockets.size === 0) {
        this.rjSpeaking = false;
        this.rjSpeakingLevel = 0;
        if (this.io) {
          this.io.emit('rj:connection', { connected: false });
          this.io.emit('rj:speaking', { speaking: false, level: 0 });
        }
      }
      return;
    }

    const set = this.listenerSockets.get(userId);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) {
        this.listenerSockets.delete(userId);
      }
    }
    this.emitListenerCount();
  }

  emitListenerCount() {
    if (this.io) {
      this.io.emit('listeners:count', { count: this.getListenerCount() });
    }
  }

  async buildSnapshot() {
    const active = await Broadcast.findOne({ status: 'live' }).populate('currentSong');
    this.activeBroadcast = active;

    let playlist = await Playlist.findOne({ slug: 'main' })
      .populate('songIds')
      .populate('currentSong');

    const queueSongs = (playlist?.songIds || []).filter(Boolean).map((s) => s.toSafeJSON());

    let currentSong = null;
    if (active && active.currentSong) {
      currentSong = active.currentSong.toSafeJSON();
    } else if (playlist && playlist.currentSong) {
      currentSong = playlist.currentSong.toSafeJSON();
    }

    // Build upcoming queue starting after currentSong (or full queue)
    let upcoming = queueSongs;
    if (currentSong) {
      const idx = queueSongs.findIndex((s) => s.id === currentSong.id);
      if (idx >= 0) {
        upcoming = queueSongs.slice(idx + 1);
      }
    }

    const recentlyPlayed = active
      ? [...(active.songsPlayed || [])].reverse().slice(0, 12).map((item) => ({
          songId: item.songId ? String(item.songId) : null,
          title: item.title,
          artist: item.artist,
          albumArtwork: item.albumArtwork || '/assets/default-artwork.svg',
          duration: item.duration || 0,
          playedAt: item.playedAt,
        }))
      : [];

    const announcements = active
      ? (
          await Announcement.find({ broadcastId: active._id })
            .sort({ createdAt: -1 })
            .limit(25)
        ).map((a) => a.toSafeJSON())
      : [];

    const elapsedPosition = this.playback.playing
      ? Math.min(
          this.playback.duration || Infinity,
          this.playback.positionSec + Math.max(0, (Date.now() - this.playback.updatedAt) / 1000)
        )
      : this.playback.positionSec;

    const snapshot = {
      status: active ? 'live' : 'offline',
      offlineMessage: OFFLINE_MESSAGE,
      broadcastId: active ? String(active._id) : null,
      rjName: active ? active.rjName : null,
      rjConnected: this.isRjConnected(),
      rjSpeaking: Boolean(active && this.rjSpeaking),
      rjSpeakingLevel: active ? this.rjSpeakingLevel : 0,
      startedAt: active ? active.startedAt.toISOString() : null,
      listenerCount: this.getListenerCount(),
      peakListeners: active ? active.peakListeners || 0 : 0,
      livekitRoom: active ? active.livekitRoom : env.livekitRoomName,
      mode: this.mode,
      micMuted: this.micMuted,
      currentSong: active ? currentSong : null,
      playlistCurrentSong: currentSong,
      playback: {
        playing: Boolean(active && this.playback.playing),
        songId: active ? (currentSong?.id || this.playback.songId) : null,
        positionSec: active ? Math.round(elapsedPosition * 10) / 10 : 0,
        duration: active ? (currentSong?.duration || this.playback.duration || 0) : 0,
        updatedAt: this.playback.updatedAt,
      },
      upcoming: active ? upcoming : [],
      queue: queueSongs,
      recentlyPlayed,
      announcements,
    };

    this._snapshotCache = snapshot;
    return snapshot;
  }

  getPublicSummary() {
    const snap = this._snapshotCache;
    if (!snap || snap.status !== 'live') {
      return {
        status: 'offline',
        offlineMessage: OFFLINE_MESSAGE,
        listenerCount: this.getListenerCount(),
        rjName: null,
        currentSong: null,
        startedAt: null,
      };
    }
    return {
      status: 'live',
      offlineMessage: OFFLINE_MESSAGE,
      listenerCount: this.getListenerCount(),
      rjName: snap.rjName,
      currentSong: snap.currentSong
        ? {
            title: snap.currentSong.title,
            artist: snap.currentSong.artist,
            albumArtwork: snap.currentSong.albumArtwork,
          }
        : null,
      startedAt: snap.startedAt,
    };
  }

  async refreshAndEmit() {
    const snapshot = await this.buildSnapshot();
    if (this.io) {
      this.io.emit('broadcast:state', snapshot);
    }
    return snapshot;
  }

  async startBroadcast(adminUser) {
    const existing = await Broadcast.findOne({ status: 'live' });
    if (existing) {
      throw new AppError(409, 'BROADCAST_ALREADY_LIVE', 'A broadcast is already live. End it before starting a new one.');
    }

    const playlist = await Playlist.findOne({ slug: 'main' });
    const initialSongId = playlist?.currentSong || playlist?.songIds?.[0] || null;
    let initialSong = null;
    const songsPlayed = [];

    if (initialSongId) {
      initialSong = await Song.findById(initialSongId);
      if (initialSong) {
        songsPlayed.push({
          songId: initialSong._id,
          title: initialSong.title,
          artist: initialSong.artist,
          albumArtwork: initialSong.albumArtwork,
          duration: initialSong.duration,
          playedAt: new Date(),
        });
      }
    }

    try {
      const broadcast = await Broadcast.create({
        adminId: adminUser._id,
        rjName: adminUser.name,
        status: 'live',
        startedAt: new Date(),
        endedAt: null,
        currentSong: initialSong ? initialSong._id : null,
        songsPlayed,
        peakListeners: this.getListenerCount(),
        livekitRoom: env.livekitRoomName,
      });
      this.activeBroadcast = broadcast;
    } catch (err) {
      if (err && err.code === 11000) {
        throw new AppError(409, 'BROADCAST_ALREADY_LIVE', 'A broadcast is already live.');
      }
      throw err;
    }

    this.playback = {
      playing: false,
      songId: initialSong ? String(initialSong._id) : null,
      positionSec: 0,
      duration: initialSong ? initialSong.duration : 0,
      updatedAt: Date.now(),
    };
    this.mode = 'music_only';
    this.micMuted = false;

    return this.refreshAndEmit();
  }

  async endBroadcast() {
    const active = await Broadcast.findOne({ status: 'live' });
    if (!active) {
      throw new AppError(404, 'NO_ACTIVE_BROADCAST', 'There is no active broadcast to end.');
    }

    const roomName = active.livekitRoom || env.livekitRoomName;
    active.status = 'ended';
    active.endedAt = new Date();
    await active.save();

    this.activeBroadcast = null;
    this.rjSpeaking = false;
    this.rjSpeakingLevel = 0;
    this.playback = {
      playing: false,
      songId: null,
      positionSec: 0,
      duration: 0,
      updatedAt: Date.now(),
    };

    await closeRoom(roomName);
    const snapshot = await this.refreshAndEmit();
    if (this.io) {
      this.io.emit('broadcast:ended', {
        broadcastId: String(active._id),
        offlineMessage: OFFLINE_MESSAGE,
        endedAt: active.endedAt.toISOString(),
      });
    }
    return snapshot;
  }

  async _recordSongPlayed(broadcast, song) {
    if (!broadcast || !song) return;
    const last = broadcast.songsPlayed?.[broadcast.songsPlayed.length - 1];
    if (last && last.songId && String(last.songId) === String(song._id)) {
      return;
    }
    broadcast.songsPlayed.push({
      songId: song._id,
      title: song.title,
      artist: song.artist,
      albumArtwork: song.albumArtwork || '/assets/default-artwork.svg',
      duration: song.duration || 0,
      playedAt: new Date(),
    });
  }

  async updatePlayback({ action, songId = null, positionSec = undefined }) {
    const active = await Broadcast.findOne({ status: 'live' });
    let playlist = await Playlist.findOne({ slug: 'main' });
    if (!playlist) {
      playlist = await Playlist.create({ slug: 'main', songIds: [], currentSong: null });
    }

    let targetSong = null;

    if (action === 'select') {
      if (!songId) throw new AppError(400, 'SONG_ID_REQUIRED', 'songId is required for select action.');
      targetSong = await Song.findById(songId);
      if (!targetSong) throw new AppError(404, 'SONG_NOT_FOUND', 'Song not found.');
      playlist.currentSong = targetSong._id;
      await playlist.save();
      if (active) {
        active.currentSong = targetSong._id;
        await this._recordSongPlayed(active, targetSong);
        await active.save();
      }
      this.playback = {
        playing: true,
        songId: String(targetSong._id),
        positionSec: 0,
        duration: targetSong.duration || 0,
        updatedAt: Date.now(),
      };
    } else if (action === 'skip') {
      const ids = playlist.songIds.map((id) => String(id));
      if (ids.length === 0) {
        throw new AppError(400, 'PLAYLIST_EMPTY', 'Playlist is empty.');
      }
      const curIdx = playlist.currentSong ? ids.indexOf(String(playlist.currentSong)) : -1;
      const nextIdx = (curIdx + 1) % ids.length;
      targetSong = await Song.findById(ids[nextIdx]);
      if (!targetSong) throw new AppError(404, 'SONG_NOT_FOUND', 'Next song no longer exists.');
      playlist.currentSong = targetSong._id;
      await playlist.save();
      if (active) {
        active.currentSong = targetSong._id;
        await this._recordSongPlayed(active, targetSong);
        await active.save();
      }
      this.playback = {
        playing: true,
        songId: String(targetSong._id),
        positionSec: 0,
        duration: targetSong.duration || 0,
        updatedAt: Date.now(),
      };
    } else if (action === 'play' || action === 'resume') {
      if (songId) {
        targetSong = await Song.findById(songId);
      } else if (active?.currentSong) {
        targetSong = await Song.findById(active.currentSong);
      } else if (playlist.currentSong) {
        targetSong = await Song.findById(playlist.currentSong);
      } else if (playlist.songIds[0]) {
        targetSong = await Song.findById(playlist.songIds[0]);
      }
      if (targetSong && active) {
        active.currentSong = targetSong._id;
        await this._recordSongPlayed(active, targetSong);
        await active.save();
        playlist.currentSong = targetSong._id;
        await playlist.save();
      }
      this.playback = {
        playing: true,
        songId: targetSong ? String(targetSong._id) : this.playback.songId,
        positionSec:
          typeof positionSec === 'number' && Number.isFinite(positionSec)
            ? Math.max(0, positionSec)
            : this.playback.positionSec,
        duration: targetSong ? targetSong.duration || 0 : this.playback.duration,
        updatedAt: Date.now(),
      };
    } else if (action === 'pause') {
      const elapsed =
        typeof positionSec === 'number' && Number.isFinite(positionSec)
          ? Math.max(0, positionSec)
          : this.playback.positionSec +
            (this.playback.playing ? (Date.now() - this.playback.updatedAt) / 1000 : 0);
      this.playback = {
        ...this.playback,
        playing: false,
        positionSec: Math.round(elapsed * 10) / 10,
        updatedAt: Date.now(),
      };
    } else if (action === 'seek') {
      this.playback = {
        ...this.playback,
        positionSec: Math.max(0, Number(positionSec) || 0),
        updatedAt: Date.now(),
      };
    } else {
      throw new AppError(400, 'INVALID_ACTION', `Unsupported playback action: ${action}`);
    }

    return this.refreshAndEmit();
  }

  async setMode({ mode, micMuted }) {
    const valid = ['mic_only', 'music_only', 'mic_music'];
    if (mode !== undefined) {
      if (!valid.includes(mode)) {
        throw new AppError(400, 'INVALID_MODE', 'Mode must be mic_only, music_only, or mic_music.');
      }
      this.mode = mode;
    }
    if (typeof micMuted === 'boolean') {
      this.micMuted = micMuted;
    }
    if (this.micMuted || this.mode === 'music_only') {
      this.rjSpeaking = false;
      this.rjSpeakingLevel = 0;
    }
    return this.refreshAndEmit();
  }

  setRjSpeaking({ speaking, level }) {
    const active = Boolean(this.activeBroadcast);
    this.rjSpeaking = active && Boolean(speaking) && !this.micMuted && this.mode !== 'music_only';
    this.rjSpeakingLevel = active ? Math.max(0, Math.min(1, Number(level) || 0)) : 0;
    if (this.io) {
      this.io.emit('rj:speaking', {
        speaking: this.rjSpeaking,
        level: this.rjSpeakingLevel,
      });
    }
  }

  setPlaybackSync({ playing, songId, positionSec, duration }) {
    if (typeof playing === 'boolean') this.playback.playing = playing;
    if (songId) this.playback.songId = String(songId);
    if (typeof positionSec === 'number' && Number.isFinite(positionSec)) {
      this.playback.positionSec = Math.max(0, positionSec);
    }
    if (typeof duration === 'number' && Number.isFinite(duration)) {
      this.playback.duration = Math.max(0, duration);
    }
    this.playback.updatedAt = Date.now();
  }

  async addAnnouncement(adminUser, message) {
    const active = await Broadcast.findOne({ status: 'live' });
    if (!active) {
      throw new AppError(400, 'NO_ACTIVE_BROADCAST', 'You can only send announcements while live.');
    }

    const doc = await Announcement.create({
      broadcastId: active._id,
      adminId: adminUser._id,
      rjName: adminUser.name,
      message: String(message).trim(),
    });

    const payload = doc.toSafeJSON();
    if (this.io) {
      this.io.emit('announcement:new', payload);
    }
    await this.buildSnapshot();
    return payload;
  }
}

module.exports = { BroadcastStateService, OFFLINE_MESSAGE };
