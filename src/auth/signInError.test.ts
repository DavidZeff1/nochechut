import { describe, expect, it } from 'vitest';
import { completeLinkErrorText, emailLinkErrorText, googleErrorText, isInAppBrowser } from './signInError';

const CHROME = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
const WEBVIEW = 'Mozilla/5.0 (Linux; Android 14; Pixel 7; wv) AppleWebKit/537.36 Version/4.0 Chrome/130.0 Mobile';
const text = (code: string, ua = CHROME) => googleErrorText({ code: `auth/${code}` }, ua, 'app.example');

describe('sign-in errors', () => {
  it('tells the causes apart and always shows the code', () => {
    expect(text('popup-blocked')).toMatch(/חסם.*קוד: popup-blocked/);
    expect(text('popup-closed-by-user')).toMatch(/נסגר לפני/);
    expect(text('unauthorized-domain')).toContain('app.example');
    expect(text('internal-error')).toMatch(/חוסם פרסומות.*קוד: internal-error/);
    expect(text('something-new')).toMatch(/לא הושלמה.*קוד: something-new/);
    expect(googleErrorText(new Error('x'), CHROME, '')).not.toContain('קוד');
  });
  it('sends people in an in-app browser to a real one, but a network failure stays a network failure', () => {
    expect(isInAppBrowser(CHROME)).toBe(false);
    expect(text('popup-closed-by-user', WEBVIEW)).toMatch(/Chrome או ב-Safari/);
    expect(text('network-request-failed', WEBVIEW)).toMatch(/אין חיבור/);
  });
  it('does not call a link expired when only the typed address was wrong', () => {
    expect(completeLinkErrorText({ code: 'auth/invalid-email' })).toMatch(/לא תואמת/);
    expect(completeLinkErrorText({ code: 'auth/invalid-action-code' })).toMatch(/פג תוקף/);
  });
  it('explains the email quota', () => {
    expect(emailLinkErrorText({ code: 'auth/quota-exceeded' })).toMatch(/יותר מדי קישורים/);
  });
});
