/**
 * Server side of the admin ⇄ Google Sheet sync: reads both sides, merges them (merge.ts) and
 * writes the result back to both. Runs in the Vercel function api/admin-sync.ts.
 */
import { createSign, timingSafeEqual } from 'node:crypto';
import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { verifyIdToken } from './idToken.js';
import { mergeAdmins, normEmail, readSheetRows, sheetValues, STATUS, type MergeResult } from './merge.js';

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export interface SyncConfig {
  serviceAccount: ServiceAccount;
  sheetId: string;
  /** Tab to use; the first tab when empty. */
  sheetTab: string;
  cronSecret: string;
}

/** Accepts a bare id or a full https://docs.google.com/spreadsheets/d/<id>/edit… link. */
export const parseSheetId = (s: string) => s.trim().match(/\/spreadsheets\/d\/([\w-]+)/)?.[1] ?? s.trim();
export const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

/** Reads FIREBASE_SERVICE_ACCOUNT, ADMIN_SHEET_ID, ADMIN_SHEET_TAB and CRON_SECRET. Null when not set up. */
export function configFromEnv(env = process.env): SyncConfig | null {
  const raw = env.FIREBASE_SERVICE_ACCOUNT?.trim();
  const id = env.ADMIN_SHEET_ID?.trim();
  if (!raw || !id) return null;
  const sa = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')) as ServiceAccount;
  // Keys pasted into some dashboards lose their real newlines.
  sa.private_key = sa.private_key.replace(/\\n/g, '\n');
  return {
    serviceAccount: sa,
    sheetId: parseSheetId(id),
    sheetTab: env.ADMIN_SHEET_TAB?.trim() || '',
    cronSecret: env.CRON_SECRET || '',
  };
}

export function adminApp(sa: ServiceAccount): App {
  if (getApps().length) return getApp();
  return initializeApp({
    projectId: sa.project_id,
    credential: cert({ projectId: sa.project_id, clientEmail: sa.client_email, privateKey: sa.private_key }),
  });
}

// ---------------------------------------------------------------- Google Sheets

export interface SheetIO {
  /** Rows under the header (row 2 on), columns A–C. */
  read(): Promise<unknown[][]>;
  /** Writes `values` starting at A1. */
  write(values: string[][]): Promise<void>;
}

let cachedToken: { email: string; token: string; exp: number } | undefined;

/** An OAuth token for the Sheets API, signed with the service account's key (no extra library). */
async function sheetsToken(sa: ServiceAccount) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.email === sa.client_email && cachedToken.exp > now + 60) return cachedToken.token;
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const jwt = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url')}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  });
  const body = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !body.access_token) throw new Error(`Google sign-in failed: ${body.error_description || res.status}`);
  cachedToken = { email: sa.client_email, token: body.access_token, exp: now + (body.expires_in || 3600) };
  return body.access_token;
}

/** A caller for the Sheets API on this spreadsheet, with readable errors. */
export function sheetsRequest(cfg: SyncConfig) {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cfg.sheetId)}`;
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(base + path, {
      ...init,
      headers: { authorization: `Bearer ${await sheetsToken(cfg.serviceAccount)}`, 'content-type': 'application/json' },
    });
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & Record<string, unknown>;
    if (!res.ok) {
      const hint =
        res.status === 403
          ? ` – share the sheet with ${cfg.serviceAccount.client_email} as an editor, and enable the Google Sheets API for project ${cfg.serviceAccount.project_id}`
          : res.status === 404
            ? ' – check ADMIN_SHEET_ID'
            : '';
      throw new Error(`Google Sheets: ${body.error?.message || res.status}${hint}`);
    }
    return body;
  };
  return call;
}

export function googleSheet(cfg: SyncConfig): SheetIO {
  const call = sheetsRequest(cfg);
  let tab = cfg.sheetTab;

  const range = async (a1: string) => {
    if (!tab) {
      const meta = (await call(`?fields=sheets.properties.title`)) as {
        sheets?: { properties: { title: string } }[];
      };
      tab = meta.sheets?.[0]?.properties.title || 'Sheet1';
    }
    return encodeURIComponent(`'${tab.replace(/'/g, "''")}'!${a1}`);
  };

  return {
    async read() {
      const body = (await call(`/values/${await range('A2:C')}`)) as { values?: unknown[][] };
      return body.values || [];
    },
    async write(values) {
      await call(`/values/${await range(`A1:C${values.length}`)}?valueInputOption=RAW`, {
        method: 'PUT',
        body: JSON.stringify({ values }),
      });
    },
  };
}

// ---------------------------------------------------------------- the sync

export const STATE_DOC = 'adminSync/state';
const LOCK_MS = 60_000;

export class SyncBusy extends Error {
  constructor() {
    super('Another sync is running');
  }
}

export interface SyncReport extends Omit<MergeResult, 'admins'> {
  admins: { email: string; name: string; active: boolean }[];
  syncedAt: string;
  sheetChanged: boolean;
  /** True when the sheet had no emails and was refilled from the app instead of removing everyone. */
  refilledEmptySheet: boolean;
}

interface UserDoc {
  role?: string;
  email?: string;
  name?: string;
}
interface InviteDoc {
  role?: string;
  instructorName?: string;
}

