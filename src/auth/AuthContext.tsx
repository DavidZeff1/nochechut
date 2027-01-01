import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AuthUser, Backend } from '../data/backend';
import type { Invite, UserProfile } from '../lib/types';
import { codeOf } from './signInError';

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'noAccess'; user: AuthUser }
  /** The check itself failed (no connection, for example), so we don't know whether they have access. */
  | { status: 'failed'; user: AuthUser; code: string; retry: () => void }
  | { status: 'ready'; user: AuthUser; profile: UserProfile };

const Ctx = createContext<AuthState>({ status: 'loading' });

export function AuthProvider({ backend, children }: { backend: Backend; children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let unsubProfile: (() => void) | undefined;
    const unsubAuth = backend.onAuth((user) => {
      unsubProfile?.();
      if (!user) {
        setState({ status: 'signedOut' });
        return;
      }
      setState({ status: 'loading' });
      const failed = (e: unknown) => {
        console.error(e);
        setState({ status: 'failed', user, code: codeOf(e), retry: () => setAttempt((n) => n + 1) });
      };
      let claimed = false;
      // True while the first-sign-in profile is being written. The snapshot listener sees that
      // write locally before the server has it, and the security rules check the server copy,
      // so the data must not start loading until the write is confirmed.
      let creating = false;
      unsubProfile = backend.watchDoc<UserProfile>(
        `users/${user.uid}`,
        async (profile) => {
          if (profile) {
            if (!creating) setState({ status: 'ready', user, profile });
            return;
          }
          // First sign-in: turn an invite for this email into a profile.
          if (claimed) return;
          claimed = true;
          try {
            // "No profile" may only mean this device hasn't reached the server yet. Ask it, so that
            // an existing account is never taken for a new one.
            const existing = await backend.getDoc<UserProfile>(`users/${user.uid}`);
            if (existing) {
              setState({ status: 'ready', user, profile: existing });
              return;
            }
            const invite = await backend.getDoc<Invite>(`invites/${user.email}`);
            if (!invite) {
              setState({ status: 'noAccess', user });
              return;
            }
            const created: UserProfile = {
              role: invite.role,
              email: user.email,
              name: user.displayName || '',
              instructorName: invite.instructorName || '',
            };
            creating = true;
            await backend.setDoc(`users/${user.uid}`, { ...created });
            creating = false;
            setState({ status: 'ready', user, profile: created });
          } catch (e) {
            creating = false;
            failed(e);
          }
        },
        failed,
      );
    });
    return () => {
      unsubAuth();
      unsubProfile?.();
    };
  }, [backend, attempt]);

  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

export function useProfile(): UserProfile {
  const a = useAuth();
  if (a.status !== 'ready') throw new Error('useProfile before sign-in');
  return a.profile;
}
