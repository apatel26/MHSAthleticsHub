import { describe, expect, it } from 'vitest';
import { clientIpFrom, isCloudflareIp, visitorKey } from '@/lib/client-ip';

const headers = (h: Record<string, string>) => new Headers(h);

describe('is this address Cloudflare?', () => {
  it('recognises addresses inside the published IPv4 ranges, right up to the edges', () => {
    for (const ip of ['173.245.48.1', '173.245.63.255', '104.16.0.1', '104.23.255.255', '104.27.255.255', '172.64.0.0', '172.71.255.255', '162.159.255.255', '131.0.75.255', '198.41.255.255']) {
      expect(isCloudflareIp(ip), ip).toBe(true);
    }
  });

  it('rejects addresses just outside those ranges, and ordinary ones', () => {
    for (const ip of ['173.245.64.1', '104.28.0.1', '104.15.255.255', '172.72.0.1', '162.160.0.1', '131.0.76.1', '198.41.127.255', '8.8.8.8', '203.0.113.9']) {
      expect(isCloudflareIp(ip), ip).toBe(false);
    }
  });

  it('understands IPv6 ranges, including the /29 one', () => {
    for (const ip of ['2606:4700::1', '2606:4700:ffff:ffff:ffff:ffff:ffff:ffff', '2400:cb00:1234::5', '2a06:98c0::1', '2a06:98c7:ffff::1', '2c0f:f248::1']) {
      expect(isCloudflareIp(ip), ip).toBe(true);
    }
    for (const ip of ['2606:4701::1', '2a06:98c8::1', '2a06:98bf::1', '2001:db8::1', '::1']) {
      expect(isCloudflareIp(ip), ip).toBe(false);
    }
  });

  it('treats an IPv4 address written the IPv6 way as the IPv4 address it is', () => {
    expect(isCloudflareIp('::ffff:172.64.0.1')).toBe(true);
    expect(isCloudflareIp('::ffff:ac40:1')).toBe(true); // the same address in hex
    expect(isCloudflareIp('::ffff:8.8.8.8')).toBe(false);
  });

  it('never throws on junk, and says no', () => {
    for (const junk of ['', 'not-an-ip', '999.1.1.1', '1.2.3', '1.2.3.4.5', '2606:4700::1::2', '2606:4700:::1', 'gggg::1', '1:2:3:4:5:6:7:8:9', '1.2.3.4:80']) {
      expect(isCloudflareIp(junk), junk).toBe(false);
    }
  });
});

describe('the key a visitor is counted under', () => {
  it('keeps IPv4 as it is', () => {
    expect(visitorKey('203.0.113.9')).toBe('203.0.113.9');
    expect(visitorKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });

  it('counts an IPv6 visitor by their whole /64 range, so switching address does not dodge the limit', () => {
    const a = visitorKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd');
    expect(a).toBe('2001:db8:1:2::/64');
    expect(visitorKey('2001:db8:1:2::1')).toBe(a);
    expect(visitorKey('2001:db8:1:3::1')).not.toBe(a);
  });

  it('gives "unknown" for anything that is not an address', () => {
    for (const junk of ['', 'hello', '999.0.0.1']) expect(visitorKey(junk)).toBe('unknown');
  });
});

describe('which visitor sent this request', () => {
  it('uses the real visitor Cloudflare reports, when the connection really is from Cloudflare', () => {
    expect(clientIpFrom(headers({ 'x-real-ip': '172.64.10.20', 'cf-connecting-ip': '203.0.113.9' }))).toBe('203.0.113.9');
    expect(clientIpFrom(headers({ 'x-forwarded-for': '172.64.10.20', 'cf-connecting-ip': '203.0.113.9' }))).toBe('203.0.113.9');
  });

  it('ignores a forged Cloudflare header sent straight to the site', () => {
    expect(clientIpFrom(headers({ 'x-real-ip': '198.51.100.7', 'cf-connecting-ip': '1.2.3.4' }))).toBe('198.51.100.7');
    expect(clientIpFrom(headers({ 'x-forwarded-for': '198.51.100.7', 'cf-connecting-ip': '1.2.3.4' }))).toBe('198.51.100.7');
  });

  it('falls back to the connecting address when Cloudflare sends nothing usable', () => {
    expect(clientIpFrom(headers({ 'x-real-ip': '172.64.10.20' }))).toBe('172.64.10.20');
    expect(clientIpFrom(headers({ 'x-real-ip': '172.64.10.20', 'cf-connecting-ip': 'garbage' }))).toBe('172.64.10.20');
  });

  it('counts an IPv6 visitor behind Cloudflare by their range', () => {
    expect(clientIpFrom(headers({ 'x-real-ip': '2606:4700::1', 'cf-connecting-ip': '2001:db8:1:2:aaaa:bbbb:cccc:dddd' }))).toBe('2001:db8:1:2::/64');
  });

  it('works without Cloudflare: the connecting address, or the first forwarded one', () => {
    expect(clientIpFrom(headers({ 'x-real-ip': '198.51.100.7' }))).toBe('198.51.100.7');
    expect(clientIpFrom(headers({ 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }))).toBe('198.51.100.7');
    expect(clientIpFrom(headers({ 'x-real-ip': '198.51.100.7', 'x-forwarded-for': '203.0.113.9' }))).toBe('198.51.100.7');
  });

  it('says "unknown" when there is nothing to go on', () => {
    expect(clientIpFrom(headers({}))).toBe('unknown');
  });
});
