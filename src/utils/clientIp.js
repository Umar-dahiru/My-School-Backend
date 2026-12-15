import { ipKeyGenerator } from 'express-rate-limit';

/**
 * Cloudflare Workers' Node bridge may not populate Express req.ip. Prefer the
 * edge-provided client IP, then fall back to Express' trusted proxy resolution
 * for the legacy Render runtime. ipKeyGenerator normalizes IPv6 subnets safely.
 */
export function clientIpKeyGenerator(req) {
  const ip = req.get?.('cf-connecting-ip')
    || req.ip
    || req.get?.('x-real-ip')
    || req.socket?.remoteAddress;

  return ip ? ipKeyGenerator(ip) : 'unknown';
}
