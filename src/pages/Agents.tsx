import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, Car, CheckCircle, ChevronRight, Loader, MapPin, Pencil, RefreshCw, Search,
  ShieldCheck, ShieldOff, Shuffle, Tag, Trash2, UserPlus, Users as UsersIcon, Handshake, X,
} from 'lucide-react';

import { useAdminLabel } from '../utils/adminAuthContext';
import { formatDateOnly, formatDateTime } from '../utils/firebaseValues';
import { DISTRICT_LIST } from '../data/districts';
import {
  deleteAgent, isDriver, listAgents, listPeople, normalizeCode, peopleByAgent, saveAgent, suggestCode,
  type Agent, type AgentKind, type DriverState, type Person,
} from '../utils/agentSchema';

// ─── Agents ──────────────────────────────────────────────────────────────────
// Admins only. Each agent covers a whole district or holds a referral code;
// this page counts the passengers and drivers who signed up through them
// (utils/agentSchema.ts says who counts for whom).

type Filter = 'all' | 'district' | 'code';

/** Districts grouped by province, for the picker. */
const PROVINCES = Array.from(
  DISTRICT_LIST.reduce((m, d) => m.set(d.province, [...(m.get(d.province) ?? []), d]), new Map<string, typeof DISTRICT_LIST>()),
).sort(([a], [b]) => a.localeCompare(b))
  .map(([province, list]) => [province, [...list].sort((a, b) => a.name.localeCompare(b.name))] as const);

const DRIVER_LABEL: Record<DriverState, string> = {
  approved: 'Approved', pending: 'Applied', rejected: 'Rejected', none: '',
};

const Patch: React.FC<{ agent: Agent }> = ({ agent }) =>
  agent.kind === 'district'
    ? <span className="emp-chip"><MapPin size={11} style={{ verticalAlign: '-1px' }} /> {agent.district || '—'}</span>
    : <span className="emp-chip mono"><Tag size={11} style={{ verticalAlign: '-1px' }} /> {agent.code || '—'}</span>;

const StatusPill: React.FC<{ active: boolean }> = ({ active }) => (
  <span className={`emp-status ${active ? 'on' : 'off'}`}>
    {active ? <><ShieldCheck size={12} /> Active</> : <><ShieldOff size={12} /> Switched off</>}
  </span>
);

/* ─── Create / edit ────────────────────────────────────────────────────────── */

