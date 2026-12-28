// ─── Employees ───────────────────────────────────────────────────────────────
// Portal staff with less than an admin's reach. An employee is an ordinary
// Firebase Auth account plus `employees/{uid}`, which lists the areas of the
// portal they may work in. The security rules read that record on every
// request (`can()` in the app repo's firestore.rules and storage.rules), so the
// boundary holds even against someone calling Firestore directly; what the
// portal hides from them is only there to keep the screens tidy.
//
// The Realtime Database rules cannot read Firestore, so the same record is
// copied to RTDB `employees/{uid}` as `{ active, areas: { rides: true, … } }`.
// Every save writes both, whole, so saving again repairs a copy that failed.
//
// There is no backend: an admin creates the login from the browser, through a
// second Firebase app instance so that their own session stays signed in.
// Firebase Auth accounts cannot be deleted or have their password set from
// here. Switching someone off keeps their record, so they can be turned back
// on. Deleting removes the record, and with it all access, but their login
// stays in Firebase Auth until someone deletes it in the Firebase console.
// That is also the only way to reuse the email. A forgotten password gets a
// reset email.

import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator, createUserWithEmailAndPassword, deleteUser, inMemoryPersistence,
  initializeAuth, sendPasswordResetEmail, signOut,
} from 'firebase/auth';
import {
  collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, serverTimestamp, setDoc,
} from 'firebase/firestore';
import { ref, remove, set } from 'firebase/database';
import { auth, db, rtdb } from '../firebase';

/** The areas an admin can hand out, in the order the sidebar lists them; `page` is each one's main page. */
export const AREAS = [
  { key: 'rides', label: 'Rides', page: '/rides', hint: 'Every ride and trip, live and past: hold, resume or cancel one, read trip chat.' },
  { key: 'drivers', label: 'Drivers', page: '/drivers', hint: 'Driver applications: approve or reject, correct vehicle details, notify drivers.' },
  { key: 'users', label: 'Users', page: '/users', hint: 'Accounts: verify or reject IDs, suspend, correct details, notify passengers.' },
  { key: 'payments', label: 'Payments', page: '/payments', hint: 'Payments and Driver Accounts: fares collected, wallets and ledgers. View only.' },
  { key: 'fares', label: 'Fares', page: '/fares', hint: 'National and district prices, night and peak hours, special days, commission.' },
  { key: 'chats', label: 'Support Chats', page: '/support-chat', hint: 'Answer and start support conversations, and message people in bulk.' },
  { key: 'tickets', label: 'Support Tickets', page: '/tickets', hint: 'Reply to tickets and change their status.' },
] as const;

export type Area = typeof AREAS[number]['key'];

export const ALL_AREAS: Area[] = AREAS.map(a => a.key);

export const areaLabel = (area: Area): string => AREAS.find(a => a.key === area)?.label ?? area;

export interface Employee {
  uid: string;
  name: string;
  email: string;
  areas: Area[];
  /** Switched off: they can still sign in to Firebase, but every rule refuses them. */
  active: boolean;
  createdAt?: unknown;
  createdBy?: string;
  updatedAt?: unknown;
  updatedBy?: string;
}

/** Known areas only, in AREAS order — whatever the stored array holds. */
const cleanAreas = (v: unknown): Area[] =>
  Array.isArray(v) ? ALL_AREAS.filter(a => v.includes(a)) : [];

export const toEmployee = (uid: string, data: Record<string, unknown>): Employee => ({
  uid,
  name: typeof data.name === 'string' ? data.name : '',
  email: typeof data.email === 'string' ? data.email : '',
  areas: cleanAreas(data.areas),
  active: data.active === true,
  createdAt: data.createdAt,
  createdBy: typeof data.createdBy === 'string' ? data.createdBy : undefined,
  updatedAt: data.updatedAt,
  updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
});

/** May this record use the portal at all? */
export const hasAccess = (e: Employee | null): boolean => !!e && e.active && e.areas.length > 0;

/**
 * Follows one employee's record. `null` when there is none. Used for the
 * signed-in employee, so a change of areas, or being switched off, reaches an
 * open portal without signing out.
 */
export const watchEmployee = (
  uid: string,
  onChange: (employee: Employee | null) => void,
  onError: (e: unknown) => void,
): (() => void) =>
  onSnapshot(
    doc(db, 'employees', uid),
    snap => onChange(snap.exists() ? toEmployee(snap.id, snap.data()) : null),
    onError,
  );

export const getEmployee = async (uid: string): Promise<Employee | null> => {
  const snap = await getDoc(doc(db, 'employees', uid));
  return snap.exists() ? toEmployee(snap.id, snap.data()) : null;
};

/** Everyone, active first, then by name. */
export const listEmployees = async (): Promise<Employee[]> => {
  const snap = await getDocs(collection(db, 'employees'));
  return snap.docs
    .map(d => toEmployee(d.id, d.data()))
    .sort((a, b) => Number(b.active) - Number(a.active) || (a.name || a.email).localeCompare(b.name || b.email));
};

const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD = 8;

