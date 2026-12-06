import net from 'net';
import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import { isTargetWhitelisted } from '@assurance/shared';
import { BadRequestError } from '../errors/app-error.js';
import { logger } from '../config/logger.js';

export interface IpValidationResult {
  isSafe: boolean;
  canonicalIp: string;
  reason?: string;
}

export interface ValidatedTargetResult {
  url: URL;
  pinnedIp: string;
  allResolvedIps: string[];
}

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  allowedWhitelist?: string[];
  maxRedirects?: number; // Default 0: redirects disabled by default
  timeoutMs?: number;
}

export interface SafeFetchResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  finalUrl: string;
  pinnedIp: string;
}

/**
 * Parses numeric IPv4 octets including decimal integers, octal, and hexadecimal strings.
 * E.g. '2130706433' -> '127.0.0.1', '0177.0.0.1' -> '127.0.0.1', '0x7f000001' -> '127.0.0.1'
 */
function parseNumericIp(raw: string): string | null {
  // If it's a single integer representation (e.g. 2130706433 or 0x7f000001)
  if (/^(?:0x[0-9a-fA-F]+|\d+)$/.test(raw)) {
    try {
      const num = BigInt(raw);
      if (num >= 0n && num <= 0xffffffffn) {
        const b1 = Number((num >> 24n) & 0xffn);
        const b2 = Number((num >> 16n) & 0xffn);
        const b3 = Number((num >> 8n) & 0xffn);
        const b4 = Number(num & 0xffn);
        return `${b1}.${b2}.${b3}.${b4}`;
      }
    } catch {
      return null;
    }
  }

  // If dotted format with possible octal/hex segments (e.g. 0177.0.0.1 or 0x7f.0.0.1)
  const parts = raw.split('.');
  if (parts.length === 4) {
    const bytes: number[] = [];
    for (const p of parts) {
      let val: number;
      if (/^0x[0-9a-fA-F]+$/i.test(p)) {
        val = parseInt(p, 16);
      } else if (/^0\d+$/.test(p)) {
        val = parseInt(p, 8);
      } else if (/^\d+$/.test(p)) {
        val = parseInt(p, 10);
      } else {
        return null;
      }
      if (isNaN(val) || val < 0 || val > 255) {
        return null;
      }
      bytes.push(val);
    }
    return bytes.join('.');
  }

  return null;
}

/**
 * Validates an IP address against RFC 1918, loopback, link-local, cloud metadata, CGNAT,
 * multicast, broadcast, and prohibited IPv6 ranges.
 */
