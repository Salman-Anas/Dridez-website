// ─── Driver application helpers ──────────────────────────────────────────────
// `driverProfileRequests` is mid-migration. The rewritten "Join as Driver" flow
// writes a structured vehicle/document set (vehicleType, carClass, seats,
// vehicleCompany/Model/Variant, engineCc, vehicleImages, registrationImg,
// status/rejectionReason), while older records only carry the flat legacy
// fields (carMake, carModel, carYear, carImg, cnicImg, driversLicense…).
// Everything that reads an application goes through these resolvers so both
// shapes render identically instead of showing blanks.

import {
  normaliseVehicle, getServedCabtypes, vehicleTierLabel,
  DRIVER_VEHICLE_TYPES,
  type NormalisedVehicle, type DriverVehicleType, type DriverCarClass, type AcOption,
} from './rideTaxonomy';

export interface DriverApplicationFields {
  /** Ownership — the request document id is the auth uid on new records. */
  userId?: string;
  userRef?: string;
  /** Legacy alias for `userId`. */
  userid?: string;

  fullName?: string;
  phoneNumber?: string;
  cnicNum?: string;
  email?: string;

  /** Vehicle (new schema). */
  vehicleType?: string;
  /** Car tier — "mini" | "comfort"; legacy records stored "regular" | "ac". */
  carClass?: string;
  /** "ac" | "nonac"; absent on records predating the AC question. */
  acOption?: string;
  seats?: number | null;
  vehicleCompany?: string;
  vehicleModel?: string;
  vehicleVariant?: string;
  engineCc?: string | number;
  carPlate?: string;

  /** Documents (new schema). `licenseImg` is the licence front. */
  licenseImg?: string;
  /** Licence back — absent on applications submitted before it was asked. */
  licenseBackImg?: string;
  /** "YYYY-MM-DD"; absent on applications from before 2026-11-18. */
  licenseExpiry?: string;
  /**
   * "license" | "vehicle" when an approved driver resubmitted only that part;
   * "" (or absent) for a whole application.
   */
  updateKind?: string;
  /** With updateKind "vehicle": "details" (same vehicle, details corrected) or "new" (a different vehicle). */
  vehicleChange?: string;
  /** Since 2026-12-31: the first shows the number plate, a second is optional. Up to 3 before. */
  vehicleImages?: string[];
  /** The admin who last changed a picture here (utils/driverPhotos.ts), and when. */
  photosChangedBy?: string;
  photosChangedAt?: number | { seconds: number } | null;
  /** In the applicant's name when they own the vehicle, else in the owner's. */
  registrationImg?: string;

  /** "owner" | "driver" (drives for someone else); absent on older applications. */
  vehicleOwnership?: string;
  /** Only filled when vehicleOwnership == "driver"; "" otherwise. */
  ownerName?: string;
  /** Owner's CNIC, 13 digits without dashes. */
  ownerCnic?: string;

  freight?: boolean;
  status?: string;
  rejectionReason?: string;

  /** Legacy mirrors / legacy-only fields. */
  carMake?: string;
  carModel?: string;
  carYear?: string;
  carImg?: string;
  cnicImg?: string;
  cnicExp?: string;
  driversLicense?: string;
  driversLicenseExpiration?: string;
  isVerified?: boolean;
}

// ─── Status ──────────────────────────────────────────────────────────────────

export type AppStatus = 'pending' | 'approved' | 'rejected';

/**
 * Resolve the review status. New records carry `status`; legacy records only
 * had the `isVerified` boolean, so an approved legacy record still reads as
 * "approved" rather than falling into "pending".
 */
export const getStatus = (a: DriverApplicationFields): AppStatus => {
  const raw = (a.status || '').toLowerCase();
  if (raw === 'approved' || raw === 'verified' || raw === 'accepted') return 'approved';
  if (raw === 'rejected' || raw === 'declined') return 'rejected';
  if (raw === 'pending' || raw === 'submitted' || raw === 'in_review') return 'pending';
  if (a.isVerified) return 'approved';
  return 'pending';
};

export const STATUS_LABEL: Record<AppStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
};

// ─── Vehicle type & class ────────────────────────────────────────────────────

/** Re-exported so components have a single import for the driver taxonomy. */
export type VehicleType = DriverVehicleType;
export type { NormalisedVehicle, DriverCarClass, AcOption };

export const VEHICLE_TYPES: VehicleType[] = DRIVER_VEHICLE_TYPES;

