/**
 * Execution-time SSRF guard.
 *
 * 1. Only http: / https: schemes, no embedded credentials.
 * 2. Resolve the hostname with dns.promises.lookup({ all: true }).
 * 3. Reject if ANY resolved address is loopback, RFC1918 private, link-local
 *    (cloud metadata 169.254.169.254), CGNAT, unspecified, multicast or the IPv6
 *    equivalents (incl. IPv4-mapped IPv6).
 *
 * The same check runs (a) when a target is registered, (b) on POST /api/runs and
 * (c) again in the worker right before the adapter executes, which defeats DNS
 * rebinding between authorization time and execution time.
 */
import dns from 'node:dns';
import net from 'node:net';
import { ErrorCode } from '@assurance/shared';
import { env } from '../config/env.js';
import { HttpError } from './errors.js';

const BLOCKED_V4 = [
  ['0.0.0.0', 8, 'unspecified'],
  ['10.0.0.0', 8, 'private (RFC1918)'],
  ['100.64.0.0', 10, 'carrier-grade NAT'],
  ['127.0.0.0', 8, 'loopback'],
  ['169.254.0.0', 16, 'link-local / cloud metadata'],
  ['172.16.0.0', 12, 'private (RFC1918)'],
  ['192.0.0.0', 24, 'IETF protocol assignments'],
  ['192.168.0.0', 16, 'private (RFC1918)'],
  ['198.18.0.0', 15, 'benchmarking'],
  ['224.0.0.0', 4, 'multicast'],
  ['240.0.0.0', 4, 'reserved'],
];

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, oct) => (acc << 8) + Number(oct), 0) >>> 0;
}

function inV4Cidr(ip, base, bits) {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

/** Expand an IPv6 address to 8 hextets. */
function expandV6(ip) {
  let addr = ip.split('%')[0].toLowerCase();
  // embedded IPv4 tail, e.g. ::ffff:127.0.0.1
  const v4 = addr.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const n = ipv4ToInt(v4[1]);
    addr = addr.replace(v4[1], `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`);
  }
  const [head, tail] = addr.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const fill = addr.includes('::') ? Array(8 - h.length - t.length).fill('0') : [];
  return [...h, ...fill, ...t].map((x) => parseInt(x || '0', 16));
}

/** @returns {string|null} reason the IP is blocked, or null if it is public */
export function classifyAddress(ip) {
  const family = net.isIP(ip);
  if (family === 4) {
    for (const [base, bits, reason] of BLOCKED_V4) if (inV4Cidr(ip, base, bits)) return reason;
    return null;
  }
  if (family === 6) {
    const h = expandV6(ip);
    if (h.every((x) => x === 0)) return 'unspecified';
    if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return 'loopback';
    // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d)
    if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0)) {
      const v4 = `${h[6] >> 8}.${h[6] & 255}.${h[7] >> 8}.${h[7] & 255}`;
      return classifyAddress(v4);
    }
    if ((h[0] & 0xfe00) === 0xfc00) return 'unique-local (private)';
    if ((h[0] & 0xffc0) === 0xfe80) return 'link-local';
    if ((h[0] & 0xff00) === 0xff00) return 'multicast';
    if (h[0] === 0x2001 && h[1] === 0x0db8) return 'documentation';
    if (h[0] === 0x0064 && h[1] === 0xff9b) {
      // NAT64 — check the embedded IPv4
      return classifyAddress(`${h[6] >> 8}.${h[6] & 255}.${h[7] >> 8}.${h[7] & 255}`);
    }
    return null;
  }
  return 'not an IP address';
}

export class SsrfError extends HttpError {
  constructor(message, code = ErrorCode.SSRF_BLOCKED, details) {
    super(400, code, message, details);
    this.name = 'SsrfError';
  }
}

/**
 * Validate a URL for outbound requests. Throws SsrfError (HTTP 400) when unsafe.
 * @param {string} rawUrl
 * @param {{ lookup?: Function, allowPrivate?: boolean }} [opts]
 * @returns {Promise<{ url: string, hostname: string, addresses: string[] }>}
 */
export async function assertSafeUrl(rawUrl, opts = {}) {
  const lookup = opts.lookup ?? dns.promises.lookup;
  const allowPrivate = opts.allowPrivate ?? env.allowPrivateTargets;

  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? '').trim());
  } catch {
    throw new SsrfError('Target URL is not a valid URL', ErrorCode.INVALID_URL);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new SsrfError(`Scheme "${parsed.protocol}" is not allowed; use http or https`, ErrorCode.INVALID_URL);
  }
  if (parsed.username || parsed.password) {
    throw new SsrfError('URLs with embedded credentials are not allowed', ErrorCode.INVALID_URL);
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!hostname) throw new SsrfError('URL must include a hostname', ErrorCode.INVALID_URL);

  let addresses;
  if (net.isIP(hostname)) {
    addresses = [hostname];
  } else {
    try {
      const res = await lookup(hostname, { all: true, verbatim: true });
      addresses = (Array.isArray(res) ? res : [res]).map((r) => r.address);
    } catch (err) {
      throw new SsrfError(`Could not resolve host "${hostname}"`, ErrorCode.DNS_RESOLUTION_FAILED, {
        reason: err?.code ?? err?.message,
      });
    }
  }
  if (!addresses.length) throw new SsrfError(`Host "${hostname}" did not resolve`, ErrorCode.DNS_RESOLUTION_FAILED);

  if (!allowPrivate) {
    for (const ip of addresses) {
      const reason = classifyAddress(ip);
      if (reason) {
        throw new SsrfError(`Target resolves to a blocked address (${ip}: ${reason})`, ErrorCode.SSRF_BLOCKED, {
          hostname,
          address: ip,
          reason,
        });
      }
    }
  }
  return { url: parsed.toString(), hostname, addresses };
}

/** Non-throwing helper handed to adapters for redirect/navigation checks. */
export async function isUrlAllowed(url, opts) {
  try {
    await assertSafeUrl(url, opts);
    return true;
  } catch {
    return false;
  }
}

/**
 * Express middleware: validates `req.body[field]` (string or array of strings / {url})
 * and stores the resolution in req.ssrf.
 */
export function ssrfGuard(field = 'url') {
  return async (req, _res, next) => {
    try {
      const value = req.body?.[field];
      if (value == null || (Array.isArray(value) && value.length === 0)) return next();
      const urls = Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v : v?.url)) : [value];
      req.ssrf = [];
      for (const u of urls) req.ssrf.push(await assertSafeUrl(u));
      next();
    } catch (err) {
      next(err);
    }
  };
}
