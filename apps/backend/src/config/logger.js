/** Tiny structured logger (JSON lines in production, readable in dev). */
import { env } from './env.js';

function emit(level, scope, msg, extra) {
  if (env.isTest && level !== 'error') return;
  const at = new Date().toISOString();
  if (env.isProd) {
    console.log(JSON.stringify({ at, level, scope, msg, ...extra }));
  } else {
    const tail = extra && Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : '';
    (level === 'error' ? console.error : console.log)(`${at.slice(11, 19)} ${level.toUpperCase().padEnd(5)} [${scope}] ${msg}${tail}`);
  }
}

export function createLogger(scope) {
  return {
    info: (msg, extra) => emit('info', scope, msg, extra),
    warn: (msg, extra) => emit('warn', scope, msg, extra),
    error: (msg, extra) => emit('error', scope, msg, extra),
  };
}
