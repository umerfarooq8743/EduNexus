import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { currentStep, decryptSecret, encryptSecret, fromBase32, matchTotp, newRecoveryCode, otpauthUri, toBase32, totpAt } from './totp.js';

describe('totp', () => {
  const secret = toBase32(Buffer.from('12345678901234567890'));
  it('matches the RFC 6238 test vectors (last six digits)', () => {
    const at = (seconds: number) => totpAt(secret, currentStep(seconds * 1000));
    expect([59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000].map(at)).toEqual(['287082', '081804', '050471', '005924', '279037', '353130']);
  });
  it('allows one step of drift and no more', () => {
    const now = 1_700_000_000_000;
    const step = currentStep(now);
    expect([-2, -1, 0, 1, 2].map((d) => matchTotp(secret, totpAt(secret, step + d), now))).toEqual([null, step - 1, step, step + 1, null]);
    expect(matchTotp(secret, '12345', now)).toBeNull();
  });
  it('round-trips base32 and builds a URI apps can read', () => {
    const data = randomBytes(20);
    expect(fromBase32(toBase32(data)).equals(data)).toBe(true);
    expect(newRecoveryCode()).toMatch(/^[A-Z2-7]{16}$/);
    expect(otpauthUri('ABC', 'a+b@x.pk', 'EduNexus')).toBe('otpauth://totp/EduNexus:a%2Bb%40x.pk?secret=ABC&issuer=EduNexus&algorithm=SHA1&digits=6&period=30');
  });
  it('encrypts secrets for one owner and detects changes', () => {
    const key = randomBytes(32);
    const stored = encryptSecret(secret, key, 'user-1');
    expect(stored).not.toContain(secret);
    expect(decryptSecret(stored, key, 'user-1')).toBe(secret);
    expect(() => decryptSecret(stored, key, 'user-2')).toThrow();
    expect(() => decryptSecret(stored, randomBytes(32), 'user-1')).toThrow();
  });
});
