"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  AVAILABLE_ICON_GROUPS,
  type AvailableIconGroup,
} from "@/lib/constants/default-categories";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";

// Recently picked icons, surfaced first in the picker popover. Shares the
// storage key with the category form's picker so frequently used icons
// surface first in every icon picker.
const RECENT_ICONS_STORAGE_KEY = "pocketly_recent_goal_icons";
const RECENT_ICONS_LIMIT = 12;

function loadRecentIcons(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_ICONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is string => typeof entry === "string",
    );
  } catch {
    return [];
  }
}

/** "ShoppingCart" -> "shopping cart", so search matches spaced keywords too. */
function iconSearchTokens(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase();
}

interface IconPickerProps {
  value: string;
  onChange: (icon: string) => void;
  /** Trigger title/aria-label. Defaults to the category picker's label. */
  label?: string;
  /** "Recently used" section heading. Defaults to the categories label. */
  recentLabel?: string;
  searchPlaceholder?: string;
  noMatchLabel?: string;
  /**
   * Icon catalog grouped by section. Defaults to AVAILABLE_ICON_GROUPS;
   * the category form passes its own curated catalog (with keywords).
   */
  groups?: AvailableIconGroup[];
  /** Extra search keywords per icon name, matched alongside the icon name. */
  iconKeywords?: Record<string, string[]>;
}

/**
 * Icon-only trigger button that opens a popover picker (search, recently
 * used icons, then AVAILABLE_ICON_GROUPS sections) instead of taking form
 * space with an inline grid. Designed to sit beside a name input.
 */
export function IconPicker({
  value,
  onChange,
  label,
  recentLabel,
  searchPlaceholder,
  noMatchLabel,
  groups,
  iconKeywords,
}: IconPickerProps) {
  const { t, language } = useLanguage();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [iconSearch, setIconSearch] = useState("");
  const [recentIcons, setRecentIcons] = useState<string[]>([]);

  useEffect(() => {
    queueMicrotask(() => setRecentIcons(loadRecentIcons()));
  }, []);

  const handlePickIcon = (picked: string) => {
    onChange(picked);
    const nextRecents = [
      picked,
      ...recentIcons.filter((entry) => entry !== picked),
    ].slice(0, RECENT_ICONS_LIMIT);
    setRecentIcons(nextRecents);
    try {
      window.localStorage.setItem(
        RECENT_ICONS_STORAGE_KEY,
        JSON.stringify(nextRecents),
      );
    } catch {
      // Storage unavailable: recents just stay in-memory for this session.
    }
    setPickerOpen(false);
  };

  const iconGroups = groups ?? AVAILABLE_ICON_GROUPS;

  // Recents are shared across pickers (one storage key), so only surface
  // the ones this picker's catalog actually contains.
  const visibleRecents = useMemo(() => {
    const allowed = new Set(iconGroups.flatMap((group) => group.icons));
    return recentIcons.filter((entry) => allowed.has(entry));
  }, [iconGroups, recentIcons]);

  // Search matches the icon name (camelCase-split), its extra keywords
  // (category catalog), and its group label in both languages.
  const filteredIconGroups = useMemo(() => {
    const q = iconSearch.trim().toLowerCase();
    if (!q) return iconGroups;
    return iconGroups
      .map((group) => ({
        ...group,
        icons: group.icons.filter(
          (entry) =>
            iconSearchTokens(entry).includes(q) ||
            entry.toLowerCase().includes(q) ||
            (iconKeywords?.[entry] ?? []).some((kw) =>
              kw.toLowerCase().includes(q),
            ) ||
            group.label.en.toLowerCase().includes(q) ||
            group.label.id.toLowerCase().includes(q),
        ),
      }))
      .filter((group) => group.icons.length > 0);
  }, [iconSearch, iconGroups, iconKeywords]);

  const renderIconChoice = (entry: string) => (
    <button
      key={entry}
      type="button"
      aria-label={entry}
      aria-pressed={value === entry}
      onClick={() => handlePickIcon(entry)}
      className={cn(
        "p-2.5 rounded-lg border flex items-center justify-center transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-ring",
        value === entry
          ? "glass-soft border-primary/30"
          : "glass-soft text-foreground hover:text-foreground",
      )}
    >
      <DynamicIcon name={entry} className="w-5 h-5" />
    </button>
  );

  const triggerLabel = label ?? t.categories.iconLabel;

  return (
    <Popover
      open={pickerOpen}
      onOpenChange={(open) => {
        setPickerOpen(open);
        if (!open) setIconSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          title={triggerLabel}
          aria-label={triggerLabel}
          aria-expanded={pickerOpen}
          className="h-9 w-9 shrink-0 rounded-lg border glass-soft flex items-center justify-center cursor-pointer text-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <DynamicIcon name={value} className="w-5 h-5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(20rem,calc(100vw-2rem))] p-3 overflow-hidden"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="flex flex-col gap-2.5">
          <Input
            type="text"
            placeholder={searchPlaceholder ?? t.categories.searchIcons}
            value={iconSearch}
            onChange={(e) => setIconSearch(e.target.value)}
            leftIcon={<Search className="w-3.5 h-3.5" />}
            rightIcon={
              iconSearch ? (
                <button
                  type="button"
                  onClick={() => setIconSearch("")}
                  className="pointer-events-auto cursor-pointer hover:text-foreground"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : undefined
            }
            className="text-xs"
          />
          <div className="flex flex-col gap-3 max-h-[min(36vh,300px)] overflow-y-auto pr-0.5">
            {!iconSearch.trim() && visibleRecents.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-0.5">
                  {recentLabel ?? t.categories.recentIconsLabel}
                </span>
                <div className="grid grid-cols-6 gap-1.5">
                  {visibleRecents.map((entry) => renderIconChoice(entry))}
                </div>
              </div>
            )}
            {filteredIconGroups.length === 0 ? (
              <div className="py-4 text-center text-xs text-foreground-secondary">
                {noMatchLabel ?? t.categories.noIconsMatch}
              </div>
            ) : (
              filteredIconGroups.map((group) => (
                <div key={group.id} className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary px-0.5">
                    {language === "en" ? group.label.en : group.label.id}
                  </span>
                  <div className="grid grid-cols-6 gap-1.5">
                    {group.icons.map((entry) => renderIconChoice(entry))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
