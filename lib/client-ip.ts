// Works out which visitor a request really came from, for the sign-in and TV-pairing rate limits.
//
// The site is served through Cloudflare, so the address Vercel reports as "the connection" is a Cloudflare server shared by
// thousands of visitors. Cloudflare passes the real visitor in `cf-connecting-ip`. That header is only trustworthy when the
// connection really came from Cloudflare: anyone who reaches the host directly could send a forged one. So it is believed only
// when the connecting address is inside Cloudflare's published ranges (https://www.cloudflare.com/ips/). Everything else keeps
// using the connecting address, exactly as before.
//
// Pure functions with no server-only imports, so they are easy to test.

const CLOUDFLARE_V4 = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20',
  '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];
const CLOUDFLARE_V6 = ['2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32'];

/** "1.2.3.4" -> its four bytes, or null if it is not a plain IPv4 address. */
function parseV4(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const bytes = m.slice(1).map(Number);
  return bytes.every(b => b <= 255) ? bytes : null;
}

/** "2606:4700::1" -> eight 16-bit groups, or null if it is not a valid IPv6 address. Handles "::" and a trailing IPv4 part. */
function parseV6(raw: string): number[] | null {
  const ip = raw.split('%')[0]; // drop a zone such as "%eth0"
  if (!ip.includes(':')) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const groupsOf = (text: string): number[] | null => {
    if (text === '') return [];
    const parts = text.split(':');
    const out: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.includes('.')) {
        const v4 = i === parts.length - 1 ? parseV4(part) : null; // an IPv4 part may only end the address
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else if (/^[0-9a-f]{1,4}$/i.test(part)) {
        out.push(parseInt(part, 16));
      } else {
        return null;
      }
    }
    return out;
  };

  const head = groupsOf(halves[0]);
  const tail = halves.length === 2 ? groupsOf(halves[1]) : [];
  if (!head || !tail) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length; // what "::" stands for: at least one group of zeros
  return missing >= 1 ? [...head, ...new Array<number>(missing).fill(0), ...tail] : null;
}

/** Do the first `prefix` bits of two addresses match? `width` is the number of bits in each group (8 for IPv4, 16 for IPv6). */
function samePrefix(a: number[], b: number[], prefix: number, width: number): boolean {
  let left = prefix;
  for (let i = 0; i < a.length && left > 0; i++) {
    const take = Math.min(width, left);
    const shift = width - take;
    if (a[i] >> shift !== b[i] >> shift) return false;
    left -= take;
  }
  return true;
}

function inRanges(ip: number[], ranges: string[], width: number, parse: (s: string) => number[] | null): boolean {
  return ranges.some(cidr => {
    const [base, prefix] = cidr.split('/');
    const parsed = parse(base);
    return parsed !== null && samePrefix(ip, parsed, Number(prefix), width);
  });
}

/** An IPv4 address written the IPv6 way (::ffff:1.2.3.4) -> its four bytes. */
function mappedV4(v6: number[]): number[] | null {
  const mapped = v6.slice(0, 5).every(g => g === 0) && v6[5] === 0xffff;
  return mapped ? [v6[6] >> 8, v6[6] & 255, v6[7] >> 8, v6[7] & 255] : null;
}

/** True when this address belongs to Cloudflare. */
export function isCloudflareIp(ip: string): boolean {
  const v4 = parseV4(ip);
  if (v4) return inRanges(v4, CLOUDFLARE_V4, 8, parseV4);
  const v6 = parseV6(ip);
  if (!v6) return false;
  const inner = mappedV4(v6);
  return inner ? inRanges(inner, CLOUDFLARE_V4, 8, parseV4) : inRanges(v6, CLOUDFLARE_V6, 16, parseV6);
}

/**
 * The key a visitor is counted under. IPv4 is kept as is. An IPv6 visitor controls a whole /64 range of addresses, so
 * counting each address separately would let them dodge the limit by switching address: the range is the key instead.
 */
export function visitorKey(ip: string): string {
  if (parseV4(ip)) return ip;
  const v6 = parseV6(ip);
  if (!v6) return 'unknown';
  const inner = mappedV4(v6);
  return inner ? inner.join('.') : `${v6.slice(0, 4).map(g => g.toString(16)).join(':')}::/64`;
}

/** Which visitor sent this request. 'unknown' when there is no usable address (for example in local development). */
export function clientIpFrom(headers: { get(name: string): string | null }): string {
  const peer = headers.get('x-real-ip')?.trim() || headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '';
  if (peer && isCloudflareIp(peer)) {
    const real = visitorKey(headers.get('cf-connecting-ip')?.trim() ?? '');
    if (real !== 'unknown') return real;
  }
  return visitorKey(peer);
}
