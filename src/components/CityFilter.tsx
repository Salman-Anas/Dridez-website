import React, { useMemo } from 'react';
import { MapPin } from 'lucide-react';
import { AREA_GROUPS } from '../utils/agentSchema';
import { livesIn, type CitySource } from '../utils/cityGender';

/**
 * Narrows a list to one city, tehsil or whole district. Only places somebody
 * on the list is in are offered; a district counts everyone in its cities too.
 */
export const CityFilter: React.FC<{
  people: CitySource[];
  /** A place's id, or '' for everywhere. */
  value: string;
  onChange: (id: string) => void;
}> = ({ people, value, onChange }) => {
  const groups = useMemo(() => AREA_GROUPS.map(({ province, districts }) => ({
    province,
    options: districts.flatMap(({ district, tehsils, cities }) => {
      const here = people.filter(p => livesIn(p, district.id));
      if (!here.length && district.id !== value) return [];
      const places = [...tehsils, ...cities]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(t => ({ id: t.id, label: `${t.name} (${district.name})`, count: here.filter(p => livesIn(p, t.id)).length }))
        .filter(t => t.count || t.id === value);
      return [{ id: district.id, label: places.length ? `${district.name}, whole district` : district.name, count: here.length }, ...places];
    }),
  })).filter(g => g.options.length), [people, value]);

  return (
    <label className="dv-select-wrap">
      <MapPin size={14} />
      <select value={value} onChange={e => onChange(e.target.value)} aria-label="City">
        <option value="">All cities</option>
        {groups.map(g => (
          <optgroup key={g.province} label={g.province}>
            {g.options.map(o => <option key={o.id} value={o.id}>{o.label} · {o.count}</option>)}
          </optgroup>
        ))}
      </select>
    </label>
  );
};
