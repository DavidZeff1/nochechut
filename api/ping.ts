/** GET /api/ping – health check for the server functions. */
export function GET() {
  return new Response(JSON.stringify({ ok: true, node: process.version }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
