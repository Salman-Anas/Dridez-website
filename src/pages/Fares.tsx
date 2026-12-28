import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc, writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle, CalendarDays, CheckCircle, Copy, Globe2, Loader, MapPin, Plus, RefreshCw, Save, Search,
  Trash2, Undo2, X,
} from 'lucide-react';

import { db } from '../firebase';
import { useAdminLabel } from '../utils/adminAuthContext';
import { AREA_GROUPS } from '../utils/agentSchema';
import {
  BANDS, CITY_TYPES, DISTRICTS, NATIONAL_ZONE, PROVINCES, VEHICLE_TYPES, WEEKDAYS, seatShareRows, seatSharesOf,
  cleanHours, cleanRule, cleanSpecialDays, copyRule, datesCover, datesOverlap, describeDates, emptyHours, emptyRule,
  fareForRule, isDay, minutesOf, parseCommission, roundFare, todayPkt,
  type District, type FareBand, type FareBandDoc, type FareHours, type FareRule, type FareZoneDoc, type SpecialDates,
} from '../utils/fareZones';

/* ─── Helpers ──────────────────────────────────────────────────────────────── */

const zoneName = (id: string): string =>
  id === NATIONAL_ZONE ? 'National (all districts)' : DISTRICTS.find(d => d.id === id)?.name ?? id;

/** The tehsils and cities in each district — the list people choose their city from. */
const PLACES_IN = new Map<string, string[]>(AREA_GROUPS.flatMap(g => g.districts.map(d => [
  d.district.id,
  [...d.tehsils, ...d.cities].map(p => p.name).sort((a, b) => a.localeCompare(b)),
] as [string, string[]])));

/** Letters and digits only, so "lalamusa" finds "Lala Musa". */
const searchKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Whether a search finds a district: by its name or province, or by a city or
 * tehsil in it. `places` are the ones that matched, to show why it's listed.
 */
const findDistrict = (d: District, query: string): { found: boolean; places: string[] } => {
  const q = searchKey(query);
  if (!q) return { found: !query.trim(), places: [] };
  const places = (PLACES_IN.get(d.id) ?? []).filter(p => searchKey(p).includes(q));
  return { found: places.length > 0 || searchKey(d.name).includes(q) || searchKey(d.province).includes(q), places };
};

const pkr = (n: number) => 'PKR ' + Math.round(n).toLocaleString();

/** One band's prices: each type either has its own rule or follows another price (null). */
interface RuleSet {
  vehicles: Record<string, FareRule | null>;
  cityToCity: Record<string, FareRule | null>;
}

/** A special day being edited: the days it falls on, and its prices. */
interface SpecialDraft extends RuleSet, SpecialDates { id: string; name: string }

/** The prices on show: a time of day, or one special day. */
type PriceTab = FareBand | `special:${string}`;
const specialTab = (id: string): PriceTab => `special:${id}`;
const specialOf = (d: Draft, tab: PriceTab): SpecialDraft | undefined =>
  tab.startsWith('special:') ? d.specialDays.find(s => specialTab(s.id) === tab) : undefined;

/** What a special day is called: its name, else the days it falls on. */
const specialName = (s: SpecialDraft): string => s.name.trim() || describeDates(s) || 'New special day';

/** What's being edited. The top-level vehicles / cityToCity are the day prices. */
interface Draft extends RuleSet {
  night: RuleSet;
  peak: RuleSet;
  specialDays: SpecialDraft[];
  /** When night and peak apply; null = no hours of its own (a district then uses national's). */
  hours: FareHours | null;
  /** Percent as typed ("10"), '' for "follow national". */
  commission: string;
  ctcCommission: string;
  /** National only: percent of the full car for 1, 2 and 3 shared seats, as typed. */
  seatShare: Record<number, string>;
}

type Group = 'vehicles' | 'cityToCity';

function toRuleSet(d: FareBandDoc | undefined): RuleSet {
  const vehicles: Record<string, FareRule | null> = {};
  for (const v of VEHICLE_TYPES) vehicles[v.key] = cleanRule(d?.vehicles?.[v.key]);
  const cityToCity: Record<string, FareRule | null> = {};
  for (const c of CITY_TYPES) cityToCity[c.key] = cleanRule(d?.cityToCity?.[c.key]);
  return { vehicles, cityToCity };
}

function toDraft(d: FareZoneDoc | undefined): Draft {
  const pct = (v: unknown) => {
    const r = parseCommission(v);
    return r == null ? '' : String(Math.round(r * 10000) / 100);
  };
  return {
    ...toRuleSet(d),
    night: toRuleSet(d?.night),
    peak: toRuleSet(d?.peak),
    specialDays: cleanSpecialDays(d?.specialDays).map(s => ({ ...s, ...toRuleSet(s) })),
    hours: cleanHours(d?.hours),
    commission: pct(d?.commission),
    ctcCommission: pct(d?.ctcCommission),
    seatShare: sharePercents(seatSharesOf(d?.seatShare)),
  };
}

/** Fractions → percents as shown in the fields ("45"). */
const sharePercents = (shares: Record<number, number>): Record<number, string> => ({
  1: String(Math.round(shares[1] * 1000) / 10),
  2: String(Math.round(shares[2] * 1000) / 10),
  3: String(Math.round(shares[3] * 1000) / 10),
});

/** Percents as typed → the fractions stored, or null when one isn't a sensible percent. */
const shareFractions = (pcts: Record<number, string>): Record<string, number> | null => {
  const out: Record<string, number> = {};
  for (const n of [1, 2, 3]) {
    const v = Number(pcts[n]);
    if (!pcts[n]?.trim() || !Number.isFinite(v) || v <= 0 || v > 100) return null;
    out[String(n)] = Math.round(v * 10) / 1000;
  }
  return out;
};