export const VEHICLE_TYPE_LABEL: Record<VehicleType, string> = {
  car: 'Car',
  rickshaw: 'Rickshaw',
  bike: 'Bike',
  hiace: 'Hiace',
  freight: 'Freight',
  unknown: 'Unknown',
};

/**
 * Legacy applications predate `vehicleType`; infer it from the `freight` flag,
 * and otherwise assume a car when any of the legacy car fields are filled in.
 */
export const getVehicleType = (a: DriverApplicationFields): VehicleType => {
  const raw = (a.vehicleType || '').toLowerCase().trim();
  if ((VEHICLE_TYPES as string[]).includes(raw)) return raw as VehicleType;
  if (raw === 'van' || raw === 'hi-ace') return 'hiace';
  if (raw === 'motorcycle' || raw === 'motorbike') return 'bike';
  if (a.freight) return 'freight';
  if (a.carMake || a.carModel || a.carYear || a.carPlate) return 'car';
  return 'unknown';
};

/**
 * The driver's vehicle with the car tier normalised: legacy applications have
 * no `acOption` and folded the AC answer into `carClass`, so without this they
 * match none of the tier filters and disappear from the list.
 */
export const getVehicle = (a: DriverApplicationFields): NormalisedVehicle =>
  normaliseVehicle({
    vehicleType: getVehicleType(a),
    carClass: a.carClass,
    acOption: a.acOption,
  });

/** "Mini · AC", "Bike", "No vehicle type" — the driver's own tier. */
export const getTierLabel = (a: DriverApplicationFields): string =>
  vehicleTierLabel(getVehicle(a));

/** The cabtypes this driver's feed actually receives requests for. */
export const getServedTypes = (a: DriverApplicationFields): string[] =>
  getServedCabtypes(getVehicle(a));

/** Bikes carry `null` seats — that is a real value, not a missing one. */
export const getSeats = (a: DriverApplicationFields): number | null => {
  const raw = a.seats as unknown;
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return isNaN(n) ? null : n;
};

export const isFreight = (a: DriverApplicationFields): boolean =>
  a.freight === true || getVehicleType(a) === 'freight';

// ─── Vehicle identity (new fields → legacy mirrors) ──────────────────────────

export const getCompany = (a: DriverApplicationFields): string =>
  (a.vehicleCompany || a.carMake || '').trim();

export const getModel = (a: DriverApplicationFields): string =>
  (a.vehicleModel || a.carModel || '').trim();

export const getVariant = (a: DriverApplicationFields): string =>
  (a.vehicleVariant || '').trim();

/** The model year ("2018"), asked again since 2026-11-27; stored as `carYear`. */
export const getYear = (a: DriverApplicationFields): string =>
  (a.carYear === null || a.carYear === undefined ? '' : String(a.carYear)).trim();

export const getEngineCc = (a: DriverApplicationFields): string => {
  if (a.engineCc === null || a.engineCc === undefined || a.engineCc === '') return '';
  return String(a.engineCc).trim();
};

/** "Toyota Corolla GLi 2018" — whatever parts of it exist. */
export const getVehicleTitle = (a: DriverApplicationFields): string =>
  [getCompany(a), getModel(a), getVariant(a), getYear(a)].filter(Boolean).join(' ');

// ─── Documents ───────────────────────────────────────────────────────────────

const clean = (v?: string) => (typeof v === 'string' && v.trim() ? v.trim() : '');

/** Driving licence front — same field name on both schemas. */
export const getLicenceImg = (a: DriverApplicationFields): string => clean(a.licenseImg);

/** Driving licence back — only on applications made after it was asked. */
export const getLicenceBackImg = (a: DriverApplicationFields): string => clean(a.licenseBackImg);

/** Vehicle ownership / registration proof — new schema only. */
export const getRegistrationImg = (a: DriverApplicationFields): string => clean(a.registrationImg);

/** CNIC photo attached to the application itself — legacy schema only. */
export const getCnicImg = (a: DriverApplicationFields): string => clean(a.cnicImg);

/**
 * 1–3 vehicle photos on new records; legacy records only ever had the single
 * `carImg`, which newer records also mirror — so de-duplicate before returning.
 */
export const getVehicleImages = (a: DriverApplicationFields): string[] => {
  const list = Array.isArray(a.vehicleImages) ? a.vehicleImages.map(clean).filter(Boolean) : [];
  const legacy = clean(a.carImg);
  if (legacy && !list.includes(legacy)) list.push(legacy);
  return list;
};

/** Every reviewable document on the application, in review order. */
export const getDocumentCount = (a: DriverApplicationFields): number =>
  (getLicenceImg(a) ? 1 : 0) + (getLicenceBackImg(a) ? 1 : 0) + (getRegistrationImg(a) ? 1 : 0) +
  (getCnicImg(a) ? 1 : 0) + getVehicleImages(a).length;

