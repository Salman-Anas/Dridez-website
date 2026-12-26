import React, { useState } from 'react';
import { AlertCircle, CheckCircle, Copy, Eye, EyeOff, KeyRound, Loader, UserPlus, X } from 'lucide-react';
import { CityGenderFields } from './CityGenderFields';
import { normalizeCode } from '../utils/agentSchema';
import { useAdminLabel } from '../utils/adminAuthContext';
import { createUser, MIN_USER_PASSWORD, type NewUserInput } from '../utils/newUserSchema';
import { generatePassword } from '../utils/password';

type NewUser = Awaited<ReturnType<typeof createUser>>;

const EMPTY: NewUserInput = {
  verifiedName: '', phone: '', cnic: '', address: '', gender: '', cityId: '',
  email: '', password: '', referralCode: '', verified: false,
};

/**
 * An admin makes someone's account for them: the app's sign-up form, on the
 * portal (utils/newUserSchema.ts). Ends on the sign-in details, because the
 * password can't be looked up again.
 */
export const AddUser: React.FC<{
  onClose: () => void;
  onCreated: (user: NewUser) => void;
}> = ({ onClose, onCreated }) => {
  const adminLabel = useAdminLabel();
  const [form, setForm] = useState<NewUserInput>(EMPTY);
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<NewUser | null>(null);
  const [copied, setCopied] = useState(false);

  const set = (changes: Partial<NewUserInput>) => {
    setError(null);
    setForm(f => ({ ...f, ...changes }));
  };

  const field = (key: 'verifiedName' | 'phone' | 'cnic' | 'address' | 'email' | 'password') => ({
    id: `au-${key}`,
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ [key]: e.target.value }),
    disabled: saving,
  });

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const user = await createUser(form, adminLabel);
      onCreated(user);
      setMade(user);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the account.');
    } finally {
      setSaving(false);
    }
  };

  const copy = async () => {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(`Email: ${made.email}\nPassword: ${form.password}`);
      setCopied(true);
    } catch { /* no clipboard access: the details are on screen to copy by hand */ }
  };

  return (
    <div className="modal-overlay" onClick={() => { if (!saving && made) onClose(); }}>
      <form
        className="modal-drawer nt-drawer ue-drawer"
        role="dialog" aria-modal="true" aria-labelledby="au-title"
        onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); if (made) onClose(); else void save(); }}
      >
        <div className="modal-header nt-header">
          <div className="nt-header-title">
            <span className="nt-header-icon"><UserPlus size={15} /></span>
            <h2 id="au-title">Add user</h2>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} disabled={saving} aria-label="Close"><X size={16} /></button>
        </div>

        {made ? (
          <div className="modal-body nt-body">
            <section className="nt-block" role="status">
              <p className="au-done"><CheckCircle size={18} /> {made.name}&apos;s account is ready.</p>
              <span className="nt-label">Email</span>
              <div className="au-value mono">{made.email}</div>
              <span className="nt-label ue-gap">Password</span>
              <div className="au-value mono">{form.password}</div>
              <button type="button" className="btn-secondary emp-generate ue-gap" onClick={() => { void copy(); }}>
                {copied ? <><CheckCircle size={14} /> Copied</> : <><Copy size={14} /> Copy both</>}
              </button>
              <p className="nt-hint">
                Give these to them yourself; nothing is emailed. The password can&apos;t be shown again after you
                close this, but they can reset it with “Forgot password?” in the app.
              </p>
            </section>
          </div>
        ) : (
          <div className="modal-body nt-body">
            <section className="nt-block">
              <label className="nt-label" htmlFor="au-email">Email</label>
              <input className="form-input" type="email" autoComplete="off" required {...field('email')} />
              <label className="nt-label ue-gap" htmlFor="au-password">Password</label>
              <div className="emp-password-row">
                <input className="form-input" type={showPassword ? 'text' : 'password'} autoComplete="new-password"
                  minLength={MIN_USER_PASSWORD} placeholder={`At least ${MIN_USER_PASSWORD} characters`} required {...field('password')} />
                <button type="button" className="emp-icon-btn" onClick={() => setShowPassword(s => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
                <button type="button" className="btn-secondary emp-generate" disabled={saving}
                  onClick={() => { set({ password: generatePassword() }); setShowPassword(true); }}>
                  <KeyRound size={14} /> Generate
                </button>
              </div>
              <p className="nt-hint">They sign in to the app with these.</p>
            </section>

            <section className="nt-block">
              <label className="nt-label" htmlFor="au-verifiedName">Name on ID</label>
              <input className="form-input" autoComplete="off" required {...field('verifiedName')} />
              <label className="nt-label ue-gap" htmlFor="au-phone">Phone</label>
              <input className="form-input" inputMode="tel" placeholder="03XXXXXXXXX" maxLength={13} autoComplete="off" required {...field('phone')} />
              <div className="ue-gap">
                <CityGenderFields
                  idPrefix="au" gender={form.gender} cityId={form.cityId} disabled={saving}
                  onGender={gender => set({ gender })} onCity={cityId => set({ cityId })}
                />
              </div>
            </section>

            <section className="nt-block">
              <label className="nt-label" htmlFor="au-cnic">CNIC</label>
              <input className="form-input" inputMode="numeric" placeholder="13 digits, no dashes" maxLength={15} autoComplete="off" required {...field('cnic')} />
              <label className="nt-label ue-gap" htmlFor="au-address">Address</label>
              <textarea className="form-input form-textarea" rows={3} placeholder="House, street, area and city" required {...field('address')} />
              <label className={`emp-switch ue-gap ${form.verified ? 'on' : ''}`}>
                <input type="checkbox" checked={form.verified} disabled={saving} onChange={e => set({ verified: e.target.checked })} />
                <span className="emp-switch-track"><span className="emp-switch-thumb" /></span>
                <span className="emp-switch-text">
                  <strong>{form.verified ? 'Verified' : 'Needs review'}</strong>
                  <span>{form.verified
                    ? 'You have checked their ID card. They can book rides straight away.'
                    : 'They wait in the review queue, and can\'t book rides until someone verifies them.'}</span>
                </span>
              </label>
            </section>

            <section className="nt-block">
              <label className="nt-label" htmlFor="au-referral">Agent&apos;s referral code <em>(optional)</em></label>
              <input id="au-referral" className="form-input" value={form.referralCode} disabled={saving}
                autoComplete="off" maxLength={16} onChange={e => set({ referralCode: normalizeCode(e.target.value) })} />
            </section>
          </div>
        )}

        <div className="nt-footer">
          {error && <div className="rate-error" role="alert"><AlertCircle size={13} /> {error}</div>}
          <button type="submit" className="nt-send" disabled={saving}>
            {made ? 'Done' : saving
              ? <><Loader size={15} className="spin" /> Creating…</>
              : <><UserPlus size={15} /> Create account</>}
          </button>
        </div>
      </form>
    </div>
  );
};
