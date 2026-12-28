import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  collection, getDocs, query, where, doc, updateDoc,
  orderBy, limit, serverTimestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import { formatPKR } from '../utils/rideTaxonomy';
import { useAdminLabel, useCan, useIsAdmin } from '../utils/adminAuthContext';
import { RiderSpending } from '../components/LedgerStatements';
import { NotifyComposer, type ContactKind } from '../components/NotifyComposer';
import { AddUser } from '../components/AddUser';
import { CityFilter } from '../components/CityFilter';
import { UserDetailsEditor } from '../components/UserDetailsEditor';
import { isDeletedAccount, type Recipient } from '../utils/broadcastSchema';
import { cityLabel, livesIn } from '../utils/cityGender';
import {
  getPlatform, getVerification, platformLabel,
  type Platform, type Verification,
} from '../utils/userSchema';
import {
  User, Smartphone, Shield, ShieldCheck, ShieldAlert, ShieldX, X, Navigation,
  CheckCircle, XCircle, Clock, Activity, DollarSign, Mail, Phone,
  Loader, ChevronRight, MapPin, Hash, CreditCard, Calendar, LogIn,
  Search, Monitor, RotateCcw, UserCheck, Info, PauseCircle, PlayCircle, Bell, Trash2, MessagesSquare, UserPen, UserPlus
} from 'lucide-react';

// ─── Types ───────────────────────────────────────────────────────────────────

type FireTime = number | string | { seconds: number } | null | undefined;

interface UserProfile {
  id: string;
  uid?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  /** Name as on the ID card. */
  verifiedName?: string;
  phone?: string;
  email?: string;
  emailVerified?: boolean;
  cnic?: string;
  address?: string;
  /** Asked at sign-up since app 2026-12-07 (dridez/constants/cityGender.ts). */
  gender?: 'male' | 'female';
  cityId?: string;
  city?: string;
  cityProvince?: string;
  cityDistrictId?: string;
  accountType?: string;
  verificationStatus?: string;
  verificationSubmitted?: boolean;
  devicePlatform?: string;
  devicePlatformVersion?: string;
  lastLoginPlatform?: string;
  lastLoginDevice?: string;
  lastLoginAt?: FireTime;
  createdAt?: FireTime;
  detailsSubmittedAt?: FireTime;
  loginCount?: number;
  /** Legacy fields kept so older documents still render correctly. */
  os?: string;
  isVerified?: boolean;
  /** Suspended accounts see only an "account suspended" screen in the app. */
  suspended?: boolean;
  /** "self" when the user suspended it from the app, else the admin. */
  suspendedBy?: string;
  suspendedAt?: FireTime;
  /** A deleted account keeps a stub document: shown as Deleted, never reactivated. */
  deleted?: boolean;
}

const SuspendedBadge: React.FC<{ deleted?: boolean }> = ({ deleted }) => (
  <span className="user-os-badge" style={{ background: 'rgba(220, 38, 38, 0.1)', color: 'var(--accent-red)' }}>
    {deleted ? <><Trash2 size={10} /> Deleted</> : <><PauseCircle size={10} /> Suspended</>}
  </span>
);

interface LoginRecord {
  id: string;
  at?: FireTime;
  event?: string;
  method?: string;
  platform?: string;
  osVersion?: string;
  appVersion?: string;
  device?: string;
  brand?: string;
  model?: string;
  manufacturer?: string;
}

