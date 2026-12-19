// ─── Referrals: passengers' own promo codes ──────────────────────────────────
//
// Every account can get its own promo code in the app ("DRZ-" and six digits,
// made by the myPromoCode Cloud Function). It only counts drivers: someone
// gives it on their first driver application, never at sign-up, and never
// their own (app repo constants/promo.ts).
//
//   users/{uid}.promoCode        the owner's code
//   users/{uid}.promoBy          on an account that used a code: the owner's uid
//   users/{uid}.driverPromoCode  the code it used; promoAt when
//
// The app counts the same way (myPromoCode counts users.promoBy), so the
// numbers here match what the owner sees under "Your referrals". Agents'
// codes are separate (utils/agentSchema.ts, the Agents page).

import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { toPerson, type Person } from './agentSchema';
import { toMs } from './firebaseValues';

export interface ReferralPerson extends Person {
  /** Their own code, if they have one. */
  promoCode: string;
  promoCreatedAt: number;
  /** The owner of the code they used, and when. */
  promoBy: string;
  driverPromoCode: string;
  promoAt: number;
}

export interface Referrer {
  owner: ReferralPerson;
  /** Accounts that used the code, newest first. */
  drivers: ReferralPerson[];
  approved: number;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const toReferralPerson = (id: string, u: Record<string, unknown>): ReferralPerson => ({
  ...toPerson(id, u),
  promoCode: str(u.promoCode),
  promoCreatedAt: toMs(u.promoCreatedAt),
  promoBy: str(u.promoBy),
  driverPromoCode: str(u.driverPromoCode),
  promoAt: toMs(u.promoAt),
});

/**
 * Everyone with a code of their own, with the drivers who used it. Most
 * drivers first, then the newest code.
 */
export const listReferrers = async (): Promise<Referrer[]> => {
  const snap = await getDocs(collection(db, 'users'));
  const people = snap.docs.map(d => toReferralPerson(d.id, d.data()));

  const usedBy = new Map<string, ReferralPerson[]>();
  for (const p of people) {
    if (p.promoBy) usedBy.set(p.promoBy, [...(usedBy.get(p.promoBy) ?? []), p]);
  }

  return people
    .filter(p => p.promoCode)
    .map(owner => {
      const drivers = (usedBy.get(owner.id) ?? [])
        .sort((a, b) => (b.promoAt || b.joinedAt) - (a.promoAt || a.joinedAt));
      return { owner, drivers, approved: drivers.filter(d => d.driverState === 'approved').length };
    })
    .sort((a, b) => b.drivers.length - a.drivers.length || b.owner.promoCreatedAt - a.owner.promoCreatedAt);
};
