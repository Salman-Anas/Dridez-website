// ─── Home city and gender (dridez/constants/cityGender.ts) ───────────────────
//
// Asked of everyone at sign-up. The app writes gender once and never changes
// it, so a mistake is corrected here. A woman's ride request goes to women
// drivers first, so it matters that it's right.
//
//   users/{uid}.gender          "male" | "female"
//   users/{uid}.cityId          a district's or tehsil's P-code, or a city's id (data/cities.ts)
//   users/{uid}.city            its name
//   users/{uid}.cityProvince    its province
//   users/{uid}.cityDistrictId  the district it's in (itself for a district)
//
// The four city fields are always written together: agents' areas are worked
// out from the ids, the app and the portal show the names.

import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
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

/** The parts of an account that say where someone lives. */
export interface CitySource {
  cityId?: string;
  city?: string;
  cityProvince?: string;
  cityDistrictId?: string;
}

/** Whether someone's city is this place, or inside it: a district or tehsil holds its cities. */
export const livesIn = (p: CitySource, areaId: string): boolean => {
  if (!p.cityId) return false;
  if (p.cityId === areaId || p.cityDistrictId === areaId) return true;
  const area = areaById(p.cityId);
  return area?.districtId === areaId || area?.tehsilId === areaId;
};

/** "Dinga, Gujrat" — the city with the district it's in — or '' when none was given. */
export const cityLabel = (p: CitySource): string => {
  const area = areaById(p.cityId || '');
  const district = area && area.id !== area.districtId ? areaById(area.districtId) : null;
  const name = p.city || area?.name || '';
  return district && district.name !== name ? `${name}, ${district.name}` : name;
};

/** Changes only someone's city, from the latest list. Returns the fields written. */
export const saveCity = async (uid: string, cityId: string): Promise<CityFields> => {
  const fields = cityFields(cityId);
  if (!fields) throw new Error('Choose a city from the list.');
  try {
    await updateDoc(doc(db, 'users', uid), { ...fields });
  } catch (e) {
    console.error(e);
    throw new Error('Could not save the city. Check the connection and try again.');
  }
  return fields;
};
