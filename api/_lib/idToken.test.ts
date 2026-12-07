import { createSign, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyIdToken } from './idToken';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const certs = async () => ({ k1: pem });
const NOW = 1_800_000_000_000;
const t = NOW / 1000;

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(claims: object, { kid = 'k1', key = privateKey, alg = 'RS256' } = {}) {
  const unsigned = `${b64({ alg, kid, typ: 'JWT' })}.${b64(claims)}`;
  return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(key, 'base64url')}`;
}
const good = {
  aud: 'proj',
  iss: 'https://securetoken.google.com/proj',
  sub: 'uid1',
  email: 'a@x.com',
  iat: t - 60,
  exp: t + 3000,
  auth_time: t - 60,
};
const opts = { certs, emulator: false, now: NOW };

describe('verifyIdToken', () => {
  it('accepts a valid token', async () => {
    await expect(verifyIdToken(token(good), 'proj', opts)).resolves.toEqual({ uid: 'uid1', email: 'a@x.com' });
  });
  it('rejects a token signed with another key', async () => {
    await expect(verifyIdToken(token(good, { key: other.privateKey }), 'proj', opts)).rejects.toThrow(/signature/);
  });
  it('rejects a changed payload', async () => {
    const [h, , s] = token(good).split('.');
    const forged = `${h}.${b64({ ...good, sub: 'admin' })}.${s}`;
    await expect(verifyIdToken(forged, 'proj', opts)).rejects.toThrow(/signature/);
  });
  it('rejects an unknown key id, another project, expiry, a wrong algorithm', async () => {
    await expect(verifyIdToken(token(good, { kid: 'k9' }), 'proj', opts)).rejects.toThrow(/key/);
    await expect(verifyIdToken(token(good), 'other', opts)).rejects.toThrow(/project/);
    await expect(verifyIdToken(token({ ...good, exp: t - 3600 }), 'proj', opts)).rejects.toThrow(/expired/);
    await expect(verifyIdToken(token(good, { alg: 'none' }), 'proj', opts)).rejects.toThrow(/algorithm/);
    await expect(verifyIdToken('garbage', 'proj', opts)).rejects.toThrow();
  });
  it('accepts unsigned tokens only in emulator mode', async () => {
    const unsigned = `${b64({ alg: 'none' })}.${b64(good)}.`;
    await expect(verifyIdToken(unsigned, 'proj', { ...opts, emulator: true })).resolves.toMatchObject({ uid: 'uid1' });
    await expect(verifyIdToken(unsigned, 'proj', opts)).rejects.toThrow();
  });
});
