import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

type Range = readonly [prefix: readonly number[], bits: number];

/** Non-public IPv4 ranges (RFC 6890 and friends). */
const BLOCKED_V4: readonly Range[] = [
  [[0, 0, 0, 0], 8], // "this network", incl. 0.0.0.0
  [[10, 0, 0, 0], 8],
  [[100, 64, 0, 0], 10], // CGNAT
  [[127, 0, 0, 0], 8],
  [[169, 254, 0, 0], 16], // link-local, cloud metadata
  [[172, 16, 0, 0], 12],
  [[192, 0, 0, 0], 24],
  [[192, 0, 2, 0], 24], // TEST-NET-1
  [[192, 168, 0, 0], 16],
  [[192, 31, 196, 0], 24], // AS112
  [[192, 52, 193, 0], 24], // AMT
  [[192, 88, 99, 0], 24], // deprecated 6to4 relay anycast
  [[192, 175, 48, 0], 24], // AS112 direct delegation
  [[198, 18, 0, 0], 15],
  [[198, 51, 100, 0], 24], // TEST-NET-2
  [[203, 0, 113, 0], 24], // TEST-NET-3
  [[224, 0, 0, 0], 4], // multicast
  [[240, 0, 0, 0], 4], // reserved, broadcast
];

/** IPv6 ranges that are never public, as 16-byte prefixes. */
const BLOCKED_V6: readonly Range[] = [
  [[0xfe, 0x80], 10], // link-local
  [[0xfe, 0xc0], 10], // deprecated site-local
  [[0xfc], 7], // unique local
  [[0xff], 8], // multicast
  [[0x01, 0x00, 0, 0, 0, 0, 0, 0], 64], // discard-only
  [[0x20, 0x01, 0x0d, 0xb8], 32], // documentation
  [[0x20, 0x01, 0x00, 0x00], 32], // Teredo: embeds an obfuscated IPv4, cannot be checked
  [[0x00, 0x64, 0xff, 0x9b, 0x00, 0x01], 48], // local-use NAT64: internal by definition
];

/** IPv6 ranges that carry an IPv4 address, and where it sits in the 16 bytes. */
const EMBEDDED_V4: ReadonlyArray<readonly [prefix: readonly number[], bits: number, offset: number]> = [
  [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff], 96, 12], // IPv4-mapped ::ffff:a.b.c.d
  [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 96, 12], // IPv4-compatible ::a.b.c.d (also :: and ::1)
  [[0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0], 96, 12], // SIIT IPv4-translated ::ffff:0:a.b.c.d
  [[0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0], 96, 12], // NAT64 64:ff9b::/96
  [[0x20, 0x02], 16, 2], // 6to4 2002:a.b.c.d::/48
];

function matches(bytes: readonly number[], [prefix, bits]: Range): boolean {
  for (let bit = 0; bit < bits; bit += 8) {
    const remaining = Math.min(8, bits - bit);
    const mask = (0xff << (8 - remaining)) & 0xff;
    const index = bit / 8;
    if (((bytes[index] ?? 0) & mask) !== ((prefix[index] ?? 0) & mask)) return false;
  }
  return true;
}

function parseIPv4(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
  return parts.map(Number);
}

/** Parses any textual IPv6 address (with `::`, embedded IPv4 or a zone id) into 16 bytes. */
export function parseIPv6(address: string): number[] | null {
  const clean = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const toWords = (part: string): number[] | null => {
    if (part === '') return [];
    const words: number[] = [];
    const groups = part.split(':');
    for (const [index, group] of groups.entries()) {
      if (group.includes('.') && index === groups.length - 1) {
        const v4 = parseIPv4(group);
        if (!v4) return null;
        words.push((v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!);
      } else if (/^[0-9a-f]{1,4}$/.test(group)) {
        words.push(parseInt(group, 16));
      } else {
        return null;
      }
    }
    return words;
  };
  const head = toWords(halves[0] ?? '');
  const tail = halves.length === 2 ? toWords(halves[1] ?? '') : [];
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const words = [...head, ...Array<number>(Math.max(missing, 0)).fill(0), ...tail];
  return words.flatMap((word) => [word >> 8, word & 0xff]);
}

function isPrivateV4(bytes: readonly number[]): boolean {
  return BLOCKED_V4.some((range) => matches(bytes, range));
}

/** ISATAP interface identifier `0:5efe:a.b.c.d` (or `200:5efe:…`) under any /64 prefix. */
function isatapV4(bytes: readonly number[]): number[] | null {
  const isatap = ((bytes[8] ?? 0) & 0xfd) === 0 && bytes[9] === 0 && bytes[10] === 0x5e && bytes[11] === 0xfe;
  return isatap ? bytes.slice(12, 16) : null;
}

function isPrivateV6(bytes: readonly number[]): boolean {
  if (BLOCKED_V6.some((range) => matches(bytes, range))) return true;
  const isatap = isatapV4(bytes);
  if (isatap && isPrivateV4(isatap)) return true;
  for (const [prefix, bits, offset] of EMBEDDED_V4) {
    if (matches(bytes, [prefix, bits])) return isPrivateV4(bytes.slice(offset, offset + 4));
  }
  return false;
}

/**
 * True for loopback, private, link-local, CGNAT, multicast, documentation and other non-public
 * addresses — including IPv4 hidden inside IPv6 (mapped, compatible, NAT64, 6to4). Unparseable
 * input counts as private, so the check fails closed.
 */
export function isPrivateAddress(address: string): boolean {
  const version = isIP(address.replace(/%.*$/, ''));
  if (version === 4) {
    const bytes = parseIPv4(address);
    return bytes === null || isPrivateV4(bytes);
  }
  if (version !== 6) return true;
  const bytes = parseIPv6(address);
  return bytes === null || isPrivateV6(bytes);
}

export type Resolver = (hostname: string) => Promise<string[]>;

export const dnsResolver: Resolver = async (hostname) => {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
};

/**
 * Rejects URLs the agent must not open: non-HTTP(S) schemes, credentials in the URL, and hosts
 * that resolve to any internal address (protects the server's own network from the model).
 */
export async function assertPublicUrl(raw: string, resolve: Resolver = dnsResolver): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Некорректная ссылка');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Разрешены только ссылки http и https');
  if (url.username || url.password) throw new Error('Ссылки с логином и паролем запрещены');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error('Доступ к локальным адресам запрещён');
  }
  const addresses = isIP(host) ? [host] : await resolve(host);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new Error('Доступ к внутренним адресам запрещён');
  }
  return url;
}
