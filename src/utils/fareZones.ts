/**
 * Fares, national and by district — the portal's half of the app's constants/fares.ts.
 * The full contract is in the app repo's schema.md (`fareZones`).
 *
 *   fareZones/national        the common fare for the whole country
 *   fareZones/{districtId}    one district's own prices — only what differs
 *                             (district ids are OCHA P-codes, "PK608" …)
 *
 * Each document: { name, province, vehicles: { bike: Rule, … },
 * cityToCity: { private: Rule, delivery: Rule, bike: Rule, bike_delivery: Rule },
 * commission, ctcCommission, updatedAt, updatedBy }. The national document
 * also holds `seatShare` { 1, 2, 3 }: what shared seats cost, as a fraction
 * of the full-car fare (since 2026-12-01; defaults below until it is set).
 *
 * A Rule is { base, thresholdKm, perKm, steps: [{ fromKm, perKm }] }: the
 * base fare up to thresholdKm, perKm after it, and each step changes the
 * per-km rate from its distance on. A district leaves out whatever should
 * follow the national price; the app then uses the national one. With no
 * national price either the type has no fare: the app's old fallback,
 * rates/rates, was deleted on 2026-11-26.
 *
 * Those are the day prices. Since 2026-11-26 a document may also hold
 * `night` and `peak` ({ vehicles, cityToCity }) and the `hours` they apply in:
 * { nightFrom: "22:00", nightTo: "06:00", peaks: [{ from, to }] }, Pakistan
 * time. Peak wins over night. In a band a type costs the district's band
 * price, else national's band price, else its ordinary (day) price; a
 * district without hours uses national's. Mirrors the app's fareBand().
 *
 * Since 2026-12-28 a document may also hold `specialDays`, a list of
 * { id, name, repeat: "weekly" | "date", weekdays, from, to, vehicles,
 * cityToCity }: every week on some weekdays (0 = Sunday), or on a date or a
 * run of dates ("2027-03-20"). A type with a special price costs that all day,
 * midnight to midnight Pakistan time, whatever the hour; the others keep their
 * usual day, night and peak prices. A date wins over a weekday, and for the
 * same kind of day a district's price wins over national's. Mirrors the app's
 * specialRule().
 *
 * Shared with the Admin-App (src/lib/fareZones.ts); keep them equal.
 */

import { DISTRICT_LIST } from '../data/districts';

export const NATIONAL_ZONE = 'national';

export interface District { id: string; name: string; province: string }

/** Every district of Pakistan, by province then name. */
export const DISTRICTS: District[] = DISTRICT_LIST
  .slice()
  .sort((a, b) => a.province.localeCompare(b.province) || a.name.localeCompare(b.name));

export const PROVINCES: string[] = Array.from(new Set(DISTRICTS.map(d => d.province)));

export interface FareStep { fromKm: number; perKm: number }
export interface FareRule { base: number; thresholdKm: number; perKm: number; steps: FareStep[] }

export interface FareWindow { from: string; to: string }
export interface FareHours { nightFrom: string; nightTo: string; peaks: FareWindow[] }

/** The time-of-day bands. "day" is the ordinary price. */
export type FareBand = 'day' | 'night' | 'peak';
export const BANDS: { key: FareBand; label: string; hint: string }[] = [
  { key: 'day', label: 'Day', hint: 'the ordinary price, whenever it is not night or peak hours' },
  { key: 'night', label: 'Night', hint: 'during the night hours' },
  { key: 'peak', label: 'Peak hours', hint: 'during any peak window — wins over night' },
];

export interface FareBandDoc {
  vehicles?: Record<string, FareRule>;
  cityToCity?: Record<string, FareRule>;
}

/** A special day as stored. Weekly days use `weekdays`, dates use `from` and `to`. */
export interface SpecialDay extends FareBandDoc {
  id: string;
  name: string;
  repeat: 'weekly' | 'date';
  /** 0 = Sunday … 6 = Saturday, as Date.getDay(). */
  weekdays: number[];
  /** First and last day, "YYYY-MM-DD"; the same for a single date. */
  from: string;
  to: string;
}
/** Which days a special day falls on, without its prices. */
export type SpecialDates = Pick<SpecialDay, 'repeat' | 'weekdays' | 'from' | 'to'>;

export interface FareZoneDoc {
  name?: string;
  province?: string;
  vehicles?: Record<string, FareRule>;
  cityToCity?: Record<string, FareRule>;
  night?: FareBandDoc;
  peak?: FareBandDoc;
  specialDays?: SpecialDay[] | null;
  hours?: FareHours | null;
  /** National only: fractions of the full-car fare for 1, 2 and 3 seats. */
  seatShare?: Record<string, number> | null;
  commission?: number | null;
  ctcCommission?: number | null;
}

