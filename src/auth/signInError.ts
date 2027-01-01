/** Says why a sign-in failed and what to do about it, instead of one sentence for every cause. */

export const codeOf = (e: unknown) =>
  typeof e === 'object' && e !== null && 'code' in e
    ? String((e as { code: unknown }).code).replace(/^auth\//, '')
    : '';

/** Browsers inside other apps (a link opened in WhatsApp, Facebook…). Google refuses to sign in there. */
export const isInAppBrowser = (ua: string) =>
  /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|\bLine\/|Snapchat|TikTok|; wv\)/i.test(ua);

const USE_EMAIL = 'אפשר גם להיכנס עם קישור למייל, כאן למטה.';

export function googleErrorText(e: unknown, ua: string, host: string) {
  const code = codeOf(e);
  const tail = code ? ` (קוד: ${code})` : '';
  if (code === 'network-request-failed') return `אין חיבור לאינטרנט, או שהרשת חוסמת את Google. נסו שוב.${tail}`;
  // Firebase's helper from apis.google.com did not load.
  if (code === 'internal-error')
    return `לא הצלחנו לטעון את הכניסה של Google. אם יש בדפדפן חוסם פרסומות, כבו אותו לאתר הזה ונסו שוב. ${USE_EMAIL}${tail}`;
  if (code === 'unauthorized-domain')
    return `הכתובת ${host} לא מאושרת לכניסה. פתחו את הכתובת הרגילה של האפליקציה.${tail}`;
  if (code === 'user-disabled') return `החשבון הזה חסום. פנו למנהל/ת.${tail}`;
  if (code === 'too-many-requests') return `היו יותר מדי ניסיונות. חכו כמה דקות ונסו שוב.${tail}`;
  if (isInAppBrowser(ua))
    return `האפליקציה נפתחה בתוך אפליקציה אחרת, ו-Google לא מאפשרת להיכנס משם. פתחו את הקישור ב-Chrome או ב-Safari. ${USE_EMAIL}${tail}`;
  if (code === 'popup-blocked')
    return `הדפדפן חסם את החלון של Google. אשרו חלונות קופצים לאתר הזה ונסו שוב. ${USE_EMAIL}${tail}`;
  if (code === 'popup-closed-by-user' || code === 'cancelled-popup-request' || code === 'user-cancelled')
    return `החלון של Google נסגר לפני שהכניסה הסתיימה. לחצו שוב, בחרו חשבון וחכו שהחלון ייסגר לבד. ${USE_EMAIL}${tail}`;
  return `הכניסה עם Google לא הושלמה. נסו שוב. ${USE_EMAIL}${tail}`;
}

/** For the link in the email, once it was opened. */
export function completeLinkErrorText(e: unknown) {
  const code = codeOf(e);
  const tail = code ? ` (קוד: ${code})` : '';
  if (code === 'network-request-failed') return `אין חיבור לאינטרנט. פתחו שוב את הקישור מהמייל.${tail}`;
  if (code === 'invalid-email' || code === 'missing-email')
    return `כתובת המייל לא תואמת לקישור. פתחו שוב את הקישור והקלידו את הכתובת שאליה הוא נשלח.${tail}`;
  return `הקישור פג תוקף או כבר נוצל. בקשו קישור חדש.${tail}`;
}

export function emailLinkErrorText(e: unknown) {
  const code = codeOf(e);
  const tail = code ? ` (קוד: ${code})` : '';
  if (code === 'network-request-failed') return `אין חיבור לאינטרנט. נסו שוב.${tail}`;
  if (code === 'quota-exceeded' || code === 'too-many-requests')
    return `נשלחו יותר מדי קישורים היום. נסו מאוחר יותר, או היכנסו עם Google.${tail}`;
  if (code === 'invalid-email') return `כתובת המייל לא תקינה.${tail}`;
  return `שליחת הקישור נכשלה. נסו שוב.${tail}`;
}
