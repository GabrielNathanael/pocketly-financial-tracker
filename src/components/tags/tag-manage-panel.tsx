"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Hash, Merge, Pencil, Trash2, WandSparkles } from "lucide-react";
import { useLanguage } from "@/lib/i18n/language-context";
import type { TagStat } from "@/actions/tag-analytics";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { TagInput } from "@/components/tags/tag-input";
import {
  backfillTagDescriptions,
  mergeTags,
  removeTagEverywhere,
  renameTag,
} from "@/actions/tag-manager";

interface Props {
  stats: TagStat[];
  allTags: string[];
}

type ActionKind = "rename" | "merge" | "remove" | null;

const inputClass =
  "w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/30";

export function TagManagePanel({ stats, allTags }: Props) {
  const router = useRouter();
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const [action, setAction] = useState<ActionKind>(null);
  const [selected, setSelected] = useState<string>("");
  const [newName, setNewName] = useState("");
  const [sources, setSources] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  const filtered = useMemo(
    () => stats.filter((stat) => stat.tag.includes(search.trim().toLowerCase())),
    [search, stats],
  );

  const open = (kind: ActionKind, tag: string) => {
    setAction(kind);
    setSelected(tag);
    setNewName(tag);
    setSources(kind === "merge" ? [tag] : []);
    setTarget(tag);
  };

  const finish = (result: { error?: string; updated?: number }) => {
    setIsBusy(false);
    if (result.error) {
      toast.error(t.tags.manageError, { description: result.error });
      return;
    }
    toast.success(
      t.tags.manageSuccess.replace("{count}", String(result.updated ?? 0)),
    );
    setAction(null);
    router.refresh();
  };

  const handleConfirm = async () => {
    setIsBusy(true);
    if (action === "rename") {
      finish(await renameTag(selected, newName));
    } else if (action === "merge") {
      finish(await mergeTags(sources, target));
    } else if (action === "remove") {
      finish(await removeTagEverywhere(selected));
    }
  };

  const handleBackfill = async () => {
    setIsBusy(true);
    const result = await backfillTagDescriptions();
    setIsBusy(false);
    if ("error" in result && result.error) {
      toast.error(result.error);
      return;
    }
    toast.success(
      t.tags.manageBackfillDone.replace(
        "{count}",
        String("updated" in result ? result.updated : 0),
      ),
    );
    router.refresh();
  };

  const modalTitle =
    action === "rename"
      ? t.tags.manageRenameTitle
      : action === "merge"
        ? t.tags.manageMergeTitle
        : t.tags.manageRemoveTitle;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-base font-bold text-foreground">{t.tags.manageTitle}</h2>
        <p className="mt-1 text-xs text-foreground-muted">{t.tags.manageSubtitle}</p>
      </div>

      <div className="rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-foreground">{t.tags.manageBackfill}</p>
            <p className="mt-1 text-xs text-foreground-muted">{t.tags.manageBackfillHint}</p>
          </div>
          <Button variant="outline" size="sm" onClick={handleBackfill} isLoading={isBusy}>
            <WandSparkles className="mr-1.5 h-4 w-4" />
            {t.tags.manageBackfill}
          </Button>
        </div>
      </div>

      <Input
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t.tags.manageSearch}
      />

      {filtered.length === 0 && (
        <Card className="p-6 text-center text-sm text-foreground-muted">
          {t.tags.manageNoTags}
        </Card>
      )}

      <div className="flex flex-col gap-2">
        {filtered.map((stat) => (
          <Card key={stat.tag} className="flex items-center justify-between gap-3 p-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-sm font-bold text-foreground">
                <Hash className="h-3.5 w-3.5 text-primary" />
                #{stat.tag}
              </div>
              <p className="mt-0.5 text-[11px] text-foreground-muted">
                {t.tags.manageTransactions.replace("{count}", String(stat.count))}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              <button
                type="button"
                aria-label={t.tags.manageRename}
                onClick={() => open("rename", stat.tag)}
                className="rounded-lg p-2 text-foreground-muted hover:bg-secondary hover:text-foreground"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={t.tags.manageMerge}
                onClick={() => open("merge", stat.tag)}
                className="rounded-lg p-2 text-foreground-muted hover:bg-secondary hover:text-foreground"
              >
                <Merge className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={t.tags.manageRemove}
                onClick={() => open("remove", stat.tag)}
                className="rounded-lg p-2 text-foreground-muted hover:bg-danger/10 hover:text-danger"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </Card>
        ))}
      </div>

      <Modal
        isOpen={action !== null}
        onClose={() => setAction(null)}
        title={modalTitle}
        maxWidth="md"
      >
        <div className="flex flex-col gap-4 p-5">
          {action === "rename" && (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">
                {t.tags.manageNewName}
              </span>
              <input
                className={inputClass}
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
              />
            </label>
          )}
          {action === "merge" && (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-foreground-secondary">
                  {t.tags.manageSourceTags}
                </span>
                <TagInput
                  value={sources}
                  onChange={setSources}
                  suggestions={allTags.filter((tag) => tag !== target)}
                  suggestionsLabel={t.tags.manageSearch}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-foreground-secondary">
                  {t.tags.manageTargetTag}
                </span>
                <SearchableSelect
                  value={target}
                  options={allTags.map((tag) => ({ value: tag, label: `#${tag}` }))}
                  onValueChange={setTarget}
                  placeholder={t.tags.manageTargetTag}
                  searchPlaceholder={t.tags.manageSearch}
                  emptyText={t.tags.manageNoTags}
                />
              </label>
            </>
          )}
          {action === "remove" && (
            <p className="text-sm text-foreground-muted">#{selected}</p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setAction(null)}>
              {t.tags.manageCancel}
            </Button>
            <Button size="sm" onClick={handleConfirm} isLoading={isBusy}>
              {t.tags.manageConfirm}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