export const VEHICLE_TYPES: { key: string; label: string }[] = [
  { key: 'bike', label: 'Motorcycle' },
  { key: 'bike_delivery', label: 'Motorcycle delivery' },
  { key: 'rickshaw', label: 'Rickshaw' },
  { key: 'mini_nonac', label: 'Mini · Non AC' },
  { key: 'mini_ac', label: 'Mini · AC' },
  { key: 'comfort_nonac', label: 'Comfort · Non AC' },
  { key: 'comfort_ac', label: 'Comfort · AC' },
  { key: 'car_delivery', label: 'Car delivery' },
];

/** City-to-city types with a price of their own. Sharing follows from the private (full-car) fare. */
export const CITY_TYPES: { key: string; label: string; hint: string }[] = [
  { key: 'private', label: 'Private car', hint: 'full car — shared seats are worked out from this' },
  { key: 'delivery', label: 'Delivery', hint: 'whole car' },
  // Since 2026-12-01: taken by bike drivers only.
  { key: 'bike', label: 'Bike', hint: 'one passenger, by motorbike' },
  { key: 'bike_delivery', label: 'Bike delivery', hint: 'small package, by bike' },
];

/**
 * Shared seats cost a share of the full-car fare. The admin sets the shares
 * for 1, 2 and 3 seats on the national fares (`seatShare`); four seats or
 * more is always the whole car. These are the defaults until it's set — the
 * app's SEAT_SHARE in constants/cityRides.ts; keep the two in step. Used for
 * passengers' shared requests and for seats on trips drivers post (a posted
 * trip keeps the shares in force when it was posted).
 */
export const SEAT_SHARE_DEFAULT: Record<number, number> = { 1: 0.45, 2: 0.7, 3: 0.9 };

/** The shares in force: what the national doc sets, else the defaults (as the app reads it). */
export function seatSharesOf(raw: unknown): Record<number, number> {
  const out = { ...SEAT_SHARE_DEFAULT };
  if (!raw || typeof raw !== 'object') return out;
  const o = raw as Record<string, unknown>;
  for (const n of [1, 2, 3]) {
    let v = Number(o[String(n)]);
    if (Number.isFinite(v) && v > 1 && v <= 100) v = v / 100;
    if (Number.isFinite(v) && v > 0 && v <= 1) out[n] = v;
  }
  return out;
}

/** The table shown on the page: 1–3 seats from the shares, 4 the whole car. */
export const seatShareRows = (shares: Record<number, number>): { seats: number; share: number }[] => [
  { seats: 1, share: shares[1] },
  { seats: 2, share: shares[2] },
  { seats: 3, share: shares[3] },
  { seats: 4, share: 1 },
];

