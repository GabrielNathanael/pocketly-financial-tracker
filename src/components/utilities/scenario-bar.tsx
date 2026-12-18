"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import { enUS, id as idLocale } from "date-fns/locale";
import { ChevronDown, Copy, FolderOpen, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n/language-context";
import {
  createScenario,
  deleteScenario,
  listScenarios,
  updateScenario,
  type ScenarioSlug,
  type UtilityScenario,
} from "@/actions/utilities-scenarios";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";

/** Stable JSON with recursively sorted keys, for dirty comparison. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

interface ScenarioBarProps {
  slug: ScenarioSlug;
  /** Current form payload (numbers, not raw strings), validated per slug server-side. */
  payload: Record<string, unknown>;
  /** Suggested name for a new scenario, derived from current assumptions. */
  autoName: string;
  /** Called once on mount with the last-opened scenario payload, and on sheet picks. */
  onApply: (payload: Record<string, unknown>) => void;
  /** Optional dirty reporting for sticky save footers. */
  onDirtyChange?: (dirty: boolean) => void;
}

export function ScenarioBar({
  slug,
  payload,
  autoName,
  onApply,
  onDirtyChange,
}: ScenarioBarProps) {
  const { t, language } = useLanguage();
  const dateLocale = language === "id" ? idLocale : enUS;

  const [scenarios, setScenarios] = useState<UtilityScenario[]>([]);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [openedName, setOpenedName] = useState("");
  const [baselineJson, setBaselineJson] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveAsName, setSaveAsName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const onApplyRef = useRef(onApply);
  const appliedRef = useRef(false);
  const [nameTouched, setNameTouched] = useState(false);

  const payloadJson = useMemo(() => stableStringify(payload), [payload]);
  const dirty = baselineJson === null ? true : payloadJson !== baselineJson;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const lastKey = `pocketly-utility-scenario-last:${slug}`;

  const applyScenario = (scenario: UtilityScenario) => {
    onApplyRef.current(scenario.payload);
    setOpenedId(scenario.id);
    setOpenedName(scenario.name);
    setNameTouched(true);
    setBaselineJson(stableStringify(scenario.payload));
    try {
      window.localStorage.setItem(lastKey, scenario.id);
    } catch {
      // Ignore storage errors.
    }
  };

  useEffect(() => {
    if (appliedRef.current) return;
    appliedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const list = await listScenarios(slug);
        if (cancelled) return;
        setScenarios(list);
        let lastId: string | null = null;
        try {
          lastId = window.localStorage.getItem(lastKey);
        } catch {
          // Ignore storage errors.
        }
        const last = lastId ? list.find((s) => s.id === lastId) : undefined;
        if (last) applyScenario(last);
      } catch {
        // List stays empty; saving still works against the server.
      }
    })();
    return () => {
      cancelled = true;
    };
    // Mount-only: slug is stable per tool.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const reloadList = async () => {
    try {
      setScenarios(await listScenarios(slug));
    } catch {
      // Keep the previous list on transient failures.
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const name = (openedId ? openedName : nameTouched ? openedName : autoName).trim() || autoName;
      const saved = openedId
        ? await updateScenario(openedId, { name, payload })
        : await createScenario(slug, name, payload);
      if (!saved) {
        toast.error(t.utilities.scenarioSaveFailed);
        return;
      }
      applyScenario(saved);
      await reloadList();
      toast.success(t.utilities.scenarioSavedToast);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAs = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const name = saveAsName.trim() || autoName;
      const saved = await createScenario(slug, name, payload);
      if (!saved) {
        toast.error(t.utilities.scenarioSaveFailed);
        return;
      }
      applyScenario(saved);
      await reloadList();
      setSaveAsName("");
      setSheetOpen(false);
      toast.success(t.utilities.scenarioSavedToast);
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (scenario: UtilityScenario) => {
    const saved = await createScenario(
      slug,
      `${scenario.name} (${t.utilities.duplicateScenario})`.slice(0, 80),
      scenario.payload,
    );
    if (!saved) {
      toast.error(t.utilities.scenarioSaveFailed);
      return;
    }
    await reloadList();
    toast.success(t.utilities.scenarioSavedToast);
  };

  const handleDelete = async (scenario: UtilityScenario) => {
    const ok = await deleteScenario(scenario.id);
    if (!ok) {
      toast.error(t.utilities.scenarioSaveFailed);
      return;
    }
    if (openedId === scenario.id) {
      setOpenedId(null);
      setOpenedName("");
      setNameTouched(false);
      setBaselineJson(null);
      try {
        window.localStorage.removeItem(lastKey);
      } catch {
        // Ignore storage errors.
      }
    }
    setConfirmDeleteId(null);
    await reloadList();
    toast.success(t.utilities.scenarioDeletedToast);
  };

  const displayName = openedId
    ? openedName
    : nameTouched && openedName
      ? openedName
      : autoName;

  return (
    <>
      <section className="glass-soft rounded-2xl p-3.5 flex flex-col gap-2.5 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <FolderOpen className="h-4 w-4 shrink-0 text-foreground-secondary" />
          <input
            value={displayName}
            onChange={(e) => {
              setNameTouched(true);
              setOpenedName(e.target.value);
            }}
            aria-label={t.utilities.scenarioNameLabel}
            className="flex-1 min-w-0 bg-transparent text-sm font-bold text-foreground outline-none"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setSheetOpen(true)}
            className="shrink-0"
          >
            {t.utilities.scenarios}
            <ChevronDown className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground-secondary min-w-0">
            {dirty ? (
              <>
                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                <span className="truncate">
                  {openedId ? t.utilities.scenarioChanged : t.utilities.scenarioUnsaved}
                </span>
              </>
            ) : (
              <>
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                <span className="truncate">{t.utilities.saved}</span>
              </>
            )}
          </span>
          <Button
            type="button"
            size="sm"
            disabled={!dirty || saving}
            onClick={() => void handleSave()}
            className="shrink-0"
          >
            {t.utilities.saveScenario}
          </Button>
        </div>
      </section>

      <BottomSheet isOpen={sheetOpen} onClose={() => setSheetOpen(false)} title={t.utilities.scenarios}>
        <div className="flex flex-col gap-3 pb-2">
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-foreground-secondary">
              {t.utilities.saveAsNewScenario}
            </label>
            <div className="flex gap-2">
              <input
                value={saveAsName}
                onChange={(e) => setSaveAsName(e.target.value)}
                placeholder={autoName}
                aria-label={t.utilities.scenarioNameLabel}
                className="flex-1 min-w-0 px-3 py-2.5 rounded-xl glass-soft text-sm font-semibold outline-none"
              />
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => void handleSaveAs()}
                className="shrink-0 self-center"
              >
                {t.utilities.saveAsNewScenario}
              </Button>
            </div>
          </div>

          {scenarios.length === 0 ? (
            <p className="py-6 text-center text-xs text-foreground-secondary">
              {t.utilities.noSavedScenario}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {scenarios.map((scenario) => (
                <li
                  key={scenario.id}
                  className={cn(
                    "glass-soft rounded-xl p-3 flex items-center gap-2 min-w-0",
                    scenario.id === openedId && "border border-primary/40",
                  )}
                >
                  <button
                    type="button"
                    className="flex-1 min-w-0 text-left"
                    onClick={() => {
                      applyScenario(scenario);
                      setSheetOpen(false);
                    }}
                  >
                    <span className="block truncate text-sm font-bold text-foreground">
                      {scenario.name}
                    </span>
                    <span className="block text-[11px] text-foreground-secondary">
                      {format(parseISO(scenario.updatedAt), "dd MMM yyyy", {
                        locale: dateLocale,
                      })}
                    </span>
                  </button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={t.utilities.duplicateScenario}
                    title={t.utilities.duplicateScenario}
                    onClick={() => void handleDuplicate(scenario)}
                    className="shrink-0"
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                  {confirmDeleteId === scenario.id ? (
                    <span className="flex items-center gap-1 shrink-0">
                      <span className="text-[11px] font-semibold text-destructive">
                        {t.utilities.deleteScenarioConfirm}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        onClick={() => void handleDelete(scenario)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </span>
                  ) : (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={t.utilities.deleteScenarioConfirm}
                      title={t.utilities.deleteScenarioConfirm}
                      onClick={() => setConfirmDeleteId(scenario.id)}
                      className="shrink-0"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </BottomSheet>
    </>
  );
}
