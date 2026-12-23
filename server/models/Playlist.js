'use strict';

const mongoose = require('mongoose');

const playlistSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      default: 'main',
    },
    songIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Song',
      },
    ],
    currentSong: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Song',
      default: null,
    },
  },
  {
    timestamps: { createdAt: false, updatedAt: true },
    collection: 'playlists',
  }
);

module.exports = mongoose.model('Playlist', playlistSchema);