const num = (v: unknown): number => {
  const n = typeof v === 'string' ? parseFloat(v) : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

/** A stored rule tidied up, or null if it doesn't price anything (the app ignores it). */
export function cleanRule(r: unknown): FareRule | null {
  if (!r || typeof r !== 'object') return null;
  const o = r as Record<string, unknown>;
  const steps = (Array.isArray(o.steps) ? o.steps : [])
    .map((s: Record<string, unknown>) => ({ fromKm: num(s?.fromKm), perKm: num(s?.perKm) }))
    .filter(s => s.fromKm > 0)
    .sort((a, b) => a.fromKm - b.fromKm);
  const rule = { base: num(o.base), thresholdKm: num(o.thresholdKm), perKm: num(o.perKm), steps };
  return rule.base > 0 || rule.perKm > 0 || steps.some(s => s.perKm > 0) ? rule : null;
}

/** The fare for `km` under a rule, exactly as the app works it out (before rounding to tens). */
export function fareForRule(rule: FareRule, km: number): number {
  const distance = Math.max(0, km);
  let fare = rule.base;
  if (distance <= rule.thresholdKm) return fare;
  let at = rule.thresholdKm;
  let rate = rule.perKm;
  for (const step of rule.steps) {
    if (step.fromKm <= at) { rate = step.perKm; continue; }
    if (distance <= step.fromKm) break;
    fare += (step.fromKm - at) * rate;
    at = step.fromKm;
    rate = step.perKm;
  }
  return fare + (distance - at) * rate;
}

/** Fares are shown and asked in round tens, as in the app. */
export const roundFare = (n: number): number => (n > 0 ? Math.round(n / 10) * 10 : 0);

/** Commission as stored (0.1 or 10) → a fraction, or null if unset. */
export function parseCommission(v: unknown): number | null {
  const raw = typeof v === 'string' ? parseFloat(v) : Number(v);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const rate = raw > 1 ? raw / 100 : raw;
  return rate < 1 ? rate : null;
}

const TIME = /^(\d{1,2}):(\d{2})$/;

/** "22:00" → minutes after midnight, or null. */
export function minutesOf(hhmm: unknown): number | null {
  const m = TIME.exec(String(hhmm ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/** Stored hours tidied up, or null when they set nothing (the app then uses national's). */
export function cleanHours(h: unknown): FareHours | null {
  if (!h || typeof h !== 'object') return null;
  const o = h as Record<string, unknown>;
  const peaks = (Array.isArray(o.peaks) ? o.peaks : [])
    .filter((w: Record<string, unknown>) => minutesOf(w?.from) != null && minutesOf(w?.to) != null)
    .map((w: Record<string, unknown>) => ({ from: String(w.from), to: String(w.to) }));
  const night = minutesOf(o.nightFrom) != null && minutesOf(o.nightTo) != null;
  if (!night && !peaks.length) return null;
  return { nightFrom: night ? String(o.nightFrom) : '', nightTo: night ? String(o.nightTo) : '', peaks };
}

/* ─── Special days ─────────────────────────────────────────────────────────── */

/** In the order a week is read here, Monday first. */
export const WEEKDAYS: { day: number; short: string; label: string }[] = [
  { day: 1, short: 'Mon', label: 'Monday' },
  { day: 2, short: 'Tue', label: 'Tuesday' },
  { day: 3, short: 'Wed', label: 'Wednesday' },
  { day: 4, short: 'Thu', label: 'Thursday' },
  { day: 5, short: 'Fri', label: 'Friday' },
  { day: 6, short: 'Sat', label: 'Saturday' },
  { day: 0, short: 'Sun', label: 'Sunday' },
];

/** True for a real calendar date written "YYYY-MM-DD". */
export const isDay = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** Today's date in Pakistan, whatever this computer is set to. */
export const todayPkt = (now: number = Date.now()): string =>
  new Date(now + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** The stored special days that fall on some day at least, tidied up. */
export function cleanSpecialDays(raw: unknown): SpecialDay[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((o: Record<string, unknown> | null, i): SpecialDay[] => {
    if (!o || typeof o !== 'object') return [];
    const rest = {
      id: typeof o.id === 'string' && o.id ? o.id : `day${i}`,
      name: typeof o.name === 'string' ? o.name : '',
      vehicles: (o.vehicles ?? {}) as Record<string, FareRule>,
      cityToCity: (o.cityToCity ?? {}) as Record<string, FareRule>,
    };
    if (o.repeat === 'weekly') {
      const weekdays = WEEKDAYS.map(w => w.day).filter(d => Array.isArray(o.weekdays) && o.weekdays.includes(d));
      return weekdays.length ? [{ ...rest, repeat: 'weekly', weekdays, from: '', to: '' }] : [];
    }
    if (o.repeat !== 'date' || !isDay(o.from)) return [];
    const to = isDay(o.to) && o.to >= o.from ? o.to : o.from;
    return [{ ...rest, repeat: 'date', weekdays: [], from: o.from, to }];
  });
}

/** "Every Friday", "20 Mar 2027", "20 Mar 2027 – 22 Mar 2027", or '' while no day is chosen. */
export function describeDates(s: SpecialDates): string {
  if (s.repeat === 'weekly') {
    if (s.weekdays.length === 7) return 'Every day';
    const names = WEEKDAYS.filter(w => s.weekdays.includes(w.day)).map(w => w.label);
    return names.length ? 'Every ' + names.join(', ').replace(/, ([^,]*)$/, ' and $1') : '';
  }
  const show = (d: string) => new Date(d + 'T00:00:00Z')
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  if (!isDay(s.from)) return '';
  return !isDay(s.to) || s.to === s.from ? show(s.from) : `${show(s.from)} – ${show(s.to)}`;
}

/** Whether two special days of the same kind share a day. (A date and a weekday never clash: the date wins.) */
export const datesOverlap = (a: SpecialDates, b: SpecialDates): boolean =>
  a.repeat === b.repeat && (a.repeat === 'weekly'
    ? a.weekdays.some(d => b.weekdays.includes(d))
    : isDay(a.from) && isDay(b.from) && a.from <= (b.to || b.from) && b.from <= (a.to || a.from));

/** Whether `outer` falls on every day `inner` does. */
export const datesCover = (outer: SpecialDates, inner: SpecialDates): boolean =>
  outer.repeat === inner.repeat && (outer.repeat === 'weekly'
    ? inner.weekdays.length > 0 && inner.weekdays.every(d => outer.weekdays.includes(d))
    : isDay(inner.from) && outer.from <= inner.from && (inner.to || inner.from) <= outer.to);

export const emptyHours = (): FareHours => ({ nightFrom: '22:00', nightTo: '06:00', peaks: [] });

export const emptyRule = (): FareRule => ({ base: 0, thresholdKm: 0, perKm: 0, steps: [] });

/** A deep copy that's safe to edit. */
export const copyRule = (r: FareRule): FareRule => ({ ...r, steps: r.steps.map(s => ({ ...s })) });
