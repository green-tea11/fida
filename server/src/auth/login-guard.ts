import type { Clock } from '../util/common';

/**
 * Counts failed logins only. A limit on every attempt per e-mail let anyone lock the owner out by
 * typing wrong passwords for their address; here wrong passwords from one address lock only that
 * address (e-mail + IP), and a much higher ceiling per e-mail still stops guessing spread over many
 * addresses. A successful login clears the counter of its own address.
 */
export interface LoginGuardLimits {
  perAddress: number;
  perEmail: number;
  windowMs: number;
}

export const LOGIN_LIMITS: LoginGuardLimits = { perAddress: 10, perEmail: 100, windowMs: 15 * 60 * 1000 };

interface Counter {
  count: number;
  resetAt: number;
}

export class LoginGuard {
  private readonly counters = new Map<string, Counter>();

  constructor(private readonly clock: Clock, private readonly limits: LoginGuardLimits = LOGIN_LIMITS) {}

  /** True when this e-mail may not be tried from this address right now. */
  blocked(email: string, ip: string): boolean {
    return this.current(addressKey(email, ip)) >= this.limits.perAddress || this.current(emailKey(email)) >= this.limits.perEmail;
  }

  failed(email: string, ip: string): void {
    this.bump(addressKey(email, ip));
    this.bump(emailKey(email));
  }

  succeeded(email: string, ip: string): void {
    this.counters.delete(addressKey(email, ip));
  }

  private current(key: string): number {
    const counter = this.counters.get(key);
    if (!counter) return 0;
    if (counter.resetAt <= this.clock().getTime()) {
      this.counters.delete(key);
      return 0;
    }
    return counter.count;
  }

  private bump(key: string): void {
    const now = this.clock().getTime();
    const count = this.current(key);
    const resetAt = count === 0 ? now + this.limits.windowMs : (this.counters.get(key)?.resetAt ?? now + this.limits.windowMs);
    this.counters.set(key, { count: count + 1, resetAt });
    this.prune(now);
  }

  /** Keeps the map from growing without bound under a flood of made-up e-mails. */
  private prune(now: number): void {
    if (this.counters.size < 10_000) return;
    for (const [key, counter] of this.counters) if (counter.resetAt <= now) this.counters.delete(key);
  }
}

const normalize = (email: string): string => email.trim().toLowerCase();
const addressKey = (email: string, ip: string): string => `${normalize(email)}|${ip}`;
const emailKey = (email: string): string => normalize(email);
