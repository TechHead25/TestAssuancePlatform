import { describe, expect, it } from 'vitest';
import { assertSafeUrl, classifyAddress } from '../../src/middleware/ssrf.middleware.js';

const lookupTo = (address) => async () => [{ address, family: address.includes(':') ? 6 : 4 }];

describe('classifyAddress', () => {
  it.each([
    ['127.0.0.1', 'loopback'],
    ['127.255.255.254', 'loopback'],
    ['10.20.30.40', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.0.10', 'private'],
    ['169.254.169.254', 'link-local'],
    ['0.0.0.0', 'unspecified'],
    ['::1', 'loopback'],
    ['::ffff:10.0.0.1', 'private'],
    ['fd00::1', 'unique-local'],
    ['fe80::1', 'link-local'],
  ])('%s is blocked (%s)', (ip, reason) => {
    expect(classifyAddress(ip)).toMatch(new RegExp(reason));
  });

  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700::1111'])('%s is public', (ip) => {
    expect(classifyAddress(ip)).toBeNull();
  });
});

describe('assertSafeUrl', () => {
  it('accepts public hosts', async () => {
    const r = await assertSafeUrl('https://example.com/path', { lookup: lookupTo('93.184.216.34'), allowPrivate: false });
    expect(r.addresses).toEqual(['93.184.216.34']);
  });
  it('rejects hosts resolving to metadata IP', async () => {
    await expect(
      assertSafeUrl('http://metadata.evil.test', { lookup: lookupTo('169.254.169.254'), allowPrivate: false }),
    ).rejects.toMatchObject({ status: 400, code: 'SSRF_BLOCKED' });
  });
  it('rejects if any resolved address is private', async () => {
    const lookup = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ];
    await expect(assertSafeUrl('http://mixed.test', { lookup, allowPrivate: false })).rejects.toMatchObject({ status: 400 });
  });
  it('rejects gopher/file schemes and credentials', async () => {
    await expect(assertSafeUrl('gopher://x.test')).rejects.toMatchObject({ code: 'INVALID_URL' });
    await expect(assertSafeUrl('http://u:p@x.test')).rejects.toMatchObject({ code: 'INVALID_URL' });
  });
  it('treats decimal-encoded loopback as loopback', async () => {
    // WHATWG URL parser normalizes http://2130706433 to 127.0.0.1
    await expect(assertSafeUrl('http://2130706433/', { allowPrivate: false })).rejects.toMatchObject({ code: 'SSRF_BLOCKED' });
  });
});
