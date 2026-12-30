// ─── Changing the pictures on a driver application (dridez/schema.md §3.2) ───
//
// An admin can replace a picture the driver sent as proof: either side of the
// licence, the registration, or a vehicle photo. Admins only: the storage
// rules let nobody else upload to another person's driverInfo files.
//
// The review status isn't touched, so nothing is pushed to the driver. Who
// changed a picture last is kept on the application. The picture it replaces
// stays in storage (deleting the account clears both), because copies of its
// link can still be on past rides.

import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, storage } from '../firebase';
import { prepareImage } from './broadcastSchema';
import { getVehicleImages, type DriverApplicationFields } from './driverSchema';

/** A picture on the application. Vehicle photos go by position, from 0. */
export type PhotoSlot = 'licenseImg' | 'licenseBackImg' | 'registrationImg' | { vehicle: number };

/** What the app asks for: one showing the number plate, and one optional. */
export const MAX_VEHICLE_PHOTOS = 2;

/** Large enough to read a licence or a registration book. */
const MAX_EDGE = 1800;

/** The file names the app uses: driverInfo/{uid}-{slot}-{ms}. */
const fileSlot = (slot: PhotoSlot): string =>
  typeof slot === 'object' ? `vehicle${slot.vehicle + 1}`
  : { licenseImg: 'license', licenseBackImg: 'licenseBack', registrationImg: 'registration' }[slot];

/**
 * The vehicle photos with the one at `index` set to `url`, or taken out when
 * it is null. `carImg` mirrors the first: it's the one passengers see.
 */
export const withVehiclePhoto = (
  app: DriverApplicationFields, index: number, url: string | null,
): Pick<DriverApplicationFields, 'vehicleImages' | 'carImg'> => {
  const images = [...getVehicleImages(app)];
  if (url === null) images.splice(index, 1);
  else images[Math.min(index, images.length)] = url;
  return { vehicleImages: images, carImg: images[0] || '' };
};

type Patch = Partial<DriverApplicationFields>;

/** Works the change out from the application as it is now, then writes it. */
const write = async (
  appId: string, adminLabel: string, change: (now: DriverApplicationFields) => Patch,
): Promise<Patch> => {
  const target = doc(db, 'driverProfileRequests', appId);
  const patch = await runTransaction(db, async tx => {
    const snap = await tx.get(target);
    if (!snap.exists()) throw new Error('gone');
    const next = change(snap.data() as DriverApplicationFields);
    tx.update(target, { ...next, photosChangedBy: adminLabel, photosChangedAt: serverTimestamp() });
    return next;
  });
  return { ...patch, photosChangedBy: adminLabel, photosChangedAt: Date.now() };
};

/** Uploads `file` in place of the picture in `slot`. Returns what changed. */
export const replaceDriverPhoto = async (args: {
  uid: string; appId: string; slot: PhotoSlot; file: File; adminLabel: string;
}): Promise<Patch> => {
  const { uid, appId, slot, file, adminLabel } = args;
  // Its own messages are written to be shown.
  const blob = await prepareImage(file, MAX_EDGE);
  try {
    const target = ref(storage, `driverInfo/${uid}-${fileSlot(slot)}-${Date.now()}`);
    await uploadBytes(target, blob, { contentType: 'image/jpeg' });
    const url = await getDownloadURL(target);
    return await write(appId, adminLabel, now =>
      typeof slot === 'object' ? withVehiclePhoto(now, slot.vehicle, url) : { [slot]: url });
  } catch (e) {
    console.error('[drivers] photo change failed', e);
    throw new Error('Could not save the picture. Check the connection and try again.');
  }
};

/** Takes an optional vehicle photo off. The first one is required, so it can only be replaced. */
export const removeVehiclePhoto = async (args: {
  appId: string; url: string; adminLabel: string;
}): Promise<Patch> => {
  try {
    return await write(args.appId, args.adminLabel, now => {
      const index = getVehicleImages(now).indexOf(args.url);
      if (index === 0) throw new Error('first');
      return index < 0 ? withVehiclePhoto(now, Infinity, null) : withVehiclePhoto(now, index, null);
    });
  } catch (e) {
    console.error('[drivers] photo removal failed', e);
    throw new Error('Could not remove the picture. Reload the page and try again.');
  }
};
