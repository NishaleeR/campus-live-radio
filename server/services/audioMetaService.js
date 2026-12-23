'use strict';

/**
 * Extracts audio duration (in seconds, rounded to nearest integer) from an in-memory Buffer.
 * Uses music-metadata (dynamic import for ESM v10+) with a safe PCM WAV fallback parser.
 */
async function extractAudioDuration(buffer, mimeType = undefined) {
  if (!buffer || !Buffer.isBuffer(buffer)) return 0;

  try {
    const mm = await import('music-metadata');
    const metadata = await mm.parseBuffer(buffer, mimeType, { duration: true });
    const dur = metadata?.format?.duration;
    if (Number.isFinite(dur) && dur > 0) {
      return Math.max(1, Math.round(dur));
    }
  } catch (_err) {
    // Fallback below for simple PCM WAV files if needed
  }

  try {
    if (
      buffer.length >= 44 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WAVE'
    ) {
      const byteRate = buffer.readUInt32LE(28);
      const dataSize = buffer.readUInt32LE(40);
      if (byteRate > 0 && dataSize > 0) {
        return Math.max(1, Math.round(dataSize / byteRate));
      }
    }
  } catch (_err) {
    // ignore
  }

  return 0;
}

module.exports = { extractAudioDuration };
