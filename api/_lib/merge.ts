/**
 * Two-way sync of the admin list between the app and a Google Sheet.
 *
 * Both sides can change between syncs, so each sync compares three lists:
 *   base  – the admin list as it was after the last sync (kept in Firestore, adminSync/state)
 *   sheet – the emails in the sheet now
 *   app   – the emails with the admin role in the app now (accounts and pending invites)
 * Whatever was added on either side since `base` is added to both; whatever was removed on
 * either side is removed from both. On the first sync `base` is empty, so nothing is removed
 * and the result is everyone listed on either side.
 *
 * Pure functions only: sync.ts in this folder does the reading and writing.
 */

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const normEmail = (s: unknown) =>
  String(s ?? '')
    .trim()
    .toLowerCase();

export const isEmail = (s: string) => EMAIL_RE.test(s);

export interface MergeResult {
  /** The admin list both sides should have after this sync, in a stable order. */
  admins: string[];
  /** Emails to give the admin role in the app. */
  promoteInApp: string[];
  /** Emails that lose the admin role in the app (they become instructors). */
  demoteInApp: string[];
  /** Emails to add to the sheet. */
  addToSheet: string[];
  /** Emails to take out of the sheet. */
  removeFromSheet: string[];
}

export function mergeAdmins(base: Iterable<string>, sheet: Iterable<string>, app: Iterable<string>): MergeResult {
  const B = new Set([...base].map(normEmail));
  const S = new Set([...sheet].map(normEmail));
  const A = new Set([...app].map(normEmail));

  const removed = new Set<string>();
  for (const e of B) if (!S.has(e) || !A.has(e)) removed.add(e);

  // Order: the sheet's order first (people arrange their sheet), then app-only emails sorted.
  const admins: string[] = [];
  const seen = new Set<string>();
  const add = (e: string) => {
    if (!seen.has(e) && !removed.has(e)) {
      seen.add(e);
      admins.push(e);
    }
  };
  for (const e of S) add(e);
  for (const e of [...A].sort()) add(e);

  const result = new Set(admins);
  return {
    admins,
    promoteInApp: admins.filter((e) => !A.has(e)),
    demoteInApp: [...A].filter((e) => !result.has(e)).sort(),
    addToSheet: admins.filter((e) => !S.has(e)),
    removeFromSheet: [...S].filter((e) => !result.has(e)),
  };
}

/** One row of the sheet: column A is the email, B a name, C the status the sync writes. */
export interface SheetRow {
  email: string;
  name: string;
}

export const SHEET_HEADER = ['מייל', 'שם', 'מצב באפליקציה'];
export const STATUS = {
  active: 'מנהל/ת פעיל/ה',
  invited: 'הוזמן/ה, עוד לא נכנס/ה',
  invalid: 'כתובת לא תקינה – לא סונכרנה',
} as const;

/** Splits the sheet's rows (header excluded) into valid admin emails and rows to keep as they are. */
export function readSheetRows(rows: unknown[][]) {
  const emails: string[] = [];
  const names: Record<string, string> = {};
  const invalid: SheetRow[] = [];
  for (const r of rows) {
    const raw = String(r?.[0] ?? '').trim();
    const name = String(r?.[1] ?? '').trim();
    if (!raw) continue;
    const e = normEmail(raw);
    if (!isEmail(e)) {
      invalid.push({ email: raw, name });
      continue;
    }
    if (!emails.includes(e)) emails.push(e);
    if (name && !names[e]) names[e] = name;
  }
  return { emails, names, invalid };
}

/**
 * The full A:C block to write back: the header, one row per admin, the invalid rows (left for a
 * person to fix), then blank rows so that rows left over from a longer list are cleared.
 */
export function sheetValues(
  admins: string[],
  info: (email: string) => { name: string; status: string },
  invalid: SheetRow[],
  previousRowCount: number,
): string[][] {
  const out: string[][] = [SHEET_HEADER];
  for (const e of admins) {
    const { name, status } = info(e);
    out.push([e, name, status]);
  }
  for (const r of invalid) out.push([r.email, r.name, STATUS.invalid]);
  while (out.length < previousRowCount + 1) out.push(['', '', '']);
  return out;
}
