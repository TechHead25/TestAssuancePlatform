export interface FingerprintParams {
  toolName: string;
  ruleId: string;
  normalizedPath?: string;
  signature?: string;
}

/**
 * Portable pure-TypeScript SHA-256 implementation conforming to FIPS 180-4.
 * Enables deterministic fingerprinting in both browser bundles and Node.js runtimes
 * without external dependencies or node:crypto browser polyfills.
 */
function sha256(ascii: string): string {
  function rightRotate(value: number, amount: number): number {
    return (value >>> amount) | (value << (32 - amount));
  }

  // Convert input string to UTF-8 bytes
  const bytes: number[] = [];
  for (let b = 0; b < ascii.length; b++) {
    const code = ascii.charCodeAt(b);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0xd800 || code >= 0xe000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      b++;
      const code2 = 0x10000 + (((code & 0x3ff) << 10) | (ascii.charCodeAt(b) & 0x3ff));
      bytes.push(
        0xf0 | (code2 >> 18),
        0x80 | ((code2 >> 12) & 0x3f),
        0x80 | ((code2 >> 6) & 0x3f),
        0x80 | (code2 & 0x3f)
      );
    }
  }

  const bitLength = bytes.length * 8;

  bytes.push(0x80);
  while ((bytes.length + 8) % 64 !== 0) {
    bytes.push(0);
  }

  // Append 64-bit big-endian length
  const hi = Math.floor(bitLength / 0x100000000);
  const lo = bitLength >>> 0;
  bytes.push(
    (hi >>> 24) & 0xff,
    (hi >>> 16) & 0xff,
    (hi >>> 8) & 0xff,
    hi & 0xff,
    (lo >>> 24) & 0xff,
    (lo >>> 16) & 0xff,
    (lo >>> 8) & 0xff,
    lo & 0xff
  );

  const h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  const h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const hash = new Uint32Array([h0, h1, h2, h3, h4, h5, h6, h7]);

  const k = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  const w = new Uint32Array(64);

  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    for (let t = 0; t < 16; t++) {
      const idx = chunk + t * 4;
      w[t] =
        ((bytes[idx] || 0) << 24) |
        ((bytes[idx + 1] || 0) << 16) |
        ((bytes[idx + 2] || 0) << 8) |
        (bytes[idx + 3] || 0);
    }

    for (let t = 16; t < 64; t++) {
      const wt15 = w[t - 15] || 0;
      const wt2 = w[t - 2] || 0;
      const s0 = rightRotate(wt15, 7) ^ rightRotate(wt15, 18) ^ (wt15 >>> 3);
      const s1 = rightRotate(wt2, 17) ^ rightRotate(wt2, 19) ^ (wt2 >>> 10);
      w[t] = ((w[t - 16] || 0) + s0 + (w[t - 7] || 0) + s1) >>> 0;
    }

    let a = hash[0] || 0;
    let b = hash[1] || 0;
    let c = hash[2] || 0;
    let d = hash[3] || 0;
    let e = hash[4] || 0;
    let f = hash[5] || 0;
    let g = hash[6] || 0;
    let h = hash[7] || 0;

    for (let t = 0; t < 64; t++) {
      const S1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + (k[t] || 0) + (w[t] || 0)) >>> 0;
      const S0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = ((hash[0] || 0) + a) >>> 0;
    hash[1] = ((hash[1] || 0) + b) >>> 0;
    hash[2] = ((hash[2] || 0) + c) >>> 0;
    hash[3] = ((hash[3] || 0) + d) >>> 0;
    hash[4] = ((hash[4] || 0) + e) >>> 0;
    hash[5] = ((hash[5] || 0) + f) >>> 0;
    hash[6] = ((hash[6] || 0) + g) >>> 0;
    hash[7] = ((hash[7] || 0) + h) >>> 0;
  }

  let hex = '';
  for (let i = 0; i < 8; i++) {
    hex += (hash[i] || 0).toString(16).padStart(8, '0');
  }
  return hex;
}

/**
 * Computes a deterministic SHA-256 fingerprint for a finding.
 * Excludes line numbers to prevent line-drift from producing duplicate issues
 * when unrelated lines are inserted or deleted above the defect.
 */
export function computeFindingFingerprint(params: FingerprintParams): string {
  const tool = (params.toolName || '').trim().toLowerCase();
  const rule = (params.ruleId || '').trim();
  const path = (params.normalizedPath || '').trim().replace(/\\/g, '/').toLowerCase();
  const sig = (params.signature || '').trim();

  const payload = `${tool}:${rule}:${path}:${sig}`;
  return sha256(payload);
}