/** The rules of one tab of a draft. */
const rulesOf = (d: Draft, tab: PriceTab): RuleSet =>
  tab === 'night' || tab === 'peak' ? d[tab] : specialOf(d, tab) ?? d;

/** A draft with one rule of one tab replaced. */
function withRule(d: Draft, band: PriceTab, group: Group, key: string, r: FareRule | null): Draft {
  if (band === 'day') return { ...d, [group]: { ...d[group], [key]: r } };
  if (band !== 'night' && band !== 'peak') {
    return {
      ...d,
      specialDays: d.specialDays.map(s => (specialTab(s.id) === band ? { ...s, [group]: { ...s[group], [key]: r } } : s)),
    };
  }
  const set = d[band];
  return { ...d, [band]: { ...set, [group]: { ...set[group], [key]: r } } };
}

/** The document to store for a draft — only the types with a price of their own. */
function fromDraft(id: string, draft: Draft): Record<string, unknown> {
  const pick = (m: Record<string, FareRule | null>) => {
    const out: Record<string, FareRule> = {};
    for (const [k, r] of Object.entries(m)) {
      const clean = r && cleanRule(r);
      if (clean) out[k] = clean;
    }
    return out;
  };
  const district = DISTRICTS.find(d => d.id === id);
  const fraction = (pct: string) => {
    const n = Number(pct);
    return pct.trim() && Number.isFinite(n) && n > 0 && n < 100 ? Math.round(n * 100) / 10000 : null;
  };
  return {
    name: district?.name ?? 'National',
    province: district?.province ?? '',
    vehicles: pick(draft.vehicles),
    cityToCity: pick(draft.cityToCity),
    night: { vehicles: pick(draft.night.vehicles), cityToCity: pick(draft.night.cityToCity) },
    peak: { vehicles: pick(draft.peak.vehicles), cityToCity: pick(draft.peak.cityToCity) },
    specialDays: cleanSpecialDays(draft.specialDays.map(s => ({
      ...s, name: s.name.trim(), vehicles: pick(s.vehicles), cityToCity: pick(s.cityToCity),
    }))),
    hours: draft.hours ? cleanHours(draft.hours) : null,
    // What shared seats cost is one setting for the whole country.
    ...(id === NATIONAL_ZONE ? { seatShare: shareFractions(draft.seatShare) } : {}),
    commission: fraction(draft.commission),
    ctcCommission: fraction(draft.ctcCommission),
  };
}

/** What's wrong with a draft, if anything — checked before it's saved. */
function problems(draft: Draft): string[] {
  const out: string[] = [];
  const check = (label: string, r: FareRule | null) => {
    if (!r) return;
    if (!cleanRule(r)) out.push(`${label}: enter a base fare or a per-km rate`);
    const seen = new Set<number>();
    for (const s of r.steps) {
      if (!(s.fromKm > 0)) out.push(`${label}: every rate change needs a distance above 0 km`);
      if (s.fromKm > 0 && s.fromKm <= r.thresholdKm) out.push(`${label}: a rate change at ${s.fromKm} km is inside the base-fare distance (${r.thresholdKm} km)`);
      if (seen.has(s.fromKm)) out.push(`${label}: two rate changes at ${s.fromKm} km`);
      seen.add(s.fromKm);
    }
  };
  for (const b of BANDS) {
    const set = rulesOf(draft, b.key);
    const tag = b.key === 'day' ? '' : ` (${b.label.toLowerCase()})`;
    for (const v of VEHICLE_TYPES) check(v.label + tag, set.vehicles[v.key]);
    for (const c of CITY_TYPES) check(`City to city · ${c.label}${tag}`, set.cityToCity[c.key]);
  }
  draft.specialDays.forEach((s, i) => {
    const name = specialName(s);
    if (s.repeat === 'weekly') {
      if (!s.weekdays.length) out.push(`${name}: choose at least one weekday`);
    } else if (!isDay(s.from)) out.push(`${name}: choose a date`);
    else if (s.to && (!isDay(s.to) || s.to < s.from)) out.push(`${name}: the last day is before the first`);
    if (!Object.values(s.vehicles).some(Boolean) && !Object.values(s.cityToCity).some(Boolean)) {
      out.push(`${name}: set at least one price for it, or remove it`);
    }
    for (const v of VEHICLE_TYPES) check(`${v.label} (${name})`, s.vehicles[v.key]);
    for (const c of CITY_TYPES) check(`City to city · ${c.label} (${name})`, s.cityToCity[c.key]);
    for (const other of draft.specialDays.slice(i + 1)) {
      if (datesOverlap(s, other)) out.push(`${name} and ${specialName(other)} fall on the same day: keep one, or change its days`);
    }
  });
  // Shared seats: each a percent of the full car, more seats never cheaper.
  const shares = shareFractions(draft.seatShare);
  if (!shares) out.push('Shared seats: enter a percentage between 0 and 100 for 1, 2 and 3 seats');
  else if (!(shares['1'] <= shares['2'] && shares['2'] <= shares['3'])) {
    out.push('Shared seats: 2 seats can\'t cost less than 1, nor 3 less than 2');
  }
  if (draft.hours) {
    const { nightFrom, nightTo, peaks } = draft.hours;
    if (nightFrom || nightTo) {
      if (minutesOf(nightFrom) == null || minutesOf(nightTo) == null) out.push('Night hours: enter both a start and an end time');
      else if (nightFrom === nightTo) out.push('Night hours: the start and end are the same');
    }
    peaks.forEach((w, i) => {
      if (minutesOf(w.from) == null || minutesOf(w.to) == null) out.push(`Peak window ${i + 1}: enter both a start and an end time`);
      else if (w.from === w.to) out.push(`Peak window ${i + 1}: the start and end are the same`);
    });
  }
  for (const [label, pct] of [['In-city commission', draft.commission], ['City-to-city commission', draft.ctcCommission]]) {
    const n = Number(pct);
    if (pct.trim() && !(Number.isFinite(n) && n > 0 && n < 100)) out.push(`${label}: enter a percentage between 0 and 100`);
  }
  return out;
}

