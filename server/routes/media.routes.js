'use strict';

const express = require('express');
const { validateObjectId } = require('../middleware/validate');
const { streamFromGridFS } = require('../services/mediaStorage');

const router = express.Router();

// Streams audio & album artwork directly from MongoDB GridFS (supports HTTP Range requests)
router.get('/:id', validateObjectId('id'), async (req, res, next) => {
  try {
    await streamFromGridFS(req, res, req.params.id);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
