// ─── Agents ──────────────────────────────────────────────────────────────────
// People who bring passengers and drivers to Dridez. An agent has one of two
// kinds of patch:
//
//   district — a whole district (the District Fares list). Every account whose
//              city is that district counts for them. No code.
//   code     — a referral code. Only accounts that typed the code, at sign-up
//              or on their first driver application, count for them.
//
// A code beats a district: someone who signed up in an agent's district with
// another agent's code counts for the code agent only, so nobody is counted
// twice.
//
// Data (contract shared with the app repo, dridez/constants/referral.ts):
//   agents/{id}        the record below — admins only
//   agentCodes/{CODE}  { agentId, active } — the app checks a code here, one
//                      at a time, before the account exists
//   users/{uid}        referralCode, agentId, referredAt — set once by the app;
//                      the rules accept only a live code with its agentId
//
// District agents are worked out here from users.cityId, so they include
// people who signed up before the agent was added, and any app version.

import {
  collection, deleteDoc, doc, getDocs, runTransaction, serverTimestamp,
} from 'firebase/firestore';
import { db } from '../firebase';
import { DISTRICT_LIST } from '../data/districts';
import { toMs } from './firebaseValues';

export type AgentKind = 'district' | 'code';

export interface Agent {
  id: string;
  name: string;
  phone: string;
  kind: AgentKind;
  /** District agents: the P-code (users.cityId) and its name. */
  districtId: string;
  district: string;
  province: string;
  /** Code agents: the referral code, upper case. */
  code: string;
  /** Switched off: a code stops working at sign-up. Their people stay theirs. */
  active: boolean;
  createdAt?: unknown;
  createdBy?: string;
  updatedAt?: unknown;
  updatedBy?: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export const toAgent = (id: string, data: Record<string, unknown>): Agent => ({
  id,
  name: str(data.name),
  phone: str(data.phone),
  kind: data.kind === 'district' ? 'district' : 'code',
  districtId: str(data.districtId),
  district: str(data.district),
  province: str(data.province),
  code: str(data.code),
  active: data.active !== false,
  createdAt: data.createdAt,
  createdBy: str(data.createdBy) || undefined,
  updatedAt: data.updatedAt,
  updatedBy: str(data.updatedBy) || undefined,
});

/** Active first, then by name. */
const byStatusThenName = (a: Agent, b: Agent) =>
  Number(b.active) - Number(a.active) || a.name.localeCompare(b.name);

export const listAgents = async (): Promise<Agent[]> => {
  const snap = await getDocs(collection(db, 'agents'));
  return snap.docs.map(d => toAgent(d.id, d.data())).sort(byStatusThenName);
};

/* ─── Codes ────────────────────────────────────────────────────────────────── */

/** Letters and digits, upper case — the same as the app and the rules. */
export const normalizeCode = (raw: string): string =>
  raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);

export const CODE_RULE = /^[A-Z0-9]{3,16}$/;

/** Up to five letters of their name and three digits: "Ali Raza" → "ALIRA482". */
export const suggestCode = (name: string): string => {
  const letters = normalizeCode(name).replace(/[0-9]/g, '').slice(0, 5) || 'DRZ';
  const digits = String(crypto.getRandomValues(new Uint16Array(1))[0] % 900 + 100);
  return letters + digits;
};

/* ─── Save / delete ────────────────────────────────────────────────────────── */

export interface AgentInput {
  name: string;
  phone: string;
  kind: AgentKind;
  districtId: string;
  code: string;
  active: boolean;
}

const PHONE_RULE = /^03\d{9}$/;

/**
 * Creates (`agent` null) or saves an agent. A district may belong to one agent
 * only, and a code to one agent only — checked against `others` for districts
 * and inside the transaction for codes. Changing or dropping a code switches
 * the old one off at once; the people who used it stay with the agent.
 */
