import { randomBytes, scryptSync, timingSafeEqual } from "crypto";

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const MAX_MEMORY = 32 * 1024 * 1024;

export const MIN_PASSWORD_LENGTH = 8;

function assertPassword(password: string): void {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`密码长度不能少于 ${MIN_PASSWORD_LENGTH} 位`);
  }
  if (password.length > 256) {
    throw new Error("密码长度不能超过 256 位");
  }
}

/** Encodes a password as a versioned, salted scrypt digest. */
export function hashPassword(password: string): string {
  assertPassword(password);
  const salt = randomBytes(SALT_LENGTH);
  const digest = scryptSync(password, salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: MAX_MEMORY,
  });
  return `scrypt$1$${salt.toString("base64url")}$${digest.toString("base64url")}`;
}

/** Verifies a stored digest without throwing for malformed or legacy input. */
export function verifyPassword(
  password: string,
  encoded: string | null | undefined,
): boolean {
  if (!encoded || typeof password !== "string") return false;
  const [algorithm, version, saltText, digestText] = encoded.split("$");
  if (algorithm !== "scrypt" || version !== "1" || !saltText || !digestText)
    return false;

  try {
    const salt = Buffer.from(saltText, "base64url");
    const expected = Buffer.from(digestText, "base64url");
    if (salt.length !== SALT_LENGTH || expected.length !== KEY_LENGTH)
      return false;
    const actual = scryptSync(password, salt, KEY_LENGTH, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      maxmem: MAX_MEMORY,
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function validatePassword(
  password: unknown,
): asserts password is string {
  if (typeof password !== "string") throw new Error("密码格式不正确");
  assertPassword(password);
}
