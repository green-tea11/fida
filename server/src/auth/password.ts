import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const KEY_LENGTH = 64;
const SALT_BYTES = 16;
/** OWASP-recommended scrypt cost (2^17, r=8, p=1): ~128 MiB and a few hundred ms per hash. */
export const PRODUCTION_SCRYPT_COST = 2 ** 17;
/** A cheap cost keeps the test suite fast; it is never used outside NODE_ENV=test. */
const TEST_SCRYPT_COST = 2 ** 14;
const BLOCK_SIZE = 8;
const PARALLELISM = 1;
const MAX_MEMORY = 256 * 1024 * 1024;

function scrypt(password: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

function defaultCost(): number {
  return process.env.NODE_ENV === 'test' ? TEST_SCRYPT_COST : PRODUCTION_SCRYPT_COST;
}

/** Stored parameters are trusted only within sane bounds, so a crafted hash cannot exhaust memory. */
function storedParams(n: string, r: string, p: string): ScryptOptions | null {
  const N = Number(n);
  const R = Number(r);
  const P = Number(p);
  const valid = [N, R, P].every(Number.isSafeInteger) && N > 1 && (N & (N - 1)) === 0 && R >= 1 && R <= 32 && P >= 1 && P <= 16;
  if (!valid || 128 * N * R > MAX_MEMORY) return null;
  return { N, r: R, p: P, maxmem: MAX_MEMORY };
}

/** Format: `scrypt$N$r$p$saltB64$hashB64` — parameters are stored, so the cost can be raised later. */
export async function hashPassword(password: string, cost = defaultCost()): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const params: ScryptOptions = { N: cost, r: BLOCK_SIZE, p: PARALLELISM, maxmem: MAX_MEMORY };
  const key = await scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, params);
  return ['scrypt', cost, BLOCK_SIZE, PARALLELISM, salt.toString('base64'), key.toString('base64')].join('$');
}

/** Verifies against the parameters stored in the hash, so older hashes keep working. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const params = storedParams(n, r, p);
  const expected = Buffer.from(hashB64, 'base64');
  if (!params || expected.length === 0) return false;
  try {
    const key = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, params);
    return key.length === expected.length && timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | null = null;

/**
 * Login check that costs the same whether or not the account exists: for an unknown email the
 * password is still verified, against a throwaway hash, so response time does not reveal accounts.
 */
export async function verifyLogin(
  stored: string | undefined,
  password: string,
  verify: (password: string, stored: string) => Promise<boolean> = verifyPassword,
): Promise<boolean> {
  if (stored !== undefined) return verify(password, stored);
  dummyHash ??= hashPassword(randomBytes(SALT_BYTES).toString('base64')).catch((error: unknown) => {
    dummyHash = null; // never cache a failure: the next unknown-email login retries
    throw error;
  });
  await verify(password, await dummyHash);
  return false;
}

/** Returns a Russian error message, or null when the password is acceptable. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Пароль должен быть не короче 8 символов';
  if (password.length > 200) return 'Пароль слишком длинный';
  if (!/\p{L}/u.test(password)) return 'Пароль должен содержать хотя бы одну букву';
  if (!/\d/.test(password)) return 'Пароль должен содержать хотя бы одну цифру';
  return null;
}
