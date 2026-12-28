import { isIP } from 'node:net';

export interface ClientIpRequest {
  readonly headers?: Record<string, string | string[] | undefined>;
  readonly ip?: string;
  readonly socket?: { readonly remoteAddress?: string };
}

function expandIpv6ToHextets(ip: string): string[] | null {
  const zoneIdx = ip.indexOf('%');
  let clean = zoneIdx === -1 ? ip : ip.slice(0, zoneIdx);

  // Rewrite any trailing dotted IPv4 tail (compressed or uncompressed, e.g.
  // `::ffff:192.0.2.128` or `0:0:0:0:0:ffff:192.0.2.128`) into two 16-bit hex hextets
  // BEFORE splitting on `::` so both forms expand uniformly.
  const lastColon = clean.lastIndexOf(':');
  if (lastColon !== -1) {
    const tail = clean.slice(lastColon + 1);
    if (tail.includes('.')) {
      if (isIP(tail) !== 4) {
        return null;
      }

      const octets = tail.split('.').map(Number);
      const hi = ((octets[0] << 8) | octets[1]).toString(16);
      const lo = ((octets[2] << 8) | octets[3]).toString(16);
      clean = `${clean.slice(0, lastColon + 1)}${hi}:${lo}`;
    }
  }

  const parts = clean.split('::');
  if (parts.length > 2) return null;

  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts[1] ? parts[1].split(':') : [];
  const missing = 8 - (left.length + right.length);

  if (parts.length === 1 && missing !== 0) {
    return null;
  }
  if (missing < 0) {
    return null;
  }

  const full = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (full.length !== 8) return null;
  return full.map((h) => h.toLowerCase().padStart(4, '0'));
}

/**
 * Validates and normalizes a client IP string.
 * - Unwraps all IPv4-mapped IPv6 forms (`::ffff:203.0.113.7`, `0:0:0:0:0:ffff:203.0.113.7`,
 *   and hex `::ffff:cb00:7107`) back to plain IPv4 so they never collide with `::1`
 * - Collapses native IPv6 addresses to their `/64` network prefix so rotating host bits cannot bypass limits
 * - Returns `null` for malformed or comma-separated strings
 */
export function normalizeClientIp(raw: string | undefined): string | null {
  if (typeof raw !== 'string') {
    return null;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.includes(',')) {
    return null;
  }

  const zoneIdx = trimmed.indexOf('%');
  const candidate = zoneIdx === -1 ? trimmed : trimmed.slice(0, zoneIdx);
  const version = isIP(candidate);

  if (version === 4) {
    return candidate;
  }
  if (version === 6) {
    const hextets = expandIpv6ToHextets(trimmed);
    if (!hextets) return null;

    // Unwrap RFC 4291 IPv4-mapped IPv6 (::ffff:0:0/96) uniformly across dotted & hex encodings.
    if (
      hextets[0] === '0000' &&
      hextets[1] === '0000' &&
      hextets[2] === '0000' &&
      hextets[3] === '0000' &&
      hextets[4] === '0000' &&
      hextets[5] === 'ffff'
    ) {
      const hi = Number.parseInt(hextets[6], 16);
      const lo = Number.parseInt(hextets[7], 16);
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }

    return `${hextets.slice(0, 4).join(':')}::/64`;
  }

  return null;
}

/**
 * Resolves the caller's normalized IP:
 * prefers Cloudflare's single-value `CF-Connecting-IP` header (rejecting duplicate header arrays),
 * falling back to `req.ip` or `req.socket.remoteAddress` (local dev and CI without Cloudflare).
 */
export function extractClientIp(req: ClientIpRequest): string {
  const cfHeader = req.headers?.['cf-connecting-ip'];
  const cfIp = typeof cfHeader === 'string' ? normalizeClientIp(cfHeader) : null;
  if (cfIp) {
    return cfIp;
  }

  const peerIp = normalizeClientIp(req.ip) ?? normalizeClientIp(req.socket?.remoteAddress);
  return peerIp ?? 'unknown';
}
