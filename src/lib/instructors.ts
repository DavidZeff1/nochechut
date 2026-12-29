import type { DataState, InstructorProfile, UserProfile } from './types';

/** Document id for an instructor's profile: the name, made safe for a Firestore id. */
export const instructorId = (name: string) => encodeURIComponent(name.trim());

export const profileFor = (S: Pick<DataState, 'instructors'>, name: string): InstructorProfile | undefined =>
  S.instructors?.[instructorId(name)];

/**
 * The names an account goes by on courses: the name it was invited with, and any instructor
 * profile with the same email. Only admins edit profiles, so an email there is a safe link.
 * Names that teach a course now come first (an invite may carry an old spelling).
 */
export function linkedInstructorNames(
  S: Pick<DataState, 'instructors' | 'courses'>,
  account: Pick<UserProfile, 'email' | 'instructorName'>,
): string[] {
  const email = (account.email || '').trim().toLowerCase();
  const names = new Set<string>();
  if (account.instructorName) names.add(account.instructorName);
  if (email)
    for (const p of Object.values(S.instructors || {}))
      if (p?.name && (p.email || '').trim().toLowerCase() === email) names.add(p.name);
  const teaches = (n: string) => Object.values(S.courses).some((c) => !c.archived && c.instructors?.includes(n));
  return [...names].sort((a, b) => Number(teaches(b)) - Number(teaches(a)));
}

/** One or two letters for an avatar without a photo: "שרה סולימן" → "שס". */
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('');

/** A stable colour per name, from the app's palette. */
export function avatarHue(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return ['#1847a8', '#b5391d', '#8a5718', '#2e7d5b', '#6a3fa0', '#0f6e8c'][h % 6];
}