export const saveAgent = async (
  agent: Agent | null,
  input: AgentInput,
  by: string,
  others: Agent[],
): Promise<Agent> => {
  const name = input.name.trim().replace(/\s+/g, ' ');
  const phone = input.phone.replace(/\D/g, '');
  if (!name) throw new Error('Enter the agent\'s name.');
  if (!PHONE_RULE.test(phone)) throw new Error('Enter a phone number that starts with 03 and has 11 digits.');

  let districtId = '', district = '', province = '', code = '';
  if (input.kind === 'district') {
    const d = DISTRICT_LIST.find(x => x.id === input.districtId);
    if (!d) throw new Error('Choose the district this agent covers.');
    const owner = others.find(a => a.id !== agent?.id && a.kind === 'district' && a.districtId === d.id);
    if (owner) throw new Error(`${d.name} already belongs to ${owner.name}. Change or delete that agent first.`);
    ({ id: districtId, name: district, province } = d);
  } else {
    code = normalizeCode(input.code);
    if (!CODE_RULE.test(code)) throw new Error('Use a code of 3 to 16 letters and numbers.');
  }

  const ref = agent ? doc(db, 'agents', agent.id) : doc(collection(db, 'agents'));
  const oldCode = agent?.kind === 'code' ? agent.code : '';
  const fields = { name, phone, kind: input.kind, districtId, district, province, code, active: input.active };

  try {
    await runTransaction(db, async tx => {
      if (code) {
        const taken = await tx.get(doc(db, 'agentCodes', code));
        if (taken.exists() && taken.data().agentId !== ref.id) throw new CodeTaken();
      }
      tx.set(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
        updatedBy: by,
        ...(agent ? {} : { createdAt: serverTimestamp(), createdBy: by }),
      }, { merge: true });
      if (oldCode && oldCode !== code) tx.delete(doc(db, 'agentCodes', oldCode));
      if (code) tx.set(doc(db, 'agentCodes', code), { agentId: ref.id, active: input.active });
    });
  } catch (e) {
    if (e instanceof CodeTaken) throw new Error(`The code ${code} is already used. Pick another.`, { cause: e });
    console.error('[agents] save failed', e);
    throw new Error('Could not save the agent. Check your connection and try again.', { cause: e });
  }

  return {
    ...(agent ?? { createdAt: Date.now(), createdBy: by }),
    id: ref.id, ...fields, updatedAt: Date.now(), updatedBy: by,
  };
};

class CodeTaken extends Error {}

/** Removes the agent and switches their code off. Their people's accounts are left as they are. */
export const deleteAgent = async (agent: Agent): Promise<void> => {
  try {
    await Promise.all([
      deleteDoc(doc(db, 'agents', agent.id)),
      agent.kind === 'code' && agent.code ? deleteDoc(doc(db, 'agentCodes', agent.code)) : null,
    ]);
  } catch (e) {
    console.error('[agents] delete failed', e);
    throw new Error('Could not delete the agent completely. Try again — deleting twice is harmless.', { cause: e });
  }
};

/* ─── Who belongs to whom ──────────────────────────────────────────────────── */

export type DriverState = 'approved' | 'pending' | 'rejected' | 'none';

export interface Person {
  id: string;
  name: string;
  phone: string;
  email: string;
  city: string;
  cityId: string;
  joinedAt: number;
  referralCode: string;
  agentId: string;
  /** Has applied to drive (any state but 'none'). */
  driverState: DriverState;
}

export const toPerson = (id: string, u: Record<string, unknown>): Person => {
  const status = str(u.driverApplicationStatus).toLowerCase();
  const driverState: DriverState = u.driver === true ? 'approved'
    : status === 'rejected' || status === 'declined' ? 'rejected'
    : status || u.driverProfileRef ? 'pending'
    : 'none';
  return {
    id,
    name: str(u.verifiedName) || str(u.name) || [str(u.firstName), str(u.lastName)].filter(Boolean).join(' '),
    phone: str(u.phone),
    email: str(u.email),
    city: str(u.city),
    cityId: str(u.cityId),
    joinedAt: toMs(u.createdAt),
    referralCode: str(u.referralCode),
    agentId: str(u.agentId),
    driverState,
  };
};

export const listPeople = async (): Promise<Person[]> => {
  const snap = await getDocs(collection(db, 'users'));
  return snap.docs.map(d => toPerson(d.id, d.data())).sort((a, b) => b.joinedAt - a.joinedAt);
};

/** Each agent's people, newest first. Everyone else is left out. */
export const peopleByAgent = (people: Person[], agents: Agent[]): Map<string, Person[]> => {
  const codeAgents = new Map<string, Agent>();
  const byCode = new Map<string, Agent>();
  const byDistrict = new Map<string, Agent>();
  for (const a of agents) {
    if (a.kind === 'code') {
      codeAgents.set(a.id, a);
      if (a.code) byCode.set(a.code, a);
    } else if (a.districtId) {
      byDistrict.set(a.districtId, a);
    }
  }

  const out = new Map<string, Person[]>(agents.map(a => [a.id, []]));
  for (const p of people) {
    const agent = codeAgents.get(p.agentId) ?? byCode.get(p.referralCode) ?? byDistrict.get(p.cityId);
    if (agent) out.get(agent.id)!.push(p);
  }
  return out;
};

export const isDriver = (p: Person): boolean => p.driverState !== 'none';
