import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  CollectionStatus,
  DisneyPin,
  PinBoard,
  PinBoardTheme,
  PinEditRequest,
  PinEvent,
  RarityTier,
  SavedScanEntry,
} from '../types/pin';
import { isLegacyScannedPin } from '../utils/admin';

const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function sanitizeDocId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  if (cleaned && ID_PATTERN.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${Date.now()}`;
}

function clampStr(value: unknown, maxLen: number, fallback = ''): string {
  const s = typeof value === 'string' ? value.trim() : fallback;
  return s.slice(0, maxLen);
}

function clampNum(value: unknown, min: number, max: number, fallback = 0): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeHttpsUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('https://') && trimmed.length <= 1000) {
    return trimmed;
  }
  return '';
}

function sanitizeStatuses(statuses: CollectionStatus[]): CollectionStatus[] {
  const allowed: CollectionStatus[] = ['owned', 'trader', 'iso'];
  return Array.from(new Set(statuses.filter((s) => allowed.includes(s)))).slice(0, 3);
}

const VALID_THEMES: PinBoardTheme[] = ['cork', 'obsidian', 'velvet', 'slate'];
const VALID_RARITIES: RarityTier[] = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Grail'];
const VALID_EVENT_TYPES: PinEvent['eventType'][] = [
  'Trading Meet',
  'Convention',
  'Park Release',
  'Online Swap',
];

/**
 * Ensures the root `/users/{uid}` anchor document and `/users/{uid}/private/profile` exist
 * so subcollection Master Gate rules pass on all subsequent writes.
 */
export async function ensureUserAccountDocs(user: User): Promise<void> {
  const uid = user.uid;
  const accountPath = `users/${uid}`;
  const profilePath = `users/${uid}/private/profile`;
  const accountRef = doc(db, 'users', uid);
  const profileRef = doc(db, 'users', uid, 'private', 'profile');

  try {
    const snap = await getDoc(accountRef);
    const displayName = clampStr(user.displayName || user.email?.split('@')[0] || 'Pin Collector', 120);
    if (!snap.exists()) {
      await setDoc(accountRef, {
        uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data().displayName !== displayName) {
      await updateDoc(accountRef, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, accountPath);
  }

  try {
    const profileSnap = await getDoc(profileRef);
    const email = clampStr(user.email || '', 254);
    const photoUrl = sanitizeHttpsUrl(user.photoURL);
    if (!email) return;
    if (!profileSnap.exists()) {
      await setDoc(profileRef, {
        uid,
        email,
        photoUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (profileSnap.data().email !== email || (profileSnap.data().photoUrl || '') !== photoUrl) {
      await updateDoc(profileRef, {
        email,
        photoUrl,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
}

export async function syncCollectionItem(
  uid: string,
  pinId: string,
  statuses: CollectionStatus[]
): Promise<void> {
  const safePinId = sanitizeDocId(pinId, 'pin');
  const docPath = `users/${uid}/collectionItems/${safePinId}`;
  const ref = doc(db, 'users', uid, 'collectionItems', safePinId);
  const clean = sanitizeStatuses(statuses);

  try {
    if (clean.length === 0) {
      await deleteDoc(ref);
      return;
    }
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        statuses: clean,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        pinId: safePinId,
        statuses: clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, clean.length === 0 ? OperationType.DELETE : OperationType.WRITE, docPath);
  }
}

export async function createPinboardCloud(uid: string, board: PinBoard): Promise<void> {
  const safeId = sanitizeDocId(board.id, 'board');
  const docPath = `users/${uid}/pinboards/${safeId}`;
  const ref = doc(db, 'users', uid, 'pinboards', safeId);
  const safeTheme: PinBoardTheme = VALID_THEMES.includes(board.theme) ? board.theme : 'cork';
  const safePinIds = Array.from(new Set(board.pinIds.map((id) => sanitizeDocId(id, 'pin')))).slice(0, 200);

  try {
    await setDoc(ref, {
      ownerId: uid,
      id: safeId,
      name: clampStr(board.name, 80, 'My Pinboard') || 'My Pinboard',
      description: clampStr(board.description, 300),
      theme: safeTheme,
      pinIds: safePinIds,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function updatePinboardMetaCloud(
  uid: string,
  boardId: string,
  patch: Partial<Pick<PinBoard, 'name' | 'description' | 'theme'>>
): Promise<void> {
  const safeId = sanitizeDocId(boardId, 'board');
  const docPath = `users/${uid}/pinboards/${safeId}`;
  const ref = doc(db, 'users', uid, 'pinboards', safeId);
  const updatePayload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.name !== undefined) {
    updatePayload.name = clampStr(patch.name, 80, 'My Pinboard') || 'My Pinboard';
  }
  if (patch.description !== undefined) {
    updatePayload.description = clampStr(patch.description, 300);
  }
  if (patch.theme !== undefined) {
    updatePayload.theme = VALID_THEMES.includes(patch.theme) ? patch.theme : 'cork';
  }

  try {
    await updateDoc(ref, updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function updatePinboardPinsCloud(
  uid: string,
  boardId: string,
  pinIds: string[]
): Promise<void> {
  const safeId = sanitizeDocId(boardId, 'board');
  const docPath = `users/${uid}/pinboards/${safeId}`;
  const ref = doc(db, 'users', uid, 'pinboards', safeId);
  const safePinIds = Array.from(new Set(pinIds.map((id) => sanitizeDocId(id, 'pin')))).slice(0, 200);

  try {
    await updateDoc(ref, {
      pinIds: safePinIds,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deletePinboardCloud(uid: string, boardId: string): Promise<void> {
  const safeId = sanitizeDocId(boardId, 'board');
  const docPath = `users/${uid}/pinboards/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'pinboards', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function saveCustomPinCloud(uid: string, pin: DisneyPin): Promise<void> {
  const safeId = sanitizeDocId(pin.id, 'pin');
  const docPath = `users/${uid}/customPins/${safeId}`;
  const ref = doc(db, 'users', uid, 'customPins', safeId);
  const safeRarity: RarityTier = VALID_RARITIES.includes(pin.rarity) ? pin.rarity : 'Uncommon';
  const safeChars = (Array.isArray(pin.characters) ? pin.characters : [])
    .map((c) => clampStr(c, 80))
    .filter(Boolean)
    .slice(0, 12);

  try {
    const existingSnap = await getDoc(ref);
    const baseFields = {
      title: clampStr(pin.title, 180, 'Disney Pin') || 'Disney Pin',
      setName: clampStr(pin.setName, 140, 'Custom Collection'),
      releaseDate: clampStr(pin.releaseDate, 40),
      releaseYear: clampNum(pin.releaseYear, 1920, 2100, new Date().getFullYear()),
      editionType: clampStr(pin.editionType, 80, 'Open Edition'),
      rarity: safeRarity,
      park: clampStr(pin.park, 100, 'Walt Disney World'),
      movieOrShow: clampStr(pin.movieOrShow, 120, 'Disney Parks'),
      characters: safeChars,
      originalRetailPrice: clampNum(pin.originalRetailPrice, 0, 100000, 0),
      currentResellLow: clampNum(pin.currentResellLow, 0, 100000, 0),
      currentResellHigh: clampNum(pin.currentResellHigh, 0, 100000, 0),
      lastSoldPrice: clampNum(pin.lastSoldPrice, 0, 100000, 0),
      historySummary: clampStr(pin.historySummary, 600),
      imageUrl: sanitizeHttpsUrl(pin.imageUrl),
      updatedAt: serverTimestamp(),
    };

    if (existingSnap.exists()) {
      await updateDoc(ref, baseFields);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        id: safeId,
        pinNumber: clampStr(pin.pinNumber, 64, 'Unknown'),
        pinventoryCode: clampStr(pin.pinventoryCode, 64, `PV-${safeId.slice(-6)}`),
        category: pin.category === 'third_party' ? 'third_party' : 'official',
        manufacturer: clampStr(pin.manufacturer, 100, 'Disney Parks Official'),
        approvedForParkTrading: Boolean(pin.approvedForParkTrading),
        seriesWave: clampStr(pin.seriesWave, 100, 'User Entry'),
        ...baseFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function loadCommunityPinsCloud(): Promise<DisneyPin[]> {
  const communityPath = 'communityPins';
  try {
    const snap = await getDocs(
      query(collection(db, communityPath), where('visibility', '==', 'public'), limit(200))
    );
    return snap.docs.map((d) => {
      const hydrated = hydrateCustomPinDoc(d.data() as Record<string, unknown>);
      return {
        ...hydrated,
        sourceCatalogs: ['PinVault Community'],
      };
    });
  } catch (error) {
    console.warn('Could not load cloud community pins:', error);
    return [];
  }
}

export function subscribeCommunityPinsCloud(callbacks: {
  onPins: (pins: DisneyPin[]) => void;
  onError?: (err: Error) => void;
}): () => void {
  const communityPath = 'communityPins';
  return onSnapshot(
    query(collection(db, communityPath), where('visibility', '==', 'public'), limit(250)),
    (snap) => {
      const pins = snap.docs.map((d) => {
        const hydrated = hydrateCustomPinDoc(d.data() as Record<string, unknown>);
        return {
          ...hydrated,
          sourceCatalogs: ['PinVault Community'] as DisneyPin['sourceCatalogs'],
        };
      });
      callbacks.onPins(pins);
    },
    (error) => {
      console.warn('Live communityPins subscription warning:', error);
      callbacks.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  );
}

export async function syncPinsBatchToFirebase(
  uid: string,
  pins: DisneyPin[],
  existingCloudIds: Set<string>,
  options?: { isAdmin?: boolean }
): Promise<number> {
  if (!options?.isAdmin) return 0;
  let synced = 0;
  for (const pin of pins) {
    if (isLegacyScannedPin(pin)) continue;
    const safeId = sanitizeDocId(pin.id, 'comm-pin');
    if (existingCloudIds.has(safeId)) continue;
    const httpsImg =
      pin.imageUrl && pin.imageUrl.startsWith('/')
        ? `${window.location.origin}${pin.imageUrl}`
        : pin.imageUrl;
    await saveCommunityPinCloud(
      uid,
      { ...pin, id: safeId, imageUrl: httpsImg },
      { isAdmin: true, tripleVerified: pin.tripleVerified, verifiedDbCount: pin.verifiedDbCount }
    );
    existingCloudIds.add(safeId);
    synced += 1;
  }
  return synced;
}

export async function saveCommunityPinCloud(
  uid: string,
  pin: DisneyPin,
  options?: { isAdmin?: boolean; tripleVerified?: boolean; verifiedDbCount?: number }
): Promise<void> {
  const safeId = sanitizeDocId(pin.id, 'comm-pin');
  const ref = doc(db, 'communityPins', safeId);
  const safeRarity: RarityTier = VALID_RARITIES.includes(pin.rarity) ? pin.rarity : 'Uncommon';
  const safeChars = (Array.isArray(pin.characters) ? pin.characters : [])
    .map((c) => clampStr(c, 80))
    .filter(Boolean)
    .slice(0, 12);
  const safeImageUrl = sanitizeHttpsUrl(pin.imageUrl);
  const isAdmin = Boolean(options?.isAdmin);
  const tripleVerified = Boolean(options?.tripleVerified ?? pin.tripleVerified);
  const verifiedDbCount = clampNum(options?.verifiedDbCount ?? pin.verifiedDbCount ?? 0, 0, 20, 0);

  if (!isAdmin && (!tripleVerified || verifiedDbCount < 3)) {
    return;
  }

  try {
    const existingSnap = await getDoc(ref);
    const mutableFields = {
      pinNumber: clampStr(pin.pinNumber, 64, 'Unknown'),
      title: clampStr(pin.title, 180, 'Disney Pin') || 'Disney Pin',
      category: pin.category === 'third_party' ? 'third_party' : 'official',
      manufacturer: clampStr(pin.manufacturer, 100, 'Disney Parks Official'),
      approvedForParkTrading: Boolean(pin.approvedForParkTrading),
      setName: clampStr(pin.setName, 140, 'Community Verified'),
      seriesWave: clampStr(pin.seriesWave, 100, 'Verified Entry'),
      releaseDate: clampStr(pin.releaseDate, 40),
      releaseYear: clampNum(pin.releaseYear, 1920, 2100, new Date().getFullYear()),
      editionType: clampStr(pin.editionType, 80, 'Open Edition'),
      rarity: safeRarity,
      park: clampStr(pin.park, 100, 'Walt Disney World'),
      movieOrShow: clampStr(pin.movieOrShow, 120, 'Disney Parks'),
      characters: safeChars,
      originalRetailPrice: clampNum(pin.originalRetailPrice, 0, 100000, 0),
      currentResellLow: clampNum(pin.currentResellLow, 0, 100000, 0),
      currentResellHigh: clampNum(pin.currentResellHigh, 0, 100000, 0),
      lastSoldPrice: clampNum(pin.lastSoldPrice, 0, 100000, 0),
      historySummary: clampStr(pin.historySummary, 600),
      imageUrl: safeImageUrl,
      tripleVerified,
      verifiedDbCount,
      updatedAt: serverTimestamp(),
    };

    if (existingSnap.exists()) {
      if (isAdmin) {
        await updateDoc(ref, mutableFields);
      }
    } else {
      await setDoc(ref, {
        contributorId: uid,
        id: safeId,
        pinventoryCode: clampStr(pin.pinventoryCode, 64, `PV-${safeId.slice(-6)}`),
        visibility: 'public',
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    console.warn('Cloud community pin sync skipped:', error);
  }
}

export async function deleteCommunityPinCloud(pinId: string): Promise<void> {
  const safeId = sanitizeDocId(pinId, 'comm-pin');
  const docPath = `communityPins/${safeId}`;
  try {
    await deleteDoc(doc(db, 'communityPins', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function deleteCustomPinCloud(uid: string, pinId: string): Promise<void> {
  const safeId = sanitizeDocId(pinId, 'pin');
  const docPath = `users/${uid}/customPins/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'customPins', safeId));
  } catch (error) {
    console.warn('Could not delete legacy custom pin:', docPath, error);
  }
}

/**
 * Purges legacy camera / live-scan pins (scan-db-pin-*, scan-pin-*, SCN-*, "(Unverified)")
 * from the signed-in user's customPins and (when signed in as Admin) from shared /communityPins.
 */
export async function purgeLegacyScannedPinsCloud(uid: string, isAdmin: boolean): Promise<number> {
  let deleted = 0;
  try {
    const customSnap = await getDocs(
      query(collection(db, `users/${uid}/customPins`), where('ownerId', '==', uid), limit(150))
    );
    for (const d of customSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      if (isLegacyScannedPin({ ...data, id: String(data.id || d.id) })) {
        await deleteDoc(d.ref).catch(() => {});
        deleted += 1;
      }
    }
  } catch (err) {
    console.warn('Custom pin purge skipped:', err);
  }

  if (isAdmin) {
    try {
      const commSnap = await getDocs(
        query(collection(db, 'communityPins'), where('visibility', '==', 'public'), limit(250))
      );
      for (const d of commSnap.docs) {
        const data = d.data() as Record<string, unknown>;
        if (isLegacyScannedPin({ ...data, id: String(data.id || d.id) })) {
          await deleteDoc(d.ref).catch(() => {});
          deleted += 1;
        }
      }
    } catch (err) {
      console.warn('Community pin purge skipped:', err);
    }
  }
  return deleted;
}

export interface SubmitPinEditRequestInput {
  pinId: string;
  pinTitle: string;
  requesterName: string;
  proposedTitle: string;
  proposedPinNumber: string;
  proposedReleaseDate: string;
  proposedReleaseYear: number;
  proposedSetName: string;
  proposedEditionType: string;
  proposedPark: string;
  proposedCharacters: string[];
  proposedHistorySummary: string;
  sourceProofUrl: string;
  reason: string;
}

export async function submitPinEditRequestCloud(
  uid: string,
  input: SubmitPinEditRequestInput
): Promise<string> {
  const safePinId = sanitizeDocId(input.pinId, 'pin');
  const requestId = sanitizeDocId(`req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, 'req');
  const docPath = `pinEditRequests/${requestId}`;
  const ref = doc(db, 'pinEditRequests', requestId);

  const rawYear = Number(input.proposedReleaseYear);
  const safeYear =
    Number.isFinite(rawYear) && rawYear >= 1920 && rawYear <= 2100 ? Math.round(rawYear) : 0;
  const safeChars = (Array.isArray(input.proposedCharacters) ? input.proposedCharacters : [])
    .map((c) => clampStr(c, 80))
    .filter(Boolean)
    .slice(0, 12);

  try {
    await setDoc(ref, {
      id: requestId,
      pinId: safePinId,
      pinTitle: clampStr(input.pinTitle, 180, 'Disney Pin') || 'Disney Pin',
      requesterId: uid,
      requesterName: clampStr(input.requesterName, 80, 'Pin Collector') || 'Pin Collector',
      status: 'pending',
      proposedTitle: clampStr(input.proposedTitle, 180),
      proposedPinNumber: clampStr(input.proposedPinNumber, 64),
      proposedReleaseDate: clampStr(input.proposedReleaseDate, 40),
      proposedReleaseYear: safeYear,
      proposedSetName: clampStr(input.proposedSetName, 140),
      proposedEditionType: clampStr(input.proposedEditionType, 80),
      proposedPark: clampStr(input.proposedPark, 100),
      proposedCharacters: safeChars,
      proposedHistorySummary: clampStr(input.proposedHistorySummary, 600),
      sourceProofUrl: sanitizeHttpsUrl(input.sourceProofUrl),
      reason: clampStr(input.reason, 500, 'Correction requested') || 'Correction requested',
      adminNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return requestId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
    throw error;
  }
}

function hydratePinEditRequestDoc(data: Record<string, unknown>, fallbackId: string): PinEditRequest {
  const createdTs = data.createdAt as { toDate?: () => Date } | undefined;
  const updatedTs = data.updatedAt as { toDate?: () => Date } | undefined;
  const statusRaw = String(data.status || 'pending');
  const status: PinEditRequest['status'] =
    statusRaw === 'approved' || statusRaw === 'rejected' ? statusRaw : 'pending';
  return {
    id: String(data.id || fallbackId),
    pinId: String(data.pinId || ''),
    pinTitle: String(data.pinTitle || 'Disney Pin'),
    requesterId: String(data.requesterId || ''),
    requesterName: String(data.requesterName || 'Collector'),
    proposedTitle: String(data.proposedTitle || ''),
    proposedPinNumber: String(data.proposedPinNumber || ''),
    proposedReleaseDate: String(data.proposedReleaseDate || ''),
    proposedReleaseYear: Number(data.proposedReleaseYear) || 0,
    proposedSetName: String(data.proposedSetName || ''),
    proposedEditionType: String(data.proposedEditionType || ''),
    proposedPark: String(data.proposedPark || ''),
    proposedCharacters: Array.isArray(data.proposedCharacters) ? data.proposedCharacters.map(String) : [],
    proposedHistorySummary: String(data.proposedHistorySummary || ''),
    sourceProofUrl: String(data.sourceProofUrl || ''),
    reason: String(data.reason || ''),
    status,
    adminNote: String(data.adminNote || ''),
    createdAt: createdTs?.toDate ? createdTs.toDate().toISOString() : new Date().toISOString(),
    updatedAt: updatedTs?.toDate ? updatedTs.toDate().toISOString() : new Date().toISOString(),
  };
}

export function subscribePinEditRequestsCloud(
  uid: string,
  isAdmin: boolean,
  callbacks: {
    onRequests: (requests: PinEditRequest[]) => void;
    onError?: (err: Error) => void;
  }
): () => void {
  const q = isAdmin
    ? query(collection(db, 'pinEditRequests'), limit(150))
    : query(collection(db, 'pinEditRequests'), where('requesterId', '==', uid), limit(50));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => hydratePinEditRequestDoc(d.data() as Record<string, unknown>, d.id))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      callbacks.onRequests(items);
    },
    (error) => {
      console.warn('Pin edit requests subscription warning:', error);
      callbacks.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  );
}

export async function reviewPinEditRequestCloud(
  requestId: string,
  status: 'approved' | 'rejected',
  adminNote = ''
): Promise<void> {
  const safeId = sanitizeDocId(requestId, 'req');
  const docPath = `pinEditRequests/${safeId}`;
  try {
    await updateDoc(doc(db, 'pinEditRequests', safeId), {
      status,
      adminNote: clampStr(adminNote, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
    throw error;
  }
}

export async function applyApprovedPinEditCloud(
  adminUid: string,
  basePin: DisneyPin,
  req: PinEditRequest
): Promise<DisneyPin> {
  const yearFromDate = req.proposedReleaseDate.match(/\b(19[89]\d|20[0-2]\d)\b/)?.[1];
  const nextYear =
    req.proposedReleaseYear >= 1920 && req.proposedReleaseYear <= 2100
      ? req.proposedReleaseYear
      : yearFromDate
        ? Number(yearFromDate)
        : basePin.releaseYear;

  const updatedPin: DisneyPin = {
    ...basePin,
    title: req.proposedTitle.trim() || basePin.title,
    pinNumber: req.proposedPinNumber.trim() || basePin.pinNumber,
    setName: req.proposedSetName.trim() || basePin.setName,
    releaseDate: req.proposedReleaseDate.trim() || basePin.releaseDate,
    releaseYear: nextYear,
    editionType: req.proposedEditionType.trim() || basePin.editionType,
    park: req.proposedPark.trim() || basePin.park,
    characters: req.proposedCharacters.length > 0 ? req.proposedCharacters : basePin.characters,
    historySummary: req.proposedHistorySummary.trim() || basePin.historySummary,
  };

  const httpsImg =
    updatedPin.imageUrl && updatedPin.imageUrl.startsWith('/')
      ? `${window.location.origin}${updatedPin.imageUrl}`
      : updatedPin.imageUrl;

  await saveCommunityPinCloud(
    adminUid,
    { ...updatedPin, imageUrl: httpsImg },
    {
      isAdmin: true,
      tripleVerified: updatedPin.tripleVerified ?? true,
      verifiedDbCount: updatedPin.verifiedDbCount ?? 3,
    }
  );
  return updatedPin;
}

export async function saveScanHistoryCloud(uid: string, entry: SavedScanEntry): Promise<void> {
  const safeId = sanitizeDocId(entry.id, 'scan');
  const docPath = `users/${uid}/scanHistory/${safeId}`;
  const ref = doc(db, 'users', uid, 'scanHistory', safeId);
  const r = entry.result;
  const verdict = ['authentic', 'suspicious', 'likely_fake', 'uncertain'].includes(r.verdict)
    ? r.verdict
    : 'uncertain';

  try {
    const existingSnap = await getDoc(ref);
    const mutableFields = {
      verdict,
      confidence: clampNum(r.confidence, 0, 100, 50),
      pinName: clampStr(r.pinName, 180, 'Scanned Pin'),
      pinNumber: clampStr(r.pinNumber, 64, 'Unknown'),
      setName: clampStr(r.setName, 140),
      franchise: clampStr(r.franchise, 120),
      parkOrOrigin: clampStr(r.parkOrOrigin, 100),
      releaseDate: clampStr(r.releaseDate, 40),
      editionSize: clampStr(r.editionSize, 80),
      rarity: clampStr(r.rarity, 40),
      estimatedRetailPrice: clampStr(r.estimatedRetailPrice, 40),
      estimatedResellRange: clampStr(r.estimatedResellRange, 60),
      estimatedLastSold: clampStr(r.estimatedLastSold, 40),
      summary: clampStr(r.summary, 600),
      historyNotes: clampStr(r.historyNotes, 600),
      updatedAt: serverTimestamp(),
    };

    if (existingSnap.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        id: safeId,
        mode: entry.mode === 'live' ? 'live' : 'photo',
        scannedAt: clampStr(entry.scannedAt || new Date().toISOString(), 40),
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function deleteScanHistoryCloud(uid: string, scanId: string): Promise<void> {
  const safeId = sanitizeDocId(scanId, 'scan');
  const docPath = `users/${uid}/scanHistory/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'scanHistory', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function syncEventRsvpCloud(
  uid: string,
  eventId: string,
  status: 'going' | 'interested' | null
): Promise<void> {
  const safeId = sanitizeDocId(eventId, 'evt');
  const docPath = `users/${uid}/rsvps/${safeId}`;
  const ref = doc(db, 'users', uid, 'rsvps', safeId);
  try {
    if (!status) {
      await deleteDoc(ref);
      return;
    }
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        status,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        eventId: safeId,
        status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, status ? OperationType.WRITE : OperationType.DELETE, docPath);
  }
}

export async function saveCustomEventCloud(uid: string, ev: PinEvent): Promise<void> {
  const safeId = sanitizeDocId(ev.id, 'evt');
  const docPath = `users/${uid}/customEvents/${safeId}`;
  const ref = doc(db, 'users', uid, 'customEvents', safeId);
  const safeType = VALID_EVENT_TYPES.includes(ev.eventType) ? ev.eventType : 'Trading Meet';

  try {
    await setDoc(ref, {
      ownerId: uid,
      id: safeId,
      title: clampStr(ev.title, 140, 'Pin Trading Meet') || 'Pin Trading Meet',
      host: clampStr(ev.host, 100),
      dateISO: clampStr(ev.dateISO, 32),
      displayDate: clampStr(ev.displayDate, 60),
      dayOfWeek: clampStr(ev.dayOfWeek, 24),
      time: clampStr(ev.time, 60),
      location: clampStr(ev.location, 180),
      country: ev.country === 'INTL' ? 'INTL' : 'US',
      eventType: safeType,
      description: clampStr(ev.description, 500),
      accentColor: clampStr(ev.accentColor, 24, '#E6BC5C'),
      initials: clampStr(ev.initials, 8, 'PV'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export interface CloudUserBundle {
  collectionMap: Record<string, CollectionStatus[]>;
  pinboards: PinBoard[];
  customPins: DisneyPin[];
  scanHistory: SavedScanEntry[];
  rsvpMap: Record<string, 'going' | 'interested'>;
  customEvents: PinEvent[];
}

function hydrateCustomPinDoc(data: Record<string, unknown>): DisneyPin {
  const releaseYear = Number(data.releaseYear) || new Date().getFullYear();
  const retail = Number(data.originalRetailPrice) || 19.99;
  const sold = Number(data.lastSoldPrice) || retail;
  const resellLow = Number(data.currentResellLow) || Math.max(1, Math.round(sold * 0.85));
  const resellHigh = Number(data.currentResellHigh) || Math.max(2, Math.round(sold * 1.2));
  const imageUrl = typeof data.imageUrl === 'string' && data.imageUrl.startsWith('https://') ? data.imageUrl : undefined;
  return {
    id: String(data.id || ''),
    pinNumber: String(data.pinNumber || 'Unknown'),
    pinventoryCode: String(data.pinventoryCode || 'PV-CLOUD'),
    title: String(data.title || 'Saved Pin'),
    category: data.category === 'third_party' ? 'third_party' : 'official',
    manufacturer: String(data.manufacturer || 'Disney Parks Official'),
    approvedForParkTrading: Boolean(data.approvedForParkTrading),
    setName: String(data.setName || 'Custom Collection'),
    seriesWave: String(data.seriesWave || 'Cloud Synced'),
    releaseDate: String(data.releaseDate || `${releaseYear}`),
    releaseYear,
    editionType: String(data.editionType || 'Open Edition'),
    editionSize: null,
    rarity: (VALID_RARITIES.includes(data.rarity as RarityTier) ? data.rarity : 'Uncommon') as RarityTier,
    park: String(data.park || 'Walt Disney World'),
    resort: 'None / Park-Wide',
    cruiseLine: 'None',
    attraction: 'None',
    characters: Array.isArray(data.characters) ? data.characters.map(String) : [],
    movieOrShow: String(data.movieOrShow || 'Disney Parks'),
    mediaType: 'Movie',
    era: releaseYear >= 2020 ? '2020s' : releaseYear >= 2010 ? '2010s' : 'Classic',
    dimensions: 'Standard Pin',
    metalFinish: 'Enamel Finish',
    backstamp: 'Cloud synced pin entry',
    postStyle: 'Standard clutch post',
    originalRetailPrice: retail,
    currentResellLow: resellLow,
    currentResellHigh: resellHigh,
    lastSoldPrice: sold,
    lastSoldDate: new Date().toISOString().slice(0, 10),
    priceHistory: [
      { date: 'Retail', price: retail },
      { date: 'Market', price: sold },
    ],
    recentSales: [],
    scrapperRisk: 'Low',
    fakeDetectionTips: ['Verify backstamp and enamel edges in person.'],
    authenticChecklist: ['Synced to your PinVault cloud account.'],
    historySummary: String(data.historySummary || ''),
    sourceCatalogs: ['Pin & Pop'],
    imageUrl,
    isUserSubmitted: true,
    tripleVerified: Boolean(data.tripleVerified),
    verifiedDbCount: typeof data.verifiedDbCount === 'number' ? data.verifiedDbCount : 0,
  };
}

function hydrateScanDoc(data: Record<string, unknown>, localThumbMap: Map<string, string>): SavedScanEntry {
  const id = String(data.id || '');
  return {
    id,
    scannedAt: String(data.scannedAt || new Date().toISOString()),
    frontImage: localThumbMap.get(id) || '',
    mode: data.mode === 'live' ? 'live' : 'photo',
    result: {
      verdict: (['authentic', 'suspicious', 'likely_fake', 'uncertain'].includes(String(data.verdict))
        ? data.verdict
        : 'uncertain') as SavedScanEntry['result']['verdict'],
      confidence: Number(data.confidence) || 0,
      summary: String(data.summary || ''),
      pinName: String(data.pinName || 'Scanned Pin'),
      pinNumber: String(data.pinNumber || 'Unknown'),
      pinCategory: 'official',
      manufacturer: 'Disney Parks Official',
      parkOrOrigin: String(data.parkOrOrigin || 'Unknown'),
      setName: String(data.setName || ''),
      franchise: String(data.franchise || ''),
      characters: [],
      releaseDate: String(data.releaseDate || 'Unknown'),
      editionSize: String(data.editionSize || 'Unknown'),
      rarity: String(data.rarity || 'Uncommon'),
      estimatedRetailPrice: String(data.estimatedRetailPrice || 'Unknown'),
      estimatedResellRange: String(data.estimatedResellRange || 'Unknown'),
      estimatedLastSold: String(data.estimatedLastSold || 'Unknown'),
      historyNotes: String(data.historyNotes || ''),
      redFlags: [],
      authenticIndicators: [],
      frontChecks: [],
      backChecks: [],
      nextSteps: '',
      isPinVisible: true,
    },
  };
}

/**
 * Subscribe to live updates of the authenticated user's collection and pinboards,
 * and perform bounded one-time reads for custom pins, scan history, RSVPs, and custom events.
 */
export async function loadSecondaryCloudData(
  uid: string,
  localScans: SavedScanEntry[]
): Promise<{
  customPins: DisneyPin[];
  scanHistory: SavedScanEntry[];
  rsvpMap: Record<string, 'going' | 'interested'>;
  customEvents: PinEvent[];
}> {
  const localThumbMap = new Map<string, string>();
  for (const s of localScans) {
    if (s.id && s.frontImage) localThumbMap.set(s.id, s.frontImage);
  }

  const customPinsPath = `users/${uid}/customPins`;
  const scansPath = `users/${uid}/scanHistory`;
  const rsvpsPath = `users/${uid}/rsvps`;
  const eventsPath = `users/${uid}/customEvents`;

  const [pinsSnap, scansSnap, rsvpsSnap, eventsSnap] = await Promise.all([
    getDocs(query(collection(db, customPinsPath), where('ownerId', '==', uid), limit(150))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, customPinsPath)
    ),
    getDocs(query(collection(db, scansPath), where('ownerId', '==', uid), limit(30))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, scansPath)
    ),
    getDocs(query(collection(db, rsvpsPath), where('ownerId', '==', uid), limit(100))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, rsvpsPath)
    ),
    getDocs(query(collection(db, eventsPath), where('ownerId', '==', uid), limit(50))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, eventsPath)
    ),
  ]);

  const customPins = pinsSnap.docs.map((d) => hydrateCustomPinDoc(d.data() as Record<string, unknown>));
  const scanHistory = scansSnap.docs
    .map((d) => hydrateScanDoc(d.data() as Record<string, unknown>, localThumbMap))
    .sort((a, b) => b.scannedAt.localeCompare(a.scannedAt));

  const rsvpMap: Record<string, 'going' | 'interested'> = {};
  for (const d of rsvpsSnap.docs) {
    const data = d.data();
    if (data.status === 'going' || data.status === 'interested') {
      rsvpMap[String(data.eventId || d.id)] = data.status;
    }
  }

  const customEvents: PinEvent[] = eventsSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: String(data.id || d.id),
      title: String(data.title || 'Pin Meet'),
      host: String(data.host || ''),
      dateISO: String(data.dateISO || ''),
      displayDate: String(data.displayDate || ''),
      dayOfWeek: String(data.dayOfWeek || ''),
      time: String(data.time || ''),
      location: String(data.location || ''),
      country: data.country === 'INTL' ? 'INTL' : 'US',
      eventType: (VALID_EVENT_TYPES.includes(data.eventType as PinEvent['eventType'])
        ? data.eventType
        : 'Trading Meet') as PinEvent['eventType'],
      description: String(data.description || ''),
      accentColor: String(data.accentColor || '#E6BC5C'),
      initials: String(data.initials || 'PV'),
    };
  });

  return { customPins, scanHistory, rsvpMap, customEvents };
}

export function subscribeUserCollectionAndBoards(
  uid: string,
  callbacks: {
    onCollection: (map: Record<string, CollectionStatus[]>) => void;
    onBoards: (boards: PinBoard[]) => void;
    onError: (err: Error) => void;
  }
): () => void {
  const collectionPath = `users/${uid}/collectionItems`;
  const boardsPath = `users/${uid}/pinboards`;

  const unsubCollection = onSnapshot(
    query(collection(db, collectionPath), where('ownerId', '==', uid), limit(500)),
    (snap) => {
      const nextMap: Record<string, CollectionStatus[]> = {};
      for (const d of snap.docs) {
        const data = d.data();
        const pinId = String(data.pinId || d.id);
        const statuses = Array.isArray(data.statuses)
          ? sanitizeStatuses(data.statuses as CollectionStatus[])
          : [];
        if (statuses.length > 0) {
          nextMap[pinId] = statuses;
        }
      }
      callbacks.onCollection(nextMap);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, collectionPath);
      } catch (wrapped) {
        callbacks.onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );

  const unsubBoards = onSnapshot(
    query(collection(db, boardsPath), where('ownerId', '==', uid), limit(50)),
    (snap) => {
      const boards: PinBoard[] = snap.docs.map((d) => {
        const data = d.data();
        const createdTs = data.createdAt as { toDate?: () => Date } | undefined;
        return {
          id: String(data.id || d.id),
          name: String(data.name || 'Pinboard'),
          description: String(data.description || ''),
          theme: (VALID_THEMES.includes(data.theme as PinBoardTheme) ? data.theme : 'cork') as PinBoardTheme,
          pinIds: Array.isArray(data.pinIds) ? data.pinIds.map(String) : [],
          createdAt: createdTs?.toDate ? createdTs.toDate().toISOString() : new Date().toISOString(),
        };
      });
      boards.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      callbacks.onBoards(boards);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, boardsPath);
      } catch (wrapped) {
        callbacks.onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );

  return () => {
    unsubCollection();
    unsubBoards();
  };
}
