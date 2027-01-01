import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AuthUser, Backend, DemoView } from '../data/backend';
import type { Invite } from '../lib/types';
import { RequestAccessForm } from './AccessRequest';
import { completeLinkErrorText, emailLinkErrorText, googleErrorText } from './signInError';

/** Demo build only: switch views from the screens that have no header. */
export function DemoSwitch({ backend, value }: { backend: Backend; value: DemoView }) {
  if (!backend.setDemoRole) return null;
  return (
    <div className="demo-bar signin-demo">
      <span>מצב הדגמה</span>
      <select
        className="demo-role"
        aria-label="תצוגת הדגמה"
        value={value}
        onChange={(e) => backend.setDemoRole?.(e.target.value as DemoView)}
      >
        <option value="admin">תצוגת מנהל/ת</option>
        <option value="instructor">תצוגת מדריך/ה</option>
        <option value="signedOut">מסך כניסה</option>
        <option value="noAccess">חשבון בלי הרשאה</option>
      </select>
    </div>
  );
}

/** How long to hold the Google button while its helper loads; after that, let people try anyway. */
const PREPARE_MAX_MS = 8000;

export function SignIn({ backend }: { backend: Backend }) {
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(!!backend.prepareGoogleSignIn);

  useEffect(() => {
    backend.completeSignInLink().catch((e) => {
      console.error(e);
      setMsg(completeLinkErrorText(e));
    });
  }, [backend]);

  useEffect(() => {
    if (!backend.prepareGoogleSignIn) return;
    const ready = () => setPreparing(false);
    const timer = setTimeout(ready, PREPARE_MAX_MS);
    // If it fails, pressing the button loads it again and reports the error.
    backend.prepareGoogleSignIn().then(ready, ready);
    return () => clearTimeout(timer);
  }, [backend]);

  return (
    <div className="signin">
      <div className="panel signin-card">
        <img src="/logo.webp" alt="לוגו גרעין אומץ" className="signin-logo" />
        <h1>נוכחות חוגים</h1>
        <p className="muted">כניסה למדריכים ולצוות גרעין אומץ עכו</p>
        <button
          className="pri wide"
          disabled={busy || preparing}
          onClick={async () => {
            setBusy(true);
            setMsg('');
            try {
              await backend.signInWithGoogle();
            } catch (e) {
              console.error(e);
              setMsg(googleErrorText(e, navigator.userAgent, window.location.host));
            } finally {
              setBusy(false);
            }
          }}
        >
          {preparing ? 'טוען…' : 'כניסה עם Google'}
        </button>
        <div className="or">או קישור כניסה למייל</div>
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!email.includes('@')) return setMsg('הקלידו כתובת מייל תקינה');
            setBusy(true);
            try {
              await backend.sendSignInLink(email.trim().toLowerCase());
              setMsg(`שלחנו קישור כניסה אל ${email}. פתחו אותו מהטלפון הזה.`);
            } catch (e) {
              console.error(e);
              setMsg(emailLinkErrorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <input
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="name@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-label="כתובת מייל"
            dir="ltr"
          />
          <button className="ghost" disabled={busy}>
            שליחת קישור
          </button>
        </form>
        {msg && (
          <p className="small" role="status">
            {msg}
          </p>
        )}
        <Link className="small" to="/guide">
          איך משתמשים באפליקציה? למדריך המלא
        </Link>
      </div>
      <DemoSwitch backend={backend} value="signedOut" />
    </div>
  );
}

/** Signed in, but the check of what this account may do did not go through (usually the connection). */
export function AccessCheckFailed({
  backend,
  user,
  code,
  retry,
}: {
  backend: Backend;
  user: AuthUser;
  code: string;
  retry: () => void;
}) {
  useEffect(() => {
    addEventListener('online', retry);
    return () => removeEventListener('online', retry);
  }, [retry]);
  return (
    <div className="signin">
      <div className="panel signin-card">
        <img src="/logo.webp" alt="" className="signin-logo" />
        <h1>הכניסה לא הושלמה</h1>
        <p>
          נכנסתם בתור <b dir="ltr">{user.email}</b>, אבל לא הצלחנו לבדוק את ההרשאה שלכם. בדקו את החיבור לאינטרנט ונסו
          שוב.
        </p>
        {code && <p className="small">קוד: {code}</p>}
        <button className="pri wide" onClick={retry}>
          ניסיון נוסף
        </button>
        <button className="ghost" onClick={() => backend.signOut()}>
          יציאה והחלפת חשבון
        </button>
      </div>
    </div>
  );
}

export function NoAccess({ backend, user }: { backend: Backend; user: AuthUser }) {
  // Once an admin approves, an invite appears for this email; reload so the first-sign-in
  // step turns it into a profile. Only when it appears while waiting here: if one was already
  // there, claiming it failed for another reason and reloading would loop.
  useEffect(() => {
    let first = true;
    return backend.watchDoc<Invite>(
      `invites/${user.email.trim().toLowerCase()}`,
      (inv) => {
        if (inv && !first) window.location.reload();
        first = false;
      },
      () => {},
    );
  }, [backend, user.email]);
  return (
    <div className="signin">
      <div className="panel signin-card">
        <img src="/logo.webp" alt="" className="signin-logo" />
        <h1>אין עדיין הרשאה</h1>
        <p>
          החשבון <b dir="ltr">{user.email}</b> עוד לא הוזמן לאפליקציה. אפשר לבקש גישה כאן, והבקשה תגיע למנהלים.
        </p>
        <RequestAccessForm backend={backend} user={user} />
        <button className="ghost" onClick={() => backend.signOut()}>
          יציאה והחלפת חשבון
        </button>
        <Link className="small" to="/guide">
          איך משתמשים באפליקציה? למדריך המלא
        </Link>
      </div>
      <DemoSwitch backend={backend} value="noAccess" />
    </div>
  );
}