/** Writes the record and its RTDB copy. */
const writeEmployee = async (
  uid: string,
  fields: { name: string; email: string; areas: Area[]; active: boolean },
  by: string,
  isNew: boolean,
): Promise<void> => {
  await Promise.all([
    setDoc(doc(db, 'employees', uid), {
      ...fields,
      updatedAt: serverTimestamp(),
      updatedBy: by,
      ...(isNew ? { createdAt: serverTimestamp(), createdBy: by } : {}),
    }, { merge: true }),
    set(ref(rtdb, `employees/${uid}`), {
      active: fields.active,
      areas: Object.fromEntries(fields.areas.map(a => [a, true])),
    }),
  ]);
};

const CREATE_ERRORS: Record<string, string> = {
  'auth/email-already-in-use':
    'That email already has a Firebase account: a passenger or driver login, an employee you switched off (turn them back on from the list), or one you deleted (delete their login in the Firebase console under Authentication first). Use another email.',
  'auth/invalid-email': 'That does not look like an email address.',
  'auth/weak-password': `Use a password of at least ${MIN_PASSWORD} characters.`,
  'auth/operation-not-allowed': 'Email/password sign-in is disabled for this Firebase project.',
  'auth/network-request-failed': 'Could not reach Firebase. Check your connection.',
  'auth/too-many-requests': 'Firebase is refusing new accounts for a while. Try again in a few minutes.',
};

/**
 * Creates the employee's login and their record. If the record cannot be
 * written, the new login is deleted again so the email can be reused.
 */
export const createEmployee = async (
  input: { name: string; email: string; password: string; areas: Area[] },
  by: string,
): Promise<Employee> => {
  const name = input.name.trim().replace(/\s+/g, ' ');
  const email = input.email.trim().toLowerCase();
  if (!name) throw new Error('Enter their name.');
  if (!EMAIL_RULE.test(email)) throw new Error('Enter a valid email address.');
  if (input.password.length < MIN_PASSWORD) throw new Error(`Use a password of at least ${MIN_PASSWORD} characters.`);
  if (!input.areas.length) throw new Error('Give them at least one area.');

  // A second app with its own, in-memory Auth: signing the new account in
  // there leaves this tab's admin session alone.
  const signup = initializeApp(auth.app.options, `employee-signup-${Date.now()}`);
  try {
    const signupAuth = initializeAuth(signup, { persistence: inMemoryPersistence });
    if (auth.emulatorConfig) {
      const { protocol, host, port } = auth.emulatorConfig;
      connectAuthEmulator(signupAuth, `${protocol}://${host}${port ? `:${port}` : ''}`, { disableWarnings: true });
    }

    let created;
    try {
      created = await createUserWithEmailAndPassword(signupAuth, email, input.password);
    } catch (e) {
      const code = (e as { code?: string })?.code ?? '';
      throw new Error(CREATE_ERRORS[code] ?? 'The login could not be created. Please try again.');
    }

    // Local stand-ins for the server timestamps, so the list can show them now.
    const employee: Employee = {
      uid: created.user.uid, name, email, areas: input.areas, active: true,
      createdAt: Date.now(), createdBy: by, updatedAt: Date.now(), updatedBy: by,
    };
    try {
      await writeEmployee(employee.uid, { name, email, areas: input.areas, active: true }, by, true);
    } catch (e) {
      console.error('[employees] record write failed', e);
      await deleteUser(created.user).catch(err => console.error('[employees] rollback failed', err));
      throw new Error('The login was made but its access could not be saved, so it was removed again. Please try again.');
    }
    await signOut(signupAuth);
    return employee;
  } finally {
    await deleteApp(signup);
  }
};

/** Changes someone's name, areas or switches them on or off. */
export const saveEmployee = async (
  employee: Employee,
  changes: { name: string; areas: Area[]; active: boolean },
  by: string,
): Promise<Employee> => {
  const name = changes.name.trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('Enter their name.');
  if (changes.active && !changes.areas.length) {
    throw new Error('Give them at least one area, or switch their access off.');
  }
  try {
    await writeEmployee(employee.uid, { name, email: employee.email, areas: changes.areas, active: changes.active }, by, false);
  } catch (e) {
    console.error('[employees] save failed', e);
    throw new Error('Could not save. Save again — both copies of their access are rewritten each time.');
  }
  return { ...employee, name, areas: changes.areas, active: changes.active, updatedAt: Date.now(), updatedBy: by };
};

/**
 * Removes the employee: their record and its RTDB copy. Every rule refuses
 * them from then on, and an open portal locks at once. Their Firebase Auth
 * login can't be deleted from the browser and stays, with no access, until
 * someone deletes it in the Firebase console.
 */
export const deleteEmployee = async (employee: Employee): Promise<void> => {
  try {
    await Promise.all([
      deleteDoc(doc(db, 'employees', employee.uid)),
      remove(ref(rtdb, `employees/${employee.uid}`)),
    ]);
  } catch (e) {
    console.error('[employees] delete failed', e);
    throw new Error('Could not delete them completely. Try again — deleting twice is harmless.');
  }
};

/** Firebase's own "reset your password" email, to the employee's address. */
export const sendEmployeePasswordReset = async (email: string): Promise<void> => {
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (e) {
    console.error('[employees] reset email failed', e);
    throw new Error('The reset email could not be sent. Please try again.');
  }
};
