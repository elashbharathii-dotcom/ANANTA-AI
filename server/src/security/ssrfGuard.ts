import dns from 'node:dns/promises';
import net from 'node:net';

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 169 && b === 254) return true; // link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (net.isIPv4(normalized)) {
    return isPrivateIpv4(normalized);
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateIpv4(normalized.slice('::ffff:'.length));
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (normalized.startsWith('fe80:')) return true; // link-local fe80::/10
    return false;
  }
  return true;
}

export function hostnameMatchesAllowlist(hostname: string, allowedDomains: readonly string[]): boolean {
  const host = hostname.toLowerCase();
  return allowedDomains.some((domain) => {
    const d = domain.toLowerCase().trim();
    return d.length > 0 && (host === d || host.endsWith(`.${d}`));
  });
}

export function assertSafeAllowlistedHttpsUrl(
  rawUrl: string,
  allowedDomains: readonly string[],
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL blocked by SSRF guard: ${rawUrl}`);
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`Only HTTPS URLs are permitted (got ${parsed.protocol})`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in URL are blocked by SSRF guard');
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error(`Local/internal hostname blocked by SSRF guard: ${host}`);
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    throw new Error(`Private/reserved IP literal blocked by SSRF guard: ${host}`);
  }
  if (allowedDomains.length > 0 && !hostnameMatchesAllowlist(host, allowedDomains)) {
    throw new Error(
      `Domain "${host}" is outside source allowedDomains [${allowedDomains.join(', ')}]`,
    );
  }
  return parsed;
}

export async function assertDnsResolvesPublic(hostname: string): Promise<void> {
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error(`Blocked private IP: ${hostname}`);
    }
    return;
  }
  const records = await dns.lookup(hostname, { all: true });
  if (records.length === 0) {
    throw new Error(`DNS lookup returned no addresses for ${hostname}`);
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(
        `DNS resolution for ${hostname} pointed to private/reserved address ${rec.address}`,
      );
    }
  }
}
