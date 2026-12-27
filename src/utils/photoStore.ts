/**
 * IndexedDB storage for custom pin cutout photos.
 *
 * Avoids the ~5MB browser localStorage quota limit so collectors can store
 * hundreds of transparent cutout pin photos offline across reloads.
 */

const DB_NAME = 'pinvault_media_db_v1';
const STORE_NAME = 'pin_photos';
const LEGACY_LS_KEY = 'pinvault_custom_photos_v1';

function openPhotoDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open photo database'));
  });
}

export async function loadAllPinPhotos(): Promise<Record<string, string>> {
  const merged: Record<string, string> = {};

  // Read any legacy localStorage photos first so nothing is lost on upgrade
  let legacyPhotos: Record<string, string> = {};
  try {
    const raw = window.localStorage.getItem(LEGACY_LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        legacyPhotos = parsed as Record<string, string>;
        Object.assign(merged, legacyPhotos);
      }
    }
  } catch {
    // ignore storage read issues
  }

  try {
    const db = await openPhotoDb();
    const idbPhotos = await new Promise<Record<string, string>>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const out: Record<string, string> = {};
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          if (typeof cursor.key === 'string' && typeof cursor.value === 'string') {
            out[cursor.key] = cursor.value;
          }
          cursor.continue();
        } else {
          resolve(out);
        }
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });
    Object.assign(merged, idbPhotos);

    // Migrate any legacy localStorage entries into IndexedDB, then free up localStorage space
    const legacyKeys = Object.keys(legacyPhotos);
    if (legacyKeys.length > 0) {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const k of legacyKeys) {
        if (!idbPhotos[k] && typeof legacyPhotos[k] === 'string') {
          store.put(legacyPhotos[k], k);
        }
      }
      await new Promise<void>((resolve) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      try {
        window.localStorage.removeItem(LEGACY_LS_KEY);
      } catch {
        // ignore
      }
    }
    db.close();
  } catch {
    // Fallback gracefully to whatever was loaded from localStorage
  }

  return merged;
}

export async function savePinPhoto(pinId: string, dataUrl: string): Promise<void> {
  try {
    const db = await openPhotoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(dataUrl, pinId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Fallback to localStorage only if IndexedDB is blocked
    try {
      const raw = window.localStorage.getItem(LEGACY_LS_KEY);
      const current = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      current[pinId] = dataUrl;
      window.localStorage.setItem(LEGACY_LS_KEY, JSON.stringify(current));
    } catch {
      // ignore quota error
    }
  }
}

export async function deletePinPhoto(pinId: string): Promise<void> {
  try {
    const db = await openPhotoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(pinId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    try {
      const raw = window.localStorage.getItem(LEGACY_LS_KEY);
      if (raw) {
        const current = JSON.parse(raw) as Record<string, string>;
        delete current[pinId];
        window.localStorage.setItem(LEGACY_LS_KEY, JSON.stringify(current));
      }
    } catch {
      // ignore
    }
  }
}
