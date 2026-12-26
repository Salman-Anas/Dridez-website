// ─── Editing a user's details (dridez/schema.md §3.1) ────────────────────────
//
// What an admin may correct on `users/{uid}`: the name on the ID card, the
// phone, the CNIC, the address, the gender and the city. An account has one
// name since 2026-11-26: the name on its ID card, written to `name`,
// `verifiedName`, `firstName` and `lastName` together (dridez/constants/nameOnId.ts). Validated with the
// app's own sign-up rules (dridez/screens/RegisterScreen.tsx). The email isn't
// written here: it is the Firebase Auth sign-in address, so the portal changes
// it through a Cloud Function (utils/userEmail.ts). Saving never touches the
// verification status.
//
// A driver's application (`driverProfileRequests/{uid}`) keeps copies of the
// name, phone and CNIC (`fullName`, `phoneNumber`, `cnicNum`); when one exists
// it is updated in the same write, as the driver editor does.
//
// The Admin-App has its own copy (src/lib/userDetailsSchema.ts), which can't
// edit the email, gender or city yet.

import { collection, doc, getDoc, getDocs, limit, query, where, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { cityFields, isGender, type CityFields, type Gender } from './cityGender';

export interface UserDetails {
  /** The name on the ID card — the account's only name. */
  verifiedName: string;
  phone: string;
  cnic: string;
  address: string;
  /** Empty on accounts from before the app asked. */
  gender: Gender | '';
  /** A district's or tehsil's id (cityGender.ts); empty when there is none. */
  cityId: string;
}

/** The fields a save wrote, for the page's own copy. */
export interface SavedDetails extends Partial<CityFields> {
  name?: string;
  firstName?: string;
  lastName?: string;
  verifiedName?: string;
  phone?: string;
  cnic?: string;
  address?: string;
  gender?: Gender;
}

/** The parts of a `users` document the form reads. */
export interface UserDetailsSource {
  name?: string;
  firstName?: string;
  lastName?: string;
  verifiedName?: string;
  phone?: string;
  cnic?: string;
  address?: string;
  gender?: string;
  cityId?: string;
}

export const PHONE_RULE = /^03\d{9}$/;
export const CNIC_RULE = /^\d{13}$/;
const MIN_ADDRESS_LENGTH = 10;

/** Phone numbers and CNICs are typed with spaces and dashes; stored bare. */
export const bareDigits = (v: string): string => v.replace(/[\s-]/g, '');

/** The name fields of `users/{uid}`, all from the name on the ID card. */
export const nameFields = (idName: string) => {
  const clean = idName.trim().replace(/\s+/g, ' ');
  const [first = '', ...rest] = clean.split(' ');
  return { name: clean, verifiedName: clean, firstName: first, lastName: rest.join(' ') };
};

/** The form's starting values. Older accounts may only have `name`. */
export const detailsOf = (u: UserDetailsSource): UserDetails => {
  return {
    verifiedName: (u.verifiedName || u.name || '').trim().replace(/\s+/g, ' '),
    phone: u.phone || '',
    cnic: u.cnic || '',
    address: u.address || '',
    gender: isGender(u.gender) ? u.gender : '',
    // An id that isn't on the list can't be shown; left alone, it stays as it is.
    cityId: u.cityId && cityFields(u.cityId) ? u.cityId : '',
  };
};

/** Trimmed, with spaces and dashes taken out of the phone and CNIC. */
export const tidy = (f: UserDetails): UserDetails => ({
  verifiedName: f.verifiedName.trim().replace(/\s+/g, ' '),
  phone: bareDigits(f.phone),
  cnic: bareDigits(f.cnic),
  address: f.address.trim(),
  gender: f.gender,
  cityId: f.cityId,
});

/** What's wrong with the form. `had` is null for a new account, which needs everything. */
export const problemWith = (f: UserDetails, had: UserDetails | null): string | null => {
  if (f.verifiedName.length < 3) return 'Enter the name as printed on the CNIC.';
  // Only a new number has to be in the app's format; a few older accounts keep
  // an international one, and that mustn't block fixing anything else.
  if ((!had || f.phone !== bareDigits(had.phone)) && !PHONE_RULE.test(f.phone)) return 'The phone number must start with 03 and be 11 digits.';
  // Older accounts may never have given a CNIC or address; don't force one on them.
  if ((!had || f.cnic || had.cnic) && !CNIC_RULE.test(f.cnic)) return 'The CNIC must be 13 digits.';
  if ((!had || f.address || had.address) && f.address.length < MIN_ADDRESS_LENGTH) {
    return 'Enter the full address: house, street, area and city.';
  }
  return null;
};

/** Phone, CNIC and email are unique per account, as `checkAccountUnique` checks. */
export const takenBy = async (uid: string, field: 'phone' | 'cnic' | 'email', value: string): Promise<boolean> => {
  const snap = await getDocs(query(collection(db, 'users'), where(field, '==', value), limit(2)));
  return snap.docs.some(d => d.id !== uid);
};

/**
 * Checks the form and writes only what changed (a new name goes to `name`,
 * `verifiedName`, `firstName` and `lastName` together, a new city to its four
 * fields). `publicProfiles` picks up the new name and phone by itself. Throws
 * an Error whose message can be shown as is. Returns the fields written,
 * empty when nothing changed.
 */
export const saveUserDetails = async (
  uid: string,
  current: UserDetailsSource,
  form: UserDetails,
): Promise<SavedDetails> => {
  const had = detailsOf(current);
  const next = tidy(form);
  const problem = problemWith(next, had);
  if (problem) throw new Error(problem);

  const changes: SavedDetails = {};
  for (const key of ['phone', 'cnic', 'address'] as const) {
    if (next[key] !== had[key]) changes[key] = next[key];
  }
  if (next.verifiedName !== had.verifiedName) Object.assign(changes, nameFields(next.verifiedName));
  if (next.gender && next.gender !== had.gender) changes.gender = next.gender;
  if (next.cityId && next.cityId !== had.cityId) Object.assign(changes, cityFields(next.cityId));
  if (!Object.keys(changes).length) return changes;

  let duplicate: string | null = null;
  try {
    if (changes.phone && await takenBy(uid, 'phone', changes.phone)) {
      duplicate = 'Another account already uses this phone number.';
    } else if (changes.cnic && await takenBy(uid, 'cnic', changes.cnic)) {
      duplicate = 'Another account already uses this CNIC.';
    } else {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), { ...changes });
      const appCopies: Record<string, string> = {};
      if (changes.verifiedName !== undefined) appCopies.fullName = next.verifiedName;
      if (changes.phone !== undefined) appCopies.phoneNumber = next.phone;
      if (changes.cnic !== undefined) appCopies.cnicNum = next.cnic;
      if (Object.keys(appCopies).length) {
        const appRef = doc(db, 'driverProfileRequests', uid);
        if ((await getDoc(appRef)).exists()) batch.update(appRef, appCopies);
      }
      await batch.commit();
    }
  } catch (e) {
    console.error(e);
    throw new Error('Could not save the details. Check the connection and try again.');
  }
  if (duplicate) throw new Error(duplicate);
  return changes;
};
