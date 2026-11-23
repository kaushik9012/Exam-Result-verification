'use strict';

/**
 * Minimal structured logger that writes JSON lines to stdout/stderr.
 */
function formatEntry(level, message, meta) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...meta,
  };
  return JSON.stringify(entry);
}

const logger = {
  info(message, meta = {}) {
    process.stdout.write(formatEntry('info', message, meta) + '\n');
  },
  warn(message, meta = {}) {
    process.stderr.write(formatEntry('warn', message, meta) + '\n');
  },
  error(message, meta = {}) {
    process.stderr.write(formatEntry('error', message, meta) + '\n');
  },
};

module.exports = logger;
