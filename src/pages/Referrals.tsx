import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, Car, CheckCircle, ChevronRight, Gift, Loader, RefreshCw, Search, Tag, X,
} from 'lucide-react';

import { formatDateOnly } from '../utils/firebaseValues';
import type { DriverState } from '../utils/agentSchema';
import { listReferrers, type Referrer } from '../utils/referralSchema';

// ─── Referrals ───────────────────────────────────────────────────────────────
// Users who have their own promo code, and the drivers who registered with
// it (utils/referralSchema.ts). Read only. Agents' codes are on the Agents page.

type Filter = 'all' | 'withDrivers' | 'withApproved';

// Using a code means they applied to drive, even if the application status
// isn't on the account yet.
const DRIVER_LABEL: Record<DriverState, string> = {
  approved: 'Approved', pending: 'Applied', rejected: 'Rejected', none: 'Applied',
};

const DriverPill: React.FC<{ state: DriverState }> = ({ state }) => (
  <span className={`emp-status ${state === 'approved' ? 'on' : 'off'}`}>
    {state === 'approved' && <CheckCircle size={12} />} {DRIVER_LABEL[state]}
  </span>
);

/* ─── One user's drivers ───────────────────────────────────────────────────── */

const ReferrerDrivers: React.FC<{ referrer: Referrer; onClose: () => void }> = ({ referrer, onClose }) => {
  const { owner, drivers, approved } = referrer;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel agent-people-panel" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="referrer-title">
        <div className="modal-header">
          <h2 id="referrer-title"><Gift size={20} /> {owner.name || 'Unnamed user'}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>

        <div className="modal-form">
          <div className="agent-people-meta">
            <span className="emp-chip mono"><Tag size={11} style={{ verticalAlign: '-1px' }} /> {owner.promoCode}</span>
            {owner.phone && <span className="cell-dim mono">{owner.phone}</span>}
            {owner.email && <span className="cell-dim">{owner.email}</span>}
            {owner.promoCreatedAt > 0 && <span className="cell-dim">Code since {formatDateOnly(owner.promoCreatedAt)}</span>}
          </div>

          <h3 className="modal-section-title">
            <Car size={16} /> Registered drivers: {drivers.length}
            <span className="cell-dim" style={{ fontWeight: 400 }}>· {approved} approved</span>
          </h3>

          {drivers.length === 0 ? (
            <p className="emp-hint agent-empty">No driver has registered with this code yet.</p>
          ) : (
            <div className="rides-table-wrapper agent-people-table">
              <table className="rides-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Phone</th>
                    <th>City</th>
                    <th>Driver</th>
                    <th>Used the code</th>
                  </tr>
                </thead>
                <tbody>
                  {drivers.map(d => (
                    <tr key={d.id}>
                      <td>
                        <div className="tk-cell-title">{d.name || '—'}</div>
                        {d.email && <div className="cell-dim emp-email">{d.email}</div>}
                      </td>
                      <td className="mono">{d.phone || '—'}</td>
                      <td>{d.city || '—'}</td>
                      <td><DriverPill state={d.driverState} /></td>
                      <td className="cell-dim">{formatDateOnly(d.promoAt || d.joinedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ─── Page ─────────────────────────────────────────────────────────────────── */

export const Referrals: React.FC = () => {
  const [referrers, setReferrers] = useState<Referrer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [viewing, setViewing] = useState<Referrer | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      setReferrers(await listReferrers());
    } catch (e) {
      console.error(e);
      setLoadError('Could not load referrals. Check the connection and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => ({
    all: referrers.length,
    withDrivers: referrers.filter(r => r.drivers.length > 0).length,
    withApproved: referrers.filter(r => r.approved > 0).length,
  }), [referrers]);

  const totals = useMemo(() => ({
    drivers: referrers.reduce((n, r) => n + r.drivers.length, 0),
    approved: referrers.reduce((n, r) => n + r.approved, 0),
  }), [referrers]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const flatQ = q.replace(/[^a-z0-9]/g, '');
    return referrers.filter(r => {
      if (filter === 'withDrivers' && r.drivers.length === 0) return false;
      if (filter === 'withApproved' && r.approved === 0) return false;
      if (!q) return true;
      const { owner } = r;
      return [owner.name, owner.phone, owner.email, owner.id].some(v => v.toLowerCase().includes(q))
        || (!!flatQ && owner.promoCode.toLowerCase().replace(/[^a-z0-9]/g, '').includes(flatQ));
    });
  }, [referrers, filter, search]);

  const cards: { key: Filter; label: string; color: string; icon: React.ReactNode }[] = [
    { key: 'all', label: 'Users with a code', color: 'var(--accent-blue)', icon: <Gift size={22} /> },
    { key: 'withDrivers', label: 'Brought a driver', color: 'var(--accent-orange)', icon: <Car size={22} /> },
    { key: 'withApproved', label: 'Brought an approved driver', color: 'var(--accent-green)', icon: <CheckCircle size={22} /> },
  ];

  return (
    <div className="rides-page">
      <div className="page-head">
        <div>
          <h1>Referrals</h1>
          <p>
            Users who have their own promo code, and the drivers who registered with it.
            {!loading && ` ${totals.drivers} drivers registered with a code so far, ${totals.approved} approved.`}
          </p>
        </div>
        <div className="page-head-actions">
          <button className="page-head-btn secondary" onClick={() => { void load(); }} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      <div className="rides-filter-grid emp-filter-grid">
        {cards.map(card => (
          <button
            key={card.key}
            className={`rides-stat-card ${filter === card.key ? 'selected' : ''}`}
            style={{ '--card-color': card.color } as React.CSSProperties}
            onClick={() => setFilter(card.key)}
          >
            <div className="rsc-icon">{card.icon}</div>
            <div className="rsc-body">
              <div className="rsc-count">
                {loading
                  ? <span className="loading-pulse" style={{ height: '1.6rem', width: '2.5rem', display: 'inline-block' }} />
                  : counts[card.key]}
              </div>
              <div className="rsc-label">{card.label}</div>
            </div>
            {filter === card.key && <div className="rsc-active-bar" />}
          </button>
        ))}
      </div>

      <div className="users-search-bar" style={{ marginBottom: '1.5rem' }}>
        <Search size={16} style={{ color: 'var(--text-secondary)' }} />
        <input
          className="users-search-input"
          placeholder="Search by name, phone, email or code…"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        {search && (
          <button className="emp-icon-btn bare" onClick={() => setSearch('')} aria-label="Clear search">
            <X size={15} />
          </button>
        )}
      </div>

      {loadError && (
        <div className="rate-alert rate-alert-error">
          <AlertCircle size={20} />
          <div><strong>Referrals could not be loaded</strong><p>{loadError}</p></div>
        </div>
      )}

      {loading ? (
        <div className="rides-loading">
          <Loader size={32} className="spin" />
          <p>Loading referrals…</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="rides-empty">
          <Gift size={40} style={{ color: 'var(--text-secondary)', marginBottom: '1rem' }} />
          <p>
            {referrers.length === 0
              ? 'No user has a promo code yet. Users get one in the app\'s menu.'
              : 'No user matches this filter.'}
          </p>
        </div>
      ) : (
        <div className="rides-table-wrapper">
          <table className="rides-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Code</th>
                <th className="num">Drivers</th>
                <th className="num">Approved</th>
                <th>Code since</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {visible.map(r => (
                <tr key={r.owner.id} className="ride-row" onClick={() => setViewing(r)}>
                  <td>
                    <div className="tk-cell-title">{r.owner.name || '—'}</div>
                    <div className="cell-dim mono emp-email">{r.owner.phone || r.owner.email}</div>
                  </td>
                  <td><span className="emp-chip mono"><Tag size={11} style={{ verticalAlign: '-1px' }} /> {r.owner.promoCode}</span></td>
                  <td className="num"><strong>{r.drivers.length}</strong></td>
                  <td className="num"><strong>{r.approved}</strong></td>
                  <td className="cell-dim">{r.owner.promoCreatedAt ? formatDateOnly(r.owner.promoCreatedAt) : '—'}</td>
                  <td><ChevronRight size={16} style={{ color: 'var(--text-secondary)' }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {viewing && <ReferrerDrivers referrer={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
};

export default Referrals;
