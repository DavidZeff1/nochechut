/**
 * POST/GET /api/data-export – copies all the app's data into read-only tabs of the Google Sheet
 * (חוגים, תלמידים, שיבוצים, מפגשים, נוכחות, מדריכים). One way only: the app is the source.
 *
 * Called by the app (`?auto=1` a while after changes; without it from Settings), and by
 * Vercel Cron once a day. Any signed-in staff member may trigger it, since it only copies data
 * out to a sheet they can't open anyway. See docs/admin-sheet-sync.md.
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
    const [{ getFirestore }, sync, exp] = await Promise.all([
      import('firebase-admin/firestore'),
      import('./_lib/sync.js'),
      import('./_lib/exportSheet.js'),
    ]);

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
    const who = await sync.authorize(app, cfg, req.headers.get('authorization'), true);
    if (!who) return json(401, { error: 'unauthorized' });

    step = 'copying';
    const auto = new URL(req.url).searchParams.get('auto') === '1';
    try {
      const result = await exp.exportData(getFirestore(app), cfg, { auto });
      if (!result.skipped) console.log(`data-export by ${who}${auto ? ' (auto)' : ''}:`, JSON.stringify(result.tabs));
      return json(200, { ok: true, sheetUrl: sync.sheetUrl(cfg.sheetId), ...result });
    } catch (e) {
      if (e instanceof exp.ExportBusy) return json(409, { error: 'busy', message: e.message });
      console.error('data-export failed', e);
      return json(500, { error: 'failed', message: message(e), sheetUrl: sync.sheetUrl(cfg.sheetId) });
    }
  } catch (e) {
    console.error(`data-export crashed while ${step}`, e);
    return json(500, { error: 'crashed', step, message: message(e) });
  }
}

export const GET = handle;
export const POST = handle;
