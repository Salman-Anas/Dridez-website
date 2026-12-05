import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, CheckCircle, ChevronRight, Eye, EyeOff, KeyRound, Loader, Mail, RefreshCw,
  Search, ShieldCheck, ShieldOff, Trash2, UserCog, UserPlus, Users as UsersIcon, X,
} from 'lucide-react';

import { useAdminLabel } from '../utils/adminAuthContext';
import { formatDateTime } from '../utils/firebaseValues';
import {
  AREAS, MIN_PASSWORD, areaLabel, createEmployee, deleteEmployee, listEmployees, saveEmployee,
  sendEmployeePasswordReset, type Area, type Employee,
} from '../utils/employeeSchema';

// ─── Employees ───────────────────────────────────────────────────────────────
// Admins only. Gives people a portal login that opens only the areas picked
// here; the security rules enforce the same list (utils/employeeSchema.ts).

type Filter = 'active' | 'off' | 'all';

/** A password nobody has to invent: 14 characters, no look-alikes. */
const generatePassword = (): string => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(14));
  return Array.from(bytes, b => chars[b % chars.length]).join('');
};

const AreaChips: React.FC<{ areas: Area[] }> = ({ areas }) =>
  areas.length
    ? <div className="emp-chips">{areas.map(a => <span key={a} className="emp-chip">{areaLabel(a)}</span>)}</div>
    : <span className="cell-dim">No areas</span>;

const StatusPill: React.FC<{ active: boolean }> = ({ active }) => (
  <span className={`emp-status ${active ? 'on' : 'off'}`}>
    {active ? <><ShieldCheck size={12} /> Active</> : <><ShieldOff size={12} /> Switched off</>}
  </span>
);

/* ─── Create / edit ────────────────────────────────────────────────────────── */