export function validateIpAddress(rawIp: string): IpValidationResult {
  let ip = rawIp.trim().toLowerCase();

  // Handle IPv4-mapped IPv6 literals (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith('::ffff:')) {
    const remainder = ip.substring(7);
    if (net.isIPv4(remainder)) {
      ip = remainder;
    } else if (remainder.includes(':')) {
      // Hex representation like ::ffff:7f00:0001
      const hexParts = remainder.split(':');
      if (hexParts.length === 2 && hexParts[0] && hexParts[1]) {
        try {
          const h1 = parseInt(hexParts[0], 16);
          const h2 = parseInt(hexParts[1], 16);
          ip = `${(h1 >> 8) & 0xff}.${h1 & 0xff}.${(h2 >> 8) & 0xff}.${h2 & 0xff}`;
        } catch {
          return { isSafe: false, canonicalIp: rawIp, reason: 'Invalid IPv4-mapped IPv6 encoding' };
        }
      }
    }
  }

  // Attempt numeric normalization for non-standard IPv4 representations
  const numericParsed = parseNumericIp(ip);
  if (numericParsed) {
    ip = numericParsed;
  }

  const isV4 = net.isIPv4(ip);
  const isV6 = net.isIPv6(ip);

  if (!isV4 && !isV6) {
    return { isSafe: false, canonicalIp: rawIp, reason: 'Unrecognized IP format' };
  }

  if (isV4) {
    const octets = ip.split('.').map(Number);
    if (octets.length !== 4 || octets.some((o) => isNaN(o) || o < 0 || o > 255)) {
      return { isSafe: false, canonicalIp: rawIp, reason: 'Malformed IPv4 address' };
    }
    const [o1, o2] = octets as [number, number, number, number];

    // Loopback (127.0.0.0/8)
    if (o1 === 127) {
      return { isSafe: false, canonicalIp: ip, reason: 'Loopback address (127.0.0.0/8) is forbidden' };
    }

    // RFC 1918: 10.0.0.0/8
    if (o1 === 10) {
      return { isSafe: false, canonicalIp: ip, reason: 'Private network (10.0.0.0/8) is forbidden' };
    }

    // RFC 1918: 172.16.0.0/12
    if (o1 === 172 && o2 >= 16 && o2 <= 31) {
      return { isSafe: false, canonicalIp: ip, reason: 'Private network (172.16.0.0/12) is forbidden' };
    }

    // RFC 1918: 192.168.0.0/16
    if (o1 === 192 && o2 === 168) {
      return { isSafe: false, canonicalIp: ip, reason: 'Private network (192.168.0.0/16) is forbidden' };
    }

    // Link-Local & Cloud Metadata (169.254.0.0/16, including 169.254.169.254)
    if (o1 === 169 && o2 === 254) {
      return { isSafe: false, canonicalIp: ip, reason: 'Link-local/Cloud Metadata (169.254.0.0/16) is forbidden' };
    }

    // CGNAT (100.64.0.0/10)
    if (o1 === 100 && o2 >= 64 && o2 <= 127) {
      return { isSafe: false, canonicalIp: ip, reason: 'Carrier-Grade NAT (100.64.0.0/10) is forbidden' };
    }

    // Current network / Broadcast / Multicast / Reserved
    if (o1 === 0) {
      return { isSafe: false, canonicalIp: ip, reason: 'Current network (0.0.0.0/8) is forbidden' };
    }
    if (o1 >= 224) {
      return { isSafe: false, canonicalIp: ip, reason: 'Multicast or Reserved address (224.0.0.0+) is forbidden' };
    }
  }

  if (isV6) {
    // Loopback (::1)
    if (ip === '::1' || ip === '0:0:0:0:0:0:0:1') {
      return { isSafe: false, canonicalIp: ip, reason: 'IPv6 loopback (::1) is forbidden' };
    }

    // Unspecified (::)
    if (ip === '::' || ip === '0:0:0:0:0:0:0:0') {
      return { isSafe: false, canonicalIp: ip, reason: 'IPv6 unspecified address (::) is forbidden' };
    }

    // Link-local (fe80::/10)
    if (ip.startsWith('fe80:') || ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return { isSafe: false, canonicalIp: ip, reason: 'IPv6 link-local (fe80::/10) is forbidden' };
    }

    // Unique Local Address / ULA (fc00::/7)
    if (ip.startsWith('fc') || ip.startsWith('fd')) {
      return { isSafe: false, canonicalIp: ip, reason: 'IPv6 Unique Local Address (fc00::/7) is forbidden' };
    }
  }

  return { isSafe: true, canonicalIp: ip };
}

/**
 * Execution-time pre-flight DNS resolver and IP pinning provider.
 * Validates target against project whitelist and verifies that ALL resolved IPs are safe.
 */
export async function resolveAndValidateTarget(
  targetUrl: string,
  allowedWhitelist?: string[]
): Promise<ValidatedTargetResult> {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new BadRequestError('Invalid target URL structure', 'INVALID_TARGET_URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestError(
      `Protocol '${parsed.protocol}' is prohibited. Only http: and https: are permitted.`,
      'PROHIBITED_PROTOCOL'
    );
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestError(
      'Target URL cannot contain embedded credentials (userinfo).',
      'CREDENTIALS_IN_TARGET_URL'
    );
  }

  // Execution-time target whitelist enforcement
  if (allowedWhitelist && allowedWhitelist.length > 0) {
    if (!isTargetWhitelisted(targetUrl, allowedWhitelist)) {
      throw new BadRequestError(
        `Target URL '${targetUrl}' does not match authorized project whitelist at execution time: [${allowedWhitelist.join(', ')}]`,
        'TARGET_NOT_WHITELISTED'
      );
    }
  }

  const hostname = parsed.hostname;

  // Direct IP literal check
  if (net.isIP(hostname)) {
    const ipCheck = validateIpAddress(hostname);
    if (!ipCheck.isSafe) {
      throw new BadRequestError(
        `Target IP literal '${hostname}' is prohibited: ${ipCheck.reason}`,
        'SSRF_PROHIBITED_DESTINATION'
      );
    }
    return { url: parsed, pinnedIp: ipCheck.canonicalIp, allResolvedIps: [ipCheck.canonicalIp] };
  }

  // Pre-flight DNS resolution: lookup all A and AAAA records immediately before connecting
  let records: Array<{ address: string; family: number }> = [];
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch (dnsErr: any) {
    throw new BadRequestError(
      `Failed to resolve target hostname '${hostname}': ${dnsErr.message}`,
      'DNS_RESOLUTION_FAILED'
    );
  }

  if (!records || records.length === 0) {
    throw new BadRequestError(
      `No DNS records resolved for target hostname '${hostname}'`,
      'DNS_NO_RECORDS'
    );
  }

  const resolvedIps = records.map((r) => r.address);

  // Strict check: EVERY resolved IP must be safe.
  for (const record of records) {
    const check = validateIpAddress(record.address);
    if (!check.isSafe) {
      logger.warn(
        { hostname, prohibitedIp: record.address, reason: check.reason },
        'Pre-flight SSRF check detected forbidden IP in DNS response'
      );
      throw new BadRequestError(
        `Target hostname '${hostname}' resolved to prohibited address '${record.address}': ${check.reason}`,
        'SSRF_PROHIBITED_DESTINATION'
      );
    }
  }

  // Pin the first verified safe IP for connection to prevent DNS rebinding
  const pinnedIp = records[0]!.address;
  return { url: parsed, pinnedIp, allResolvedIps: resolvedIps };
}