export async function syncAdmins(db: Firestore, sheet: SheetIO, now = new Date()): Promise<SyncReport> {
  const stateRef = db.doc(STATE_DOC);
  await db.runTransaction(async (tx) => {
    const s = (await tx.get(stateRef)).data();
    if (s?.lockedUntil && s.lockedUntil > now.getTime()) throw new SyncBusy();
    tx.set(stateRef, { lockedUntil: now.getTime() + LOCK_MS }, { merge: true });
  });

  try {
    const [rows, usersSnap, invitesSnap, stateSnap] = await Promise.all([
      sheet.read(),
      db.collection('users').get(),
      db.collection('invites').get(),
      stateRef.get(),
    ]);
    const base: string[] = stateSnap.data()?.emails || [];

    // Who is an admin in the app: accounts with the admin role, and admin invites of people
    // who have not signed in yet (once they have, their account decides).
    const usersByEmail = new Map<string, { uid: string; u: UserDoc }[]>();
    for (const d of usersSnap.docs) {
      const u = d.data() as UserDoc;
      const e = normEmail(u.email);
      if (!e) continue;
      usersByEmail.set(e, [...(usersByEmail.get(e) || []), { uid: d.id, u }]);
    }
    const invites = new Map(invitesSnap.docs.map((d) => [normEmail(d.id), d.data() as InviteDoc]));
    const isActiveAdmin = (e: string) => (usersByEmail.get(e) || []).some(({ u }) => u.role === 'admin');
    const appAdmins = new Set<string>();
    for (const e of usersByEmail.keys()) if (isActiveAdmin(e)) appAdmins.add(e);
    for (const [e, inv] of invites) if (inv.role === 'admin' && !usersByEmail.has(e)) appAdmins.add(e);

    const parsed = readSheetRows(rows);
    // A sheet with no emails at all is far more likely a mistake (wrong tab, cleared by
    // accident) than a wish to remove every admin: fill it from the app instead.
    const refilledEmptySheet = parsed.emails.length === 0 && base.length > 0;
    const sheetEmails = refilledEmptySheet ? base : parsed.emails;

    const m = mergeAdmins(base, sheetEmails, appAdmins);

    // Never leave the app without an admin who can sign in.
    const activeBefore = [...appAdmins].filter(isActiveAdmin).length;
    const activeAfter = m.admins.filter((e) => usersByEmail.has(e)).length;
    if (activeBefore > 0 && activeAfter === 0)
      throw new Error('This sync would leave no admin who can sign in, so nothing was changed.');

    const batch = db.batch();
    const stamp = now.toISOString();
    for (const e of m.promoteInApp) {
      const accounts = usersByEmail.get(e);
      if (accounts)
        for (const { uid } of accounts) batch.set(db.doc(`users/${uid}`), { role: 'admin' }, { merge: true });
      else
        batch.set(
          db.doc(`invites/${e}`),
          { role: 'admin', instructorName: invites.get(e)?.instructorName || '', invitedAt: stamp, source: 'sheet' },
          { merge: true },
        );
    }
    for (const e of m.demoteInApp) {
      const accounts = usersByEmail.get(e);
      if (accounts) {
        for (const { uid, u } of accounts)
          if (u.role === 'admin') batch.set(db.doc(`users/${uid}`), { role: 'instructor' }, { merge: true });
      } else if (invites.get(e)?.role === 'admin') {
        batch.set(db.doc(`invites/${e}`), { role: 'instructor' }, { merge: true });
      }
    }
    await batch.commit();

    const admins = m.admins.map((e) => ({
      email: e,
      name: (usersByEmail.get(e) || []).map(({ u }) => u.name).find(Boolean) || parsed.names[e] || '',
      active: usersByEmail.has(e),
    }));
    const values = sheetValues(
      m.admins,
      (e) => {
        const a = admins.find((x) => x.email === e)!;
        return { name: a.name, status: a.active ? STATUS.active : STATUS.invited };
      },
      parsed.invalid,
      rows.length,
    );
    const current = rows.map((r) => [0, 1, 2].map((i) => String(r?.[i] ?? '')));
    const sheetChanged =
      JSON.stringify(values.slice(1).filter((r) => r.some(Boolean))) !==
      JSON.stringify(current.filter((r) => r.some(Boolean)));
    if (sheetChanged) await sheet.write(values);

    const report: SyncReport = {
      admins,
      promoteInApp: m.promoteInApp,
      demoteInApp: m.demoteInApp,
      addToSheet: m.addToSheet,
      removeFromSheet: m.removeFromSheet,
      syncedAt: stamp,
      sheetChanged,
      refilledEmptySheet,
    };
    await stateRef.set(
      {
        emails: m.admins,
        syncedAt: stamp,
        lastReport: JSON.parse(JSON.stringify(report)),
        lastError: FieldValue.delete(),
        lockedUntil: FieldValue.delete(),
      },
      { merge: true },
    );
    return report;
  } catch (e) {
    await stateRef
      .set(
        {
          lockedUntil: FieldValue.delete(),
          lastError: { at: now.toISOString(), message: String((e as Error).message || e) },
        },
        { merge: true },
      )
      .catch(() => {});
    throw e;
  }
}

// ---------------------------------------------------------------- who may call it

const sameSecret = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * The caller is either Vercel Cron (or the optional Apps Script in the sheet) with
 * `Bearer <CRON_SECRET>`, or a signed-in admin of the app with `Bearer <Firebase ID token>`.
 * Returns who it is, or null.
 */
export async function authorize(
  app: App,
  cfg: SyncConfig,
  authHeader: string | null,
  /** Also let instructors in (for calls that only copy data out, never change it). */
  allowInstructors = false,
): Promise<string | null> {
  const token = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) return null;
  if (cfg.cronSecret && sameSecret(token, cfg.cronSecret)) return 'scheduled';
  try {
    const { uid, email } = await verifyIdToken(token, cfg.serviceAccount.project_id);
    const me = (await getFirestore(app).doc(`users/${uid}`).get()).data() as UserDoc | undefined;
    return me?.role === 'admin' || (allowInstructors && me?.role === 'instructor') ? email || uid : null;
  } catch {
    return null;
  }
}
