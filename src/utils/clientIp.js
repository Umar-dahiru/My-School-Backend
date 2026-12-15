import { isIP } from 'node:net';

function normalizeAddress(ip) {
  const address = String(ip || '').toLowerCase().split('%')[0];
  const version = isIP(address);
  if (version === 4) return 'ipv4:' + address;
  if (version !== 6) return 'unknown';

  let expanded = address;
  if (expanded.includes('.')) {
    const splitAt = expanded.lastIndexOf(':');
    const octets = expanded.slice(splitAt + 1).split('.').map(Number);
    if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return 'unknown';
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    expanded = expanded.slice(0, splitAt + 1) + high + ':' + low;
  }

  const halves = expanded.split('::');
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length > 1 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - left.length - right.length;
  if (fill < 0 || (halves.length === 1 && fill !== 0)) return 'unknown';

  const groups = [...left, ...Array(fill).fill('0'), ...right].map((part) => Number.parseInt(part || '0', 16));
  if (groups.length !== 8 || groups.some((part) => !Number.isInteger(part) || part < 0 || part > 0xffff)) return 'unknown';

  // IPv4-mapped IPv6 addresses should share the same bucket as their IPv4 form.
  if (groups.slice(0, 5).every((part) => part === 0) && groups[5] === 0xffff) {
    const a = groups[6] >> 8;
    const b = groups[6] & 255;
    const c = groups[7] >> 8;
    const d = groups[7] & 255;
    return 'ipv4:' + [a, b, c, d].join('.');
  }

  // Bucket IPv6 clients by /64 to prevent trivial address-rotation bypasses.
  return 'ipv6:' + groups.slice(0, 4).map((part) => part.toString(16).padStart(4, '0')).join(':') + '::/64';
}

/**
 * Cloudflare Workers' Node bridge may not populate Express req.ip. Prefer the
 * edge-provided client IP, then fall back to Express' trusted proxy resolution
 * for the legacy Render runtime. IPv6 clients are grouped by their /64 prefix.
 */
export function clientIpKeyGenerator(req) {
  const edgeIp = process.env.CLOUDFLARE_WORKER === 'true'
    ? req.get?.('cf-connecting-ip')
    : null;
  const ip = edgeIp || req.ip || req.socket?.remoteAddress;

  return normalizeAddress(ip);
}
