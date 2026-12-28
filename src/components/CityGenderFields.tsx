import React from 'react';
import { AREA_GROUPS } from '../utils/agentSchema';
import { GENDERS, type Gender } from '../utils/cityGender';

/**
 * Every district with its tehsils and cities, from the app's city list. The
 * empty choice is only offered while nothing is chosen, so it can't be cleared.
 */
export const CitySelect: React.FC<{
  id: string;
  cityId: string;
  onCity: (id: string) => void;
  disabled?: boolean;
  /** Shown as the empty choice: a city stored before the list existed. */
  unlistedCity?: string;
}> = ({ id, cityId, onCity, disabled, unlistedCity }) => (
  <select id={id} className="form-input" value={cityId} disabled={disabled} onChange={e => onCity(e.target.value)}>
    {!cityId && <option value="" disabled>{unlistedCity || 'Choose…'}</option>}
    {AREA_GROUPS.map(({ province, districts }) => (
      <optgroup key={province} label={province}>
        {districts.flatMap(({ district, tehsils, cities }) => [
          <option key={district.id} value={district.id}>{district.name}</option>,
          ...[...tehsils, ...cities].sort((a, b) => a.name.localeCompare(b.name)).map(t => (
            <option key={t.id} value={t.id}>{`${t.name} (${district.name})`}</option>
          )),
        ])}
      </optgroup>
    ))}
  </select>
);

/**
 * Gender and city, as the app's sign-up asks for them. The empty choice is
 * only offered while nothing is chosen, so neither can be cleared again.
 */
export const CityGenderFields: React.FC<{
  idPrefix: string;
  gender: Gender | '';
  cityId: string;
  onGender: (g: Gender) => void;
  onCity: (id: string) => void;
  disabled?: boolean;
  /** Shown as the empty choice: a city stored before the list existed. */
  unlistedCity?: string;
}> = ({ idPrefix, gender, cityId, onGender, onCity, disabled, unlistedCity }) => (
  <div className="ue-row">
    <div>
      <label className="nt-label" htmlFor={`${idPrefix}-gender`}>Gender</label>
      <select id={`${idPrefix}-gender`} className="form-input" value={gender} disabled={disabled}
        onChange={e => onGender(e.target.value as Gender)}>
        {!gender && <option value="" disabled>Choose…</option>}
        {GENDERS.map(g => <option key={g.key} value={g.key}>{g.label}</option>)}
      </select>
    </div>
    <div>
      <label className="nt-label" htmlFor={`${idPrefix}-city`}>City</label>
      <CitySelect id={`${idPrefix}-city`} cityId={cityId} onCity={onCity} disabled={disabled} unlistedCity={unlistedCity} />
    </div>
  </div>
);