const AgentEditor: React.FC<{
  agent: Agent | null;
  agents: Agent[];
  onClose: () => void;
  onSaved: (agent: Agent, message: string) => void;
  onDeleted: (agent: Agent) => void;
}> = ({ agent, agents, onClose, onSaved, onDeleted }) => {
  const adminLabel = useAdminLabel();
  const isNew = agent === null;
  const [name, setName] = useState(agent?.name ?? '');
  const [phone, setPhone] = useState(agent?.phone ?? '');
  const [kind, setKind] = useState<AgentKind>(agent?.kind ?? 'code');
  const [districtId, setDistrictId] = useState(agent?.districtId ?? '');
  const [code, setCode] = useState(agent?.code ?? '');
  const [active, setActive] = useState(agent?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  /** District id → the other agent who already has it. */
  const taken = useMemo(() => new Map(
    agents.filter(a => a.kind === 'district' && a.id !== agent?.id).map(a => [a.districtId, a.name]),
  ), [agents, agent]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const saved = await saveAgent(agent, { name, phone, kind, districtId, code, active }, adminLabel, agents);
      const patch = saved.kind === 'district'
        ? `everyone who signs up in ${saved.district} counts for them`
        : `people who enter ${saved.code} count for them`;
      onSaved(saved, saved.active ? `${saved.name} is saved: ${patch}.` : `${saved.name} is saved and switched off.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!agent) return;
    setError('');
    setSaving(true);
    try {
      await deleteAgent(agent);
      onDeleted(agent);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the agent. Please try again.');
      setSaving(false);
    }
  };

  const codeChanged = !isNew && agent.kind === 'code' && agent.code && (kind !== 'code' || normalizeCode(code) !== agent.code);

  return (
    <div className="modal-backdrop" onClick={() => { if (!saving) onClose(); }}>
      <div className="modal-panel emp-panel" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="agent-title">
        <div className="modal-header">
          <h2 id="agent-title">
            {isNew ? <><UserPlus size={20} /> New agent</> : <><Handshake size={20} /> {agent.name}</>}
          </h2>
          <button className="modal-close" onClick={onClose} disabled={saving} aria-label="Close"><X size={20} /></button>
        </div>

        <form className="modal-form" onSubmit={e => { void handleSubmit(e); }}>
          <div className="form-group">
            <label htmlFor="agent-name">Name <span className="required">*</span></label>
            <input id="agent-name" className="form-input" value={name} onChange={e => setName(e.target.value)}
              placeholder="e.g. Ali Raza" autoFocus={isNew} required />
          </div>
          <div className="form-group">
            <label htmlFor="agent-phone">Phone <span className="required">*</span></label>
            <input id="agent-phone" className="form-input mono" inputMode="numeric" value={phone}
              onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 11))} placeholder="03001234567" required />
          </div>

          <fieldset className="form-group emp-areas-group">
            <legend className="emp-legend"><span>Who counts for this agent</span></legend>
            <div className="emp-areas">
              <label className={`emp-area ${kind === 'code' ? 'checked' : ''}`}>
                <input type="radio" name="agent-kind" checked={kind === 'code'} onChange={() => setKind('code')} />
                <span className="emp-area-text">
                  <strong>Referral code</strong>
                  <span>Only passengers and drivers who enter their code when they sign up.</span>
                </span>
              </label>
              <label className={`emp-area ${kind === 'district' ? 'checked' : ''}`}>
                <input type="radio" name="agent-kind" checked={kind === 'district'} onChange={() => setKind('district')} />
                <span className="emp-area-text">
                  <strong>Whole district</strong>
                  <span>Everyone whose city is that district. No code.</span>
                </span>
              </label>
            </div>
          </fieldset>

          {kind === 'code' ? (
            <div className="form-group">
              <label htmlFor="agent-code">Referral code <span className="required">*</span></label>
              <div className="emp-password-row">
                <input id="agent-code" className="form-input mono" value={code}
                  onChange={e => setCode(normalizeCode(e.target.value))} placeholder="e.g. ALI123" maxLength={16} required />
                <button type="button" className="btn-secondary emp-generate" onClick={() => setCode(suggestCode(name))}>
                  <Shuffle size={14} /> Suggest
                </button>
              </div>
              <p className="emp-hint">
                3 to 16 letters and numbers. People type it in the app's sign-up form, or on their first
                driver application.
                {codeChanged && <> The old code <span className="mono">{agent.code}</span> stops working when you save;
                  people who already used it stay with this agent.</>}
              </p>
            </div>
          ) : (
            <div className="form-group">
              <label htmlFor="agent-district">District <span className="required">*</span></label>
              <select id="agent-district" className="form-input" value={districtId}
                onChange={e => setDistrictId(e.target.value)} required>
                <option value="">Choose a district…</option>
                {PROVINCES.map(([province, list]) => (
                  <optgroup key={province} label={province}>
                    {list.map(d => (
                      <option key={d.id} value={d.id} disabled={taken.has(d.id)}>
                        {d.name}{taken.has(d.id) ? ` — ${taken.get(d.id)}` : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <p className="emp-hint">
                The city people choose at sign-up. Someone in this district who used another agent's code
                counts for that agent instead.
              </p>
            </div>
          )}

          <label className={`emp-switch ${active ? 'on' : ''}`}>
            <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />
            <span className="emp-switch-track"><span className="emp-switch-thumb" /></span>
            <span className="emp-switch-text">
              <strong>{active ? 'Active' : 'Switched off'}</strong>
              <span>{active
                ? 'Their code works in the app.'
                : 'Their code is refused at sign-up. The people they already brought stay theirs.'}</span>
            </span>
          </label>

          {!isNew && (
            <div className="emp-delete">
              {confirmDelete ? (
                <>
                  <p>
                    <strong>Delete {agent.name}?</strong> Their code stops working and they leave this list.
                    The accounts they brought keep their referral code. This can't be undone.
                  </p>
                  <div className="emp-delete-actions">
                    <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(false)} disabled={saving}>Keep</button>
                    <button type="button" className="emp-delete-btn" onClick={() => { void handleDelete(); }} disabled={saving}>
                      {saving ? <><Loader size={14} className="spin" /> Deleting…</> : <><Trash2 size={14} /> Yes, delete</>}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p>To keep their record, switch them off instead.</p>
                  <button type="button" className="emp-delete-btn ghost" onClick={() => setConfirmDelete(true)} disabled={saving}>
                    <Trash2 size={14} /> Delete agent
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
              {saving ? <><Loader size={15} className="spin" /> Saving…</> : isNew ? 'Create agent' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ─── One agent's people ───────────────────────────────────────────────────── */

const AgentPeople: React.FC<{
  agent: Agent;
  people: Person[];
  onClose: () => void;
  onEdit: () => void;
}> = ({ agent, people, onClose, onEdit }) => {
  const [tab, setTab] = useState<'users' | 'drivers'>('users');
  const passengers = people.filter(p => !isDriver(p));
  const drivers = people.filter(isDriver);
  const shown = tab === 'users' ? passengers : drivers;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel agent-people-panel" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="agent-people-title">
        <div className="modal-header">
          <h2 id="agent-people-title"><Handshake size={20} /> {agent.name}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>

        <div className="modal-form">
          <div className="agent-people-meta">
            <Patch agent={agent} />
            <StatusPill active={agent.active} />
            <span className="cell-dim mono">{agent.phone}</span>
            <button className="btn-secondary emp-generate agent-edit-btn" onClick={onEdit}>
              <Pencil size={14} /> Edit agent
            </button>
          </div>

          <div className="agent-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'users'} className={tab === 'users' ? 'on' : ''} onClick={() => setTab('users')}>
              <UsersIcon size={14} /> Users <strong>{passengers.length}</strong>
            </button>
            <button role="tab" aria-selected={tab === 'drivers'} className={tab === 'drivers' ? 'on' : ''} onClick={() => setTab('drivers')}>
              <Car size={14} /> Drivers <strong>{drivers.length}</strong>
            </button>
          </div>

          {shown.length === 0 ? (
            <p className="emp-hint agent-empty">
              {tab === 'users' ? 'No users registered through this agent yet.' : 'No drivers registered through this agent yet.'}
            </p>
          ) : (
            <div className="rides-table-wrapper agent-people-table">
              <table className="rides-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Phone</th>
                    <th>City</th>
                    {tab === 'drivers' && <th>Driver</th>}
                    <th>Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(p => (
                    <tr key={p.id}>
                      <td>
                        <div className="tk-cell-title">{p.name || '—'}</div>
                        {p.referralCode && <div className="cell-dim mono emp-email">{p.referralCode}</div>}
                      </td>
                      <td className="mono">{p.phone || '—'}</td>
                      <td>{p.city || '—'}</td>
                      {tab === 'drivers' && <td>{DRIVER_LABEL[p.driverState]}</td>}
                      <td className="cell-dim">{p.joinedAt ? formatDateOnly(p.joinedAt) : '—'}</td>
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

export const Agents: React.FC = () => {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  // undefined: closed; null: a new agent.
  const [editing, setEditing] = useState<Agent | null | undefined>(undefined);
  const [viewing, setViewing] = useState<Agent | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [a, p] = await Promise.all([listAgents(), listPeople()]);
      setAgents(a);
      setPeople(p);
    } catch (e) {
      console.error(e);
      setLoadError('Could not load agents. Confirm the latest security rules are deployed.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const byAgent = useMemo(() => peopleByAgent(people, agents), [people, agents]);

  const counts = useMemo(() => ({
    all: agents.length,
    district: agents.filter(a => a.kind === 'district').length,
    code: agents.filter(a => a.kind === 'code').length,
  }), [agents]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents.filter(a => {
      if (filter !== 'all' && a.kind !== filter) return false;
      return !q || [a.name, a.phone, a.code, a.district].some(v => v.toLowerCase().includes(q));
    });
  }, [agents, filter, search]);

  const flash = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 4000);
  };

  const handleSaved = (saved: Agent, message: string) => {
    setAgents(prev => [...prev.filter(a => a.id !== saved.id), saved]
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)));
    setEditing(undefined);
    flash(message);
  };

  const handleDeleted = (deleted: Agent) => {
    setAgents(prev => prev.filter(a => a.id !== deleted.id));
    setEditing(undefined);
    flash(`${deleted.name} is deleted.`);
  };

  const cards: { key: Filter; label: string; color: string; icon: React.ReactNode }[] = [
    { key: 'all', label: 'All agents', color: 'var(--accent-blue)', icon: <Handshake size={22} /> },
    { key: 'district', label: 'District agents', color: 'var(--accent-green)', icon: <MapPin size={22} /> },
    { key: 'code', label: 'Code agents', color: 'var(--accent-orange)', icon: <Tag size={22} /> },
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
          <h1>Agents</h1>
          <p>
            Give an agent a whole district or a referral code, and see the users and drivers who
            registered through them.
          </p>
        </div>
        <div className="page-head-actions">
          <button className="page-head-btn secondary" onClick={() => { void load(); }} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
          </button>
          <button className="page-head-btn" onClick={() => setEditing(null)}>
            <UserPlus size={15} /> Add agent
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
          placeholder="Search by name, phone, code or district…"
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
          <div><strong>Agents could not be loaded</strong><p>{loadError}</p></div>
        </div>
      )}

      {loading ? (
        <div className="rides-loading">
          <Loader size={32} className="spin" />
          <p>Loading agents…</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="rides-empty">
          <Handshake size={40} style={{ color: 'var(--text-secondary)', marginBottom: '1rem' }} />
          <p>
            {agents.length === 0
              ? 'No agents yet. Add one and give them a district or a referral code.'
              : 'No agent matches this filter.'}
          </p>
        </div>
      ) : (
        <div className="rides-table-wrapper">
          <table className="rides-table">
            <thead>
              <tr>
                <th>Agent</th>
                <th>District / code</th>
                <th className="num">Users</th>
                <th className="num">Drivers</th>
                <th>Status</th>
                <th>Last changed</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {visible.map(a => {
                const mine = byAgent.get(a.id) ?? [];
                const drivers = mine.filter(isDriver).length;
                return (
                  <tr key={a.id} className="ride-row" onClick={() => setViewing(a)}>
                    <td>
                      <div className="tk-cell-title">{a.name || '—'}</div>
                      <div className="cell-dim mono emp-email">{a.phone}</div>
                    </td>
                    <td><Patch agent={a} /></td>
                    <td className="num"><strong>{mine.length - drivers}</strong></td>
                    <td className="num"><strong>{drivers}</strong></td>
                    <td><StatusPill active={a.active} /></td>
                    <td className="cell-dim">
                      {formatDateTime(a.updatedAt ?? a.createdAt)}
                      {a.updatedBy && <div className="emp-by">by {a.updatedBy}</div>}
                    </td>
                    <td><ChevronRight size={16} style={{ color: 'var(--text-secondary)' }} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {viewing && (
        <AgentPeople
          agent={viewing}
          people={byAgent.get(viewing.id) ?? []}
          onClose={() => setViewing(null)}
          onEdit={() => { setEditing(viewing); setViewing(null); }}
        />
      )}

      {editing !== undefined && (
        <AgentEditor
          agent={editing}
          agents={agents}
          onClose={() => setEditing(undefined)}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
        />
      )}
    </div>
  );
};

export default Agents;
