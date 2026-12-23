'use strict';

const { AppError } = require('../utils/errors');
const { logger } = require('../utils/logger');
const { env } = require('../config/env');

function notFoundHandler(req, res, next) {
  if (req.path.startsWith('/api/')) {
    return next(new AppError(404, 'NOT_FOUND', `Route not found: ${req.method} ${req.path}`));
  }
  return res.status(404).send('Page not found');
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const isOperational = err && err.isOperational;
  const statusCode = err && Number.isInteger(err.statusCode) ? err.statusCode : 500;
  const code = err && err.code ? err.code : statusCode === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR';
  const message =
    isOperational || statusCode < 500
      ? err.message
      : 'An unexpected server error occurred.';

  if (statusCode >= 500) {
    logger.error(`${req.method} ${req.path} failed: ${err.message}`, {
      code,
      stack: env.isProd ? undefined : err.stack,
    });
  }

  const payload = {
    ok: false,
    error: {
      code,
      message,
    },
  };

  if (err && err.details !== undefined && (isOperational || !env.isProd)) {
    payload.error.details = err.details;
  }

  return res.status(statusCode).json(payload);
}

module.exports = { notFoundHandler, errorHandler };
