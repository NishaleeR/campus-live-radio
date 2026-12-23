'use strict';

const { AppError } = require('../utils/errors');

function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      return next(
        new AppError(400, 'VALIDATION_ERROR', details[0]?.message || 'Invalid request body.', details)
      );
    }
    req.validatedBody = result.data;
    return next();
  };
}

function validateObjectId(paramName = 'id') {
  return (req, res, next) => {
    const value = req.params[paramName];
    if (!/^[a-fA-F0-9]{24}$/.test(String(value || ''))) {
      return next(new AppError(400, 'INVALID_ID', `Invalid ${paramName} identifier.`));
    }
    return next();
  };
}

module.exports = { validateBody, validateObjectId };
