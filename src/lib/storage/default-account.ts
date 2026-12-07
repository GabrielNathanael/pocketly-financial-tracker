"use client";

import { getStorageScopeUserId } from "./form-draft";

// Legacy: localStorage masih dipakai sebagai cache lokal sementara
// Source of truth sudah pindah ke database (kolom is_default di tabel accounts)

const DEFAULT_ACCOUNT_KEY = "pocketly_default_account_id";

/** Scoped key: `pocketly_default_account_id:{scope}` ("anon" before login). */
function scopedDefaultAccountKey(): string {
  return `${DEFAULT_ACCOUNT_KEY}:${getStorageScopeUserId() ?? "anon"}`;
}

function readDefaultAccountId(): string | null {
  try {
    const scoped = localStorage.getItem(scopedDefaultAccountKey());
    if (scoped !== null) return scoped;
    // Pre-scope fallback: only while no user scope is known, read the
    // legacy unscoped key written before scoping existed.
    if (getStorageScopeUserId() === null) {
      return localStorage.getItem(DEFAULT_ACCOUNT_KEY);
    }
    return null;
  } catch {
    return null;
  }
}

export function getDefaultAccountId(): string | null {
  if (typeof window === "undefined") return null;
  return readDefaultAccountId();
}

export function setDefaultAccountId(accountId: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (accountId) {
      localStorage.setItem(scopedDefaultAccountKey(), accountId);
    } else {
      localStorage.removeItem(scopedDefaultAccountKey());
    }
    window.dispatchEvent(new Event("pocketly_default_account_updated"));
  } catch {
    // ignore
  }
}

export function useDefaultAccountId(): string | null {
  // Hook ini sekarang deprecated, gunakan accounts.find(a => a.is_default)
  // Dibiarkan agar tidak breaking pada komponen yang belum dimigrasi
  if (typeof window === "undefined") return null;
  return readDefaultAccountId();
}