/**
 * Creates an HTTP/HTTPS Agent with a custom DNS lookup that pins the pre-validated IP.
 * Prevents DNS rebinding and TOCTOU attacks at connection time.
 */
export function createPinnedAgent(pinnedIp: string, isHttps: boolean): http.Agent | https.Agent {
  const family = pinnedIp.includes(':') ? 6 : 4;
  const lookup = (_hostname: string, _opts: any, cb: (err: Error | null, addr: string, fam: number) => void) => {
    cb(null, pinnedIp, family);
  };

  if (isHttps) {
    return new https.Agent({
      lookup: lookup as any,
      keepAlive: false,
    });
  }

  return new http.Agent({
    lookup: lookup as any,
    keepAlive: false,
  });
}

/**
 * Safe HTTP client executing network requests with pre-flight DNS validation,
 * IP pinning against rebinding, and strictly controlled redirect interception.
 */
export async function safeFetch(
  targetUrl: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchResponse> {
  const maxRedirects = options.maxRedirects ?? 0; // Default: 0 (redirects disabled)
  let currentUrl = targetUrl;
  let redirectCount = 0;

  while (true) {
    // 1. Resolve and validate target
    const { url, pinnedIp } = await resolveAndValidateTarget(currentUrl, options.allowedWhitelist);

    const isHttps = url.protocol === 'https:';
    const agent = createPinnedAgent(pinnedIp, isHttps);
    const port = url.port ? parseInt(url.port, 10) : isHttps ? 443 : 80;

    const requestOptions: https.RequestOptions = {
      protocol: url.protocol,
      hostname: url.hostname,
      port,
      path: `${url.pathname}${url.search}`,
      method: options.method || 'GET',
      headers: {
        Host: url.host,
        'User-Agent': 'AssurancePlatform-Worker/1.0',
        ...options.headers,
      },
      agent,
      servername: url.hostname, // Crucial for TLS SNI and cert validation
      timeout: options.timeoutMs || 5000,
    };

    const response = await new Promise<SafeFetchResponse>((resolve, reject) => {
      const transport = isHttps ? https : http;
      const req = transport.request(requestOptions, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body,
            finalUrl: currentUrl,
            pinnedIp,
          });
        });
      });

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new BadRequestError(`Request to '${currentUrl}' timed out`, 'REQUEST_TIMEOUT'));
      });

      if (options.body) {
        req.write(options.body);
      }
      req.end();
    });

    // Check for HTTP redirect
    const isRedirect =
      response.statusCode >= 300 &&
      response.statusCode < 400 &&
      Boolean(response.headers.location);

    if (isRedirect) {
      if (redirectCount >= maxRedirects) {
        if (maxRedirects === 0) {
          // Redirects disabled; return response without following
          return response;
        }
        throw new BadRequestError('Maximum redirect count exceeded', 'TOO_MANY_REDIRECTS');
      }

      redirectCount++;
      const nextLocation = response.headers.location!;
      const resolvedRedirectUrl = new URL(nextLocation, currentUrl).toString();

      logger.info(
        { from: currentUrl, to: resolvedRedirectUrl, redirectCount },
        'Intercepted redirect: validating new destination against SSRF policy'
      );

      // Loop to next iteration to re-validate destination
      currentUrl = resolvedRedirectUrl;
      continue;
    }

    return response;
  }
}