/* ─── Number input ─────────────────────────────────────────────────────────── */

const NumField: React.FC<{
  label: string; value: number; suffix?: string; prefix?: string; disabled?: boolean; onChange: (n: number) => void;
}> = ({ label, value, suffix, prefix, disabled, onChange }) => (
  <label className="fz-field">
    <span className="fz-field-label">{label}</span>
    <span className="fz-input-wrap">
      {prefix && <span className="fz-affix">{prefix}</span>}
      <input
        type="number"
        min="0"
        step="any"
        className="fz-input"
        value={value ? String(value) : ''}
        placeholder="0"
        disabled={disabled}
        onChange={e => onChange(Math.max(0, Number(e.target.value) || 0))}
      />
      {suffix && <span className="fz-affix">{suffix}</span>}
    </span>
  </label>
);

/* ─── One rule (vehicle or city-to-city) ───────────────────────────────────── */

const RuleEditor: React.FC<{
  label: string;
  hint?: string;
  rule: FareRule | null;
  /** What applies when this zone has no rule of its own (the national one, or the day price). */
  inherited: FareRule | null;
  /** False when the rule can't follow anything else (the national day price). */
  canFollow: boolean;
  /** The toggle's text while following, e.g. "Uses national price". */
  followLabel: string;
  /** Shown in place of example fares when nothing prices the type. */
  noneText: string;
  allowSteps: boolean;
  examples: number[];
  onChange: (r: FareRule | null) => void;
}> = ({ label, hint, rule, inherited, canFollow, followLabel, noneText, allowSteps, examples, onChange }) => {
  const own = rule != null;
  const locked = canFollow && !own;
  const shown = rule ?? inherited ?? emptyRule();
  const set = (patch: Partial<FareRule>) => onChange({ ...(rule ?? emptyRule()), ...patch });
  const effective = cleanRule(shown);

  return (
    <div className={`fz-rule ${own ? 'fz-rule-own' : 'fz-rule-inherited'}`}>
      <div className="fz-rule-head">
        <div>
          <div className="fz-rule-title">{label}</div>
          {hint && <div className="fz-rule-hint">{hint}</div>}
        </div>
        {canFollow && (
          <label className="fz-toggle">
            <input
              type="checkbox"
              checked={own}
              onChange={e => onChange(e.target.checked ? copyRule(inherited ?? emptyRule()) : null)}
            />
            <span>{own ? 'Own price' : followLabel}</span>
          </label>
        )}
      </div>

      <div className="fz-rule-fields">
        <NumField label="Base fare" prefix="PKR" value={shown.base} disabled={locked} onChange={n => set({ base: n })} />
        <NumField label="Base fare covers up to" suffix="km" value={shown.thresholdKm} disabled={locked} onChange={n => set({ thresholdKm: n })} />
        <NumField label="Then per km" prefix="PKR" suffix="/km" value={shown.perKm} disabled={locked} onChange={n => set({ perKm: n })} />
      </div>

      {allowSteps && (
        <div className="fz-steps">
          {shown.steps.map((s, i) => (
            <div className="fz-step" key={i}>
              <span className="fz-step-label">From</span>
              <NumField label="" suffix="km" value={s.fromKm} disabled={locked}
                onChange={n => set({ steps: shown.steps.map((x, j) => (j === i ? { ...x, fromKm: n } : x)) })} />
              <span className="fz-step-label">charge</span>
              <NumField label="" prefix="PKR" suffix="/km" value={s.perKm} disabled={locked}
                onChange={n => set({ steps: shown.steps.map((x, j) => (j === i ? { ...x, perKm: n } : x)) })} />
              {!locked && (
                <button className="fz-icon-btn" title="Remove this rate change"
                  onClick={() => set({ steps: shown.steps.filter((_, j) => j !== i) })}>
                  <X size={14} />
                </button>
              )}
            </div>
          ))}
          {!locked && (
            <button
              className="fz-link-btn"
              onClick={() => {
                const last = shown.steps.length ? shown.steps[shown.steps.length - 1].fromKm : shown.thresholdKm;
                set({ steps: [...shown.steps, { fromKm: (last || 0) + 100, perKm: shown.perKm }] });
              }}
            >
              <Plus size={14} /> Add rate change
            </button>
          )}
        </div>
      )}

      <div className="fz-examples">
        {effective
          ? examples.map(km => (
              <span key={km} className="fz-example">{km} km ≈ <strong>{pkr(roundFare(fareForRule(effective, km)))}</strong></span>
            ))
          : <span className="fz-example fz-example-none">{noneText}</span>}
      </div>
    </div>
  );
};

/* ─── Shared seats (worked out, not set) ───────────────────────────────────── */

