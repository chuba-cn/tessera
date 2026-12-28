import { extractClientIp, normalizeClientIp } from './client-ip';

describe('client-ip normalization', () => {
  it('validates IPv4, unwraps all IPv4-mapped IPv6 forms, strips zone IDs, and collapses native IPv6 to /64', () => {
    expect(normalizeClientIp('203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeClientIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeClientIp('0:0:0:0:0:ffff:192.0.2.128')).toBe('192.0.2.128');
    expect(normalizeClientIp('::ffff:c000:0280')).toBe('192.0.2.128');
    expect(normalizeClientIp('2001:db8:abcd:1::1')).toBe('2001:0db8:abcd:0001::/64');
    expect(normalizeClientIp('2001:db8:abcd:1::9999')).toBe('2001:0db8:abcd:0001::/64');
    expect(normalizeClientIp('fe80::1%eth0')).toBe('fe80:0000:0000:0000::/64');
    expect(normalizeClientIp('::1')).toBe('0000:0000:0000:0000::/64');
  });

  it('rejects malformed or comma-separated header values', () => {
    expect(normalizeClientIp('not-an-ip')).toBeNull();
    expect(normalizeClientIp('1.2.3.4, 5.6.7.8')).toBeNull();
    expect(normalizeClientIp('')).toBeNull();
    expect(normalizeClientIp(undefined)).toBeNull();
  });

  it('prefers validated CF-Connecting-IP and falls back safely to req.ip', () => {
    expect(
      extractClientIp({
        ip: '10.0.0.1',
        headers: { 'cf-connecting-ip': '203.0.113.7' },
      }),
    ).toBe('203.0.113.7');

    expect(
      extractClientIp({
        ip: '127.0.0.1',
        headers: { 'cf-connecting-ip': 'spoofed-garbage' },
      }),
    ).toBe('127.0.0.1');

    expect(extractClientIp({ ip: 'invalid', headers: {} })).toBe('unknown');
  });
});
