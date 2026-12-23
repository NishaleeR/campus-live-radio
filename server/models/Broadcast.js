'use strict';

const mongoose = require('mongoose');

const playedSongSchema = new mongoose.Schema(
  {
    songId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Song',
      default: null,
    },
    title: { type: String, required: true },
    artist: { type: String, required: true },
    albumArtwork: { type: String, default: '/assets/default-artwork.svg' },
    duration: { type: Number, default: 0 },
    playedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const broadcastSchema = new mongoose.Schema(
  {
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    rjName: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ['live', 'ended'],
      default: 'live',
      required: true,
    },
    startedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    endedAt: {
      type: Date,
      default: null,
    },
    currentSong: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Song',
      default: null,
    },
    songsPlayed: {
      type: [playedSongSchema],
      default: [],
    },
    peakListeners: {
      type: Number,
      default: 0,
      min: 0,
    },
    livekitRoom: {
      type: String,
      default: 'campus-live-radio',
    },
  },
  {
    timestamps: true,
    collection: 'broadcasts',
  }
);

// Guarantees at most ONE active live broadcast at the database level
broadcastSchema.index(
  { status: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'live' },
  }
);

broadcastSchema.index({ startedAt: -1 });

module.exports = mongoose.model('Broadcast', broadcastSchema);