const EmployeeEditor: React.FC<{
  employee: Employee | null;
  onClose: () => void;
  onSaved: (employee: Employee, message: string) => void;
  onDeleted: (employee: Employee) => void;
}> = ({ employee, onClose, onSaved, onDeleted }) => {
  const adminLabel = useAdminLabel();
  const isNew = employee === null;
  const [name, setName] = useState(employee?.name ?? '');
  const [email, setEmail] = useState(employee?.email ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [areas, setAreas] = useState<Area[]>(employee?.areas ?? []);
  const [active, setActive] = useState(employee?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [resetState, setResetState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const toggle = (area: Area) =>
    setAreas(prev => (prev.includes(area) ? prev.filter(a => a !== area) : [...prev, area]));
  // Kept in AREAS order so the stored list reads the same as the sidebar.
  const ordered = AREAS.map(a => a.key).filter(a => areas.includes(a));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      if (isNew) {
        const created = await createEmployee({ name, email, password, areas: ordered }, adminLabel);
        onSaved(created, `${created.name} can now sign in with ${created.email}.`);
      } else {
        const saved = await saveEmployee(employee, { name, areas: ordered, active }, adminLabel);
        onSaved(saved, saved.active
          ? `${saved.name}'s access is saved. An open portal picks it up straight away.`
          : `${saved.name}'s access is switched off.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!employee) return;
    setError('');
    setSaving(true);
    try {
      await deleteEmployee(employee);
      onDeleted(employee);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete them. Please try again.');
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!employee) return;
    setError('');
    setResetState('sending');
    try {
      await sendEmployeePasswordReset(employee.email);
      setResetState('sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The reset email could not be sent.');
      setResetState('idle');
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => { if (!saving) onClose(); }}>
      <div className="modal-panel emp-panel" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="emp-title">
        <div className="modal-header">
          <h2 id="emp-title">
            {isNew ? <><UserPlus size={20} /> New employee</> : <><UserCog size={20} /> {employee.name || employee.email}</>}
          </h2>
          <button className="modal-close" onClick={onClose} disabled={saving} aria-label="Close"><X size={20} /></button>
        </div>

        <form className="modal-form" onSubmit={e => { void handleSubmit(e); }}>
          <div className="form-group">
            <label htmlFor="emp-name">Name <span className="required">*</span></label>
            <input id="emp-name" className="form-input" value={name} onChange={e => setName(e.target.value)}
              placeholder="e.g. Saim Ali" autoFocus={isNew} required />
          </div>

          {isNew ? (
            <>
              <div className="form-group">
                <label htmlFor="emp-email">Email <span className="required">*</span></label>
                <input id="emp-email" className="form-input" type="email" value={email}
                  onChange={e => setEmail(e.target.value)} placeholder="saim@dridez.com" autoComplete="off" required />
              </div>
              <div className="form-group">
                <label htmlFor="emp-password">Password <span className="required">*</span></label>
                <div className="emp-password-row">
                  <input id="emp-password" className="form-input mono" type={showPassword ? 'text' : 'password'}
                    value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password"
                    minLength={MIN_PASSWORD} placeholder={`At least ${MIN_PASSWORD} characters`} required />
                  <button type="button" className="emp-icon-btn" onClick={() => setShowPassword(s => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                  <button type="button" className="btn-secondary emp-generate"
                    onClick={() => { setPassword(generatePassword()); setShowPassword(true); }}>
                    <KeyRound size={14} /> Generate
                  </button>
                </div>
                <p className="emp-hint">
                  Give them the email and password yourself; nothing is emailed. They can change it later
                  with a reset email.
                </p>
              </div>
            </>
          ) : (
            <div className="form-group">
              <label>Sign-in email</label>
              <div className="emp-readonly">
                <span className="mono">{employee.email}</span>
                <button type="button" className="btn-secondary emp-reset" onClick={() => { void handleReset(); }}
                  disabled={resetState !== 'idle' || saving}>
                  {resetState === 'sending' ? <><Loader size={14} className="spin" /> Sending…</>
                    : resetState === 'sent' ? <><CheckCircle size={14} /> Reset email sent</>
                    : <><Mail size={14} /> Send password reset</>}
                </button>
              </div>
            </div>
          )}

          <fieldset className="form-group emp-areas-group">
            <legend className="emp-legend">
              <span>What they can open</span>
              <span className="emp-legend-actions">
                <button type="button" onClick={() => setAreas(AREAS.map(a => a.key))}>Select all</button>
                <button type="button" onClick={() => setAreas([])}>Clear</button>
              </span>
            </legend>
            <div className="emp-areas">
              {AREAS.map(a => (
                <label key={a.key} className={`emp-area ${areas.includes(a.key) ? 'checked' : ''}`}>
                  <input type="checkbox" checked={areas.includes(a.key)} onChange={() => toggle(a.key)} />
                  <span className="emp-area-text">
                    <strong>{a.label}</strong>
                    <span>{a.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="emp-hint">
              Every employee also sees the Dashboard sections of their areas. Tasks and this page stay admin-only.
            </p>
          </fieldset>

          {!isNew && (
            <label className={`emp-switch ${active ? 'on' : ''}`}>
              <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />
              <span className="emp-switch-track"><span className="emp-switch-thumb" /></span>
              <span className="emp-switch-text">
                <strong>{active ? 'Access on' : 'Access switched off'}</strong>
                <span>{active
                  ? 'They can sign in and use the areas above.'
                  : 'They are signed out of the portal and every read or write is refused. Their login stays, so you can switch it back on.'}</span>
              </span>
            </label>
          )}

          {!isNew && (
            <div className="emp-delete">
              {confirmDelete ? (
                <>
                  <p>
                    <strong>Delete {employee.name || employee.email}?</strong> They lose all access right
                    away and leave this list. This can't be undone. Their sign-in login stays in Firebase
                    with no access; delete it in the Firebase console (Authentication) to use this email again.
                  </p>
                  <div className="emp-delete-actions">
                    <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(false)} disabled={saving}>
                      Keep
                    </button>
                    <button type="button" className="emp-delete-btn" onClick={() => { void handleDelete(); }} disabled={saving}>
                      {saving ? <><Loader size={14} className="spin" /> Deleting…</> : <><Trash2 size={14} /> Yes, delete</>}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p>To keep their record and turn them back on later, switch their access off instead.</p>
                  <button type="button" className="emp-delete-btn ghost" onClick={() => setConfirmDelete(true)} disabled={saving}>
                    <Trash2 size={14} /> Delete employee
                  </button>
                </>
              )}
            </div>
          )}

          {error && (
            <div className="rate-alert rate-alert-error emp-error" role="alert">
              <AlertCircle size={18} /><div><p>{error}</p></div>
            </div>
          )}

          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? <><Loader size={15} className="spin" /> Saving…</> : isNew ? 'Create employee' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ─── Page ─────────────────────────────────────────────────────────────────── */

export const Employees: React.FC = () => {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState<Filter>('active');
  const [search, setSearch] = useState('');
  // undefined: closed; null: a new employee.
  const [editing, setEditing] = useState<Employee | null | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      setEmployees(await listEmployees());
    } catch (e) {
      console.error(e);
      setLoadError('Could not load employees. Confirm the latest security rules are deployed.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => ({
    active: employees.filter(e => e.active).length,
    off: employees.filter(e => !e.active).length,
    all: employees.length,
  }), [employees]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter(e => {
      if (filter === 'active' && !e.active) return false;
      if (filter === 'off' && e.active) return false;
      return !q || [e.name, e.email].some(v => v.toLowerCase().includes(q));
    });
  }, [employees, filter, search]);

  const handleSaved = (saved: Employee, message: string) => {
    setEmployees(prev => {
      const rest = prev.filter(e => e.uid !== saved.uid);
      return [...rest, saved].sort((a, b) =>
        Number(b.active) - Number(a.active) || (a.name || a.email).localeCompare(b.name || b.email));
    });
    setEditing(undefined);
    setToast(message);
    setTimeout(() => setToast(null), 4000);
  };

  const handleDeleted = (deleted: Employee) => {
    setEmployees(prev => prev.filter(e => e.uid !== deleted.uid));
    setEditing(undefined);
    setToast(`${deleted.name || deleted.email} is deleted and can no longer open the portal.`);
    setTimeout(() => setToast(null), 4000);
  };

  const cards: { key: Filter; label: string; color: string; icon: React.ReactNode }[] = [
    { key: 'active', label: 'Active', color: 'var(--accent-green)', icon: <ShieldCheck size={22} /> },
    { key: 'off', label: 'Switched off', color: 'var(--accent-orange)', icon: <ShieldOff size={22} /> },
    { key: 'all', label: 'All employees', color: 'var(--accent-blue)', icon: <UsersIcon size={22} /> },
  ];

  return (
    <div className="rides-page">
      {toast && (
        <div className="settings-toast toast-success">
          <CheckCircle size={18} /><span>{toast}</span>
        </div>
      )}

      <div className="page-head">
        <div>
          <h1>Employees</h1>
          <p>Staff who sign in to this portal and see only the areas you give them. The database rules enforce the same limits.</p>
        </div>
        <div className="page-head-actions">
          <button className="page-head-btn secondary" onClick={() => { void load(); }} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
          </button>
          <button className="page-head-btn" onClick={() => setEditing(null)}>
            <UserPlus size={15} /> Add employee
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
          placeholder="Search by name or email…"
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
          <div><strong>Employees could not be loaded</strong><p>{loadError}</p></div>
        </div>
      )}

      {loading ? (
        <div className="rides-loading">
          <Loader size={32} className="spin" />
          <p>Loading employees…</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="rides-empty">
          <UserCog size={40} style={{ color: 'var(--text-secondary)', marginBottom: '1rem' }} />
          <p>
            {employees.length === 0
              ? 'No employees yet. Add one to give someone a login that opens only the pages they need.'
              : 'Nobody matches this filter.'}
          </p>
        </div>
      ) : (
        <div className="rides-table-wrapper">
          <table className="rides-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Can open</th>
                <th>Status</th>
                <th>Last changed</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {visible.map(e => (
                <tr key={e.uid} className="ride-row" onClick={() => setEditing(e)}>
                  <td>
                    <div className="tk-cell-title">{e.name || '—'}</div>
                    <div className="cell-dim mono emp-email">{e.email}</div>
                  </td>
                  <td><AreaChips areas={e.areas} /></td>
                  <td><StatusPill active={e.active} /></td>
                  <td className="cell-dim">
                    {formatDateTime(e.updatedAt ?? e.createdAt)}
                    {e.updatedBy && <div className="emp-by">by {e.updatedBy}</div>}
                  </td>
                  <td><ChevronRight size={16} style={{ color: 'var(--text-secondary)' }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing !== undefined && (
        <EmployeeEditor
          employee={editing}
          onClose={() => setEditing(undefined)}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
        />
      )}
    </div>
  );
};

export default Employees;
