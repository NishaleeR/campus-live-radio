'use strict';

const mongoose = require('mongoose');

const announcementSchema = new mongoose.Schema(
  {
    broadcastId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Broadcast',
      required: true,
      index: true,
    },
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
    message: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 500,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'announcements',
  }
);

announcementSchema.index({ createdAt: -1 });

announcementSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: String(this._id),
    broadcastId: String(this.broadcastId),
    rjName: this.rjName,
    message: this.message,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('Announcement', announcementSchema);
