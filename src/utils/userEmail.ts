// ─── Changing a user's sign-in email ─────────────────────────────────────────
//
// The email on `users/{uid}` is a copy of the Firebase Auth sign-in address,
// and only the Admin SDK can change someone else's. So this is the one edit
// the portal hands to a Cloud Function: `changeUserEmail` in the app repo
// (functions/index.js, functions/lib/accountEmail.js). It changes the Auth
// login, `users.email` and the driver application's copy, and marks the new
// address unverified. Their password stays the same. Admins and employees
// with the Users area may call it.

import { FirebaseError } from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { auth } from '../firebase';

// Loose on purpose, the same check as the function: Firebase Auth does the real one.
const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The address as stored (trimmed, lower case). */
export const tidyEmail = (v: string): string => v.trim().toLowerCase();

export const isEmail = (v: string): boolean => v.length <= 254 && EMAIL_RULE.test(v);

/** The function's own refusals, worded to be shown as is. */
const READABLE = new Set([
  'functions/invalid-argument', 'functions/already-exists', 'functions/not-found',
  'functions/failed-precondition', 'functions/permission-denied', 'functions/unauthenticated',
]);

/**
 * Changes the account's sign-in email. Returns the address as stored. Throws
 * an Error whose message can be shown as is.
 */
export const changeUserEmail = async (uid: string, email: string): Promise<string> => {
  const call = httpsCallable<{ uid: string; email: string }, { email: string }>(
    getFunctions(auth.app, 'us-central1'), 'changeUserEmail',
  );
  try {
    return (await call({ uid, email: tidyEmail(email) })).data.email;
  } catch (e) {
    console.error(e);
    if (e instanceof FirebaseError && READABLE.has(e.code)) throw new Error(e.message);
    throw new Error('Could not change the email. Check the connection and try again.');
  }
};
