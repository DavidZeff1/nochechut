/**
 * Verifies a Firebase Auth ID token with Node's crypto only.
 *
 * firebase-admin/auth would do this too, but it cannot load on Vercel: its dependency jwks-rsa
 * require()s the ESM-only `jose`, which Vercel's function loader refuses (ERR_REQUIRE_ESM).
 * The checks follow https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
 */
import { createPublicKey, createVerify } from 'node:crypto';

const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export type CertLoader = () => Promise<Record<string, string>>;

let cache: { certs: Record<string, string>; until: number } | undefined;

/** Google's current signing certificates (kid → PEM), cached for as long as Google says. */
export const googleCerts: CertLoader = async () => {
  if (cache && cache.until > Date.now()) return cache.certs;
  const res = await fetch(CERTS_URL);
  if (!res.ok) throw new Error(`Could not fetch Google's token certificates (${res.status})`);
  const maxAge = Number(res.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] || 3600);
  const certs = (await res.json()) as Record<string, string>;
  cache = { certs, until: Date.now() + maxAge * 1000 };
  return certs;
};

const part = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

export interface VerifiedToken {
  uid: string;
  email?: string;
}

/**
 * Returns the token's user, or throws if it is not a valid, current token for `projectId`.
 * With `emulator` set (FIREBASE_AUTH_EMULATOR_HOST), unsigned emulator tokens are accepted.
 */
export async function verifyIdToken(
  token: string,
  projectId: string,
  { certs = googleCerts, emulator = !!process.env.FIREBASE_AUTH_EMULATOR_HOST, now = Date.now() } = {},
): Promise<VerifiedToken> {
  const [h, p, sig] = token.split('.');
  if (!h || !p || sig === undefined) throw new Error('Not a JWT');
  const header = part(h) as { alg?: string; kid?: string };
  const claims = part(p) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
  };

  if (!emulator) {
    if (header.alg !== 'RS256') throw new Error('Wrong algorithm');
    const pem = header.kid ? (await certs())[header.kid] : undefined;
    if (!pem) throw new Error('Unknown signing key');
    const ok = createVerify('RSA-SHA256')
      .update(`${h}.${p}`)
      .verify(createPublicKey(pem), Buffer.from(sig, 'base64url'));
    if (!ok) throw new Error('Bad signature');
  }

  const t = Math.floor(now / 1000);
  const skew = 300; // seconds of clock difference tolerated
  if (claims.aud !== projectId) throw new Error('Token is for another project');
  if (claims.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Wrong issuer');
  if (!claims.sub) throw new Error('No user');
  if (!claims.exp || claims.exp + skew < t) throw new Error('Token expired');
  if (!claims.iat || claims.iat - skew > t) throw new Error('Token issued in the future');
  if (claims.auth_time && claims.auth_time - skew > t) throw new Error('Sign-in in the future');
  return { uid: claims.sub, email: claims.email };
}
