"use client";

import { useSyncExternalStore } from "react";
import { TransactionType, CurrencyCode } from "@/types/database";
import {
  getDbPinnedTemplates,
  createDbPinnedTemplate,
  deleteDbPinnedTemplate,
} from "@/actions/pinned";
import { createClient } from "@/lib/supabase/client";

export interface PinnedTemplate {
  id: string;
  name: string;
  accountId: string;
  accountName?: string;
  categoryId: string;
  categoryName?: string;
  categoryIcon?: string;
  type: TransactionType;
  amount: number;
  currency: CurrencyCode;
  description?: string | null;
}

const EMPTY_TEMPLATES: PinnedTemplate[] = [];
let currentUserId: string | null | undefined;
let cachedTemplates: PinnedTemplate[] = EMPTY_TEMPLATES;
let hasFetchedFromDb = false;
let fetchFailureRetries = 0;

export function setPinnedTemplatesScope(userId: string | null) {
  if (userId === currentUserId) return;
  currentUserId = userId;
  cachedTemplates = EMPTY_TEMPLATES;
  hasFetchedFromDb = false;
  fetchFailureRetries = 0;
  if (typeof window !== "undefined") {
    // Deliberately do NOT fetch here: pinned templates are only displayed
    // by the dashboard widget and the quick-add sheet, so fetching on every
    // cold start (this runs from the root layout) wastes a server action on
    // pages that never show pins. Subscribers fetch lazily on subscribe
    // (see subscribePinnedTemplates). This dispatch is still needed for the
    // PWA cold-start race: a widget may subscribe *before* AuthSync resolves
    // getSession(), so its mount-time sync was a no-op (no user yet) — the
    // listener re-runs syncPinnedTemplatesFromDb() on this event, and the
    // hasFetchedFromDb guard keeps that to a single fetch.
    window.dispatchEvent(new Event("pocketly_pinned_updated"));
  }
}

export function getPinnedTemplates(): PinnedTemplate[] {
  return currentUserId ? cachedTemplates : EMPTY_TEMPLATES;
}

function notifyPinnedTemplatesChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("pocketly_pinned_updated"));
  }
}

function syncPinnedTemplatesFromDb() {
  if (hasFetchedFromDb || typeof window === "undefined" || !currentUserId) {
    return;
  }
  hasFetchedFromDb = true;
  const userId = currentUserId;
  getDbPinnedTemplates()
    .then((dbTemplates) => {
      if (currentUserId !== userId) return;
      fetchFailureRetries = 0;
      cachedTemplates = dbTemplates;
      notifyPinnedTemplatesChanged();
    })
    .catch(() => {
      hasFetchedFromDb = false;
      // Bounded retry: a transient failure at PWA cold start (e.g. briefly
      // offline) would otherwise leave the store empty until a subscriber
      // remounts or the scope changes again.
      if (currentUserId === userId && fetchFailureRetries < 2) {
        fetchFailureRetries += 1;
        setTimeout(() => {
          if (currentUserId === userId) syncPinnedTemplatesFromDb();
        }, 1500);
      }
    });
}

export async function savePinnedTemplate(
  template: Omit<PinnedTemplate, "id">,
): Promise<PinnedTemplate> {
  if (!currentUserId) {
    // The auth scope may not be known yet if a pin is tapped immediately
    // after a cold start; resolve it from the browser session instead of
    // failing a save the server would happily accept.
    const {
      data: { session },
    } = await createClient().auth.getSession();
    setPinnedTemplatesScope(session?.user?.id ?? null);
  }
  if (!currentUserId) {
    throw new Error("Cannot save a pin without an active user");
  }
  const userId = currentUserId;
  const result = await createDbPinnedTemplate({
    name: template.name,
    accountId: template.accountId,
    categoryId: template.categoryId,
    type: template.type,
    amount: template.amount,
    currency: template.currency,
    description: template.description || null,
  });
  if (result.error || !result.data) {
    throw new Error(result.error || "Failed to save pinned template");
  }
  if (currentUserId !== userId) {
    throw new Error("User session changed while saving the pin");
  }

  cachedTemplates = [
    { ...template, id: result.data.id },
    ...cachedTemplates.filter((item) => item.name !== template.name),
  ].slice(0, 10);
  notifyPinnedTemplatesChanged();
  return { ...template, id: result.data.id };
}

export async function removePinnedTemplate(id: string): Promise<void> {
  if (!currentUserId) {
    throw new Error("Cannot remove a pin without an active user");
  }
  const result = await deleteDbPinnedTemplate(id);
  if (result.error) {
    throw new Error(result.error);
  }
  cachedTemplates = cachedTemplates.filter((item) => item.id !== id);
  notifyPinnedTemplatesChanged();
}

function subscribePinnedTemplates(callback: () => void) {
  syncPinnedTemplatesFromDb();
  // Re-run the sync on every update event (e.g. the scope-change dispatch
  // from setPinnedTemplatesScope): if this subscriber mounted before the
  // user id was known, the mount-time sync above was a no-op. The
  // hasFetchedFromDb guard in syncPinnedTemplatesFromDb keeps this from
  // refetching once a fetch has succeeded or is already in flight.
  const listener = () => {
    syncPinnedTemplatesFromDb();
    callback();
  };
  window.addEventListener("pocketly_pinned_updated", listener);
  return () => window.removeEventListener("pocketly_pinned_updated", listener);
}

export function usePinnedTemplates(): PinnedTemplate[] {
  return useSyncExternalStore(
    subscribePinnedTemplates,
    getPinnedTemplates,
    () => EMPTY_TEMPLATES,
  );
}
