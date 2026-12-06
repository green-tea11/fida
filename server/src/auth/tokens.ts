import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_DAYS = 30;

export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Only the hash is stored, so a leaked database does not leak live sessions. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

const DAY_SECONDS = 24 * 60 * 60;
const URL_TTL_SECONDS = 7 * DAY_SECONDS;

/** Signs file URLs with HMAC-SHA256 so `<Image>` can load them without an auth header. */
export class UrlSigner {
  constructor(private readonly secret: string) {}

  private signature(id: string, exp: number): string {
    return createHmac('sha256', this.secret).update(`${id}.${exp}`).digest('base64url');
  }

  /**
   * Relative URL valid for at least 7 days. Expiry is rounded up to the next day so the same file
   * keeps the same URL all day and clients can cache it.
   */
  fileUrl(id: string, now: Date): string {
    const rawExp = Math.floor(now.getTime() / 1000) + URL_TTL_SECONDS;
    const exp = Math.ceil(rawExp / DAY_SECONDS) * DAY_SECONDS;
    return `/files/${id}?exp=${exp}&sig=${this.signature(id, exp)}`;
  }

  verify(id: string, exp: number, sig: string, now: Date): boolean {
    if (!Number.isFinite(exp) || exp * 1000 < now.getTime()) return false;
    const expected = Buffer.from(this.signature(id, exp));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}
