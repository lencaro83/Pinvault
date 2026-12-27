import type { User } from 'firebase/auth';
import type { DisneyPin } from '../types/pin';

export const ADMIN_EMAIL = 'lencaro83@gmail.com';

export function isAdminUser(user: User | null | undefined): boolean {
  if (!user || !user.email) return false;
  return Boolean(user.emailVerified && user.email.trim().toLowerCase() === ADMIN_EMAIL);
}

export async function getAdminAuthHeaders(user: User | null | undefined): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!user) return headers;
  try {
    const token = await user.getIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Non-fatal: server will treat request as unauthenticated
  }
  return headers;
}

/**
 * Identifies legacy inaccurate pins that were created via the old camera / live scan feature
 * (e.g. scan-db-pin-*, scan-pin-*, SCN-*, or "(Unverified)" titles) so they are completely purged.
 */
export function isLegacyScannedPin(pin: Partial<DisneyPin> | Record<string, unknown> | null | undefined): boolean {
  if (!pin || typeof pin !== 'object') return false;
  const id = String((pin as Record<string, unknown>).id || '');
  const pinNumber = String((pin as Record<string, unknown>).pinNumber || '');
  const title = String((pin as Record<string, unknown>).title || '');
  const seriesWave = String((pin as Record<string, unknown>).seriesWave || '');
  const tripleVerified = (pin as Record<string, unknown>).tripleVerified === true;

  if (tripleVerified) return false;

  if (/^scan-(db-)?pin-/i.test(id)) return true;
  if (/^SCN-/i.test(pinNumber)) return true;
  if (/\(unverified\)/i.test(title)) return true;
  if (/^live scan|camera scan|scanned pin$/i.test(seriesWave.trim())) return true;
  return false;
}
