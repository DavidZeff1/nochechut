/**
 * Turns the app's data into the rows of the read-only copy tabs in the Google Sheet
 * (חוגים, תלמידים, שיבוצים, מפגשים, נוכחות, מדריכים). Pure functions only: exportSheet.ts
 * reads Firestore and writes the sheet. See docs/admin-sheet-sync.md.
 *
 * Kept separate from src/ on purpose: the server function must not pull in browser code.
 * The numbers follow src/lib/stats.ts (courseStats): attendance % = arrived / (arrived + absent).
 */

type Doc = Record<string, unknown>;
type Docs = Record<string, Doc>;

export interface ExportData {
  courses: Docs;
  students: Docs;
  enrollments: Docs;
  sessions: Docs;
  instructors: Docs;
  users: Docs;
  invites: Docs;
}

export type Cell = string | number;

export interface Tab {
  title: string;
  rows: Cell[][];
}

/** Tab names, in the order they appear after the admins tab. */
export const TAB_TITLES = ['חוגים', 'תלמידים', 'שיבוצים', 'מפגשים', 'נוכחות', 'מדריכים'] as const;

const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

const str = (v: unknown) => (v == null ? '' : String(v));
const he = (a: string, b: string) => a.localeCompare(b, 'he');

/** 2026-11-30 → 30/11/2026 (Israeli order, as the app shows dates). */
export const dmy = (s: unknown) => {
  const m = str(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : str(s);
};

const dayOf = (iso: string) => {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? DAYS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()] : '';
};

const phone = (p: unknown) => {
  const d = str(p).replace(/\D/g, '');
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : str(p);
};

const mark = (s: unknown) => (s === 'v' ? 'הגיע/ה' : s === 'x' ? 'לא הגיע/ה' : '');
const pct = (v: number, x: number) => (v + x ? `${Math.round((100 * v) / (v + x))}%` : '');

interface Rec {
  s?: string;
  n?: string;
}

