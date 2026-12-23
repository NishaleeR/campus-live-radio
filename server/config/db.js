'use strict';

const mongoose = require('mongoose');
const { env } = require('./env');
const { logger } = require('../utils/logger');

let connectingPromise = null;

async function connectDatabase(uri = env.mongodbUri) {
  if (!uri) {
    throw new Error('MONGODB_URI is not configured in .env');
  }

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (!connectingPromise) {
    mongoose.set('strictQuery', true);
    connectingPromise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 10000,
      })
      .then((m) => {
        logger.info('Connected to MongoDB');
        return m.connection;
      })
      .catch((err) => {
        connectingPromise = null;
        throw err;
      });
  }

  return connectingPromise;
}

async function disconnectDatabase() {
  connectingPromise = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info('Disconnected from MongoDB');
  }
}

module.exports = { connectDatabase, disconnectDatabase };
