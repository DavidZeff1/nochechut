/**
 * Copies all the app's data into read-only tabs of the Google Sheet (one way: app → sheet).
 * Runs in the Vercel function api/data-export.ts. The admins tab (the first one) is left to
 * sync.ts; this only ever touches the tabs named in exportTabs.ts.
 */
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { buildTabs, TAB_TITLES, type ExportData, type Tab } from './exportTabs.js';
import { sheetsRequest, type SyncConfig } from './sync.js';

export const EXPORT_STATE_DOC = 'adminSync/export';
const LOCK_MS = 90_000;
/** Automatic runs (after changes in the app) at most this often, to stay inside Firebase's free daily reads. */
export const AUTO_MIN_GAP_MS = 10 * 60_000;

const DEFAULT_TAB_NAMES = ['Untitled', 'Sheet1', 'גיליון1', 'גיליון 1'];
const PROTECT_NOTE = 'עותק לקריאה בלבד מהאפליקציה – שינויים כאן יימחקו בעדכון הבא. עורכים באפליקציה.';

export class ExportBusy extends Error {
  constructor() {
    super('Another copy is running');
  }
}

export type ExportResult =
  | { skipped: true; retryInMs: number; exportedAt: string }
  | { skipped?: false; exportedAt: string; tabs: { title: string; rows: number }[] };

async function readAll(db: Firestore): Promise<ExportData> {
  const names = ['courses', 'students', 'enrollments', 'sessions', 'instructors', 'users', 'invites'] as const;
  const snaps = await Promise.all(names.map((n) => db.collection(n).get()));
  const out = {} as ExportData;
  names.forEach((n, i) => (out[n] = Object.fromEntries(snaps[i].docs.map((d) => [d.id, d.data()]))));
  return out;
}

interface SheetMeta {
  sheets?: {
    properties: { sheetId: number; title: string; index: number };
    protectedRanges?: { range?: { sheetId?: number } }[];
  }[];
}

const quote = (t: string) => `'${t.replace(/'/g, "''")}'`;

/** Writes the tabs: creates missing ones, sizes them, replaces their contents. */
export async function writeTabs(cfg: SyncConfig, tabs: Tab[]) {
  const call = sheetsRequest(cfg);
  const meta = (await call(
    '?fields=sheets(properties(sheetId,title,index),protectedRanges(range(sheetId)))',
  )) as SheetMeta;
  const sheets = meta.sheets || [];
  const first = sheets.find((s) => s.properties.index === 0);
  const ours = new Set<string>(TAB_TITLES);
  if (first && ours.has(first.properties.title))
    throw new Error('The first tab is the admins list; move the copy tabs after it');

  // 1. Create missing tabs (after the admins tab) and give the admins tab a clear name.
  const create: object[] = [];
  tabs.forEach((t, i) => {
    if (!sheets.some((s) => s.properties.title === t.title))
      create.push({
        addSheet: {
          properties: { title: t.title, index: 1 + i, rightToLeft: true, gridProperties: { frozenRowCount: 1 } },
        },
      });
  });
  if (first && !cfg.sheetTab && DEFAULT_TAB_NAMES.includes(first.properties.title))
    create.push({
      updateSheetProperties: {
        properties: { sheetId: first.properties.sheetId, title: 'מנהלים', rightToLeft: true },
        fields: 'title,rightToLeft',
      },
    });
  let ids = new Map(sheets.map((s) => [s.properties.title, s.properties.sheetId]));
  if (create.length) {
    const r = (await call(':batchUpdate', { method: 'POST', body: JSON.stringify({ requests: create }) })) as {
      replies?: { addSheet?: { properties: { sheetId: number; title: string } } }[];
    };
    ids = new Map(ids);
    for (const rep of r.replies || [])
      if (rep.addSheet) ids.set(rep.addSheet.properties.title, rep.addSheet.properties.sheetId);
  }

  // 2. Size each tab to its data, bold the header, and warn anyone who edits by hand.
  const protectedIds = new Set(sheets.flatMap((s) => (s.protectedRanges || []).map((p) => p.range?.sheetId)));
  const format: object[] = [];
  for (const t of tabs) {
    const sheetId = ids.get(t.title)!;
    const cols = Math.max(...t.rows.map((r) => r.length));
    format.push(
      {
        updateSheetProperties: {
          properties: { sheetId, gridProperties: { rowCount: Math.max(t.rows.length + 20, 50), columnCount: cols } },
          fields: 'gridProperties.rowCount,gridProperties.columnCount',
        },
      },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
          cell: {
            userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.9, green: 0.93, blue: 0.98 } },
          },
          fields: 'userEnteredFormat(textFormat,backgroundColor)',
        },
      },
    );
    if (!protectedIds.has(sheetId))
      format.push({
        addProtectedRange: { protectedRange: { range: { sheetId }, warningOnly: true, description: PROTECT_NOTE } },
      });
  }
  await call(':batchUpdate', { method: 'POST', body: JSON.stringify({ requests: format }) });

  // 3. Replace the contents.
  await call('/values:batchClear', {
    method: 'POST',
    body: JSON.stringify({ ranges: tabs.map((t) => `${quote(t.title)}!A1:Z`) }),
  });
  await call('/values:batchUpdate', {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data: tabs.map((t) => ({ range: `${quote(t.title)}!A1`, values: t.rows })),
    }),
  });

  // 4. Fit the columns to what's in them.
  await call(':batchUpdate', {
    method: 'POST',
    body: JSON.stringify({
      requests: tabs.map((t) => ({
        autoResizeDimensions: { dimensions: { sheetId: ids.get(t.title), dimension: 'COLUMNS' } },
      })),
    }),
  });
}

/**
 * Copies everything into the sheet. `auto` runs (triggered by changes in the app) are skipped
 * when the last copy is newer than AUTO_MIN_GAP_MS; the caller is told when to try again.
 */
export async function exportData(
  db: Firestore,
  cfg: SyncConfig,
  opts: { auto: boolean },
  now = new Date(),
): Promise<ExportResult> {
  const ref = db.doc(EXPORT_STATE_DOC);
  const last = await db.runTransaction(async (tx) => {
    const s = (await tx.get(ref)).data() || {};
    if (s.lockedUntil && s.lockedUntil > now.getTime()) throw new ExportBusy();
    const lastAt = typeof s.exportedAt === 'string' ? Date.parse(s.exportedAt) : 0;
    // A change made after the last copy started must still get copied, so compare start times.
    if (opts.auto && lastAt && now.getTime() - lastAt < AUTO_MIN_GAP_MS)
      return { skip: lastAt, at: s.exportedAt as string };
    tx.set(ref, { lockedUntil: now.getTime() + LOCK_MS }, { merge: true });
    return null;
  });
  if (last)
    return { skipped: true, retryInMs: last.skip + AUTO_MIN_GAP_MS - now.getTime() + 5_000, exportedAt: last.at };

  try {
    const tabs = buildTabs(await readAll(db));
    await writeTabs(cfg, tabs);
    const exportedAt = now.toISOString();
    await ref.set({ exportedAt, lockedUntil: FieldValue.delete(), lastError: FieldValue.delete() }, { merge: true });
    return { exportedAt, tabs: tabs.map((t) => ({ title: t.title, rows: t.rows.length - 1 })) };
  } catch (e) {
    await ref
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