const SharingTable: React.FC<{
  privateRule: FareRule | null;
  examples: number[];
  /** Percent of the full car for 1–3 seats, as typed; editable on the national fares only. */
  percents: Record<number, string>;
  editable: boolean;
  onChange: (n: number, pct: string) => void;
}> = ({ privateRule, examples, percents, editable, onChange }) => {
  const rule = privateRule && cleanRule(privateRule);
  const shares = seatSharesOf({ 1: Number(percents[1]), 2: Number(percents[2]), 3: Number(percents[3]) });
  return (
    <div className="fz-rule fz-rule-inherited fz-sharing">
      <div className="fz-rule-head">
        <div>
          <div className="fz-rule-title">Sharing</div>
          <div className="fz-rule-hint">
            each number of seats costs a share of the private car fare
            {editable ? '' : ' — the shares are set on National, for every district'}
          </div>
        </div>
      </div>
      <div className="fz-rule-fields fz-share-fields">
        {[1, 2, 3].map(n => (
          <NumField
            key={n}
            label={n === 1 ? '1 seat' : `${n} seats`}
            suffix="% of car"
            value={Number(percents[n]) || 0}
            disabled={!editable}
            onChange={v => onChange(n, v ? String(v) : '')}
          />
        ))}
      </div>
      <p className="fz-rule-hint fz-share-note">4 seats or more: the whole car.</p>
      {rule ? (
        <table className="fz-share-table">
          <thead>
            <tr>
              <th>Seats</th>
              {examples.map(km => <th key={km}>{km} km</th>)}
            </tr>
          </thead>
          <tbody>
            {seatShareRows(shares).map(({ seats, share }) => (
              <tr key={seats}>
                <td>{seats === 4 ? '4 (full car)' : seats} · {Math.round(share * 100)}%</td>
                {examples.map(km => <td key={km}>{pkr(roundFare(fareForRule(rule, km) * share))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="fz-examples"><span className="fz-example fz-example-none">Set the private car fare first</span></div>
      )}
    </div>
  );
};

/* ─── Night and peak hours ─────────────────────────────────────────────────── */

const TimeField: React.FC<{ label: string; value: string; disabled?: boolean; onChange: (v: string) => void }> = ({ label, value, disabled, onChange }) => (
  <label className="fz-field">
    {label && <span className="fz-field-label">{label}</span>}
    <span className="fz-input-wrap">
      <input type="time" className="fz-input" value={value} disabled={disabled} onChange={e => onChange(e.target.value)} />
    </span>
  </label>
);

const describeHours = (h: FareHours | null): string => {
  if (!h) return 'None — the day price applies all day';
  const parts: string[] = [];
  if (h.nightFrom && h.nightTo) parts.push(`Night ${h.nightFrom}–${h.nightTo}`);
  if (h.peaks.length) parts.push('Peak ' + h.peaks.map(w => `${w.from}–${w.to}`).join(', '));
  return parts.length ? parts.join(' · ') : 'None — the day price applies all day';
};

const HoursEditor: React.FC<{
  hours: FareHours | null;
  /** National's hours, for a district that has none of its own. */
  inherited: FareHours | null;
  isNational: boolean;
  onChange: (h: FareHours | null) => void;
}> = ({ hours, inherited, isNational, onChange }) => {
  const own = hours != null;
  const shown = hours ?? inherited ?? emptyHours();
  const set = (patch: Partial<FareHours>) => onChange({ ...shown, ...patch });
  const locked = !own;

  return (
    <div className={`fz-rule fz-hours ${own ? 'fz-rule-own' : 'fz-rule-inherited'}`}>
      <div className="fz-rule-head">
        <div>
          <div className="fz-rule-title">Night and peak hours</div>
          <div className="fz-rule-hint">
            Pakistan time. Peak hours win over the night. {own ? '' : isNational ? '' : `National: ${describeHours(inherited)}`}
          </div>
        </div>
        <label className="fz-toggle">
          <input
            type="checkbox"
            checked={own}
            onChange={e => onChange(e.target.checked ? { ...shown, peaks: shown.peaks.map(w => ({ ...w })) } : null)}
          />
          <span>{own ? (isNational ? 'Hours set' : 'Own hours') : isNational ? 'No night or peak hours' : 'Uses national hours'}</span>
        </label>
      </div>

      {(own || !isNational) && (
        <>
          <div className="fz-rule-fields fz-hours-night">
            <TimeField label="Night starts" value={shown.nightFrom} disabled={locked} onChange={v => set({ nightFrom: v })} />
            <TimeField label="Night ends" value={shown.nightTo} disabled={locked} onChange={v => set({ nightTo: v })} />
          </div>
          <div className="fz-steps">
            {shown.peaks.map((w, i) => (
              <div className="fz-step fz-peak" key={i}>
                <span className="fz-step-label">Peak from</span>
                <TimeField label="" value={w.from} disabled={locked}
                  onChange={v => set({ peaks: shown.peaks.map((x, j) => (j === i ? { ...x, from: v } : x)) })} />
                <span className="fz-step-label">to</span>
                <TimeField label="" value={w.to} disabled={locked}
                  onChange={v => set({ peaks: shown.peaks.map((x, j) => (j === i ? { ...x, to: v } : x)) })} />
                {!locked && (
                  <button className="fz-icon-btn" title="Remove this peak window"
                    onClick={() => set({ peaks: shown.peaks.filter((_, j) => j !== i) })}>
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
            {!locked && (
              <button className="fz-link-btn" onClick={() => set({ peaks: [...shown.peaks, { from: '08:00', to: '10:00' }] })}>
                <Plus size={14} /> Add peak window
              </button>
            )}
          </div>
        </>
      )}
      <div className="fz-examples">
        <span className="fz-example">In force: <strong>{describeHours(own ? cleanHours(hours) : inherited)}</strong></span>
      </div>
    </div>
  );
};

/* ─── Special days ─────────────────────────────────────────────────────────── */

const DateField: React.FC<{ label: string; value: string; min?: string; onChange: (v: string) => void }> = ({ label, value, min, onChange }) => (
  <label className="fz-field">
    <span className="fz-field-label">{label}</span>
    <span className="fz-input-wrap">
      <input type="date" className="fz-input" value={value} min={min} onChange={e => onChange(e.target.value)} />
    </span>
  </label>
);

const SpecialDayCard: React.FC<{
  day: SpecialDraft;
  /** True while its prices are the ones shown below. */
  active: boolean;
  onChange: (patch: Partial<SpecialDraft>) => void;
  onPrices: () => void;
  onRemove: () => void;
}> = ({ day, active, onChange, onPrices, onRemove }) => {
  const past = day.repeat === 'date' && isDay(day.from) && (day.to || day.from) < todayPkt();
  const priced = [...Object.values(day.vehicles), ...Object.values(day.cityToCity)].filter(Boolean).length;
  return (
    <div className={`fz-rule fz-special ${active ? 'fz-rule-own' : ''}`}>
      <div className="fz-special-top">
        <input
          className="fz-special-name" value={day.name} maxLength={40} aria-label="Name of the special day"
          placeholder={describeDates(day) || 'Name, e.g. Eid'} onChange={e => onChange({ name: e.target.value })}
        />
        <button className="fz-icon-btn" title="Remove this special day" aria-label={`Remove ${specialName(day)}`} onClick={onRemove}>
          <Trash2 size={15} />
        </button>
      </div>
      <div className="fz-special-kind" role="radiogroup" aria-label="When it applies">
        {([['weekly', 'Every week'], ['date', 'On a date']] as const).map(([key, label]) => (
          <button key={key} type="button" role="radio" aria-checked={day.repeat === key}
            className={`fz-pill ${day.repeat === key ? 'fz-pill-on' : ''}`} onClick={() => onChange({ repeat: key })}>
            {label}
          </button>
        ))}
      </div>
      {day.repeat === 'weekly' ? (
        <div className="fz-weekdays" role="group" aria-label="Weekdays">
          {WEEKDAYS.map(w => {
            const on = day.weekdays.includes(w.day);
            return (
              <button key={w.day} type="button" aria-pressed={on} aria-label={w.label} className={`fz-pill ${on ? 'fz-pill-on' : ''}`}
                onClick={() => onChange({ weekdays: on ? day.weekdays.filter(d => d !== w.day) : [...day.weekdays, w.day] })}>
                {w.short}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="fz-rule-fields fz-special-dates">
          <DateField label="Date" value={day.from}
            // Moving the first day past the last one makes it a single date again.
            onChange={from => onChange({ from, ...(day.to && day.to < from ? { to: '' } : {}) })} />
          <DateField label="Last day (optional)" value={day.to === day.from ? '' : day.to} min={day.from || undefined}
            onChange={to => onChange({ to })} />
        </div>
      )}
      <div className="fz-examples fz-special-foot">
        <span className="fz-example">
          <strong>{describeDates(day) || 'No day chosen yet'}</strong>
          {past && <em className="fz-past"> · over</em>}
          {' · '}{priced ? `${priced} special ${priced === 1 ? 'price' : 'prices'}` : 'no prices yet'}
        </span>
        <button className="fz-link-btn" onClick={onPrices}>{active ? 'Prices shown below' : 'Set prices'}</button>
      </div>
    </div>
  );
};

/* ─── Apply-to dialog ──────────────────────────────────────────────────────── */

const ApplyDialog: React.FC<{
  source: string;
  onCancel: () => void;
  onApply: (ids: string[]) => void;
  busy: boolean;
}> = ({ source, onCancel, onApply, busy }) => {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const toggle = (id: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const shown = DISTRICTS.filter(d => d.id !== source && findDistrict(d, q).found);

  return (
    <div className="fz-modal-backdrop" onClick={onCancel}>
      <div className="fz-modal" onClick={e => e.stopPropagation()}>
        <div className="fz-modal-head">
          <h3>Apply these prices to other districts</h3>
          <button className="fz-icon-btn" onClick={onCancel}><X size={16} /></button>
        </div>
        <p className="fz-modal-note">
          The chosen districts get exactly the prices shown for <strong>{zoneName(source)}</strong>,
          replacing whatever they have now.
        </p>
        <div className="fz-search"><Search size={15} /><input placeholder="Search city or district" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="fz-modal-list">
          {PROVINCES.map(p => {
            const inP = shown.filter(d => d.province === p);
            if (!inP.length) return null;
            const all = inP.every(d => picked.has(d.id));
            return (
              <div key={p} className="fz-modal-group">
                <label className="fz-modal-province">
                  <input type="checkbox" checked={all} onChange={() => setPicked(prev => {
                    const next = new Set(prev);
                    for (const d of inP) { if (all) next.delete(d.id); else next.add(d.id); }
                    return next;
                  })} />
                  {p} <span className="fz-count">{inP.length}</span>
                </label>
                <div className="fz-modal-districts">
                  {inP.map(d => (
                    <label key={d.id} className="fz-modal-district">
                      <input type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} /> {d.name}
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <div className="fz-modal-actions">
          <button className="fz-btn" onClick={onCancel}>Cancel</button>
          <button className="fz-btn fz-btn-primary" disabled={!picked.size || busy} onClick={() => onApply(Array.from(picked))}>
            {busy ? <Loader size={14} className="spin" /> : <Copy size={14} />}
            Apply to {picked.size} {picked.size === 1 ? 'district' : 'districts'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ─── Page ─────────────────────────────────────────────────────────────────── */

export const Fares: React.FC = () => {
  const by = useAdminLabel();
  const [zones, setZones] = useState<Record<string, FareZoneDoc>>({});
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string>(NATIONAL_ZONE);
  const [draft, setDraft] = useState<Draft>(() => toDraft(undefined));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [showApply, setShowApply] = useState(false);
  const [search, setSearch] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const [tab, setTab] = useState<PriceTab>('day');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 4500);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'fareZones'));
      const next: Record<string, FareZoneDoc> = {};
      snap.forEach(d => { next[d.id] = d.data() as FareZoneDoc; });
      setZones(next);
    } catch (e) {
      console.error(e);
      showToast('error', 'Could not load fares');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Opening a zone (or reloading) shows what's stored for it.
  useEffect(() => {
    setDraft(toDraft(zones[selected]));
    setDirty(false);
  }, [selected, zones]);

  const isNational = selected === NATIONAL_ZONE;
  const national = useMemo(() => toDraft(zones[NATIONAL_ZONE]), [zones]);
  const issues = problems(draft);
  // A special day that was removed, or belongs to another zone, has no tab here.
  const special = specialOf(draft, tab);
  const band: PriceTab = tab.startsWith('special:') && !special ? 'day' : tab;

  const edit = (fn: (d: Draft) => Draft) => { setDraft(d => fn(d)); setDirty(true); };

  const open = (id: string) => {
    if (dirty && !window.confirm('You have unsaved changes. Discard them?')) return;
    setSelected(id);
    setCopyFrom('');
  };

  const save = async () => {
    if (issues.length) return;
    setSaving(true);
    try {
      // The whole document is replaced, so a price switched back to
      // "national" is really removed.
      const data = { ...fromDraft(selected, draft), updatedAt: serverTimestamp(), updatedBy: by };
      await setDoc(doc(db, 'fareZones', selected), data);
      setZones(prev => ({ ...prev, [selected]: data as FareZoneDoc }));
      setDirty(false);
      showToast('success', `${zoneName(selected)} saved`);
    } catch (e) {
      console.error(e);
      showToast('error', 'Saving failed. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const resetToNational = async () => {
    if (!window.confirm(`Remove all of ${zoneName(selected)}'s own prices? It will use the national prices.`)) return;
    setSaving(true);
    try {
      await deleteDoc(doc(db, 'fareZones', selected));
      setZones(prev => { const next = { ...prev }; delete next[selected]; return next; });
      showToast('success', `${zoneName(selected)} now uses the national prices`);
    } catch (e) {
      console.error(e);
      showToast('error', 'That failed. Try again.');
    } finally {
      setSaving(false);
    }
  };

  /** Copy another zone's prices into this one — still to be saved. */
  const doCopyFrom = (source: string) => {
    if (!source) return;
    const from = toDraft(zones[source]);
    if (source !== NATIONAL_ZONE) {
      // A district only stores what differs; whatever it leaves to the
      // national price is copied as the national price.
      for (const b of BANDS) {
        const to = rulesOf(from, b.key);
        const nat = rulesOf(national, b.key);
        for (const v of VEHICLE_TYPES) to.vehicles[v.key] ??= nat.vehicles[v.key];
        for (const c of CITY_TYPES) to.cityToCity[c.key] ??= nat.cityToCity[c.key];
      }
      // National's special days reach every district anyway; copied into
      // national itself, a district's days would otherwise replace them.
      if (isNational) {
        for (const n of national.specialDays) {
          const same = from.specialDays.find(s => datesCover(s, n) && datesCover(n, s));
          if (!same) { from.specialDays.push(n); continue; }
          for (const v of VEHICLE_TYPES) same.vehicles[v.key] ??= n.vehicles[v.key];
          for (const c of CITY_TYPES) same.cityToCity[c.key] ??= n.cityToCity[c.key];
        }
      }
      from.hours ??= national.hours;
      from.commission ||= national.commission;
      from.ctcCommission ||= national.ctcCommission;
    }
    // The seat shares are one national setting, not part of a zone's prices.
    edit(d => ({ ...from, seatShare: d.seatShare }));
    setCopyFrom('');
    showToast('success', `Copied ${zoneName(source)}'s prices — check them and Save`);
  };

  const applyTo = async (ids: string[]) => {
    if (issues.length) return;
    setApplying(true);
    try {
      const batch = writeBatch(db);
      const stamp = { updatedAt: serverTimestamp(), updatedBy: by };
      const written: Record<string, FareZoneDoc> = {};
      for (const id of ids) {
        const data = { ...fromDraft(id, draft), ...stamp };
        batch.set(doc(db, 'fareZones', id), data);
        written[id] = data as FareZoneDoc;
      }
      await batch.commit();
      setZones(prev => ({ ...prev, ...written }));
      setShowApply(false);
      showToast('success', `Prices applied to ${ids.length} ${ids.length === 1 ? 'district' : 'districts'}`);
    } catch (e) {
      console.error(e);
      showToast('error', 'Applying failed. Try again.');
    } finally {
      setApplying(false);
    }
  };

  /** Adds a special day — an empty one, or this district's own version of a national one — and shows its prices. */
  const addSpecial = (from?: SpecialDraft) => {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const copy = (m: Record<string, FareRule | null>) =>
      Object.fromEntries(Object.entries(m).map(([k, r]) => [k, r && copyRule(r)]));
    const day: SpecialDraft = from
      ? { ...from, id, vehicles: copy(from.vehicles), cityToCity: copy(from.cityToCity) }
      : { id, name: '', repeat: 'weekly', weekdays: [], from: '', to: '', ...toRuleSet(undefined) };
    edit(d => ({ ...d, specialDays: [...d.specialDays, day] }));
    setTab(specialTab(id));
  };
  const nationalSpecials = isNational ? [] : national.specialDays;

  /** How a rule of the shown band behaves while it has no price of its own. */
  const follow = (group: Group, key: string) => {
    const dayOwn = draft[group][key] ?? (isNational ? null : national[group][key]);
    if (band === 'day') {
      return {
        inherited: isNational ? null : national[group][key],
        canFollow: !isNational,
        followLabel: 'Uses national price',
        noneText: isNational ? 'Not set — the app shows no fare for this type' : 'No price',
      };
    }
    if (band !== 'night' && band !== 'peak') {
      const natSpecial = nationalSpecials.find(n => special && datesCover(n, special) && n[group][key])?.[group][key];
      return {
        inherited: natSpecial ?? dayOwn,
        canFollow: true,
        followLabel: natSpecial ? 'Uses national special price' : 'Usual price',
        noneText: 'Same as the usual price',
      };
    }
    const natBand = isNational ? null : national[band][group][key];
    return {
      inherited: natBand ?? dayOwn,
      canFollow: true,
      followLabel: natBand ? `Uses national ${band === 'peak' ? 'peak' : 'night'} price` : 'Same as day price',
      noneText: 'Same as the day price',
    };
  };
  const shownRules = rulesOf(draft, band);
  const bandMeta = BANDS.find(b => b.key === band);
  const effectiveHours = draft.hours ?? (isNational ? null : national.hours);

  const customCount = Object.keys(zones).filter(id => id !== NATIONAL_ZONE).length;
  const listed = DISTRICTS.map(d => ({ ...d, ...findDistrict(d, search) })).filter(d => d.found);
  const placesHere = PLACES_IN.get(selected) ?? [];

  return (
    <div className="fz-page">
      {toast && (
        <div className={`settings-toast ${toast.type === 'success' ? 'toast-success' : 'toast-error'}`}>
          {toast.type === 'success' ? <CheckCircle size={18} /> : <AlertCircle size={18} />}
          <span>{toast.msg}</span>
        </div>
      )}

      <div className="fz-top">
        <div>
          <h1>Fares</h1>
          <p>
            Every ride is priced by the district it starts in. Set the national fare once; give a district its
            own price only where it should differ. Search for any city to find its district. {customCount} of {DISTRICTS.length} districts have their own prices.
          </p>
        </div>
        <button className="fz-btn" onClick={() => { void load(); }} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} /> Reload
        </button>
      </div>

      <div className="fz-layout">
        {/* ── District list ── */}
        <aside className="fz-list">
          <button className={`fz-zone fz-zone-national ${isNational ? 'fz-zone-active' : ''}`} onClick={() => open(NATIONAL_ZONE)}>
            <Globe2 size={16} />
            <span className="fz-zone-name">National</span>
            <span className="fz-zone-tag">all districts</span>
          </button>
          <div className="fz-search"><Search size={15} /><input placeholder="Search city or district" value={search} onChange={e => setSearch(e.target.value)} /></div>
          <div className="fz-list-scroll">
            {!listed.length && <p className="fz-list-none">No city or district matches.</p>}
            {PROVINCES.map(p => {
              const inP = listed.filter(d => d.province === p);
              if (!inP.length) return null;
              return (
                <div key={p}>
                  <div className="fz-province">{p}</div>
                  {inP.map(d => (
                    <button key={d.id} className={`fz-zone ${selected === d.id ? 'fz-zone-active' : ''}`} onClick={() => open(d.id)}>
                      <MapPin size={14} />
                      <span className="fz-zone-name">
                        {d.name}
                        {d.places.length > 0 && (
                          <small className="fz-zone-places">
                            {d.places.slice(0, 3).join(', ')}{d.places.length > 3 ? ` +${d.places.length - 3}` : ''}
                          </small>
                        )}
                      </span>
                      {zones[d.id] && <span className="fz-zone-tag fz-zone-custom">Custom</span>}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </aside>

        {/* ── Editor ── */}
        <section className="fz-editor">
          {loading ? (
            <div className="settings-loading"><Loader size={30} className="spin" /> <span>Loading fares…</span></div>
          ) : (
            <>
              <div className="fz-editor-head">
                <div>
                  <h2>{zoneName(selected)}</h2>
                  <p>
                    {isNational
                      ? 'The fare every district uses unless it has its own.'
                      : `${DISTRICTS.find(d => d.id === selected)?.province ?? ''} · ${selected} · ` +
                        (zones[selected] ? 'has its own prices' : 'uses the national prices')}
                  </p>
                  {placesHere.length > 0 && (
                    <details className="fz-places">
                      <summary>Also covers {placesHere.length} {placesHere.length === 1 ? 'city or tehsil' : 'cities and tehsils'}</summary>
                      {placesHere.join(', ')}
                    </details>
                  )}
                </div>
                <div className="fz-actions">
                  <select className="fz-select" value={copyFrom} onChange={e => doCopyFrom(e.target.value)}>
                    <option value="">Copy prices from…</option>
                    {selected !== NATIONAL_ZONE && <option value={NATIONAL_ZONE}>National</option>}
                    {DISTRICTS.filter(d => d.id !== selected && zones[d.id]).map(d => (
                      <option key={d.id} value={d.id}>{d.name} ({d.province})</option>
                    ))}
                  </select>
                  <button className="fz-btn" onClick={() => setShowApply(true)} disabled={!!issues.length}>
                    <Copy size={14} /> Apply to districts…
                  </button>
                  {!isNational && zones[selected] && (
                    <button className="fz-btn fz-btn-danger" onClick={() => { void resetToNational(); }} disabled={saving}>
                      <Trash2 size={14} /> Use national
                    </button>
                  )}
                  {dirty && (
                    <button className="fz-btn" onClick={() => { setDraft(toDraft(zones[selected])); setDirty(false); }}>
                      <Undo2 size={14} /> Discard
                    </button>
                  )}
                  <button className="fz-btn fz-btn-primary" onClick={() => { void save(); }} disabled={!dirty || saving || !!issues.length}>
                    {saving ? <Loader size={14} className="spin" /> : <Save size={14} />} Save
                  </button>
                </div>
              </div>

              {issues.length > 0 && (
                <div className="rate-alert rate-alert-error">
                  <AlertCircle size={18} />
                  <div><strong>Fix before saving</strong><p>{issues.join(' · ')}</p></div>
                </div>
              )}

              <h3 className="fz-section">Day, night and peak hours</h3>
              <p className="fz-section-note">
                Set when the night and peak prices apply, then pick a tab below to set each price. A type with no
                night or peak price of its own costs its day price then.
              </p>
              <HoursEditor
                hours={draft.hours}
                inherited={isNational ? null : national.hours}
                isNational={isNational}
                onChange={h => edit(d => ({ ...d, hours: h }))}
              />

              <h3 className="fz-section">Special days</h3>
              <p className="fz-section-note">
                Different prices every week on a chosen weekday, or on a date such as Eid. A special price applies the
                whole day, midnight to midnight Pakistan time, instead of the day, night and peak prices. Types without
                one keep their usual price. If a date falls on a special weekday, the date wins.
              </p>
              {nationalSpecials.length > 0 && (
                <ul className="fz-nat-specials">
                  {nationalSpecials.map(n => (
                    <li key={n.id}>
                      <CalendarDays size={14} />
                      <span><strong>{specialName(n)}</strong>{n.name.trim() ? ` · ${describeDates(n)}` : ''} · national, applies here too</span>
                      {!draft.specialDays.some(s => datesOverlap(s, n)) && (
                        <button className="fz-link-btn" onClick={() => addSpecial(n)}>Set own prices</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="fz-rules">
                {draft.specialDays.map(s => (
                  <SpecialDayCard
                    key={s.id}
                    day={s}
                    active={band === specialTab(s.id)}
                    onChange={patch => edit(d => ({ ...d, specialDays: d.specialDays.map(x => (x.id === s.id ? { ...x, ...patch } : x)) }))}
                    onPrices={() => setTab(specialTab(s.id))}
                    onRemove={() => edit(d => ({ ...d, specialDays: d.specialDays.filter(x => x.id !== s.id) }))}
                  />
                ))}
              </div>
              <button className="fz-btn fz-special-add" onClick={() => addSpecial()}>
                <Plus size={14} /> Add special day
              </button>

              <h3 className="fz-section">Prices</h3>
              <div className="fz-bands" role="tablist">
                {BANDS.map(b => (
                  <button
                    key={b.key}
                    role="tab"
                    aria-selected={band === b.key}
                    className={`fz-band ${band === b.key ? 'fz-band-active' : ''}`}
                    onClick={() => setTab(b.key)}
                  >
                    {b.label}
                  </button>
                ))}
                {draft.specialDays.map(s => (
                  <button
                    key={s.id}
                    role="tab"
                    aria-selected={band === specialTab(s.id)}
                    className={`fz-band ${band === specialTab(s.id) ? 'fz-band-active' : ''}`}
                    onClick={() => setTab(specialTab(s.id))}
                  >
                    <CalendarDays size={13} /> {specialName(s)}
                  </button>
                ))}
              </div>
              <p className="fz-section-note">
                {special
                  ? `${specialName(special)} prices — all day${describeDates(special) ? `, ${describeDates(special).replace(/^Every/, 'every')}` : ' on the days you choose above'}. Turn on a price only for the types that should cost differently.`
                  : `${bandMeta?.label} prices — ${bandMeta?.hint}.`}
                {(band === 'night' || band === 'peak') && !effectiveHours && ' No hours are set yet, so these prices are never used.'}
              </p>

              <h3 className="fz-section">In-city vehicles</h3>
              <p className="fz-section-note">
                The passenger pays the base fare for any trip up to the base-fare distance, then the per-km rate for
                every km after it. Shown fares are rounded to the nearest 10, as in the app.
              </p>
              <div className="fz-rules">
                {VEHICLE_TYPES.map(v => (
                  <RuleEditor
                    key={band + v.key}
                    label={v.label}
                    rule={shownRules.vehicles[v.key]}
                    {...follow('vehicles', v.key)}
                    allowSteps={false}
                    examples={[3, 5, 10, 20]}
                    onChange={r => edit(d => withRule(d, band, 'vehicles', v.key, r))}
                  />
                ))}
              </div>

              <h3 className="fz-section">City to city</h3>
              <p className="fz-section-note">
                Base fare up to the base-fare distance, then the per-km rate. Add a rate change for each distance where
                the per-km rate changes — e.g. PKR 35/km after the base, PKR 30/km from 150 km, PKR 25/km from 250 km.
                Cars: only the full car is priced; shared seats are a share of it, set under Sharing (on National) — for
                passengers' shared requests and for seats on trips drivers post. Bike and bike delivery are taken by bike
                drivers only.
              </p>
              <div className="fz-rules">
                {CITY_TYPES.map(c => (
                  <RuleEditor
                    key={band + c.key}
                    label={c.label}
                    hint={c.hint}
                    rule={shownRules.cityToCity[c.key]}
                    {...follow('cityToCity', c.key)}
                    allowSteps
                    examples={[100, 250, 400, 800]}
                    onChange={r => edit(d => withRule(d, band, 'cityToCity', c.key, r))}
                  />
                ))}
                <SharingTable
                  privateRule={shownRules.cityToCity.private ?? follow('cityToCity', 'private').inherited}
                  examples={[100, 250, 400]}
                  percents={isNational ? draft.seatShare : national.seatShare}
                  editable={isNational}
                  onChange={(n, pct) => edit(d => ({ ...d, seatShare: { ...d.seatShare, [n]: pct } }))}
                />
              </div>

              <h3 className="fz-section">Commission</h3>
              <p className="fz-section-note">
                {isNational
                  ? 'Taken from the driver on each completed ride. Keep both set — with no commission, drivers can’t offer or complete rides.'
                  : 'Leave empty to use the national commission.'}
              </p>
              <div className="fz-rule-fields fz-commission">
                <NumField label={`In-city${!isNational && national.commission ? ` (national ${national.commission}%)` : ''}`}
                  suffix="%" value={Number(draft.commission) || 0}
                  onChange={n => edit(d => ({ ...d, commission: n ? String(n) : '' }))} />
                <NumField label={`City to city${!isNational && national.ctcCommission ? ` (national ${national.ctcCommission}%)` : ''}`}
                  suffix="%" value={Number(draft.ctcCommission) || 0}
                  onChange={n => edit(d => ({ ...d, ctcCommission: n ? String(n) : '' }))} />
              </div>
            </>
          )}
        </section>
      </div>

      {showApply && (
        <ApplyDialog source={selected} busy={applying} onCancel={() => setShowApply(false)} onApply={ids => { void applyTo(ids); }} />
      )}
    </div>
  );
};

export default Fares;
