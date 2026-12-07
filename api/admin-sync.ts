/**
 * POST/GET /api/admin-sync – syncs the admin list between the app and the Google Sheet.
 * Called by the app (Settings, as a signed-in admin), by Vercel Cron, and optionally by an
 * Apps Script trigger in the sheet. See docs/admin-sheet-sync.md.
 *
 * Everything, module loading included, runs inside try/catch so that any failure comes back
 * as a JSON message instead of Vercel's bare FUNCTION_INVOCATION_FAILED page.
 */

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const message = (e: unknown) => String((e as Error)?.message || e);

async function handle(req: Request) {
  let step = 'loading';
  try {
    const [{ getFirestore }, sync] = await Promise.all([import('firebase-admin/firestore'), import('./_lib/sync.js')]);

    step = 'reading settings';
    let cfg;
    try {
      cfg = sync.configFromEnv();
    } catch {
      return json(500, { error: 'bad-config', message: 'FIREBASE_SERVICE_ACCOUNT is not valid service-account JSON' });
    }
    if (!cfg)
      return json(503, {
        error: 'not-configured',
        message: 'Set FIREBASE_SERVICE_ACCOUNT and ADMIN_SHEET_ID in Vercel',
      });

    step = 'starting Firebase';
    const app = sync.adminApp(cfg.serviceAccount);

    step = 'checking access';
    const who = await sync.authorize(app, cfg, req.headers.get('authorization'));
    if (!who) return json(401, { error: 'unauthorized' });

    step = 'syncing';
    try {
      const report = await sync.syncAdmins(getFirestore(app), sync.googleSheet(cfg));
      console.log(`admin-sync by ${who}:`, JSON.stringify({ ...report, admins: report.admins.length }));
      return json(200, { ok: true, sheetUrl: sync.sheetUrl(cfg.sheetId), ...report });
    } catch (e) {
      if (e instanceof sync.SyncBusy) return json(409, { error: 'busy', message: e.message });
      console.error('admin-sync failed', e);
      return json(500, { error: 'failed', message: message(e), sheetUrl: sync.sheetUrl(cfg.sheetId) });
    }
  } catch (e) {
    console.error(`admin-sync crashed while ${step}`, e);
    return json(500, { error: 'crashed', step, message: message(e) });
  }
}

export const GET = handle;
export const POST = handle;
