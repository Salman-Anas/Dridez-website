// ─── Dridez Admin Portal Auth ────────────────────────────────────────────────
// The portal used to check a username and a password hash in the browser and
// then talk to Firebase anonymously. The security rules refuse that outright:
// nothing in Firestore or the Realtime Database is readable or writable unless
// the caller is signed in to Firebase Auth, and only a user whose ID token
// carries the custom claim `admin: true` may read and write everything the
// portal touches (schema.md section 7).
//
// So authentication is Firebase Auth, and authorisation is that claim — or,
// for employees, their `employees/{uid}` record, which lists the areas of the
// portal they may work in (utils/employeeSchema.ts). There is no local session
// to forge: signing in with an account that is neither gets you signed
// straight back out, because every request it made would be refused by the
// rules anyway.

import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import { auth } from '../firebase';
import {
  ALL_AREAS, getEmployee, hasAccess, watchEmployee, type Area, type Employee,
} from './employeeSchema';

/** The claim the `setAdmin.js` script in the app repo grants. */
const ADMIN_CLAIM = 'admin';

export type AdminAuthStatus =
  /** Firebase has not yet restored (or rejected) a persisted session. */
  | 'loading'
  /** Nobody is signed in. */
  | 'signed-out'
  /** A real account is signed in, but it is neither an admin nor an active employee. */
  | 'not-admin'
  /** Signed in with the admin claim: everything. */
  | 'admin'
  /** Signed in as an active employee: the areas in their record. */
  | 'employee';

export interface AdminAuthState {
  status: AdminAuthStatus;
  user: User | null;
  /** Who to record as `verifiedBy` / `reviewedBy` / `by` on portal writes. */
  adminEmail: string | null;
  /** The areas this person may open: all of them for an admin, none when refused. */
  areas: Area[];
  /** The employee record, for an employee — or one who has been switched off. */
  employee: Employee | null;
}

export const INITIAL_AUTH_STATE: AdminAuthState = {
  status: 'loading',
  user: null,
  adminEmail: null,
  areas: [],
  employee: null,
};

const signedOut: AdminAuthState = { ...INITIAL_AUTH_STATE, status: 'signed-out' };

const refused = (user: User, employee: Employee | null = null): AdminAuthState =>
  ({ status: 'not-admin', user, adminEmail: null, areas: [], employee });

/** Error codes the login form turns into something a person can act on. */
export class AdminAuthError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'AdminAuthError';
    this.code = code;
  }
}

/**
 * Does this signed-in user carry the admin claim?
 *
 * `forceRefresh` re-fetches the ID token rather than using the cached one. A
 * claim granted after the session started otherwise takes up to an hour to
 * appear, which looks exactly like a broken login to whoever was just made an
 * admin — so the sign-in path always forces a refresh.
 */
export async function hasAdminClaim(user: User, forceRefresh = false): Promise<boolean> {
  const { claims } = await user.getIdTokenResult(forceRefresh);
  return claims[ADMIN_CLAIM] === true;
}

const SIGN_IN_ERRORS: Record<string, string> = {
  'auth/invalid-email': 'That does not look like an email address.',
  'auth/user-disabled': 'This account has been disabled.',
  'auth/user-not-found': 'Incorrect email or password.',
  'auth/wrong-password': 'Incorrect email or password.',
  'auth/invalid-credential': 'Incorrect email or password.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
  'auth/network-request-failed': 'Could not reach Firebase. Check your connection.',
  'auth/operation-not-allowed': 'Email/password sign-in is disabled for this Firebase project.',
};

/**
 * Sign in and confirm the admin claim or an active employee record. Any other
 * account is signed out again before this returns, so no part of the portal
 * ever runs against a session whose every request the rules would refuse.
 */
export async function loginAdmin(email: string, password: string): Promise<User> {
  let user: User;
  try {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    user = credential.user;
  } catch (e) {
    const code = (e as { code?: string })?.code ?? 'auth/unknown';
    throw new AdminAuthError(SIGN_IN_ERRORS[code] ?? 'Sign-in failed. Please try again.', code);
  }

  if (await hasAdminClaim(user, true)) return user;

  let employee: Employee | null = null;
  try {
    employee = await getEmployee(user.uid);
  } catch (e) {
    console.error('[auth] employee record unreadable', e);
  }
  if (hasAccess(employee)) return user;

  await signOut(auth);
  if (employee && !employee.active) {
    throw new AdminAuthError(
      'Your access to the portal has been switched off. Ask an admin to turn it back on.',
      'portal/employee-inactive',
    );
  }
  throw new AdminAuthError(
    'That account has no access to the portal. Admins can add staff on the Employees page.',
    'portal/not-an-admin',
  );
}

/** Ends the Firebase session on this device. */
export async function logoutAdmin(): Promise<void> {
  await signOut(auth);
}

/**
 * Subscribe to the signed-in admin or employee. Fires once with the restored
 * session (or `signed-out`) as soon as Firebase has decided, and again on
 * every change — for an employee, also whenever an admin changes their areas
 * or switches them off. Returns the unsubscribe function.
 */
export function watchAdminAuth(onChange: (state: AdminAuthState) => void): () => void {
  let stopEmployee: (() => void) | null = null;
  // Bumped on every sign-in or sign-out, so a check still running for the
  // previous account can't report over the current one.
  let generation = 0;

  const stopAuth = onAuthStateChanged(auth, user => {
    const mine = ++generation;
    stopEmployee?.();
    stopEmployee = null;

    if (!user) {
      onChange(signedOut);
      return;
    }
    // Deciding takes a token read and maybe a Firestore read. Until then the
    // route guard waits rather than bouncing a fresh sign-in back to /login.
    onChange(INITIAL_AUTH_STATE);

    hasAdminClaim(user)
      .then(isAdmin => {
        if (mine !== generation) return;
        if (isAdmin) {
          onChange({ status: 'admin', user, adminEmail: user.email, areas: ALL_AREAS, employee: null });
          return;
        }
        stopEmployee = watchEmployee(
          user.uid,
          employee => {
            if (mine !== generation) return;
            onChange(employee && hasAccess(employee)
              ? { status: 'employee', user, adminEmail: user.email, areas: employee.areas, employee }
              : refused(user, employee));
          },
          e => {
            console.error('[auth] employee record unreadable', e);
            if (mine === generation) onChange(refused(user));
          },
        );
      })
      .catch(() => {
        // The token could not be read — treat it as unauthorised rather than
        // letting the portal run against a session the rules will refuse.
        if (mine === generation) onChange(refused(user));
      });
  });

  return () => {
    stopEmployee?.();
    stopAuth();
  };
}
