'use strict';

const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    studentId: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: 64,
      default: undefined,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 180,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ['student', 'admin'],
      default: 'student',
      required: true,
    },
    emailVerified: {
      type: Boolean,
      default: false,
      required: true,
    },
    verificationTokenHash: {
      type: String,
      select: false,
      default: null,
    },
    verificationExpiresAt: {
      type: Date,
      select: false,
      default: null,
    },
    lastUsedVerificationTokenHash: {
      type: String,
      select: false,
      default: null,
    },
    lastVerificationSentAt: {
      type: Date,
      select: false,
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: true },
    collection: 'users',
  }
);

// Unique studentId only when present (admins omit studentId)
userSchema.index(
  { studentId: 1 },
  {
    unique: true,
    partialFilterExpression: { studentId: { $type: 'string' } },
  }
);

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: String(this._id),
    name: this.name,
    studentId: this.studentId || null,
    email: this.email,
    role: this.role,
    emailVerified: Boolean(this.emailVerified),
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('User', userSchema);
