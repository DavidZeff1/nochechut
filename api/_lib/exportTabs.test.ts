import { describe, expect, it } from 'vitest';
import { buildTabs, dmy, TAB_TITLES, type ExportData } from './exportTabs';

const data: ExportData = {
  courses: {
    c1: { name: 'פסנתר', day: 1, time: '17:00', instructors: ['שרה'], archived: false },
    c2: { name: 'גלישה', day: 5, time: '12:00', instructors: ['ירון'], archived: false },
    c3: { name: 'ישן', day: 0, time: '', instructors: ['ותיק'], archived: true },
  },
  students: {
    s1: { name: 'אביגיל', mother: 'רחל', phone: '0501234567', age: '8' },
    s2: { name: 'בני', phone: '' },
  },
  enrollments: {
    c1_s1: { courseId: 'c1', studentId: 's1', active: true, addedAt: '2026-10-01', group: 'א' },
    c1_s2: { courseId: 'c1', studentId: 's2', active: false, addedAt: '2026-10-01', removedAt: '2026-11-20' },
    c2_s2: { courseId: 'c2', studentId: 's2', active: true },
  },
  sessions: {
    c1_20261116: { courseId: 'c1', date: '2026-11-16', records: { s1: { s: 'v', n: '' }, s2: { s: 'x', n: 'חולה' } } },
    c1_20261123: { courseId: 'c1', date: '2026-11-23', note: 'שרה חולה', records: {} },
    c1_20261130: { courseId: 'c1', date: '2026-11-30', records: { s1: { s: 'v', n: '' } } },
    c2_20261201: { courseId: 'c2', date: '2026-12-01', records: {} }, // opened and left empty
  },
  instructors: { sara: { name: 'שרה', phone: '0537220513', email: 'sara@example.com' } },
  users: { u1: { role: 'instructor', email: 'sara@example.com', instructorName: 'שרה' } },
  invites: { 'yaron@example.com': { role: 'instructor', instructorName: 'ירון' } },
};

const tab = (title: string) => buildTabs(data).find((t) => t.title === title)!.rows;

describe('buildTabs', () => {
  it('makes every tab, each with a header row', () => {
    const tabs = buildTabs(data);
    expect(tabs.map((t) => t.title)).toEqual([...TAB_TITLES]);
    for (const t of tabs) expect(t.rows[0].length).toBeGreaterThan(3);
  });

  it('courses: in week order, with counts like the app', () => {
    const rows = tab('חוגים');
    expect(rows.slice(1).map((r) => r[0])).toEqual(['ישן', 'פסנתר', 'גלישה']);
    // 1 active student, 2 sessions held (16/11, 30/11), 2 arrived / 1 absent = 67%
    expect(rows[2]).toEqual(['פסנתר', 'שני', '17:00', 'שרה', 1, 2, '67%', '30/11/2026', 'פעיל', 'c1']);
    expect(rows[1][8]).toBe('בארכיון');
  });

  it('students: phone formatted, active and removed courses apart', () => {
    const rows = tab('תלמידים');
    expect(rows[1]).toEqual(['אביגיל', 'רחל', '050-123-4567', '8', '', 'פסנתר', '', 's1']);
    expect(rows[2].slice(5, 7)).toEqual(['גלישה', 'פסנתר']);
  });

  it('enrollments: removed ones marked, with dates', () => {
    const rows = tab('שיבוצים');
    expect(rows[2]).toEqual(['פסנתר', 'בני', '', '', 'הוסר', '01/10/2026', '20/11/2026', '']);
  });

  it('sessions: newest first, empty ones left out, session notes kept', () => {
    const rows = tab('מפגשים');
    expect(rows.slice(1).map((r) => r[0])).toEqual(['30/11/2026', '23/11/2026', '16/11/2026']);
    expect(rows[2]).toEqual(['23/11/2026', 'שני', 'פסנתר', 0, 0, '', 'שרה חולה']);
    expect(rows[3]).toEqual(['16/11/2026', 'שני', 'פסנתר', 1, 1, '50%', '']);
  });

  it('attendance: one row per mark or note', () => {
    const rows = tab('נוכחות');
    expect(rows.length).toBe(4);
    expect(rows).toContainEqual(['16/11/2026', 'שני', 'פסנתר', 'בני', 'לא הגיע/ה', 'חולה']);
  });

  it('instructors: only from active courses and profiles, with app access', () => {
    const rows = tab('מדריכים');
    expect(rows.slice(1).map((r) => r[0])).toEqual(['ירון', 'שרה']);
    expect(rows[2]).toEqual(['שרה', '053-722-0513', 'sara@example.com', 'פסנתר', 1, 'פעיל/ה']);
    expect(rows[1][5]).toBe('הוזמן/ה, עוד לא נכנס/ה');
  });

  it('dmy', () => {
    expect(dmy('2026-01-05')).toBe('05/01/2026');
    expect(dmy(undefined)).toBe('');
  });
});
