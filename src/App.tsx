import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Calendar, Cloud, Home, LayoutGrid, LogIn, LogOut, Newspaper, ScanLine, Search, WifiOff } from 'lucide-react';
import { CollectionView } from './components/CollectionView';
import { EventsView } from './components/EventsView';
import { ExploreView } from './components/ExploreView';
import { HomeView } from './components/HomeView';
import { NewsView } from './components/NewsView';
import { PinDetailModal } from './components/PinDetailModal';
import { ScannerView } from './components/ScannerView';
import { SubmitPinView } from './components/SubmitPinView';
import { TriviaModal } from './components/TriviaModal';
import { INITIAL_EVENTS } from './data/community';
import { INITIAL_PINS } from './data/pins';
import { auth, signInWithGoogle, signOutUser } from './firebase';
import { useLocalStorage } from './hooks/useLocalStorage';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  createPinboardCloud,
  deletePinboardCloud,
  deleteScanHistoryCloud,
  ensureUserAccountDocs,
  loadCommunityPinsCloud,
  loadSecondaryCloudData,
  sanitizeDocId,
  saveCommunityPinCloud,
  saveCustomEventCloud,
  saveCustomPinCloud,
  saveScanHistoryCloud,
  subscribeCommunityPinsCloud,
  subscribeUserCollectionAndBoards,
  syncCollectionItem,
  syncEventRsvpCloud,
  syncPinsBatchToFirebase,
  updatePinboardMetaCloud,
  updatePinboardPinsCloud,
} from './services/cloudSync';
import { deletePinPhoto, loadAllPinPhotos, savePinPhoto } from './utils/photoStore';
import { cutoutPinBackground, hasAlphaTransparency } from './utils/pinCutout';
import type {
  CollectionStatus,
  DisneyPin,
  PinBoard,
  PinBoardTheme,
  PinEvent,
  PinFilterState,
  PinReleaseItem,
  PinReleasesFeed,
  RarityTier,
  SavedScanEntry,
  ScanResult,
} from './types/pin';

type AppTab = 'home' | 'explore' | 'scan' | 'news' | 'events' | 'collection' | 'submit';

const DEFAULT_FILTERS: PinFilterState = {
  search: '',
  category: 'all',
  entity: '',
  park: '',
  resort: '',
  cruiseLine: '',
  attraction: '',
  character: '',
  setName: '',
  movieOrShow: '',
  rarity: '',
  mediaType: '',
  scrapperRisk: '',
  sortBy: 'newest',
};

function parseUsdEstimate(raw: string, fallback: number): number {
  const m = raw.match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : fallback;
}

function normalizePinTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function isDisallowedPinPhotoUrl(url?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const lower = url.trim().toLowerCase();
  if (!lower) return false;
  if (lower.startsWith('data:image/') || lower.startsWith('/uploads/community-pins/')) return false;
  if (lower.includes('/uploads/community-pins/')) return false;
  if (
    lower.includes('distradingpins4u') ||
    lower.includes('pinpics.com') ||
    lower.includes('pinpics.s3') ||
    lower.includes('watermark') ||
    lower.includes('ebayimg.com') ||
    lower.includes('mercari')
  ) {
    return true;
  }
  return false;
}

function mergePinRecords(base: DisneyPin, extra: DisneyPin): DisneyPin {
  const mergedChars = Array.from(new Set([...base.characters, ...extra.characters]));
  const mergedSources = Array.from(new Set([...base.sourceCatalogs, ...extra.sourceCatalogs]));
  return {
    ...base,
    sourceUrl: base.sourceUrl || extra.sourceUrl,
    imageUrl: base.imageUrl || extra.imageUrl,
    ownedEntity: base.ownedEntity || extra.ownedEntity,
    editionSize: base.editionSize ?? extra.editionSize,
    characters: mergedChars,
    sourceCatalogs: mergedSources,
    recentSales: base.recentSales.length >= extra.recentSales.length ? base.recentSales : extra.recentSales,
    priceHistory: base.priceHistory.length >= extra.priceHistory.length ? base.priceHistory : extra.priceHistory,
    historySummary:
      base.historySummary && base.historySummary.length >= (extra.historySummary?.length || 0)
        ? base.historySummary
        : extra.historySummary,
    fakeDetectionTips:
      base.fakeDetectionTips.length >= extra.fakeDetectionTips.length
        ? base.fakeDetectionTips
        : extra.fakeDetectionTips,
    authenticChecklist:
      base.authenticChecklist.length >= extra.authenticChecklist.length
        ? base.authenticChecklist
        : extra.authenticChecklist,
    originalRetailPrice: base.originalRetailPrice || extra.originalRetailPrice,
    lastSoldPrice: base.lastSoldPrice || extra.lastSoldPrice,
    setName: base.setName && base.setName !== 'General Release' ? base.setName : extra.setName,
  };
}

