'use strict';

const { connectDatabase, disconnectDatabase } = require('../config/db');
const { ensureAdminFromEnv } = require('../services/adminSeedService');
const { logger } = require('../utils/logger');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--name' && argv[i + 1]) out.name = argv[++i];
    else if (arg === '--email' && argv[i + 1]) out.email = argv[++i];
    else if (arg === '--password' && argv[i + 1]) out.password = argv[++i];
  }
  return out;
}

async function seedAdmin() {
  const args = parseArgs(process.argv.slice(2));
  const overrides =
    args.name || args.email || args.password
      ? {
          name: args.name ?? process.env.ADMIN_NAME,
          email: args.email ?? process.env.ADMIN_EMAIL,
          password: args.password ?? process.env.ADMIN_PASSWORD,
        }
      : null;

  await connectDatabase();
  try {
    const result = await ensureAdminFromEnv(overrides);
    if (result.action === 'skipped' || result.action === 'refused') {
      logger.error(`seedAdmin did not apply (${result.reason}). Provide ADMIN_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD (min 8 chars).`);
      process.exitCode = 1;
    }
  } finally {
    await disconnectDatabase();
  }
}

if (require.main === module) {
  seedAdmin().catch((err) => {
    logger.error(`seedAdmin failed: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { seedAdmin };
