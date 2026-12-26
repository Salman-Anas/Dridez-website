import React, { useState } from 'react';
import { AlertCircle, Loader, Save, UserPen, X } from 'lucide-react';
import {
  detailsOf, saveUserDetails, type SavedDetails, type UserDetails, type UserDetailsSource,
} from '../utils/userDetailsSchema';
import { CityGenderFields } from './CityGenderFields';
import { changeUserEmail, isEmail, tidyEmail } from '../utils/userEmail';

type SavedChanges = SavedDetails & { email?: string; emailVerified?: boolean };

/**
 * Lets an admin correct a user's name on ID, phone, CNIC, address,
 * gender and city (schema §3.1), and their sign-in email (utils/userEmail.ts). Opens over the
 * user's drawer; `onSaved` gets the fields that were written so the page can
 * update its list without a reload.
 */
export const UserDetailsEditor: React.FC<{
  uid: string;
  user: UserDetailsSource & { email?: string; city?: string };
  onClose: () => void;
  onSaved: (changes: SavedChanges) => void;
}> = ({ uid, user, onClose, onSaved }) => {
  const [form, setForm] = useState<UserDetails>(() => detailsOf(user));
  const [email, setEmail] = useState(user.email || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const field = (key: 'verifiedName' | 'phone' | 'cnic' | 'address') => ({
    id: `ue-${key}`,
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setError(null);
      setForm(f => ({ ...f, [key]: e.target.value }));
    },
    disabled: saving,
  });

  const save = async () => {
    const newEmail = tidyEmail(email);
    const emailChanged = newEmail !== tidyEmail(user.email || '');
    if (emailChanged && !isEmail(newEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    setSaving(true);
    setError(null);
    let changes: SavedChanges = {};
    try {
      changes = await saveUserDetails(uid, user, form);
      if (emailChanged) {
        changes = { ...changes, email: await changeUserEmail(uid, newEmail), emailVerified: false };
      }
      if (Object.keys(changes).length) onSaved(changes);
      onClose();
    } catch (e) {
      // The details may have saved before the email was refused.
      if (Object.keys(changes).length) onSaved(changes);
      setError(e instanceof Error ? e.message : 'Could not save the details.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={() => { if (!saving) onClose(); }}>
      <form
        className="modal-drawer nt-drawer ue-drawer"
        role="dialog" aria-modal="true" aria-labelledby="ue-title"
        onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); void save(); }}
      >
        <div className="modal-header nt-header">
          <div className="nt-header-title">
            <span className="nt-header-icon"><UserPen size={15} /></span>
            <h2 id="ue-title">Edit details</h2>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} disabled={saving} aria-label="Close"><X size={16} /></button>
        </div>

        <div className="modal-body nt-body">
          <section className="nt-block">
            <label className="nt-label" htmlFor="ue-verifiedName">Name on ID</label>
            <input className="form-input" autoComplete="off" {...field('verifiedName')} />
            <p className="nt-hint">As printed on the CNIC. It&apos;s the user&apos;s name everywhere in the app.</p>
          </section>

          <section className="nt-block">
            <label className="nt-label" htmlFor="ue-phone">Phone</label>
            <input className="form-input" inputMode="tel" placeholder="03XXXXXXXXX" maxLength={13} autoComplete="off" {...field('phone')} />
            <p className="nt-hint">Users can&apos;t change this in the app, so fix it here when they ask.</p>
            <label className="nt-label ue-gap" htmlFor="ue-cnic">CNIC</label>
            <input className="form-input" inputMode="numeric" placeholder="13 digits, no dashes" maxLength={15} autoComplete="off" {...field('cnic')} />
            <label className="nt-label ue-gap" htmlFor="ue-address">Address</label>
            <textarea className="form-input form-textarea" rows={3} {...field('address')} />
          </section>

          <section className="nt-block">
            <CityGenderFields
              idPrefix="ue" gender={form.gender} cityId={form.cityId} disabled={saving} unlistedCity={user.city}
              onGender={gender => { setError(null); setForm(f => ({ ...f, gender })); }}
              onCity={cityId => { setError(null); setForm(f => ({ ...f, cityId })); }}
            />
            <p className="nt-hint">
              Users can&apos;t change their gender in the app. Women&apos;s ride requests go to women drivers
              first. The city also decides which district agent they count for.
            </p>
          </section>

          <section className="nt-block">
            <label className="nt-label" htmlFor="ue-email">Email</label>
            <input
              id="ue-email" className="form-input" type="email" inputMode="email" autoComplete="off"
              value={email} disabled={saving}
              onChange={e => { setError(null); setEmail(e.target.value); }}
            />
            <p className="nt-hint">
              Their sign-in address. A new one takes effect at once: they sign in with it and the same
              password, and it shows as unverified. Saving doesn&apos;t change their ID verification status.
              For a driver, the name, phone, CNIC and email on their driver application are updated too;
              edit the vehicle on the Drivers page.
            </p>
          </section>
        </div>

        <div className="nt-footer">
          {error && <div className="rate-error"><AlertCircle size={13} /> {error}</div>}
          <button type="submit" className="nt-send" disabled={saving}>
            {saving ? <Loader size={15} className="spin" /> : <Save size={15} />}
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  );
};
