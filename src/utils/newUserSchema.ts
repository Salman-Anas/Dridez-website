// ─── Adding a user from the portal ───────────────────────────────────────────
//
// Makes the same account the app's sign-up does (dridez/screens/
// RegisterScreen.tsx): a Firebase Auth login plus `users/{uid}` with the same
// fields and the same rules for them, so the person just signs in and is not
// asked for anything again. `createdBy` marks it as made here. The device
// fields stay empty until they do.
//
// Admins only: the security rules let nobody else write someone's
// `users/{uid}` for the first time. No Cloud Function is involved. As for
// employees (employeeSchema.ts), the login is made in a second Firebase app
// so the admin's own session is left alone.

import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator, createUserWithEmailAndPassword, deleteUser, inMemoryPersistence,
  initializeAuth, signOut, updateProfile, type UserCredential,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { CODE_RULE, normalizeCode, PROMO_RULE } from './agentSchema';
import { cityFields, isGender, type Gender } from './cityGender';
import { nameFields, problemWith, takenBy, tidy } from './userDetailsSchema';
import { isEmail, tidyEmail } from './userEmail';

export interface NewUserInput {
  verifiedName: string;
  phone: string;
  cnic: string;
  address: string;
  gender: Gender | '';
  cityId: string;
  email: string;
  password: string;
  /** An agent's code, optional, as at sign-up. */
  referralCode: string;
  /** Skip the review queue: the admin has seen the ID card. */
  verified: boolean;
}

/** The app's own minimum. */
export const MIN_USER_PASSWORD = 6;

const CREATE_ERRORS: Record<string, string> = {
  'auth/email-already-in-use': 'That email already has a Dridez login. Use another email.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/weak-password': 'Firebase refused that password as too weak. Use a longer one.',
  'auth/password-does-not-meet-requirements': 'Firebase refused that password as too weak. Use a longer one.',
  'auth/operation-not-allowed': 'Email/password sign-in is disabled for this Firebase project.',
  'auth/network-request-failed': 'Could not reach Firebase. Check your connection.',
  'auth/too-many-requests': 'Firebase is refusing new accounts for a while. Try again in a few minutes.',
};

/** The agent a typed code belongs to, as the checkReferralCode function finds it. */
const agentOf = async (code: string): Promise<string> => {
  if (PROMO_RULE.test(code)) {
    throw new Error('DRZ promo codes only work on a driver application. Enter an agent\'s code, or leave it empty.');
  }
  const entry = CODE_RULE.test(code) ? await getDoc(doc(db, 'agentCodes', code)) : null;
  const agentId = entry?.get('agentId');
  if (entry?.get('active') !== true || typeof agentId !== 'string' || !agentId) {
    throw new Error(`No active agent has the code ${code}. Check it, or leave it empty.`);
  }
  return agentId;
};

/**
 * Creates the login and the account. If the account can't be saved, the login
 * is removed again so the email can be reused. Throws an Error whose message
 * can be shown as is. Returns the new `users` document, with local times.
 */
export const createUser = async (input: NewUserInput, by: string) => {
  const details = tidy(input);
  const email = tidyEmail(input.email);
  const problem = problemWith(details, null);
  if (problem) throw new Error(problem);
  const { gender } = details;
  const city = cityFields(details.cityId);
  if (!isGender(gender)) throw new Error('Choose their gender.');
  if (!city) throw new Error('Choose their city.');
  if (!isEmail(email)) throw new Error('Enter a valid email address.');
  if (input.password.length < MIN_USER_PASSWORD) {
    throw new Error(`Use a password of at least ${MIN_USER_PASSWORD} characters.`);
  }

  // Nothing is made until we know the details are unused.
  const code = normalizeCode(input.referralCode);
  let taken: string | null;
  let agentId = '';
  try {
    const [phone, cnic, mail] = await Promise.all([
      takenBy('', 'phone', details.phone), takenBy('', 'cnic', details.cnic), takenBy('', 'email', email),
    ]);
    taken = phone ? 'phone number' : cnic ? 'CNIC' : mail ? 'email' : null;
  } catch (e) {
    console.error('[users] duplicate check failed', e);
    throw new Error('Could not check these details against other accounts. Try again.', { cause: e });
  }
  if (taken) throw new Error(`Another account already uses this ${taken}.`);
  if (code) agentId = await agentOf(code);

  const signup = initializeApp(auth.app.options, `user-signup-${Date.now()}`);
  try {
    const signupAuth = initializeAuth(signup, { persistence: inMemoryPersistence });
    if (auth.emulatorConfig) {
      const { protocol, host, port } = auth.emulatorConfig;
      connectAuthEmulator(signupAuth, `${protocol}://${host}${port ? `:${port}` : ''}`, { disableWarnings: true });
    }

    let created: UserCredential;
    try {
      created = await createUserWithEmailAndPassword(signupAuth, email, input.password);
    } catch (e) {
      const errorCode = (e as { code?: string })?.code ?? '';
      throw new Error(CREATE_ERRORS[errorCode] ?? 'The login could not be created. Please try again.', { cause: e });
    }

    const { uid } = created.user;
    const names = nameFields(details.verifiedName);
    // `at` stands for "now": the server's clock in the write, ours in the list.
    const account = <T,>(at: T) => ({
      uid,
      ...names,
      phone: details.phone,
      cnic: details.cnic,
      address: details.address,
      gender,
      ...city,
      email,
      emailVerified: false,
      accountType: 'user',
      profileCompleted: true,
      profileCompletedAt: at,
      createdAt: at,
      createdBy: by,
      verificationSubmitted: true,
      verificationSubmittedAt: at,
      verificationStatus: input.verified ? 'verified' : 'unverified',
      ...(input.verified ? { isVerified: true, verifiedBy: by, verificationUpdatedAt: at } : {}),
      ...(agentId ? { referralCode: code, agentId, referredAt: at } : {}),
    });
    try {
      await setDoc(doc(db, 'users', uid), account(serverTimestamp()));
    } catch (e) {
      console.error('[users] account write failed', e);
      const removed = await deleteUser(created.user).then(() => true, err => {
        console.error('[users] rollback failed', err);
        return false;
      });
      throw new Error(removed
        ? 'The account could not be saved, so nothing was created. Please try again.'
        : 'The login was made but the account could not be saved. They can sign in and fill in their details in the app.',
      { cause: e });
    }
    // Only the name Firebase's own emails greet them by.
    await updateProfile(created.user, { displayName: names.name }).catch(() => {});
    await signOut(signupAuth).catch(() => {});
    return account(Date.now());
  } finally {
    await deleteApp(signup);
  }
};
