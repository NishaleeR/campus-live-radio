'use strict';

const mongoose = require('mongoose');

const songSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    artist: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    albumArtwork: {
      type: String,
      default: '/assets/default-artwork.svg',
      trim: true,
    },
    artworkFileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    audioFileUrl: {
      type: String,
      required: true,
      trim: true,
    },
    audioFileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    duration: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    mimeType: {
      type: String,
      default: 'audio/mpeg',
    },
    fileSize: {
      type: Number,
      default: 0,
      min: 0,
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'songs',
  }
);

songSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: String(this._id),
    title: this.title,
    artist: this.artist,
    albumArtwork: this.albumArtwork || '/assets/default-artwork.svg',
    audioFileUrl: this.audioFileUrl,
    duration: this.duration,
    mimeType: this.mimeType,
    fileSize: this.fileSize,
    uploadedBy: this.uploadedBy ? String(this.uploadedBy) : null,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model('Song', songSchema);
