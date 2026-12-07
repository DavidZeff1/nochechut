/**
 * POST/GET /api/admin-sync – syncs the admin list between the app and the Google Sheet.
 * Called by the app (Settings, as a signed-in admin), by Vercel Cron, and optionally by an
 * Apps Script trigger in the sheet. See docs/admin-sheet-sync.md.
 */
import { getFirestore } from 'firebase-admin/firestore';
import { adminApp, authorize, configFromEnv, googleSheet, sheetUrl, syncAdmins, SyncBusy } from './_lib/sync.js';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

async function handle(req: Request) {
  let cfg;
  try {
    cfg = configFromEnv();
  } catch {
    return json(500, { error: 'bad-config', message: 'FIREBASE_SERVICE_ACCOUNT is not valid JSON' });
  }
  if (!cfg)
    return json(503, { error: 'not-configured', message: 'Set FIREBASE_SERVICE_ACCOUNT and ADMIN_SHEET_ID in Vercel' });

  const app = adminApp(cfg.serviceAccount);
  const who = await authorize(app, cfg, req.headers.get('authorization'));
  if (!who) return json(401, { error: 'unauthorized' });

  try {
    const report = await syncAdmins(getFirestore(app), googleSheet(cfg));
    console.log(`admin-sync by ${who}:`, JSON.stringify({ ...report, admins: report.admins.length }));
    return json(200, { ok: true, sheetUrl: sheetUrl(cfg.sheetId), ...report });
  } catch (e) {
    if (e instanceof SyncBusy) return json(409, { error: 'busy', message: e.message });
    console.error('admin-sync failed', e);
    return json(500, { error: 'failed', message: String((e as Error).message || e), sheetUrl: sheetUrl(cfg.sheetId) });
  }
}

export const GET = handle;
export const POST = handle;