export default function App() {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [filters, setFilters] = useState<PinFilterState>(DEFAULT_FILTERS);
  const [selectedPin, setSelectedPin] = useState<DisneyPin | null>(null);
  const [liveSearchTrigger, setLiveSearchTrigger] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(false);
  const [archivePins, setArchivePins] = useState<DisneyPin[]>([]);
  const [communityPins, setCommunityPins] = useState<DisneyPin[]>([]);
  const [archiveLoading, setArchiveLoading] = useState<boolean>(true);
  const [releasesFeed, setReleasesFeed] = useState<PinReleasesFeed | null>(null);
  const [releasesLoading, setReleasesLoading] = useState<boolean>(true);
  const [releasesError, setReleasesError] = useState<string | null>(null);
  const [pendingArticleId, setPendingArticleId] = useState<string | null>(null);
  const [showTrivia, setShowTrivia] = useState<boolean>(false);
  const [savedReleaseIds, setSavedReleaseIds] = useState<Set<string>>(() => new Set());

  const loadPinReleases = useCallback(async (forceRefresh = false) => {
    setReleasesLoading(true);
    setReleasesError(null);
    try {
      const resp = await fetch(forceRefresh ? '/api/pin-releases?refresh=1' : '/api/pin-releases');
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Could not load pin releases.');
      setReleasesFeed(data as PinReleasesFeed);
    } catch (err) {
      setReleasesError(err instanceof Error ? err.message : 'Unable to load latest pin releases.');
    } finally {
      setReleasesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPinReleases(false);
  }, [loadPinReleases]);

  useEffect(() => {
    const handleQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/data/merged-pins.json')
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load archive');
        return res.json();
      })
      .then((data) => {
        if (!cancelled && Array.isArray(data)) {
          setArchivePins(data as DisneyPin[]);
        }
      })
      .catch(() => {
        // Fallback gracefully to bundled INITIAL_PINS if offline before first load
      })
      .finally(() => {
        if (!cancelled) setArchiveLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const serverCommunityPinsRef = useRef<DisneyPin[]>([]);
  const cloudCommunityIdsRef = useRef<Set<string>>(new Set());

  const mergeIntoCommunityState = useCallback((incoming: DisneyPin[]) => {
    setCommunityPins((prev) => {
      const byKey = new Map<string, DisneyPin>();
      for (const pin of [...incoming, ...prev]) {
        if (!pin || !pin.title) continue;
        const cleanPin: DisneyPin = isDisallowedPinPhotoUrl(pin.imageUrl)
          ? { ...pin, imageUrl: undefined }
          : pin;
        const key = normalizePinTitle(cleanPin.title) || cleanPin.id;
        const existing = byKey.get(key);
        byKey.set(key, existing ? mergePinRecords(existing, cleanPin) : cleanPin);
      }
      return Array.from(byKey.values());
    });
  }, []);

  // Load shared pins from server + live real-time Firebase Firestore `/communityPins` database
  useEffect(() => {
    let cancelled = false;

    fetch('/api/community-pins')
      .then((r) => (r.ok ? r.json() : { pins: [] }))
      .then((d) => {
        if (cancelled) return;
        const list = Array.isArray(d?.pins) ? (d.pins as DisneyPin[]) : [];
        serverCommunityPinsRef.current = list;
        if (list.length > 0) mergeIntoCommunityState(list);
      })
      .catch(() => {});

    loadCommunityPinsCloud()
      .then((cloudList) => {
        if (cancelled) return;
        for (const p of cloudList) cloudCommunityIdsRef.current.add(sanitizeDocId(p.id, 'comm-pin'));
        if (cloudList.length > 0) mergeIntoCommunityState(cloudList);
      })
      .catch(() => {});

    const unsubCommunity = subscribeCommunityPinsCloud({
      onPins: (livePins) => {
        if (cancelled) return;
        cloudCommunityIdsRef.current = new Set(livePins.map((p) => sanitizeDocId(p.id, 'comm-pin')));
        if (livePins.length > 0) mergeIntoCommunityState(livePins);
      },
    });

    return () => {
      cancelled = true;
      unsubCommunity();
    };
  }, [mergeIntoCommunityState]);

  const [userPins, setUserPins] = useLocalStorage<DisneyPin[]>('pinvault_user_pins_v1', []);
  const [collectionMap, setCollectionMap] = useLocalStorage<Record<string, CollectionStatus[]>>(
    'pinvault_collection_v1',
    {}
  );
  const [scanHistory, setScanHistory] = useLocalStorage<SavedScanEntry[]>('pinvault_scans_v1', []);
  const [customEvents, setCustomEvents] = useLocalStorage<PinEvent[]>('pinvault_events_v1', []);
  const [rsvpMap, setRsvpMap] = useLocalStorage<Record<string, 'going' | 'interested'>>(
    'pinvault_rsvps_v1',
    {}
  );
  const [pinPhotos, setPinPhotos] = useState<Record<string, string>>({});
  const [photosLoaded, setPhotosLoaded] = useState<boolean>(false);
  const [pinboards, setPinboards] = useLocalStorage<PinBoard[]>('pinvault_pinboards_v1', []);

  // Firebase Auth & Firestore Cloud Sync state
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState<boolean>(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState<boolean>(false);
  const [syncingLocal, setSyncingLocal] = useState<boolean>(false);
  const scanHistoryRef = useRef<SavedScanEntry[]>(scanHistory);
  scanHistoryRef.current = scanHistory;

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const uid = authUser?.uid || null;

  useEffect(() => {
    if (!authReady || !uid || !authUser) return;
    let cancelled = false;
    let unsubscribeLive: (() => void) | null = null;

    const connectCloud = async () => {
      try {
        await ensureUserAccountDocs(authUser);
        if (cancelled) return;

        // Sync any verified official/community pins into Firebase Firestore `/communityPins`
        if (serverCommunityPinsRef.current.length > 0) {
          void syncPinsBatchToFirebase(
            uid,
            serverCommunityPinsRef.current,
            cloudCommunityIdsRef.current
          ).catch(() => {});
        }

        unsubscribeLive = subscribeUserCollectionAndBoards(uid, {
          onCollection: (cloudMap) => {
            if (cancelled) return;
            setCollectionMap((prev) => {
              if (Object.keys(cloudMap).length === 0 && Object.keys(prev).length > 0) {
                return prev;
              }
              return cloudMap;
            });
          },
          onBoards: (cloudBoards) => {
            if (cancelled) return;
            setPinboards((prev) => {
              if (cloudBoards.length === 0 && prev.length > 0) {
                return prev;
              }
              return cloudBoards;
            });
          },
          onError: (err) => {
            if (cancelled) return;
            const msg = err.message.includes('Quota exceeded')
              ? 'Firestore daily quota reached (resets midnight Pacific).'
              : 'Cloud sync paused — local changes are still saved.';
            setToast(msg);
          },
        });

        const secondary = await loadSecondaryCloudData(uid, scanHistoryRef.current);
        if (cancelled) return;

        if (secondary.customPins.length > 0) {
          setUserPins((prev) => {
            const byId = new Map<string, DisneyPin>();
            for (const p of secondary.customPins) byId.set(p.id, p);
            for (const p of prev) {
              if (!byId.has(p.id)) byId.set(p.id, p);
            }
            return Array.from(byId.values());
          });
        }
        if (secondary.scanHistory.length > 0) {
          setScanHistory((prev) => {
            const byId = new Map<string, SavedScanEntry>();
            for (const s of prev) byId.set(s.id, s);
            for (const s of secondary.scanHistory) {
              const local = byId.get(s.id);
              byId.set(s.id, local ? { ...s, frontImage: local.frontImage || s.frontImage } : s);
            }
            return Array.from(byId.values())
              .sort((a, b) => b.scannedAt.localeCompare(a.scannedAt))
              .slice(0, 20);
          });
        }
        if (Object.keys(secondary.rsvpMap).length > 0) {
          setRsvpMap((prev) => ({ ...prev, ...secondary.rsvpMap }));
        }
        if (secondary.customEvents.length > 0) {
          setCustomEvents((prev) => {
            const byId = new Map<string, PinEvent>();
            for (const ev of secondary.customEvents) byId.set(ev.id, ev);
            for (const ev of prev) {
              if (!byId.has(ev.id)) byId.set(ev.id, ev);
            }
            return Array.from(byId.values());
          });
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Firebase cloud connect error:', err);
        }
      }
    };

    void connectCloud();
    return () => {
      cancelled = true;
      if (unsubscribeLive) unsubscribeLive();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, uid]);

  const handleGoogleSignIn = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    try {
      await signInWithGoogle();
      showToast('Signed in — Firebase cloud sync active');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('popup-closed-by-user')) {
        showToast('Sign-in was cancelled or blocked by popup settings.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAccountMenuOpen(false);
    try {
      await signOutUser();
      showToast('Signed out — local mode active');
    } catch {
      showToast('Could not sign out right now.');
    }
  };

  const handleBackupLocalToCloud = async () => {
    if (!uid || syncingLocal) return;
    setSyncingLocal(true);
    try {
      const jobs: Array<Promise<unknown>> = [];
      for (const [pinId, statuses] of Object.entries(collectionMap)) {
        if (statuses.length > 0) {
          jobs.push(syncCollectionItem(uid, pinId, statuses));
        }
      }
      for (const board of pinboards) {
        jobs.push(createPinboardCloud(uid, board));
      }
      for (const pin of userPins.slice(0, 50)) {
        jobs.push(saveCustomPinCloud(uid, pin));
      }
      for (const entry of scanHistory.slice(0, 20)) {
        jobs.push(saveScanHistoryCloud(uid, entry));
      }
      for (const [eventId, status] of Object.entries(rsvpMap)) {
        jobs.push(syncEventRsvpCloud(uid, eventId, status));
      }
      for (const ev of customEvents.slice(0, 20)) {
        jobs.push(saveCustomEventCloud(uid, ev));
      }
      await Promise.all(jobs);
      setAccountMenuOpen(false);
      showToast('Backed up your local collection & pinboards to Firebase');
    } catch {
      showToast('Could not finish cloud backup — try again shortly.');
    } finally {
      setSyncingLocal(false);
    }
  };

  const persistPinPhoto = (pinId: string, photoUrl: string | null) => {
    setPinPhotos((prev) => {
      if (!photoUrl) {
        const copy = { ...prev };
        delete copy[pinId];
        return copy;
      }
      return { ...prev, [pinId]: photoUrl };
    });
    if (photoUrl) {
      void savePinPhoto(pinId, photoUrl);
      // Guarantee every catalog photo has its background removed cleanly
      void hasAlphaTransparency(photoUrl).then(async (alreadyCutout) => {
        if (alreadyCutout) return;
        const cutout = await cutoutPinBackground(photoUrl, { maxDim: 680, force: true });
        if (cutout && cutout !== photoUrl) {
          setPinPhotos((prev) => (prev[pinId] === photoUrl ? { ...prev, [pinId]: cutout } : prev));
          setSelectedPin((prev) =>
            prev && prev.id === pinId && prev.imageUrl === photoUrl
              ? { ...prev, imageUrl: cutout }
              : prev
          );
          void savePinPhoto(pinId, cutout);
        }
      });
    } else {
      void deletePinPhoto(pinId);
    }
  };

  // Hydrate all custom/cutout pin photos from IndexedDB (migrating any legacy localStorage photos)
  useEffect(() => {
    let cancelled = false;
    const hydratePhotos = async () => {
      const loaded = await loadAllPinPhotos();
      if (cancelled) return;

      // Purge any previously cached third-party reseller or watermarked PinPics URLs
      const cleanedLoaded: Record<string, string> = {};
      const badPhotoIds: string[] = [];
      for (const [id, url] of Object.entries(loaded)) {
        if (isDisallowedPinPhotoUrl(url)) {
          badPhotoIds.push(id);
        } else {
          cleanedLoaded[id] = url;
        }
      }

      // Also migrate any bulky inline base64 data URLs out of userPins localStorage into IndexedDB
      const embeddedToMigrate: Array<[string, string]> = [];
      let hadBadUserPinPhoto = false;
      for (const p of userPins) {
        if (typeof p.imageUrl === 'string' && isDisallowedPinPhotoUrl(p.imageUrl)) {
          hadBadUserPinPhoto = true;
        } else if (typeof p.imageUrl === 'string' && p.imageUrl.startsWith('data:')) {
          if (!cleanedLoaded[p.id]) {
            cleanedLoaded[p.id] = p.imageUrl;
            embeddedToMigrate.push([p.id, p.imageUrl]);
          }
        }
      }

      setPinPhotos(cleanedLoaded);
      setPhotosLoaded(true);

      if (badPhotoIds.length > 0) {
        await Promise.all(badPhotoIds.map((id) => deletePinPhoto(id)));
      }
      if (embeddedToMigrate.length > 0 || hadBadUserPinPhoto) {
        await Promise.all(embeddedToMigrate.map(([id, dataUrl]) => savePinPhoto(id, dataUrl)));
        if (!cancelled) {
          setUserPins((prev) =>
            prev.map((p) =>
              typeof p.imageUrl === 'string' &&
              (p.imageUrl.startsWith('data:') || isDisallowedPinPhotoUrl(p.imageUrl))
                ? { ...p, imageUrl: undefined }
                : p
            )
          );
        }
      }
    };
    void hydratePhotos();
    return () => {
      cancelled = true;
    };
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Automatically upgrade any saved non-cutout pin photos into clean transparent cutouts on load
  useEffect(() => {
    if (!photosLoaded) return;
    let cancelled = false;
    const upgradeSavedPhotos = async () => {
      const photoEntries = Object.entries(pinPhotos).filter(
        ([, url]) => typeof url === 'string' && url.length > 0
      );

      for (const [id, url] of photoEntries) {
        if (cancelled) return;
        const alreadyTransparent = await hasAlphaTransparency(url);
        if (alreadyTransparent) continue;
        const cutout = await cutoutPinBackground(url, { maxDim: 680, force: true });
        if (!cancelled && cutout && cutout !== url) {
          setPinPhotos((prev) => ({ ...prev, [id]: cutout }));
          void savePinPhoto(id, cutout);
        }
      }

      const candidateUserPins = userPins.filter(
        (p) => typeof p.imageUrl === 'string' && p.imageUrl.length > 0 && !pinPhotos[p.id]
      );
      for (const p of candidateUserPins) {
        if (cancelled || !p.imageUrl) return;
        const alreadyTransparent = await hasAlphaTransparency(p.imageUrl);
        if (alreadyTransparent) continue;
        const cutout = await cutoutPinBackground(p.imageUrl, { maxDim: 680, force: true });
        if (!cancelled && cutout && cutout !== p.imageUrl) {
          setPinPhotos((prev) => ({ ...prev, [p.id]: cutout }));
          void savePinPhoto(p.id, cutout);
          setUserPins((prev) =>
            prev.map((item) => (item.id === p.id ? { ...item, imageUrl: undefined } : item))
          );
        }
      }
    };
    void upgradeSavedPhotos();
    return () => {
      cancelled = true;
    };
    // Run once after IndexedDB photo hydration completes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photosLoaded]);

  const allPins = useMemo(() => {
    const byKey = new Map<string, DisneyPin>();
    // Merge user pins, shared community-verified pins, and the official archive without duplicates.
    const sourceList =
      archivePins.length > 0
        ? [...userPins, ...communityPins, ...archivePins]
        : archiveLoading
          ? [...userPins, ...communityPins]
          : [...userPins, ...communityPins, ...INITIAL_PINS];
    for (const pin of sourceList) {
      const key = normalizePinTitle(pin.title) || pin.id;
      const existing = byKey.get(key);
      if (existing) {
        byKey.set(key, mergePinRecords(existing, pin));
      } else {
        byKey.set(key, pin);
      }
    }
    return Array.from(byKey.values()).map((pin) => {
      const overridePhoto = pinPhotos[pin.id];
      const finalPhoto = overridePhoto || pin.imageUrl;
      if (finalPhoto && !isDisallowedPinPhotoUrl(finalPhoto)) {
        return finalPhoto !== pin.imageUrl ? { ...pin, imageUrl: finalPhoto } : pin;
      }
      return pin.imageUrl ? { ...pin, imageUrl: undefined } : pin;
    });
  }, [userPins, communityPins, archivePins, archiveLoading, pinPhotos]);
  const allEvents = useMemo(() => [...customEvents, ...INITIAL_EVENTS], [customEvents]);

  const handlePublishPinToSharedDb = useCallback(
    async (
      pin: DisneyPin,
      opts?: {
        imageDataUrl?: string | null;
        officialDisneyStoreImageUrl?: string | null;
        verifiedDatabases?: string[];
        isFake?: boolean;
        allowPhotoReplace?: boolean;
      }
    ): Promise<DisneyPin | null> => {
      if (opts?.isFake) return null;
      if (!pin?.title || pin.title.trim().length < 4) return null;
      try {
        const resp = await fetch('/api/community-pins', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pin,
            imageDataUrl: opts?.imageDataUrl || undefined,
            officialDisneyStoreImageUrl: opts?.officialDisneyStoreImageUrl || undefined,
            verifiedDatabases: opts?.verifiedDatabases || undefined,
            isFake: false,
            allowPhotoReplace: opts?.allowPhotoReplace === true,
          }),
        });
        if (!resp.ok) return null;
        const data = (await resp.json()) as { pin?: DisneyPin };
        const saved = data.pin;
        if (!saved || !saved.title) return null;

        setCommunityPins((prev) => {
          const norm = normalizePinTitle(saved.title);
          const idx = prev.findIndex(
            (p) => p.id === saved.id || (norm && normalizePinTitle(p.title) === norm)
          );
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = mergePinRecords(saved, copy[idx]);
            return copy;
          }
          return [saved, ...prev];
        });

        if (uid) {
          const cloudPin: DisneyPin =
            saved.imageUrl && saved.imageUrl.startsWith('/')
              ? { ...saved, imageUrl: `${window.location.origin}${saved.imageUrl}` }
              : saved;
          void saveCommunityPinCloud(uid, cloudPin).catch(() => {});
        }
        return saved;
      } catch {
        return null;
      }
    },
    [uid]
  );

  const handleSetPinPhoto = (pinId: string, photoUrl: string | null) => {
    persistPinPhoto(pinId, photoUrl);
    setSelectedPin((prev) => (prev && prev.id === pinId ? { ...prev, imageUrl: photoUrl || undefined } : prev));
    if (photoUrl) {
      const targetPin = allPins.find((p) => p.id === pinId);
      if (targetPin) {
        void handlePublishPinToSharedDb(targetPin, {
          imageDataUrl: photoUrl.startsWith('data:image/') ? photoUrl : undefined,
          officialDisneyStoreImageUrl: photoUrl.startsWith('https://') ? photoUrl : undefined,
          allowPhotoReplace: true,
        });
      }
    }
    showToast(photoUrl ? 'Saved clean cutout photo to database' : 'Removed custom photo');
  };

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2800);
  };

  const toggleCollectionStatus = (pinId: string, status: CollectionStatus) => {
    setCollectionMap((prev) => {
      const current = prev[pinId] || [];
      const exists = current.includes(status);
      const next = exists ? current.filter((s) => s !== status) : [...current, status];
      if (uid) {
        void syncCollectionItem(uid, pinId, next).catch(() => {});
      }
      return { ...prev, [pinId]: next };
    });
  };

  const markPinOwned = (pinId: string) => {
    setCollectionMap((prev) => {
      const current = prev[pinId] || [];
      if (current.includes('owned')) return prev;
      const next: CollectionStatus[] = [...current, 'owned'];
      if (uid) {
        void syncCollectionItem(uid, pinId, next).catch(() => {});
      }
      return { ...prev, [pinId]: next };
    });
  };

  const handleCreatePinboard = (
    name: string,
    description = '',
    theme: PinBoardTheme = 'cork'
  ): PinBoard => {
    const created: PinBoard = {
      id: sanitizeDocId(`board-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, 'board'),
      name: name.trim().slice(0, 80),
      description: description.trim().slice(0, 300),
      theme,
      pinIds: [],
      createdAt: new Date().toISOString(),
    };
    setPinboards((prev) => [created, ...prev]);
    if (uid) {
      void createPinboardCloud(uid, created).catch(() => {});
    }
    showToast(`Created pinboard "${created.name}"`);
    return created;
  };

  const handleUpdatePinboard = (
    boardId: string,
    patch: Partial<Pick<PinBoard, 'name' | 'description' | 'theme'>>
  ) => {
    setPinboards((prev) =>
      prev.map((b) => (b.id === boardId ? { ...b, ...patch } : b))
    );
    if (uid) {
      void updatePinboardMetaCloud(uid, boardId, patch).catch(() => {});
    }
  };

  const handleDeletePinboard = (boardId: string) => {
    const target = pinboards.find((b) => b.id === boardId);
    setPinboards((prev) => prev.filter((b) => b.id !== boardId));
    if (uid) {
      void deletePinboardCloud(uid, boardId).catch(() => {});
    }
    if (target) showToast(`Deleted pinboard "${target.name}"`);
  };

  const handleEnsurePinInBoard = (boardId: string, pinId: string) => {
    const targetBoard = pinboards.find((b) => b.id === boardId);
    setPinboards((prev) =>
      prev.map((b) => {
        if (b.id !== boardId || b.pinIds.includes(pinId)) return b;
        const nextPinIds = [pinId, ...b.pinIds].slice(0, 200);
        if (uid) {
          void updatePinboardPinsCloud(uid, boardId, nextPinIds).catch(() => {});
        }
        return { ...b, pinIds: nextPinIds };
      })
    );
    markPinOwned(pinId);
    if (targetBoard && !targetBoard.pinIds.includes(pinId)) {
      showToast(`Added pin to "${targetBoard.name}"`);
    }
  };

  const handleTogglePinInBoard = (boardId: string, pinId: string) => {
    const targetBoard = pinboards.find((b) => b.id === boardId);
    if (!targetBoard) return;
    const exists = targetBoard.pinIds.includes(pinId);
    setPinboards((prev) =>
      prev.map((b) => {
        if (b.id !== boardId) return b;
        const nextPinIds = exists
          ? b.pinIds.filter((id) => id !== pinId)
          : [pinId, ...b.pinIds].slice(0, 200);
        if (uid) {
          void updatePinboardPinsCloud(uid, boardId, nextPinIds).catch(() => {});
        }
        return {
          ...b,
          pinIds: nextPinIds,
        };
      })
    );
    if (!exists) {
      markPinOwned(pinId);
      showToast(`Added to "${targetBoard.name}"`);
    } else {
      showToast(`Removed from "${targetBoard.name}"`);
    }
  };

  const handleToggleRsvp = (eventId: string, status: 'going' | 'interested') => {
    setRsvpMap((prev) => {
      if (prev[eventId] === status) {
        const copy = { ...prev };
        delete copy[eventId];
        if (uid) {
          void syncEventRsvpCloud(uid, eventId, null).catch(() => {});
        }
        return copy;
      }
      if (uid) {
        void syncEventRsvpCloud(uid, eventId, status).catch(() => {});
      }
      return { ...prev, [eventId]: status };
    });
  };

  const handleAddPinFromScan = (
    result: ScanResult,
    imageUrl: string,
    targetBoardId?: string
  ): string => {
    const isFakeOrSuspicious =
      result.verdict === 'likely_fake' || result.verdict === 'suspicious';
    const safeImageUrl = isFakeOrSuspicious ? '' : imageUrl;

    const normalizedScan = normalizePinTitle(result.pinName || '');
    const matchedPin = normalizedScan
      ? allPins.find((p) => normalizePinTitle(p.title) === normalizedScan)
      : undefined;

    if (matchedPin) {
      if (safeImageUrl) {
        persistPinPhoto(matchedPin.id, safeImageUrl);
        setSelectedPin((prev) => (prev && prev.id === matchedPin.id ? { ...prev, imageUrl: safeImageUrl } : prev));
        void handlePublishPinToSharedDb(matchedPin, {
          imageDataUrl: safeImageUrl.startsWith('data:image/') ? safeImageUrl : undefined,
          officialDisneyStoreImageUrl: safeImageUrl.startsWith('https://') ? safeImageUrl : undefined,
          isFake: isFakeOrSuspicious,
        });
      }
      markPinOwned(matchedPin.id);
      if (targetBoardId) {
        handleEnsurePinInBoard(targetBoardId, matchedPin.id);
      } else {
        showToast(
          safeImageUrl
            ? `Saved clean photo & added "${matchedPin.title}" to My Collection`
            : isFakeOrSuspicious
              ? `Added "${matchedPin.title}" (fake/suspicious photo not saved to catalog)`
              : `Added "${matchedPin.title}" to My Collection`
        );
      }
      return matchedPin.id;
    }

    const retail = parseUsdEstimate(result.estimatedRetailPrice, 19.99);
    const sold = parseUsdEstimate(result.estimatedLastSold, retail);
    const rarityList: RarityTier[] = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Grail'];
    const rarity: RarityTier = rarityList.includes(result.rarity as RarityTier)
      ? (result.rarity as RarityTier)
      : 'Uncommon';
    const scannedRelease =
      result.releaseDate && result.releaseDate.trim() && result.releaseDate.trim().toLowerCase() !== 'unknown'
        ? result.releaseDate.trim()
        : 'Unknown';
    const yearMatch = scannedRelease.match(/(19[89]\d|20[0-3]\d)/);
    const scannedYear = yearMatch ? Number(yearMatch[0]) : new Date().getFullYear();

    const newPin: DisneyPin = {
      id: sanitizeDocId(`scan-pin-${Date.now()}`, 'scan-pin'),
      pinNumber: result.pinNumber && result.pinNumber !== 'Unknown' ? result.pinNumber : `SCN-${String(Date.now()).slice(-5)}`,
      pinventoryCode: `PV-SCN-${String(Date.now()).slice(-4)}`,
      title: result.pinName || 'Scanned Disney Pin',
      category: result.pinCategory === 'third_party' ? 'third_party' : 'official',
      manufacturer: result.manufacturer || 'Disney Parks Official',
      approvedForParkTrading: result.pinCategory !== 'third_party',
      setName: result.setName || 'Scanned Collection',
      seriesWave: 'AI Verified Entry',
      releaseDate: scannedRelease,
      releaseYear: scannedYear,
      editionType: result.editionSize || 'Unknown Edition',
      editionSize: null,
      rarity,
      park: result.parkOrOrigin || 'Walt Disney World',
      resort: 'None / Park-Wide',
      cruiseLine: 'None',
      attraction: 'None',
      characters: result.characters.length ? result.characters : ['Mickey Mouse'],
      movieOrShow: result.franchise || 'Disney Parks Icons',
      mediaType: 'Movie',
      era: scannedYear >= 2020 ? '2020s' : scannedYear >= 2010 ? '2010s' : 'Classic',
      dimensions: 'Standard Pin',
      metalFinish: 'Enamel Finish',
      backstamp: result.backChecks[0]?.detail || 'Check backstamp physically',
      postStyle: 'Standard clutch post',
      originalRetailPrice: retail,
      currentResellLow: Math.max(1, Math.round(sold * 0.85)),
      currentResellHigh: Math.max(2, Math.round(sold * 1.2)),
      lastSoldPrice: sold,
      lastSoldDate: new Date().toISOString().slice(0, 10),
      priceHistory: [
        { date: 'Retail', price: retail },
        { date: 'Est. Now', price: sold },
      ],
      recentSales: [],
      scrapperRisk: result.verdict === 'likely_fake' ? 'High' : result.verdict === 'suspicious' ? 'Moderate' : 'Low',
      fakeDetectionTips: result.redFlags.length ? result.redFlags : ['Always verify backstamp and weight in person.'],
      authenticChecklist: result.authenticIndicators.length ? result.authenticIndicators : ['Saved from AI scan.'],
      historySummary: result.historyNotes || 'Added directly from PinVault live scanner.',
      sourceCatalogs: ['Pin & Pop'],
      imageUrl: safeImageUrl || undefined,
      isUserSubmitted: true,
    };

    const pinForStorage: DisneyPin =
      newPin.imageUrl && newPin.imageUrl.startsWith('data:')
        ? { ...newPin, imageUrl: undefined }
        : newPin;
    setUserPins((prev) => [pinForStorage, ...prev]);
    if (uid) {
      void saveCustomPinCloud(uid, pinForStorage).catch(() => {});
    }
    if (safeImageUrl) {
      persistPinPhoto(newPin.id, safeImageUrl);
    }
    if (!isFakeOrSuspicious) {
      void handlePublishPinToSharedDb(newPin, {
        imageDataUrl: safeImageUrl.startsWith('data:image/') ? safeImageUrl : undefined,
        officialDisneyStoreImageUrl: safeImageUrl.startsWith('https://') ? safeImageUrl : undefined,
        isFake: false,
      });
    }
    markPinOwned(newPin.id);
    if (targetBoardId) {
      handleEnsurePinInBoard(targetBoardId, newPin.id);
    } else {
      showToast(
        isFakeOrSuspicious
          ? `Added "${newPin.title}" info (fake/suspicious photo blocked)`
          : `Added "${newPin.title}" to My Collection & shared database`
      );
    }
    return newPin.id;
  };

  const handleSubmitPin = (pin: DisneyPin) => {
    const normalizedTitle = normalizePinTitle(pin.title);
    const matchedPin = normalizedTitle
      ? allPins.find((p) => normalizePinTitle(p.title) === normalizedTitle)
      : undefined;

    if (matchedPin) {
      if (pin.imageUrl) {
        persistPinPhoto(matchedPin.id, pin.imageUrl);
        setSelectedPin((prev) =>
          prev && prev.id === matchedPin.id ? { ...prev, imageUrl: pin.imageUrl } : prev
        );
      }
      markPinOwned(matchedPin.id);
      showToast(
        pin.imageUrl
          ? `Updated photo for "${matchedPin.title}"`
          : `"${matchedPin.title}" is already in the catalog`
      );
      return;
    }

    const safePin: DisneyPin = {
      ...pin,
      id: sanitizeDocId(pin.id, 'pin'),
    };
    const pinForStorage: DisneyPin =
      safePin.imageUrl && safePin.imageUrl.startsWith('data:')
        ? { ...safePin, imageUrl: undefined }
        : safePin;
    setUserPins((prev) => [pinForStorage, ...prev]);
    if (uid) {
      void saveCustomPinCloud(uid, pinForStorage).catch(() => {});
    }
    if (safePin.imageUrl) {
      persistPinPhoto(safePin.id, safePin.imageUrl);
    }
    void handlePublishPinToSharedDb(safePin, {
      imageDataUrl: safePin.imageUrl?.startsWith('data:image/') ? safePin.imageUrl : undefined,
      officialDisneyStoreImageUrl: safePin.imageUrl?.startsWith('https://') ? safePin.imageUrl : undefined,
    });
    markPinOwned(safePin.id);
    showToast(`Submitted "${safePin.title}" to shared database`);
  };

  const handleSearchLive = (query: string) => {
    setActiveTab('explore');
    setLiveSearchTrigger(query);
  };

  const handleSaveReleasePin = (item: PinReleaseItem, status: CollectionStatus) => {
    const ensureStatus = (pinId: string) => {
      setCollectionMap((prev) => {
        const current = prev[pinId] || [];
        if (current.includes(status)) return prev;
        const next: CollectionStatus[] = [...current, status];
        if (uid) {
          void syncCollectionItem(uid, pinId, next).catch(() => {});
        }
        return { ...prev, [pinId]: next };
      });
    };

    const normalized = normalizePinTitle(item.title);
    const existing = normalized ? allPins.find((p) => normalizePinTitle(p.title) === normalized) : undefined;

    if (existing) {
      ensureStatus(existing.id);
      setSavedReleaseIds((prev) => new Set(prev).add(item.id));
      showToast(
        status === 'iso'
          ? `Added "${existing.title}" to ISO list`
          : `Added "${existing.title}" to My Collection`
      );
      return;
    }

    const retail = item.retailPriceNum && item.retailPriceNum > 0 ? item.retailPriceNum : 19.99;
    const isThirdParty = /boxlunch|hot topic|loungefly|pink a la mode/i.test(`${item.location} ${item.title}`);
    const safeImageUrl =
      item.imageUrl && item.imageUrl.startsWith('https://') && item.imageUrl.length <= 980
        ? item.imageUrl
        : undefined;
    const yearMatch = `${item.releaseDate} ${item.title}`.match(/(20\d{2})/);
    const releaseYear = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();

    const newPin: DisneyPin = {
      id: sanitizeDocId(`rel-${item.id}`, 'rel'),
      pinNumber: `REL-${String(Date.now()).slice(-5)}`,
      pinventoryCode: `PV-REL-${String(Date.now()).slice(-4)}`,
      title: item.title.slice(0, 120),
      category: isThirdParty ? 'third_party' : 'official',
      manufacturer: isThirdParty ? item.location : 'Disney Parks Official',
      approvedForParkTrading: !isThirdParty,
      setName: item.edition || 'Official New Release',
      seriesWave: item.releaseDate || 'New Release',
      releaseDate: item.releaseDate || new Date().toISOString().slice(0, 10),
      releaseYear,
      editionType: item.edition || 'Official Release',
      editionSize: null,
      rarity: item.editionShort === 'LE' ? 'Rare' : item.editionShort === 'LR' ? 'Uncommon' : 'Common',
      park: item.location || 'Walt Disney World',
      resort: 'None / Park-Wide',
      cruiseLine: 'None',
      attraction: 'None',
      characters: ['Mickey Mouse'],
      movieOrShow: 'Disney Parks New Release',
      mediaType: 'Park Original',
      era: '2020s',
      dimensions: 'Standard Pin',
      metalFinish: 'Enamel Finish',
      backstamp: 'Official Disney Pin Trading backstamp',
      postStyle: 'Standard clutch post',
      originalRetailPrice: retail,
      currentResellLow: retail,
      currentResellHigh: Math.round(retail * 1.45),
      lastSoldPrice: retail,
      lastSoldDate: new Date().toISOString().slice(0, 10),
      priceHistory: [{ date: 'Retail', price: retail }],
      recentSales: [],
      scrapperRisk: 'Low',
      fakeDetectionTips: ['Purchased directly from official Disney release channels.'],
      authenticChecklist: ['Verify official Disney Pin Trading backstamp and crystal Mickey icon (2023+).'],
      historySummary: item.notes || `Officially released at ${item.location} (${item.retailPrice}).`,
      sourceCatalogs: ['Disney Pins Blog'],
      sourceUrl: item.sourceUrl || undefined,
      imageUrl: safeImageUrl,
      isUserSubmitted: true,
    };

    setUserPins((prev) => [newPin, ...prev]);
    if (uid) {
      void saveCustomPinCloud(uid, newPin).catch(() => {});
    }
    ensureStatus(newPin.id);
    setSavedReleaseIds((prev) => new Set(prev).add(item.id));
    showToast(
      status === 'iso'
        ? `Added "${newPin.title}" to ISO list`
        : `Added "${newPin.title}" to My Collection`
    );
  };

  const counts = useMemo(() => {
    let owned = 0;
    let traders = 0;
    let iso = 0;
    for (const statuses of Object.values(collectionMap)) {
      if (statuses.includes('owned')) owned += 1;
      if (statuses.includes('trader')) traders += 1;
      if (statuses.includes('iso')) iso += 1;
    }
    return { owned, traders, iso };
  }, [collectionMap]);

  const desktopNavItems: Array<{ key: AppTab; label: string; Icon: React.ElementType }> = [
    { key: 'home', label: 'Home', Icon: Home },
    { key: 'explore', label: 'Explore', Icon: Search },
    { key: 'news', label: 'News', Icon: Newspaper },
    { key: 'events', label: 'Events', Icon: Calendar },
    { key: 'collection', label: 'Collection', Icon: LayoutGrid },
  ];

  const mobileNavItems: Array<{ key: AppTab; label: string; Icon: React.ElementType }> = [
    { key: 'home', label: 'Home', Icon: Home },
    { key: 'explore', label: 'Explore', Icon: Search },
    { key: 'scan', label: 'Scan', Icon: ScanLine },
    { key: 'news', label: 'News', Icon: Newspaper },
    { key: 'collection', label: 'Collection', Icon: LayoutGrid },
  ];

  const navigateTo = (tab: AppTab) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenNews = (articleId?: string) => {
    if (articleId) setPendingArticleId(articleId);
    navigateTo('news');
  };

  return (
    <div className="disney-night-sky min-h-screen text-[#FAF6EC]">
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      {/* Desktop Top Bar — clean 3-zone contract */}
      <header className="sticky top-0 z-30 border-b border-[#E6BC5C]/18 bg-[#071024]/88 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 md:px-8">
          <button
            type="button"
            onClick={() => navigateTo('home')}
            className="inline-flex items-center gap-2.5 font-display text-xl font-bold tracking-tight text-[#FAF6EC] whitespace-nowrap shrink-0 transition-colors hover:text-[#F5D688]"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0 text-[#E6BC5C]"
            >
              <path
                d="M12 2L13.6 6.2L15.4 5.2L14.8 9H17.5L18.5 6.5L19.5 9V11H21V20H14.5V16.2C14.5 14.8 13.4 13.7 12 13.7C10.6 13.7 9.5 14.8 9.5 16.2V20H3V11H4.5V9L5.5 6.5L6.5 9H9.2L8.6 5.2L10.4 6.2L12 2Z"
                fill="currentColor"
              />
              <path
                d="M4.5 4.2C8.8 1.4 15.2 1.4 19.5 4.2"
                stroke="#F5D688"
                strokeWidth="1.2"
                strokeLinecap="round"
                opacity="0.85"
              />
            </svg>
            <span>PinVault</span>
          </button>

          <nav className="hidden items-center gap-7 text-sm font-medium text-[#B4C4E4] md:flex">
            {desktopNavItems.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => navigateTo(key)}
                className={`whitespace-nowrap shrink-0 border-b-2 py-5 transition-colors ${
                  activeTab === key
                    ? 'border-[#E6BC5C] text-[#FAF6EC]'
                    : 'border-transparent hover:text-[#FAF6EC]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {authUser ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((v) => !v)}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#E6BC5C]/30 bg-[#102044] px-3 text-xs font-medium text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/65"
                  aria-label="Account and cloud sync menu"
                >
                  {authUser.photoURL ? (
                    <img
                      src={authUser.photoURL}
                      alt={authUser.displayName || 'Account'}
                      referrerPolicy="no-referrer"
                      className="h-6 w-6 rounded-full object-cover"
                    />
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#E6BC5C] text-[11px] font-bold text-[#081228]">
                      {(authUser.displayName || authUser.email || 'U').slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="hidden max-w-[96px] truncate sm:inline">
                    {authUser.displayName?.split(' ')[0] || 'Synced'}
                  </span>
                </button>
                {accountMenuOpen && (
                  <div className="absolute right-0 top-12 z-50 w-56 rounded-2xl border border-[#E6BC5C]/25 bg-[#0F1D3D] p-2 shadow-2xl">
                    <div className="border-b border-white/[0.08] px-3 py-2">
                      <p className="truncate text-xs font-semibold text-white">
                        {authUser.displayName || 'PinVault Collector'}
                      </p>
                      <p className="truncate text-[11px] text-[#9EB2D8]">{authUser.email}</p>
                    </div>
                    <button
                      type="button"
                      disabled={syncingLocal}
                      onClick={() => void handleBackupLocalToCloud()}
                      className="mt-1 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[#FAF6EC] hover:bg-white/[0.06] disabled:opacity-50"
                    >
                      <Cloud size={14} className="text-[#E6BC5C]" />
                      <span>{syncingLocal ? 'Backing up…' : 'Sync Local Data to Cloud'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-[#F4B4B4] hover:bg-white/[0.06]"
                    >
                      <LogOut size={14} />
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                disabled={!authReady || authBusy}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-[#102044] px-3.5 text-xs font-semibold text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/60 disabled:opacity-50"
              >
                <LogIn size={14} className="text-[#E6BC5C]" />
                <span>{authBusy ? 'Signing in…' : 'Sign In'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => navigateTo('scan')}
              className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap shrink-0 rounded-xl bg-[#E6BC5C] px-4 text-xs font-semibold text-[#081228] shadow-[0_2px_12px_rgba(230,188,92,0.22)] transition-colors hover:bg-[#F2CE78]"
            >
              <ScanLine size={15} />
              <span>Scan a Pin</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 pb-28 pt-6 md:px-8 md:pb-16 md:pt-8">
        {activeTab === 'home' && (
          <HomeView
            pins={allPins}
            ownedCount={counts.owned}
            traderCount={counts.traders}
            isoCount={counts.iso}
            scanCount={scanHistory.length}
            userName={authUser?.displayName}
            releasesFeed={releasesFeed}
            releasesLoading={releasesLoading}
            onNavigate={navigateTo}
            onOpenArticle={(articleId) => handleOpenNews(articleId)}
            onOpenTrivia={() => setShowTrivia(true)}
            onSelectPin={setSelectedPin}
            onSaveReleasePin={handleSaveReleasePin}
            onFilterCategory={(cat) => {
              setFilters({ ...DEFAULT_FILTERS, category: cat });
              navigateTo('explore');
            }}
          />
        )}

        {activeTab === 'explore' && (
          <ExploreView
            pins={allPins}
            archiveLoading={archiveLoading}
            filters={filters}
            onChangeFilters={setFilters}
            onResetFilters={() => setFilters(DEFAULT_FILTERS)}
            onSelectPin={setSelectedPin}
            collectionMap={collectionMap}
            onToggleStatus={toggleCollectionStatus}
            onSetPinPhoto={handleSetPinPhoto}
            onCreatePinCard={handleSubmitPin}
            onMarkOwned={markPinOwned}
            pinboards={pinboards}
            onCreatePinboard={handleCreatePinboard}
            onTogglePinInBoard={handleTogglePinInBoard}
            liveSearchTrigger={liveSearchTrigger}
            onClearLiveSearchTrigger={() => setLiveSearchTrigger(null)}
            releasesFeed={releasesFeed}
            savedReleaseIds={savedReleaseIds}
            onSaveReleasePin={handleSaveReleasePin}
            onOpenNews={handleOpenNews}
            onOpenEvents={() => navigateTo('events')}
            onOpenTrivia={() => setShowTrivia(true)}
            onOpenScanner={() => navigateTo('scan')}
          />
        )}

        {activeTab === 'news' && (
          <NewsView
            feed={releasesFeed}
            loading={releasesLoading}
            error={releasesError}
            onRefresh={() => void loadPinReleases(true)}
            onSaveReleasePin={handleSaveReleasePin}
            savedReleaseIds={savedReleaseIds}
            initialArticleId={pendingArticleId}
            onClearInitialArticle={() => setPendingArticleId(null)}
          />
        )}

        {activeTab === 'scan' && (
          <ScannerView
            pins={allPins}
            history={scanHistory}
            onSaveScan={(entry) => {
              setScanHistory((prev) => [entry, ...prev].slice(0, 20));
              if (uid) {
                void saveScanHistoryCloud(uid, entry).catch(() => {});
              }
            }}
            onUpdateScan={(id, patch) => {
              setScanHistory((prev) =>
                prev.map((s) => {
                  if (s.id !== id) return s;
                  const updated = { ...s, ...patch };
                  if (uid && patch.result) {
                    void saveScanHistoryCloud(uid, updated).catch(() => {});
                  }
                  return updated;
                })
              );
            }}
            onDeleteScan={(id) => {
              setScanHistory((prev) => prev.filter((s) => s.id !== id));
              if (uid) {
                void deleteScanHistoryCloud(uid, id).catch(() => {});
              }
            }}
            onAddPinFromScan={handleAddPinFromScan}
            onSetPinPhoto={handleSetPinPhoto}
            onCreatePinCard={handleSubmitPin}
            onAutoShareNewPin={handlePublishPinToSharedDb}
            onMarkOwned={markPinOwned}
            pinboards={pinboards}
            onCreatePinboard={handleCreatePinboard}
            onTogglePinInBoard={handleTogglePinInBoard}
            onEnsurePinInBoard={handleEnsurePinInBoard}
            onSelectPin={setSelectedPin}
            onSearchLive={handleSearchLive}
          />
        )}

        {activeTab === 'events' && (
          <EventsView
            events={allEvents}
            rsvpMap={rsvpMap}
            onToggleRsvp={handleToggleRsvp}
            onAddEvent={(ev) => {
              const safeEv: PinEvent = { ...ev, id: sanitizeDocId(ev.id, 'evt') };
              setCustomEvents((prev) => [safeEv, ...prev]);
              if (uid) {
                void saveCustomEventCloud(uid, safeEv).catch(() => {});
              }
              showToast(`Added "${safeEv.title}"`);
            }}
          />
        )}

        {activeTab === 'collection' && (
          <CollectionView
            pins={allPins}
            collectionMap={collectionMap}
            pinboards={pinboards}
            onToggleStatus={toggleCollectionStatus}
            onCreatePinboard={handleCreatePinboard}
            onUpdatePinboard={handleUpdatePinboard}
            onDeletePinboard={handleDeletePinboard}
            onTogglePinInBoard={handleTogglePinInBoard}
            onSelectPin={setSelectedPin}
            onExplore={() => navigateTo('explore')}
          />
        )}

        {activeTab === 'submit' && <SubmitPinView onSubmitPin={handleSubmitPin} />}
      </main>

      {/* Desktop Footer */}
      <footer className="hidden border-t border-[#E6BC5C]/15 bg-[#060E20]/70 py-8 md:block">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-8 text-xs text-[#8EA3C9]">
          <p>PinVault — Free Disney pin collecting &amp; AI authentication tool. Not affiliated with The Walt Disney Company.</p>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Tab Bar (5 tabs, compact height <= 15% cap) */}
      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-[#E6BC5C]/18 bg-[#08132B]/95 backdrop-blur-md pb-safe md:hidden"
      >
        <div className="grid h-16 grid-cols-5 items-center">
          {mobileNavItems.map(({ key, label, Icon }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => navigateTo(key)}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors ${
                  active ? 'text-[#E6BC5C]' : 'text-[#8EA3C9]'
                }`}
              >
                <Icon size={20} strokeWidth={active ? 2.3 : 1.8} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Offline Indicator */}
      {!isOnline && (
        <div className="fixed bottom-20 left-4 z-50 inline-flex items-center gap-2 rounded-xl border border-[#E6BC5C]/40 bg-[#132245] px-3.5 py-2 text-xs font-medium text-[#F5D688] shadow-xl md:bottom-6">
          <WifiOff size={14} />
          <span>Offline Mode — Cached pins &amp; collection available</span>
        </div>
      )}

      {/* Toast Feedback */}
      {toast && (
        <div className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-xl border border-[#E6BC5C]/35 bg-[#122246] px-4 py-2.5 text-xs font-medium text-[#FAF6EC] shadow-2xl md:bottom-6">
          {toast}
        </div>
      )}

      {/* Pin Detail Modal */}
      {selectedPin && (
        <PinDetailModal
          key={selectedPin.id}
          pin={selectedPin}
          statuses={collectionMap[selectedPin.id] || []}
          pinboards={pinboards}
          onToggleStatus={toggleCollectionStatus}
          onTogglePinInBoard={handleTogglePinInBoard}
          onCreatePinboard={handleCreatePinboard}
          onSetPinPhoto={handleSetPinPhoto}
          onClose={() => setSelectedPin(null)}
          onSearchLive={handleSearchLive}
          onOpenScanner={() => navigateTo('scan')}
        />
      )}

      {/* Interactive Pin Trivia Modal */}
      {showTrivia && <TriviaModal onClose={() => setShowTrivia(false)} />}
    </div>
  );
}
