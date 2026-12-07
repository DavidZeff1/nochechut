import { useCallback, useEffect, useRef, useState } from 'react';
import type { Backend } from './backend';

/** What /api/admin-sync answers (api/_lib/sync.ts, SyncReport). */
export interface AdminSyncReport {
  sheetUrl: string;
  syncedAt: string;
  admins: { email: string; name: string; active: boolean }[];
  promoteInApp: string[];
  demoteInApp: string[];
  addToSheet: string[];
  removeFromSheet: string[];
  refilledEmptySheet: boolean;
}

export type AdminSyncState =
  | { phase: 'idle' | 'running' }
  /** The server has no sync set up (no function here, or the Vercel settings are missing). */
  | { phase: 'off'; configured: boolean }
  | { phase: 'done'; report: AdminSyncReport }
  | { phase: 'error'; message: string; sheetUrl?: string };

async function callSync(backend: Backend): Promise<AdminSyncState> {
  const token = await backend.getIdToken?.();
  if (!token) return { phase: 'off', configured: false };
  let res: Response;
  try {
    res = await fetch('/api/admin-sync', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  } catch {
    return { phase: 'error', message: 'אין חיבור לשרת' };
  }
  // Local dev server or a static host: there is no function at all.
  if (res.status === 404 || !(res.headers.get('content-type') || '').includes('json'))
    return { phase: 'off', configured: false };
  const body = await res.json().catch(() => ({}));
  if (res.status === 503) return { phase: 'off', configured: false };
  if (res.status === 409) return { phase: 'running' };
  if (!res.ok || !body.ok)
    return {
      phase: 'error',
      message: res.status === 401 ? 'אין הרשאה לסנכרן' : body.message || `שגיאה ${res.status}`,
      sheetUrl: body.sheetUrl,
    };
  return { phase: 'done', report: body as AdminSyncReport };
}

/**
 * Two-way sync of the admin list with the Google Sheet. Runs once when Settings opens (so edits
 * made in the sheet show up), and again shortly after `schedule()` – called after any change
 * to roles or invites here, so the sheet follows the app.
 */
export function useAdminSync(backend: Backend) {
  const enabled = backend.kind === 'firebase' && !!backend.getIdToken;
  const [state, setState] = useState<AdminSyncState>(enabled ? { phase: 'idle' } : { phase: 'off', configured: false });
  const [running, setRunning] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const busy = useRef(false);
  const again = useRef(false);

  const run = useCallback(async () => {
    if (!enabled) return;
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    setRunning(true);
    setState((s) => (s.phase === 'done' ? s : { phase: 'running' }));
    try {
      let next = await callSync(backend);
      // Someone else's sync was running: try once more a little later.
      if (next.phase === 'running') {
        await new Promise((r) => setTimeout(r, 4000));
        next = await callSync(backend);
      }
      setState(next.phase === 'running' ? { phase: 'error', message: 'סנכרון אחר רץ כרגע, נסו שוב עוד רגע' } : next);
    } finally {
      busy.current = false;
      setRunning(false);
      if (again.current) {
        again.current = false;
        void run();
      }
    }
  }, [backend, enabled]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void run(), 1500);
  }, [run]);

  useEffect(() => {
    void run();
    return () => clearTimeout(timer.current);
  }, [run]);

  return { state, running, run, schedule, enabled };
}