// ─── Licence expiry ──────────────────────────────────────────────────────────

/** Days of notice before an expiry is flagged alongside an already-expired one. */
export const LICENCE_EXPIRY_WARN_DAYS = 30;

export type LicenceExpiryState = 'missing' | 'invalid' | 'expired' | 'soon' | 'ok';

export interface LicenceExpiry {
  state: LicenceExpiryState;
  /** "18 Nov 2027"; the raw value when it isn't a date; "" when missing. */
  label: string;
  /** Whole days from today — negative once passed; null unless a valid date. */
  days: number | null;
}

/**
 * The app stores a calendar date with no time zone, so it is read as a local
 * date: a licence expiring "2026-11-18" is still valid on the 18th.
 */
export const getLicenceExpiry = (a: DriverApplicationFields, now = new Date()): LicenceExpiry => {
  const raw = clean(a.licenseExpiry);
  if (!raw) return { state: 'missing', label: '', days: null };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const [y, mo, d] = m ? [Number(m[1]), Number(m[2]) - 1, Number(m[3])] : [0, 0, 0];
  const date = new Date(y, mo, d);
  // also rejects dates that roll over, e.g. "2027-02-31"
  if (!m || date.getMonth() !== mo || date.getDate() !== d) return { state: 'invalid', label: raw, days: null };
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // rounded: a DST change makes the gap between two midnights 23 or 25 hours
  const days = Math.round((date.getTime() - today.getTime()) / 86_400_000);
  return {
    state: days < 0 ? 'expired' : days <= LICENCE_EXPIRY_WARN_DAYS ? 'soon' : 'ok',
    label: date.toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' }),
    days,
  };
};

/** "expired 3 days ago", "expires today", "in 12 days". */
export const licenceExpiryRelative = ({ days }: LicenceExpiry): string => {
  if (days === null) return '';
  if (days === 0) return 'expires today';
  const n = Math.abs(days);
  const span = `${n} ${n === 1 ? 'day' : 'days'}`;
  return days < 0 ? `expired ${span} ago` : `in ${span}`;
};

// ─── Re-verification ─────────────────────────────────────────────────────────

/** What an approved driver resubmitted; `null` for a whole application. */
export type UpdateKind = 'license' | 'vehicle';

export const getUpdateKind = (a: DriverApplicationFields): UpdateKind | null => {
  const raw = (a.updateKind || '').toLowerCase().trim();
  return raw === 'license' || raw === 'vehicle' ? raw : null;
};

/** True when a vehicle update only corrected the details of the same vehicle. */
export const isVehicleDetailsEdit = (a: DriverApplicationFields): boolean =>
  getUpdateKind(a) === 'vehicle' && (a.vehicleChange || '') === 'details';

export const UPDATE_KIND_LABEL: Record<UpdateKind, string> = {
  license: 'New licence',
  vehicle: 'New vehicle',
};

// ─── Vehicle ownership ───────────────────────────────────────────────────────

/** `null` when the application predates the question. */
export type VehicleOwnership = 'owner' | 'driver';

export const getOwnership = (a: DriverApplicationFields): VehicleOwnership | null => {
  const raw = (a.vehicleOwnership || '').toLowerCase().trim();
  return raw === 'owner' || raw === 'driver' ? raw : null;
};

export const OWNERSHIP_LABEL: Record<VehicleOwnership, string> = {
  owner: 'Owns the vehicle',
  driver: 'Drives for the owner',
};

export const getOwnerName = (a: DriverApplicationFields): string => clean(a.ownerName);

export const getOwnerCnic = (a: DriverApplicationFields): string =>
  clean(a.ownerCnic).replace(/\D/g, '');

/** 3520212345671 → 35202-1234567-1; anything not 13 digits is shown as stored. */
export const formatCnic = (raw?: string): string => {
  const d = (raw || '').replace(/\D/g, '');
  return d.length === 13 ? `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}` : (raw || '').trim();
};

// ─── Identity ────────────────────────────────────────────────────────────────

/**
 * The auth uid the application belongs to. New records store it three ways
 * (document id, `userId`, `userRef`); legacy records only had `userid` and a
 * random document id, so the fields win over the fallback id.
 */
export const getUid = (a: DriverApplicationFields, docId: string): string => {
  const fromRef = clean(a.userRef).replace(/^users\//, '');
  return clean(a.userId) || clean(a.userid) || fromRef || docId;
};
