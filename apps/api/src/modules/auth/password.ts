import argon2 from 'argon2';

/**
 * Argon2id — the current OWASP recommendation for password storage, and the
 * reason this project does not use bcrypt: bcrypt silently truncates at 72
 * bytes and offers no memory-hardness, so it is far cheaper to attack on GPUs.
 *
 * Parameters follow the OWASP "second choice" profile (19 MiB / t=2 / p=1),
 * which costs roughly 40–60 ms per hash on commodity hardware — slow enough to
 * make offline cracking expensive, fast enough not to become the login
 * endpoint's bottleneck.
 */
const OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19_456, // KiB
  timeCost: 2,
  parallelism: 1,
};

export function hashPassword(plaintext: string): Promise<string> {
  return argon2.hash(plaintext, OPTIONS);
}

export async function verifyPassword(hash: string, plaintext: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plaintext);
  } catch {
    // A corrupt or foreign-format hash must read as "wrong password", never as
    // a 500 that tells an attacker this account is special.
    return false;
  }
}

/**
 * Constant-ish work performed when an email does not exist, so that "unknown
 * user" and "wrong password" take comparable time and cannot be distinguished
 * by timing to enumerate registered accounts.
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$c29tZS1zdGF0aWMtc2FsdA$eWkfnJSf3fRGCPUmHNiG9RVLQVKa+MFwGRhWuIvSPfg';

export async function burnPasswordCycle(plaintext: string): Promise<void> {
  await verifyPassword(DUMMY_HASH, plaintext);
}