interface RideRecord {
  id: string;
  status?: string;
  pickup?: unknown;   // Firebase shape varies
  dropoff?: unknown;
  price?: unknown;
  distance?: unknown;
  time?: FireTime;
  cabtype?: string;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Pull lat/lng from ANY Firebase location value.
 * Handles Firestore GeoPoint class instances whose props live on the prototype.
 */
const getCoordPair = (o: Record<string, unknown>): { lat: number; lng: number } | null => {
  // Firestore GeoPoint: constructor is 'GeoPoint', exposes .latitude / .longitude
  if ((o as { constructor?: { name?: string } }).constructor?.name === 'GeoPoint') {
    const lat = (o as unknown as { latitude: number }).latitude;
    const lng = (o as unknown as { longitude: number }).longitude;
    if (typeof lat === 'number' && typeof lng === 'number') return { lat, lng };
  }
  // toJSON() that GeoPoint exposes
  if (typeof (o as { toJSON?: () => unknown }).toJSON === 'function') {
    const j = (o as { toJSON: () => unknown }).toJSON() as Record<string, unknown>;
    const lat = typeof j['latitude'] === 'number' ? j['latitude'] as number : NaN;
    const lng = typeof j['longitude'] === 'number' ? j['longitude'] as number : NaN;
    if (!isNaN(lat) && !isNaN(lng)) return { lat, lng };
  }
  // Plain-object key pairs
  const pairs: [string, string][] = [
    ['lat', 'lng'], ['lat', 'long'], ['latitude', 'longitude'],
    ['_lat', '_long'], ['Lat', 'Lng'], ['Latitude', 'Longitude'],
  ];
  for (const [lk, lgk] of pairs) {
    const lat = typeof o[lk] === 'number' ? o[lk] as number : parseFloat(String(o[lk] ?? ''));
    const lng = typeof o[lgk] === 'number' ? o[lgk] as number : parseFloat(String(o[lgk] ?? ''));
    if (!isNaN(lat) && !isNaN(lng)) return { lat, lng };
  }
  return null;
};

/** Extract a readable string from any Firebase location value. */
const extractLocation = (loc: unknown): string => {
  if (!loc) return 'N/A';
  if (typeof loc === 'string') return loc.trim() || 'N/A';
  if (typeof loc !== 'object') return 'N/A';
  const o = loc as Record<string, unknown>;
  // Text fields
  const textKeys = ['address', 'name', 'place', 'location', 'description', 'title', 'area', 'label', 'placeName', 'place_name', 'formattedAddress', 'formatted_address'];
  for (const k of textKeys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  // Coordinates (GeoPoint-aware)
  const coords = getCoordPair(o);
  if (coords) return `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
  // Unknown — log all keys including prototype so shape is visible in DevTools
  const allKeys = [...Object.keys(o), ...Object.getOwnPropertyNames(Object.getPrototypeOf(o) ?? {})];
  console.warn('[location] N/A — unknown shape. Constructor:', (o as { constructor?: { name?: string } }).constructor?.name, '| Keys:', allKeys, '| Value:', o);
  return 'N/A';
};

/** Extract {lat, lng} from any Firebase location value, or null. */
const extractCoords = (loc: unknown): { lat: number; lng: number } | null => {
  if (!loc || typeof loc !== 'object') return null;
  return getCoordPair(loc as Record<string, unknown>);
};

const toNum = (v: unknown): number => { const n = Number(v); return isNaN(n) ? 0 : n; };

const toMs = (t: FireTime): number => {
  if (!t) return 0;
  if (typeof t === 'number') return t > 1e12 ? t : t * 1000;
  if (typeof t === 'string') { const d = Date.parse(t); return isNaN(d) ? 0 : d; }
  if (typeof t === 'object' && 'seconds' in t) return t.seconds * 1000;
  return 0;
};

const fmtTime = (t: FireTime): string => {
  const ms = toMs(t);
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });
};

/** "3 days ago" style label next to an absolute timestamp. */
const fmtRelative = (t: FireTime): string => {
  const ms = toMs(t);
  if (!ms) return '';
  const diff = Date.now() - ms;
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return `${Math.round(days / 30)}mo ago`;
};

/** Format a raw 13-digit CNIC as 00000-0000000-0. */
const fmtCnic = (cnic?: string): string => {
  const digits = (cnic || '').replace(/\D/g, '');
  if (digits.length !== 13) return cnic || '—';
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
};

// ─── Verification badge styling ──────────────────────────────────────────────

const VERIFY_META: Record<Verification, { label: string; cls: string; Icon: typeof Shield }> = {
  verified:   { label: 'Verified',   cls: 'vs-verified',   Icon: ShieldCheck },
  pending:    { label: 'Pending',    cls: 'vs-pending',    Icon: Clock },
  rejected:   { label: 'Rejected',   cls: 'vs-rejected',   Icon: ShieldX },
  unverified: { label: 'Unverified', cls: 'vs-unverified', Icon: ShieldAlert },
};

const isCompleted = (s?: string) => ['completed', 'finished', 'done'].includes((s || '').toLowerCase());
const isCancelled = (s?: string) => ['cancelled', 'canceled', 'rejected'].includes((s || '').toLowerCase());
const isActive    = (s?: string) => ['ongoing', 'started', 'active', 'accepted'].includes((s || '').toLowerCase());
const isPending   = (s?: string) => ['pending', 'searching', 'waiting'].includes((s || '').toLowerCase());

// ─── Small presentational pieces ─────────────────────────────────────────────

const StatusPill: React.FC<{ status?: string }> = ({ status }) => {
  const s = (status || 'unknown').toLowerCase();
  let cls = 'ride-status-pill';
  if (isActive(s)) cls += ' pill-active';
  else if (isPending(s)) cls += ' pill-pending';
  else if (isCompleted(s)) cls += ' pill-completed';
  else if (isCancelled(s)) cls += ' pill-cancelled';
  else cls += ' pill-unknown';
  const label = status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Unknown';
  return <span className={cls}>{label}</span>;
};

const PlatformBadge: React.FC<{ platform: Platform }> = ({ platform }) => (
  <span className={`platform-badge pb-${platform}`}>
    <Smartphone size={11} /> {platformLabel(platform)}
  </span>
);

const VerifyBadge: React.FC<{ state: Verification; small?: boolean }> = ({ state, small }) => {
  const { label, cls, Icon } = VERIFY_META[state];
  return (
    <span className={`verify-badge ${cls}${small ? ' vb-sm' : ''}`}>
      <Icon size={small ? 10 : 12} /> {label}
    </span>
  );
};

/** One labelled field inside the details grid. */
const genderLabel = (g?: string) => (g === 'female' ? 'Female' : g === 'male' ? 'Male' : undefined);

const Detail: React.FC<{
  icon?: React.ReactNode; label: string; value?: React.ReactNode; mono?: boolean; full?: boolean;
}> = ({ icon, label, value, mono, full }) => (
  <div className="detail-item" style={full ? { gridColumn: '1 / -1' } : undefined}>
    <span className="di-label">{icon} {label}</span>
    <span className={`di-value${mono ? ' mono' : ''}`}>{value || '—'}</span>
  </div>
);

// ─── User Detail Drawer ──────────────────────────────────────────────────────

const UserHistoryDrawer: React.FC<{
  user: UserProfile;
  onClose: () => void;
  onSetStatus: (id: string, status: Verification) => Promise<void>;
  onSetSuspended: (id: string, suspended: boolean) => Promise<void>;
  onNotify: (uid: string) => void;
  onEdit: () => void;
}> = ({ user, onClose, onSetStatus, onSetSuspended, onNotify, onEdit }) => {
  const canMessage = useCan()('chats');
  const [rides, setRides] = useState<RideRecord[]>([]);
  const [logins, setLogins] = useState<LoginRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingLogins, setLoadingLogins] = useState(true);
  const [working, setWorking] = useState<Verification | null>(null);

  const uid = user.uid || user.id;
  const platform = getPlatform(user);
  const verification = getVerification(user);

  useEffect(() => {
    const fetchRides = async () => {
      setLoading(true);
      try {
        const q = query(collection(db, 'rides'), where('rider', '==', uid));
        const snap = await getDocs(q);
        const list: RideRecord[] = [];
        snap.forEach(d => list.push({ id: d.id, ...d.data() } as RideRecord));
        list.sort((a, b) => toMs(b.time) - toMs(a.time));
        setRides(list);
      } catch {
        setRides([]);
      } finally {
        setLoading(false);
      }
    };
    fetchRides();
  }, [uid]);

  // loginHistory lives as a subcollection under the user document
  useEffect(() => {
    const fetchLogins = async () => {
      setLoadingLogins(true);
      try {
        const ref = collection(db, 'users', user.id, 'loginHistory');
        let list: LoginRecord[] = [];
        try {
          const snap = await getDocs(query(ref, orderBy('at', 'desc'), limit(30)));
          snap.forEach(d => list.push({ id: d.id, ...d.data() } as LoginRecord));
        } catch {
          // Documents missing the `at` field are skipped by orderBy — fall back to a plain read
          const snap = await getDocs(ref);
          snap.forEach(d => list.push({ id: d.id, ...d.data() } as LoginRecord));
          list.sort((a, b) => toMs(b.at) - toMs(a.at));
          list = list.slice(0, 30);
        }
        setLogins(list);
      } catch {
        setLogins([]);
      } finally {
        setLoadingLogins(false);
      }
    };
    fetchLogins();
  }, [user.id]);

  const completedCount = rides.filter(r => isCompleted(r.status)).length;
  const cancelledCount = rides.filter(r => isCancelled(r.status)).length;

  const hasApplied = Boolean(user.verificationSubmitted);
  // What the app normally collects before verification. An admin can verify
  // without it (some iPhone users never send it), but sees what's missing.
  const missingDetails = [
    !(user.cnic || '').trim() && 'CNIC',
    !(user.address || '').trim() && 'address',
    !(user.phone || '').trim() && 'phone number',
  ].filter(Boolean) as string[];
  const missingText = new Intl.ListFormat('en', { type: 'conjunction' }).format(missingDetails);

  const act = async (status: Verification) => {
    if (status === 'verified' && missingDetails.length) {
      const who = user.name || 'This user';
      const ok = window.confirm(
        `${who} hasn't sent their ${missingText}. Verify the account anyway? ` +
        'They will be able to book straight away.',
      );
      if (!ok) return;
    }
    setWorking(status);
    await onSetStatus(user.id, status);
    setWorking(null);
  };

  const [suspending, setSuspending] = useState(false);
  const toggleSuspended = async () => {
    const next = !user.suspended;
    const ok = window.confirm(next
      ? `Suspend ${user.name || 'this account'}? They will only see an "account suspended" screen in the app and can't book or drive.`
      : `Reactivate ${user.name || 'this account'}? They can use the app again straight away.`);
    if (!ok) return;
    setSuspending(true);
    await onSetSuspended(user.id, next);
    setSuspending(false);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-drawer" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="modal-header">
          <div className="modal-title-row">
            <div className="user-avatar-lg">
              {(user.name || 'U').charAt(0).toUpperCase()}
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '1.1rem', color: 'var(--text-primary)' }}>{user.name || 'Unnamed User'}</div>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{user.phone || '—'}</div>
              <div className="user-card-meta" style={{ marginTop: '0.35rem' }}>
                <PlatformBadge platform={platform} />
                <VerifyBadge state={verification} small />
                {(user.suspended || isDeletedAccount(user)) && <SuspendedBadge deleted={isDeletedAccount(user)} />}
              </div>
            </div>
          </div>
          <button className="modal-close-btn" onClick={onClose}><X size={20} /></button>
        </div>

        <div className="modal-body">
          {/* ── Identity & verification details ── */}
          <div className="modal-section">
            <h3 className="modal-section-title"><CreditCard size={16} /> Verification Details</h3>
            <div className="modal-details-grid">
              <Detail icon={<User size={11} />} label="Name on ID" value={user.verifiedName || user.name} full />
              <Detail icon={<CreditCard size={11} />} label="CNIC" value={fmtCnic(user.cnic)} mono />
              <Detail icon={<Phone size={11} />} label="Phone" value={user.phone} />
              <Detail icon={<MapPin size={11} />} label="Address" value={user.address} full />
              <Detail icon={<User size={11} />} label="Gender" value={genderLabel(user.gender)} />
              <Detail icon={<MapPin size={11} />} label="City"
                value={cityLabel(user) ? cityLabel(user) + (user.cityProvince ? ', ' + user.cityProvince : '') : undefined} />
              <Detail
                icon={<Calendar size={11} />}
                label="Details Submitted"
                value={user.detailsSubmittedAt ? fmtTime(user.detailsSubmittedAt) : 'Not submitted'}
                full
              />
            </div>
            {missingDetails.length > 0 && (
              <p className="verify-hint">
                <Info size={12} /> No {missingText} yet. You can still verify this account below.
              </p>
            )}
          </div>

          {/* ── Account ── */}
          <div className="modal-section">
            <h3 className="modal-section-title"><User size={16} /> Account</h3>
            <div className="modal-details-grid">
              <Detail icon={<User size={11} />} label="Full Name" value={user.name} />
              <Detail icon={<Phone size={11} />} label="Phone" value={user.phone} />
              <Detail
                icon={<Mail size={11} />}
                label="Email"
                full
                value={user.email ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                    {user.email}
                    <span className={user.emailVerified ? 'text-green' : 'text-orange'} style={{ fontSize: '0.72rem', fontWeight: 600 }}>
                      {user.emailVerified ? '✓ verified' : '! unverified'}
                    </span>
                  </span>
                ) : undefined}
              />
              <Detail icon={<UserCheck size={11} />} label="Account Type" value={user.accountType} />
              <Detail
                icon={<Shield size={11} />}
                label="Verification"
                value={<VerifyBadge state={verification} small />}
              />
              <Detail
                icon={<Calendar size={11} />}
                label="Registered"
                value={user.createdAt ? `${fmtTime(user.createdAt)} (${fmtRelative(user.createdAt)})` : undefined}
                full
              />
              <Detail icon={<Hash size={11} />} label="UID" value={uid} mono full />
            </div>
            {!isDeletedAccount(user) && (
              <div className="drawer-actions">
                <button className="dv-revoke-btn" onClick={onEdit}>
                  <UserPen size={16} /> Edit details
                </button>
              </div>
            )}
          </div>

          {/* ── Device & sessions ── */}
          <div className="modal-section">
            <h3 className="modal-section-title"><Smartphone size={16} /> Device &amp; Sessions</h3>
            <div className="modal-details-grid">
              <Detail icon={<Smartphone size={11} />} label="Platform" value={<PlatformBadge platform={platform} />} />
              <Detail icon={<Hash size={11} />} label="Platform Version" value={user.devicePlatformVersion} />
              <Detail icon={<Monitor size={11} />} label="Last Login Device" value={user.lastLoginDevice} />
              <Detail icon={<LogIn size={11} />} label="Login Count" value={user.loginCount != null ? String(user.loginCount) : undefined} />
              <Detail
                icon={<Clock size={11} />}
                label="Last Login"
                value={user.lastLoginAt ? `${fmtTime(user.lastLoginAt)} (${fmtRelative(user.lastLoginAt)})` : undefined}
                full
              />
            </div>
          </div>

          {/* ── Login history (subcollection) ── */}
          <div className="modal-section">
            <h3 className="modal-section-title"><LogIn size={16} /> Login History</h3>
            {loadingLogins ? (
              <div className="loading-row"><Loader size={14} className="spin" /> Loading sessions…</div>
            ) : logins.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '1.2rem 0', color: 'var(--text-secondary)' }}>
                <LogIn size={26} style={{ opacity: 0.3 }} />
                <p style={{ margin: '0.4rem 0 0' }}>No login history recorded.</p>
              </div>
            ) : (
              <div className="login-history-list">
                {logins.map(l => {
                  const lp = (l.platform || '').toLowerCase().includes('ios') ? 'ios'
                    : (l.platform || '').toLowerCase().includes('android') ? 'android' : 'unknown';
                  return (
                    <div key={l.id} className="login-row">
                      <div className={`login-row-icon lr-${lp}`}><Smartphone size={14} /></div>
                      <div className="login-row-body">
                        <div className="login-row-top">
                          <span className="login-event">{l.event || 'login'}</span>
                          {l.method && <span className="login-method">{l.method.replace(/_/g, ' ')}</span>}
                        </div>
                        <div className="login-row-sub">
                          {l.device || [l.manufacturer, l.model].filter(Boolean).join(' ') || 'Unknown device'}
                          {l.platform ? ` · ${platformLabel(lp)}` : ''}
                          {l.osVersion ? ` ${l.osVersion}` : ''}
                          {l.appVersion ? ` · app v${l.appVersion}` : ''}
                        </div>
                      </div>
                      <div className="login-row-time">
                        <span>{fmtTime(l.at)}</span>
                        <span className="lr-rel">{fmtRelative(l.at)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* ── Spending, across in-city, city-to-city and seat bookings ── */}
          <div className="modal-section">
            <h3 className="modal-section-title"><DollarSign size={16} /> Passenger spending</h3>
            <RiderSpending uid={uid} name={user.name || ''} phone={user.phone || ''} />
          </div>

          {/* ── In-city ride counts ── */}
          <div className="modal-section">
            <h3 className="modal-section-title"><Navigation size={16} /> In-city rides</h3>
            {loading ? (
              <div className="loading-row"><Loader size={14} className="spin" /> Calculating…</div>
            ) : (
              <div className="user-stats-row">
                <div className="user-stat-box" style={{ '--stat-color': 'var(--accent-blue)' } as React.CSSProperties}>
                  <Navigation size={18} />
                  <div className="usb-val">{rides.length}</div>
                  <div className="usb-label">Total Rides</div>
                </div>
                <div className="user-stat-box" style={{ '--stat-color': 'var(--accent-green)' } as React.CSSProperties}>
                  <CheckCircle size={18} />
                  <div className="usb-val">{completedCount}</div>
                  <div className="usb-label">Completed</div>
                </div>
                <div className="user-stat-box" style={{ '--stat-color': 'var(--accent-red)' } as React.CSSProperties}>
                  <XCircle size={18} />
                  <div className="usb-val">{cancelledCount}</div>
                  <div className="usb-label">Cancelled</div>
                </div>
              </div>
            )}
          </div>

          {/* ── Ride history ── */}
          <div className="modal-section">
            <h3 className="modal-section-title"><Activity size={16} /> Ride History</h3>
            {loading ? (
              <div className="loading-row" style={{ justifyContent: 'center', padding: '2rem 0' }}>
                <Loader size={20} className="spin" />
                <span>Loading rides…</span>
              </div>
            ) : rides.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2rem 0', color: 'var(--text-secondary)' }}>
                <Navigation size={32} style={{ opacity: 0.3, marginBottom: '0.5rem' }} />
                <p style={{ margin: 0 }}>No rides found for this user.</p>
              </div>
            ) : (
              <div className="ride-history-list">
                {rides.map(ride => {
                  const pickupCoords  = extractCoords(ride.pickup);
                  const dropoffCoords = extractCoords(ride.dropoff);
                  const pickupText    = extractLocation(ride.pickup);
                  const dropoffText   = extractLocation(ride.dropoff);
                  return (
                  <div key={ride.id} className="ride-history-item">
                    <div className="rhi-left">
                      <div className="rhi-route">
                        <span className="dot green-dot" />
                        <span className="rhi-addr">{pickupText.slice(0, 35)}{pickupText.length > 35 ? '…' : ''}</span>
                        {pickupCoords && (
                          <a href={`geo:${pickupCoords.lat},${pickupCoords.lng}?q=${pickupCoords.lat},${pickupCoords.lng}(Pickup)`} className="rhi-map-btn" title={`Open in Maps: ${pickupCoords.lat.toFixed(5)}, ${pickupCoords.lng.toFixed(5)}`}>
                            <MapPin size={12} />
                          </a>
                        )}
                      </div>
                      <div className="rhi-route">
                        <span className="dot red-dot" />
                        <span className="rhi-addr">{dropoffText.slice(0, 35)}{dropoffText.length > 35 ? '…' : ''}</span>
                        {dropoffCoords && (
                          <a href={`geo:${dropoffCoords.lat},${dropoffCoords.lng}?q=${dropoffCoords.lat},${dropoffCoords.lng}(Dropoff)`} className="rhi-map-btn" title={`Open in Maps: ${dropoffCoords.lat.toFixed(5)}, ${dropoffCoords.lng.toFixed(5)}`}>
                            <MapPin size={12} />
                          </a>
                        )}
                      </div>
                      <div className="rhi-time"><Clock size={11} /> {fmtTime(ride.time)}{ride.distance ? <span className="rhi-dist"> · {String(ride.distance)}</span> : ''}</div>
                    </div>
                    <div className="rhi-right">
                      <StatusPill status={ride.status} />
                      <div className="rhi-price">{toNum(ride.price) ? formatPKR(toNum(ride.price)) : '—'}</div>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* ── Suspension ── */}
          <div className="modal-section">
            <h3 className="modal-section-title"><PauseCircle size={16} /> Account status</h3>
            {isDeletedAccount(user) ? (
              <p className="verify-hint" style={{ color: 'var(--accent-red)' }}>
                <Info size={12} /> The user deleted this account from the app
                {user.suspendedAt ? ` on ${fmtTime(user.suspendedAt)}` : ''}. It can't be reactivated or notified.
              </p>
            ) : user.suspended ? (
              <p className="verify-hint" style={{ color: 'var(--accent-red)' }}>
                <Info size={12} /> Suspended {user.suspendedBy === 'self' ? 'by the user from the app' : `by ${user.suspendedBy || 'an admin'}`}
                {user.suspendedAt ? ` on ${fmtTime(user.suspendedAt)}` : ''}. The app shows them only the suspended screen.
              </p>
            ) : (
              <p className="verify-hint"><Info size={12} /> Active.</p>
            )}
            {!isDeletedAccount(user) && (
              <div className="drawer-actions">
                <button
                  className={user.suspended ? 'dv-verify-btn' : 'dv-reject-btn'}
                  onClick={() => { void toggleSuspended(); }}
                  disabled={suspending}
                >
                  {suspending
                    ? <><Loader size={16} className="spin" /> Saving…</>
                    : user.suspended
                      ? <><PlayCircle size={16} /> Reactivate account</>
                      : <><PauseCircle size={16} /> Suspend account</>}
                </button>
                <button className="dv-revoke-btn" onClick={() => onNotify(uid)}>
                  <Bell size={16} /> Notify this user
                </button>
                {canMessage && (
                  <Link className="dv-revoke-btn" to={`/support-chat?uid=${encodeURIComponent(uid)}`}>
                    <MessagesSquare size={16} /> Message in support chat
                  </Link>
                )}
              </div>
            )}
          </div>

          {/* ── Verification actions ── */}
          <div className="verify-action-bar">
            {verification === 'verified' ? (
              <button className="dv-revoke-btn" onClick={() => act('unverified')} disabled={working !== null}>
                {working === 'unverified'
                  ? <><Loader size={16} className="spin" /> Revoking…</>
                  : <><RotateCcw size={16} /> Revoke Verification</>}
              </button>
            ) : (
              <>
                <button className="dv-verify-btn" onClick={() => act('verified')} disabled={working !== null}>
                  {working === 'verified'
                    ? <><Loader size={16} className="spin" /> Verifying…</>
                    : <><ShieldCheck size={16} /> {missingDetails.length ? 'Verify without details' : 'Approve & verify user'}</>}
                </button>
                {hasApplied && verification !== 'rejected' && (
                  <button className="dv-reject-btn" onClick={() => act('rejected')} disabled={working !== null}>
                    {working === 'rejected'
                      ? <><Loader size={16} className="spin" /> Rejecting…</>
                      : <><ShieldX size={16} /> Reject</>}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ─── Main Page ────────────────────────────────────────────────────────────────

/** Two independent filters, so "iOS" and "Verified" can be combined. */
type DeviceFilter = 'all' | 'android' | 'ios';
type StatusFilter = 'all' | 'verified' | 'pending' | 'unverified' | 'suspended';

/** Who the composer can reach from this page: every account that wasn't deleted. */
const toRecipients = (users: UserProfile[]): Recipient[] => users
  .filter(u => !isDeletedAccount(u))
  .map(u => ({
    uid: u.uid || u.id,
    name: u.name || '',
    phone: u.phone || '',
    verified: getVerification(u) === 'verified',
  }));

const DEVICE_LABEL: Record<DeviceFilter, string> = { all: 'All devices', android: 'Android', ios: 'iOS' };
const STATUS_LABEL: Record<StatusFilter, string> = {
  all: 'Any status', verified: 'Verified', pending: 'Pending', unverified: 'Not verified', suspended: 'Suspended',
};

const matchesDevice = (u: UserProfile, f: DeviceFilter) => f === 'all' || getPlatform(u) === f;
const matchesStatus = (u: UserProfile, f: StatusFilter) => {
  switch (f) {
    case 'all': return true;
    case 'verified': return getVerification(u) === 'verified';
    case 'pending': return getVerification(u) === 'pending';
    case 'unverified': return getVerification(u) !== 'verified';
    default: return u.suspended === true && !isDeletedAccount(u);
  }
};

export const Users: React.FC = () => {
  // Recorded as `verifiedBy` so a decision can be traced to the admin who made it.
  const adminLabel = useAdminLabel();
  const canMessage = useCan()('chats');
  const isAdmin = useIsAdmin();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);
  const [search, setSearch] = useState('');
  // null: closed; [] : opened from the header; [uid]: opened from a user's drawer.
  const [notifyFor, setNotifyFor] = useState<{ uids: string[]; kind: ContactKind } | null>(null);
  const [editing, setEditing] = useState<UserProfile | null>(null);
  const [adding, setAdding] = useState(false);
  // Kept in the URL (/users?device=ios&status=verified&city=PK610), so the dashboard's
  // cards can link straight to a filtered list. Older ?filter= links still work.
  const [searchParams, setSearchParams] = useSearchParams();
  const legacy = searchParams.get('filter') ?? '';
  const deviceParam = searchParams.get('device') ?? (legacy in DEVICE_LABEL ? legacy : '');
  const statusParam = searchParams.get('status') ?? (legacy in STATUS_LABEL ? legacy : '');
  const device: DeviceFilter = deviceParam in DEVICE_LABEL ? deviceParam as DeviceFilter : 'all';
  const status: StatusFilter = statusParam in STATUS_LABEL ? statusParam as StatusFilter : 'all';
  const city = searchParams.get('city') ?? '';
  const setFilters = (next: { device?: DeviceFilter; status?: StatusFilter; city?: string }) => {
    const c = next.city ?? city;
    const d = next.device ?? device;
    const st = next.status ?? status;
    setSearchParams({
      ...(d !== 'all' ? { device: d } : {}),
      ...(st !== 'all' ? { status: st } : {}),
      ...(c ? { city: c } : {}),
    }, { replace: true });
  };

  useEffect(() => {
    const fetchUsers = async () => {
      setLoading(true);
      try {
        const snap = await getDocs(collection(db, 'users'));
        const list: UserProfile[] = [];
        snap.forEach(d => list.push({ id: d.id, ...d.data() } as UserProfile));
        // newest registrations first
        list.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
        setUsers(list);
      } catch { /* silent */ }
      finally { setLoading(false); }
    };
    fetchUsers();
  }, []);

  const handleSetStatus = async (userId: string, status: Verification) => {
    try {
      await updateDoc(doc(db, 'users', userId), {
        verificationStatus: status,
        // legacy flag kept in sync so older clients keep working
        isVerified: status === 'verified',
        verificationUpdatedAt: serverTimestamp(),
        verifiedBy: adminLabel,
      });
      const patch = { verificationStatus: status, isVerified: status === 'verified' };
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, ...patch } : u));
      setSelectedUser(prev => prev?.id === userId ? { ...prev, ...patch } : prev);
    } catch (e) {
      console.error(e);
      alert('Could not update verification status.');
    }
  };

  const handleSetSuspended = async (userId: string, suspended: boolean) => {
    try {
      await updateDoc(doc(db, 'users', userId), suspended
        ? { suspended: true, suspendedBy: adminLabel, suspendedAt: serverTimestamp() }
        : { suspended: false });
      const patch: Partial<UserProfile> = suspended
        ? { suspended: true, suspendedBy: adminLabel, suspendedAt: Date.now() }
        : { suspended: false };
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, ...patch } : u));
      setSelectedUser(prev => prev?.id === userId ? { ...prev, ...patch } : prev);
    } catch (e) {
      console.error(e);
      alert('Could not update the account.');
    }
  };

  // Each row counts what choosing it would show, given the other filters.
  const matchesCity = (u: UserProfile) => !city || livesIn(u, city);
  const deviceCounts = Object.fromEntries((Object.keys(DEVICE_LABEL) as DeviceFilter[]).map(d =>
    [d, users.filter(u => matchesDevice(u, d) && matchesStatus(u, status) && matchesCity(u)).length])) as Record<DeviceFilter, number>;
  const statusCounts = Object.fromEntries((Object.keys(STATUS_LABEL) as StatusFilter[]).map(st =>
    [st, users.filter(u => matchesDevice(u, device) && matchesStatus(u, st) && matchesCity(u)).length])) as Record<StatusFilter, number>;

  const filtered = users.filter(u => {
    const q = search.toLowerCase().trim();
    const matchSearch = !q
      || (u.name || '').toLowerCase().includes(q)
      || (u.phone || '').includes(q)
      || (u.email || '').toLowerCase().includes(q)
      || (u.cnic || '').includes(q)
      || cityLabel(u).toLowerCase().includes(q)
      || (u.uid || u.id).toLowerCase().includes(q);
    return matchSearch && matchesDevice(u, device) && matchesStatus(u, status) && matchesCity(u);
  });

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <p>Review profiles, ID details, logins and spending, then verify, message or notify people.</p>
        </div>
        <div className="page-head-actions">
          {canMessage && (
            <button className="page-head-btn secondary" onClick={() => setNotifyFor({ uids: [], kind: 'message' })} disabled={loading}>
              <MessagesSquare size={15} /> Message users
            </button>
          )}
          <button className={`page-head-btn ${isAdmin ? 'secondary' : ''}`} onClick={() => setNotifyFor({ uids: [], kind: 'notification' })} disabled={loading}>
            <Bell size={15} /> Notify users
          </button>
          {isAdmin && (
            <button className="page-head-btn" onClick={() => setAdding(true)} disabled={loading}>
              <UserPlus size={15} /> Add user
            </button>
          )}
        </div>
      </div>

      {/* Filters: device and status combine, e.g. iOS + Not verified */}
      <div className="ride-filter-block">
        <div className="ride-filter-label"><Smartphone size={14} /> Device</div>
        <div className="dv-filter-row">
          {(Object.keys(DEVICE_LABEL) as DeviceFilter[]).map(d => (
            <button
              key={d}
              className={`dv-filter-pill ${device === d ? 'active' : ''}`}
              onClick={() => setFilters({ device: d })}
            >
              {DEVICE_LABEL[d]}
              <span className="dv-pill-count">{deviceCounts[d]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="ride-filter-block">
        <div className="ride-filter-label"><Shield size={14} /> Status</div>
        <div className="dv-filter-row">
          {(Object.keys(STATUS_LABEL) as StatusFilter[]).map(st => (
            <button
              key={st}
              className={`dv-filter-pill ${status === st ? 'active' : ''}`}
              onClick={() => setFilters({ status: st })}
            >
              {STATUS_LABEL[st]}
              <span className="dv-pill-count">{statusCounts[st]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="dv-control-row">
        <CityFilter people={users} value={city} onChange={id => setFilters({ city: id })} />
      </div>

      {/* Search */}
      <div className="users-search-bar">
        <Search size={16} style={{ color: 'var(--text-secondary)' }} />
        <input
          type="text"
          placeholder="Search by name, phone, email, CNIC, city or UID…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="users-search-input"
        />
        {search && (
          <button onClick={() => setSearch('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex' }}>
            <X size={16} />
          </button>
        )}
      </div>

      {loading ? (
        <div className="rides-loading">
          <Loader size={28} className="spin" />
          <p>Loading users…</p>
        </div>
      ) : (
        <div className="users-grid">
          {filtered.map(user => {
            const platform = getPlatform(user);
            const verification = getVerification(user);
            return (
              <div key={user.id} className="user-card" onClick={() => setSelectedUser(user)}>
                <div className="user-avatar">{(user.name || 'U').charAt(0).toUpperCase()}</div>
                <div className="user-card-info">
                  <div className="user-card-name">{user.name || 'Unnamed User'}</div>
                  <div className="user-card-phone">{user.phone || 'No phone'}</div>
                  {user.email && <div className="user-card-email">{user.email}</div>}
                  <div className="user-card-meta">
                    <PlatformBadge platform={platform} />
                    <VerifyBadge state={verification} small />
                    {(user.suspended || isDeletedAccount(user)) && <SuspendedBadge deleted={isDeletedAccount(user)} />}
                    {cityLabel(user) && (
                      <span className="user-os-badge"><MapPin size={10} /> {cityLabel(user)}</span>
                    )}
                    {user.loginCount != null && (
                      <span className="user-os-badge"><LogIn size={10} /> {user.loginCount}</span>
                    )}
                  </div>
                </div>
                <ChevronRight size={16} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
              </div>
            );
          })}
          {filtered.length === 0 && (
            <p style={{ color: 'var(--text-secondary)', gridColumn: '1/-1' }}>
              {search ? 'No users match your search.' : 'No users found.'}
            </p>
          )}
        </div>
      )}

      {selectedUser && (
        <UserHistoryDrawer
          user={selectedUser}
          onClose={() => setSelectedUser(null)}
          onSetStatus={handleSetStatus}
          onSetSuspended={handleSetSuspended}
          onNotify={uid => setNotifyFor({ uids: [uid], kind: 'notification' })}
          onEdit={() => setEditing(selectedUser)}
        />
      )}

      {adding && (
        <AddUser
          onClose={() => setAdding(false)}
          onCreated={user => setUsers(prev => [{ id: user.uid, ...user }, ...prev])}
        />
      )}

      {editing && (
        <UserDetailsEditor
          uid={editing.uid || editing.id}
          user={editing}
          onClose={() => setEditing(null)}
          onSaved={changes => {
            setUsers(prev => prev.map(u => u.id === editing.id ? { ...u, ...changes } : u));
            setSelectedUser(prev => prev?.id === editing.id ? { ...prev, ...changes } : prev);
          }}
        />
      )}

      {notifyFor && (
        <NotifyComposer
          scope="users"
          recipients={toRecipients(users)}
          preselected={notifyFor.uids}
          initialKind={notifyFor.kind}
          noun={{ one: 'user', many: 'users' }}
          segmentLabels={{ verified: 'Verified', unverified: 'Not verified' }}
          onClose={() => setNotifyFor(null)}
        />
      )}
    </div>
  );
};