export function buildTabs(D: ExportData): Tab[] {
  const course = (id: string) => D.courses[id] || {};
  const courseName = (id: string) => str(course(id).name) || id;
  const studentName = (id: string) => str(D.students[id]?.name) || '(תלמיד לא נמצא)';
  const courseOrder = (a: string, b: string) => {
    const A = course(a);
    const B = course(b);
    const da = typeof A.day === 'number' ? A.day : 9;
    const db = typeof B.day === 'number' ? B.day : 9;
    return da - db || he(str(A.time), str(B.time)) || he(courseName(a), courseName(b));
  };

  // Sessions per course, oldest first.
  const sessions = Object.entries(D.sessions)
    .filter(([, s]) => s?.courseId && s?.date)
    .map(([id, s]) => ({
      id,
      courseId: str(s.courseId),
      date: str(s.date),
      note: str(s.note),
      records: (s.records || {}) as Record<string, Rec>,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || courseOrder(a.courseId, b.courseId));

  const enrollments = Object.values(D.enrollments).filter((e) => e?.courseId && e?.studentId);
  const activeIn = (cid: string) => enrollments.filter((e) => e.courseId === cid && e.active).length;

  // ---------------------------------------------------------------- חוגים
  const courseIds = Object.keys(D.courses).sort(courseOrder);
  const courseRows = courseIds.map((cid) => {
    const c = course(cid);
    let v = 0;
    let x = 0;
    let held = 0;
    let last = '';
    for (const s of sessions) {
      if (s.courseId !== cid) continue;
      let sv = 0;
      for (const r of Object.values(s.records)) {
        if (r?.s === 'v') sv++;
        else if (r?.s === 'x') x++;
      }
      v += sv;
      if (sv) {
        held++;
        if (s.date > last) last = s.date;
      }
    }
    return [
      str(c.name),
      typeof c.day === 'number' ? DAYS[c.day] || '' : '',
      str(c.time),
      ((c.instructors as string[]) || []).join(', '),
      activeIn(cid),
      held,
      pct(v, x),
      dmy(last),
      c.archived ? 'בארכיון' : 'פעיל',
      cid,
    ];
  });

  // ---------------------------------------------------------------- תלמידים
  const studentIds = Object.keys(D.students).sort((a, b) => he(studentName(a), studentName(b)));
  const studentRows = studentIds.map((sid) => {
    const st = D.students[sid];
    const mine = enrollments.filter((e) => e.studentId === sid);
    const names = (active: boolean) =>
      mine
        .filter((e) => !!e.active === active)
        .map((e) => courseName(str(e.courseId)))
        .sort(he)
        .join(', ');
    return [
      str(st.name),
      str(st.mother),
      phone(st.phone),
      str(st.age),
      dmy(st.birthDate),
      names(true),
      names(false),
      sid,
    ];
  });

  // ---------------------------------------------------------------- שיבוצים
  const enrollmentRows = enrollments
    .map((e) => ({ e, c: str(e.courseId), s: str(e.studentId) }))
    .sort(
      (a, b) =>
        courseOrder(a.c, b.c) || Number(!a.e.active) - Number(!b.e.active) || he(studentName(a.s), studentName(b.s)),
    )
    .map(({ e, c, s }) => [
      courseName(c),
      studentName(s),
      phone(D.students[s]?.phone),
      str(e.group),
      e.active ? 'פעיל' : 'הוסר',
      dmy(e.addedAt),
      dmy(e.removedAt),
      str(e.info),
    ]);

  // ---------------------------------------------------------------- מפגשים, נוכחות
  const sessionRows: Cell[][] = [];
  const attendanceRows: Cell[][] = [];
  for (const s of sessions) {
    let v = 0;
    let x = 0;
    let notes = 0;
    const recs = Object.entries(s.records).sort(([a], [b]) => he(studentName(a), studentName(b)));
    for (const [sid, r] of recs) {
      if (r?.s === 'v') v++;
      else if (r?.s === 'x') x++;
      if (r?.n) notes++;
      if (!r?.s && !r?.n) continue;
      attendanceRows.push([dmy(s.date), dayOf(s.date), courseName(s.courseId), studentName(sid), mark(r.s), str(r.n)]);
    }
    if (!v && !x && !notes && !s.note) continue; // an empty column someone opened and left
    sessionRows.push([dmy(s.date), dayOf(s.date), courseName(s.courseId), v, x, pct(v, x), s.note]);
  }
  // Newest first is what people look for in these two.
  sessionRows.reverse();
  attendanceRows.reverse();

  // ---------------------------------------------------------------- מדריכים
  const names = new Set<string>();
  for (const c of Object.values(D.courses))
    if (!c.archived) for (const n of (c.instructors as string[]) || []) if (n) names.add(n);
  for (const p of Object.values(D.instructors)) if (p?.name) names.add(str(p.name));
  const profile = (name: string) => Object.values(D.instructors).find((p) => p?.name === name) || {};
  const access = (name: string, email: string) => {
    const e = email.trim().toLowerCase();
    const u = Object.values(D.users).find((x) => x.instructorName === name || (e && str(x.email).toLowerCase() === e));
    if (u) return u.role === 'admin' ? 'מנהל/ת, פעיל/ה' : 'פעיל/ה';
    const inv = Object.entries(D.invites).find(([em, x]) => x.instructorName === name || (e && em.toLowerCase() === e));
    return inv ? 'הוזמן/ה, עוד לא נכנס/ה' : 'אין גישה';
  };
  const instructorRows = [...names].sort(he).map((name) => {
    const p = profile(name);
    const theirs = courseIds.filter(
      (cid) => !course(cid).archived && ((course(cid).instructors as string[]) || []).includes(name),
    );
    return [
      name,
      phone(p.phone),
      str(p.email),
      theirs.map(courseName).join(', '),
      theirs.reduce((n, cid) => n + activeIn(cid), 0),
      access(name, str(p.email)),
    ];
  });

  return [
    {
      title: 'חוגים',
      rows: [
        ['חוג', 'יום', 'שעה', 'מדריכים', 'תלמידים פעילים', 'מפגשים', 'נוכחות', 'מפגש אחרון', 'מצב', 'מזהה'],
        ...courseRows,
      ],
    },
    {
      title: 'תלמידים',
      rows: [['שם', 'שם האם', 'טלפון', 'גיל', 'תאריך לידה', 'חוגים', 'חוגים שהוסר/ה מהם', 'מזהה'], ...studentRows],
    },
    {
      title: 'שיבוצים',
      rows: [['חוג', 'תלמיד/ה', 'טלפון', 'קבוצה', 'מצב', 'נוסף/ה', 'הוסר/ה', 'הערה'], ...enrollmentRows],
    },
    {
      title: 'מפגשים',
      rows: [['תאריך', 'יום', 'חוג', 'הגיעו', 'לא הגיעו', 'נוכחות', 'הערה למפגש'], ...sessionRows],
    },
    { title: 'נוכחות', rows: [['תאריך', 'יום', 'חוג', 'תלמיד/ה', 'נוכחות', 'הערה'], ...attendanceRows] },
    {
      title: 'מדריכים',
      rows: [['שם', 'טלפון', 'מייל', 'חוגים', 'תלמידים פעילים', 'גישה לאפליקציה'], ...instructorRows],
    },
  ];
}
