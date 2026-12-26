// ─── Home city and gender (dridez/constants/cityGender.ts) ───────────────────
//
// Asked of everyone at sign-up. The app writes gender once and never changes
// it, so a mistake is corrected here. A woman's ride request goes to women
// drivers first, so it matters that it's right.
//
//   users/{uid}.gender          "male" | "female"
//   users/{uid}.cityId          a district's or tehsil's P-code
//   users/{uid}.city            its name
//   users/{uid}.cityProvince    its province
//   users/{uid}.cityDistrictId  the district it's in (itself for a district)
//
// The four city fields are always written together: agents' areas are worked
// out from the ids, the app and the portal show the names.

import { areaById } from './agentSchema';

export type Gender = 'male' | 'female';

export const GENDERS: { key: Gender; label: string }[] = [
  { key: 'male', label: 'Male' },
  { key: 'female', label: 'Female' },
];

export const isGender = (v: unknown): v is Gender => v === 'male' || v === 'female';

export interface CityFields {
  cityId: string;
  city: string;
  cityProvince: string;
  cityDistrictId: string;
}

/** The fields a chosen city writes, or null for an id that isn't on the list. */
export const cityFields = (cityId: string): CityFields | null => {
  const area = areaById(cityId);
  return area && { cityId: area.id, city: area.name, cityProvince: area.province, cityDistrictId: area.districtId };
};
