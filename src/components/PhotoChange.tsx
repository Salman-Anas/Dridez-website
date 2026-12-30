import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Loader, Save, Trash2, Upload, X } from 'lucide-react';
import { removeVehiclePhoto, replaceDriverPhoto, type PhotoSlot } from '../utils/driverPhotos';
import { useAdminLabel } from '../utils/adminAuthContext';
import type { DriverApplicationFields } from '../utils/driverSchema';

/**
 * "Replace" under one of an application's pictures. The new one is shown next
 * to the old before anything is saved. `removable` adds a way to take an
 * optional picture off.
 */
export const PhotoChange: React.FC<{
  uid: string;
  appId: string;
  slot: PhotoSlot;
  label: string;
  src?: string;
  removable?: boolean;
  onChanged: (patch: Partial<DriverApplicationFields>) => void;
}> = ({ uid, appId, slot, label, src, removable, onChanged }) => {
  const adminLabel = useAdminLabel();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ file: File; preview: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The preview is a link to the file in memory; let go of it when done.
  const preview = picked?.preview;
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const run = async (work: () => Promise<Partial<DriverApplicationFields>>) => {
    setSaving(true);
    setError(null);
    try {
      const patch = await work();
      setPicked(null);
      onChanged(patch);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the picture.');
    } finally {
      setSaving(false);
    }
  };

  const close = () => { if (!saving) { setPicked(null); setError(null); } };

  return (
    <>
      <div className="dv-photo-actions">
        <button type="button" onClick={() => input.current?.click()} disabled={saving}>
          <Upload size={12} /> {src ? 'Replace' : 'Add picture'}
        </button>
        {removable && src && (
          <button
            type="button" className="dv-photo-remove" disabled={saving}
            onClick={() => {
              if (window.confirm(`Remove "${label}" from this application?`)) {
                void run(() => removeVehiclePhoto({ appId, url: src, adminLabel }));
              }
            }}
          >
            {saving && !picked ? <Loader size={12} className="spin" /> : <Trash2 size={12} />} Remove
          </button>
        )}
      </div>
      {error && !picked && <p className="verify-hint dv-mismatch"><AlertCircle size={12} /> {error}</p>}
      <input
        ref={input} type="file" accept="image/*" hidden aria-label={`New picture: ${label}`}
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = ''; // so the same file can be picked again
          setError(null);
          if (file) setPicked({ file, preview: URL.createObjectURL(file) });
        }}
      />

      {/* On the page itself, so the drawer around it can't clip it. */}
      {picked && createPortal(
        <div className="lightbox-overlay" onClick={close}>
          <div className="dv-swap" role="dialog" aria-modal="true" aria-label={`Change picture: ${label}`} onClick={e => e.stopPropagation()}>
            <div className="dv-swap-head">
              <h3>{src ? 'Replace' : 'Add'}: {label}</h3>
              <button type="button" className="modal-close-btn" onClick={close} disabled={saving} aria-label="Close"><X size={16} /></button>
            </div>
            <div className="dv-swap-pics">
              {src && <figure><img src={src} alt="Current" referrerPolicy="no-referrer" /><figcaption>Now</figcaption></figure>}
              <figure><img src={picked.preview} alt="New" /><figcaption>New</figcaption></figure>
            </div>
            <p className="nt-hint">The driver&apos;s approval status doesn&apos;t change, and they aren&apos;t notified.</p>
            {error && <div className="rate-error"><AlertCircle size={13} /> {error}</div>}
            <div className="dv-swap-foot">
              <button type="button" className="btn-secondary" onClick={close} disabled={saving}>Cancel</button>
              <button
                type="button" className="btn-primary" disabled={saving}
                onClick={() => void run(() => replaceDriverPhoto({ uid, appId, slot, file: picked.file, adminLabel }))}
              >
                {saving ? <Loader size={15} className="spin" /> : <Save size={15} />} {saving ? 'Saving…' : 'Save picture'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
};
