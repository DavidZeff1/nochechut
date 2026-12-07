/** GET /api/ping – health check for the server functions; reports the Node version. */
const problems: string[] = [];
process.on('uncaughtException', (e) => problems.push(`uncaught: ${e?.stack || e}`));
process.on('unhandledRejection', (e) => problems.push(`unhandled: ${(e as Error)?.stack || e}`));

const MODULES: Record<string, () => Promise<unknown>> = {
  app: () => import('firebase-admin/app'),
  auth: () => import('firebase-admin/auth'),
  firestore: () => import('firebase-admin/firestore'),
  merge: () => import('./_lib/merge.js'),
  sync: () => import('./_lib/sync.js'),
};

export async function GET(req: Request) {
  const which = new URL(req.url).searchParams.get('load');
  const out: Record<string, unknown> = { ok: true, node: process.version };
  if (which && MODULES[which]) {
    const t = Date.now();
    try {
      const m = (await MODULES[which]()) as object;
      out.loaded = { [which]: Object.keys(m).slice(0, 8), ms: Date.now() - t };
    } catch (e) {
      out.ok = false;
      out.error = String((e as Error)?.stack || e).slice(0, 1500);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  if (problems.length) out.problems = problems.map((p) => p.slice(0, 1500));
  return new Response(JSON.stringify(out, null, 1), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
