import { useCallback, useEffect, useState } from 'react';
import type { Backend } from './backend';

/** What /api/data-export answers (api/_lib/exportSheet.ts). */
export interface DataExportReport {
  sheetUrl: string;
  exportedAt: string;
  skipped?: boolean;
  retryInMs?: number;
  tabs?: { title: string; rows: number }[];
}

export type DataExportState =
  | { phase: 'idle' | 'running' }
  | { phase: 'off' }
  | { phase: 'done'; report: DataExportReport }
  | { phase: 'error'; message: string };

async function callExport(backend: Backend, auto: boolean): Promise<DataExportState | { phase: 'busy' }> {
  const token = await backend.getIdToken?.();
  if (!token) return { phase: 'off' };
  let res: Response;
  try {
    res = await fetch(`/api/data-export${auto ? '?auto=1' : ''}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
  } catch {
    return { phase: 'error', message: 'אין חיבור לשרת' };
  }
  if (res.status === 404 || !(res.headers.get('content-type') || '').includes('json')) return { phase: 'off' };
  const body = await res.json().catch(() => ({}));
  if (res.status === 503) return { phase: 'off' };
  if (res.status === 409) return { phase: 'busy' };
  if (!res.ok || !body.ok)
    return { phase: 'error', message: res.status === 401 ? 'אין הרשאה' : body.message || `שגיאה ${res.status}` };
  return { phase: 'done', report: body as DataExportReport };
}

// ------------------------------------------------------------ after changes in the app

let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Called after every successful write. A little after the last change, asks the server to copy
 * the data to the sheet. The server copies at most every 10 minutes for these automatic calls
 * (Firebase's free plan limits daily reads); if it says "not yet", try again when it says.
 */
export function noteDataChanged(backend: Backend, delayMs = 15_000) {
  if (backend.kind !== 'firebase' || !backend.getIdToken) return;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const r = await callExport(backend, true).catch(() => null);
    if (r?.phase === 'busy') noteDataChanged(backend, 60_000);
    else if (r?.phase === 'done' && r.report.skipped)
      noteDataChanged(backend, Math.max(r.report.retryInMs || 0, 30_000));
  }, delayMs);
}

// ------------------------------------------------------------ the Settings panel

/** Copies the data when Settings opens (if the last copy is old enough), and on demand. */
export function useDataExport(backend: Backend) {
  const enabled = backend.kind === 'firebase' && !!backend.getIdToken;
  const [state, setState] = useState<DataExportState>(enabled ? { phase: 'idle' } : { phase: 'off' });

  const run = useCallback(
    async (auto: boolean) => {
      if (!enabled) return;
      setState((s) => (s.phase === 'done' ? s : { phase: 'running' }));
      let r = await callExport(backend, auto);
      if (r.phase === 'busy') {
        await new Promise((ok) => setTimeout(ok, 8000));
        r = await callExport(backend, auto);
      }
      setState(r.phase === 'busy' ? { phase: 'error', message: 'עדכון אחר רץ כרגע, נסו שוב עוד רגע' } : r);
    },
    [backend, enabled],
  );

  useEffect(() => {
    void run(true);
  }, [run]);

  return { state, run, enabled };
}
