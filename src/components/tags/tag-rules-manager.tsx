"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Hash, Pencil, Plus, Trash2, WandSparkles } from "lucide-react";
import type { Account, Category, TagRule } from "@/types/database";
import { useLanguage } from "@/lib/i18n/language-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils/cn";
import { TagInput } from "@/components/tags/tag-input";
import { Mascot } from "@/components/ui/mascot";
import {
  createTagRule,
  deleteTagRule,
  getTagRuleMatchingTransactionIds,
  previewTagRuleMatches,
  setTagRuleActive,
  updateTagRule,
  type TagRuleField,
  type TagRuleInput,
} from "@/actions/tag-rules";
import { bulkAddTags } from "@/actions/bulk-tags";

interface Props {
  initialRuleKeyword?: string;
  initialRuleTag?: string;
  initialRules: TagRule[];
  allTags: string[];
  categories: Pick<Category, "id" | "name" | "type">[];
  accounts: Pick<Account, "id" | "name">[];
  /** TagsView clears its branch cache after successful mutations so a
   *  cached rules snapshot can never resurrect pre-edit state. */
  onDataChanged?: () => void;
}

interface FormState extends TagRuleInput {
  id?: string;
  applyToOld: boolean;
}

const emptyForm = (): FormState => ({
  field: "description",
  operator: "contains",
  value: "",
  tags: [],
  isActive: true,
  priority: 0,
  applyToOld: false,
});

const inputClass =
  "glass-soft w-full rounded-xl px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/30";

export function TagRulesManager({ initialRuleKeyword, initialRuleTag, initialRules, allTags, categories, accounts, onDataChanged }: Props) {
  const { t } = useLanguage();
  const router = useRouter();
  const pathname = usePathname();
  const [rules, setRules] = useState(initialRules);
  // Mount-only deep-link prefill: the form is a modal that normally starts
  // closed (null), so the first-render initializer opens a creating form
  // (no id, emptyForm defaults) prefilled with the keyword/tag. Edit mode
  // is untouched — it sets the form explicitly from the existing rule.
  const [form, setForm] = useState<FormState | null>(() => {
    if (!initialRuleKeyword && !initialRuleTag) return null;
    return {
      ...emptyForm(),
      value: initialRuleKeyword ?? "",
      tags: initialRuleTag ? [initialRuleTag] : [],
    };
  });
  // Strip keyword/tag from the URL once after mount (guarded so re-renders
  // and the post-strip prop change cannot loop) so a refresh does not
  // refill the form. Keeps tab=rules.
  const initialStripDoneRef = useRef(false);
  useEffect(() => {
    if (initialStripDoneRef.current) return;
    if (!initialRuleKeyword && !initialRuleTag) return;
    initialStripDoneRef.current = true;
    router.replace(`${pathname}?tab=rules`, { scroll: false });
  }, [initialRuleKeyword, initialRuleTag, pathname, router]);
  const [preview, setPreview] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const fieldLabel = (field: TagRuleField) => {
    switch (field) {
      case "description":
        return t.tags.rulesFieldDescription;
      case "category":
        return t.tags.rulesFieldCategory;
      case "account":
        return t.tags.rulesFieldAccount;
      default:
        return t.tags.rulesFieldType;
    }
  };

  const patch = (updates: Partial<FormState>) => {
    setForm((current) => (current ? { ...current, ...updates } : current));
  };

  const handleSave = async () => {
    if (!form) return;
    if (form.tags.length === 0) {
      toast.error(t.tags.rulesEmptyTags);
      return;
    }
    setIsSaving(true);
    const payload: TagRuleInput = {
      field: form.field,
      operator: form.operator,
      value: form.value,
      tags: form.tags,
      isActive: form.isActive,
      priority: form.priority,
    };
    const result = form.id
      ? await updateTagRule(form.id, payload)
      : await createTagRule(payload);

    if ("error" in result && result.error) {
      setIsSaving(false);
      toast.error(t.tags.rulesError, { description: result.error });
      return;
    }

    // Patch the list from the action's returned row instead of a full
    // route refresh (which re-ran the whole page data fetch).
    if ("data" in result && result.data) {
      const saved = result.data;
      setRules((current) => {
        const exists = current.some((item) => item.id === saved.id);
        const next = exists
          ? current.map((item) => (item.id === saved.id ? saved : item))
          : [...current, saved];
        return next.sort(
          (a, b) => a.priority - b.priority || a.created_at.localeCompare(b.created_at),
        );
      });
    }

    // Kalau user minta, aturan yang baru disimpan langsung ditandai
    // juga ke transaksi lama yang cocok (dari hasil preview).
    let applied = 0;
    let failedChunks = 0;
    if (form.applyToOld && preview && preview > 0) {
      const match = await getTagRuleMatchingTransactionIds(payload);
      if (!("error" in match) && match.ids) {
        for (let i = 0; i < match.ids.length; i += 200) {
          const bulk = await bulkAddTags(match.ids.slice(i, i + 200), form.tags);
          if ("success" in bulk && bulk.success) applied += bulk.updated ?? 0;
          else failedChunks += 1;
        }
      }
    }

    setIsSaving(false);
    const successMessage =
      applied > 0
        ? t.tags.rulesApplied.replace("{count}", String(applied))
        : form.id
          ? t.tags.rulesUpdated
          : t.tags.rulesCreated;
    if (failedChunks > 0) {
      toast.warning(t.tags.rulesApplyPartialFailed, {
        description: successMessage,
      });
    } else {
      toast.success(successMessage);
    }
    onDataChanged?.();
    setForm(null);
    setPreview(null);
  };

  const handleDelete = async (rule: TagRule) => {
    const result = await deleteTagRule(rule.id);
    if ("error" in result && result.error) {
      toast.error(result.error);
      return;
    }
    setRules((current) => current.filter((item) => item.id !== rule.id));
    toast.success(t.tags.rulesDeleted);
    onDataChanged?.();
  };

  const handleToggle = async (rule: TagRule) => {
    const result = await setTagRuleActive(rule.id, !rule.is_active);
    if ("error" in result && result.error) {
      toast.error(result.error);
      return;
    }
    setRules((current) =>
      current.map((item) =>
        item.id === rule.id ? { ...item, is_active: !rule.is_active } : item,
      ),
    );
    onDataChanged?.();
  };

  const handlePreview = async () => {
    if (!form) return;
    const result = await previewTagRuleMatches(form);
    if ("error" in result && result.error) {
      toast.error(result.error);
      return;
    }
    if ("count" in result) setPreview(result.count ?? null);
  };

  const handleApplyOld = async (rule: TagRule) => {
    const payload: TagRuleInput = {
      field: rule.field,
      operator: rule.operator,
      value: rule.value,
      tags: rule.tags,
      isActive: rule.is_active,
      priority: rule.priority,
    };
    const match = await getTagRuleMatchingTransactionIds(payload);
    if ("error" in match && match.error) {
      toast.error(match.error);
      return;
    }
    const ids = ("ids" in match && match.ids) || [];
    let updated = 0;
    for (let i = 0; i < ids.length; i += 200) {
      const result = await bulkAddTags(ids.slice(i, i + 200), rule.tags);
      if ("success" in result && result.success) {
        updated += result.updated ?? 0;
      }
    }
    toast.success(t.tags.rulesApplied.replace("{count}", String(updated)));
    onDataChanged?.();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-foreground">{t.tags.rulesTitle}</h2>
          <p className="mt-1 text-xs text-foreground-secondary">{t.tags.rulesSubtitle}</p>
        </div>
        <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={() => setForm(emptyForm())}>
          <Plus className="mr-1.5 h-4 w-4" />
          {t.tags.rulesNew}
        </Button>
      </div>

      {rules.length === 0 && (
        <Card className="flex flex-col items-center gap-2 p-6 text-center text-sm text-foreground-secondary">
          <Mascot mood="happy" interactive={false} showTip={false} className="w-14 h-14" />
          {t.tags.rulesNoRules}
        </Card>
      )}

      {rules.map((rule) => (
        <Card key={rule.id} className="flex flex-col gap-3 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-sm font-bold text-foreground">
                  {fieldLabel(rule.field)}
                </span>
                <span className="text-xs text-foreground-secondary">
                  {rule.field === "description"
                    ? rule.operator === "contains"
                      ? t.tags.rulesOperatorContains
                      : t.tags.rulesOperatorEquals
                    : t.tags.rulesOperatorEquals}
                </span>
                <span className="truncate text-sm font-semibold text-primary">
                  {rule.field === "category"
                    ? categories.find((c) => c.id === rule.value)?.name ?? rule.value
                    : rule.field === "account"
                      ? accounts.find((a) => a.id === rule.value)?.name ?? rule.value
                      : rule.value}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {rule.tags.map((tag) => (
                  <span
                    key={tag}
                    className="glass-soft inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold text-foreground"
                  >
                    <Hash className="h-3 w-3" /> {tag}
                  </span>
                ))}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              <button
                type="button"
                aria-label={t.tags.rulesActive}
                onClick={() => handleToggle(rule)}
                className={`rounded-lg border px-2 py-1 text-[11px] font-bold ${
                  rule.is_active
                    ? "border-success/20 bg-success-muted text-success"
                    : "border-transparent glass-soft text-foreground-secondary"
                }`}
              >
                {rule.is_active ? t.tags.rulesActive : t.tags.rulesCancel}
              </button>
              <button
                type="button"
                aria-label={t.tags.rulesEdit}
                onClick={() => {
                  setForm({ ...rule, isActive: rule.is_active, applyToOld: false });
                  setPreview(null);
                }}
                className="rounded-lg p-2 text-foreground-secondary hover:glass-soft hover:text-foreground"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={t.tags.rulesDelete}
                onClick={() => handleDelete(rule)}
                className="rounded-lg p-2 text-foreground-secondary hover:bg-destructive-muted hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleApplyOld(rule)}
            >
              <WandSparkles className="mr-1.5 h-4 w-4" />
              {t.tags.rulesApplyNow}
            </Button>
          </div>
        </Card>
      ))}

      <Modal
        isOpen={form !== null}
        onClose={() => setForm(null)}
        title={form?.id ? t.tags.rulesEdit : t.tags.rulesNew}
        maxWidth="lg"
      >
        {form && (
          <div className="flex flex-col gap-4 p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-foreground-secondary">
                {t.tags.rulesField}
              </span>
              <Select
                value={form.field}
                onValueChange={(value) => {
                  const field = value as TagRuleField;
                  patch({
                    field,
                    operator: field === "description" ? "contains" : "equals",
                    value: "",
                  });
                }}
              >
                <SelectTrigger aria-label={t.tags.rulesField}>
                  <SelectValue placeholder={t.tags.rulesField} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="description">
                    {t.tags.rulesFieldDescription}
                  </SelectItem>
                  <SelectItem value="category">
                    {t.tags.rulesFieldCategory}
                  </SelectItem>
                  <SelectItem value="account">
                    {t.tags.rulesFieldAccount}
                  </SelectItem>
                  <SelectItem value="type">{t.tags.rulesFieldType}</SelectItem>
                </SelectContent>
              </Select>
            </label>

            {form.field === "description" && (
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-foreground-secondary">
                  {t.tags.rulesOperator}
                </span>
                <Select
                  value={form.operator}
                  onValueChange={(value) =>
                    patch({ operator: value as "contains" | "equals" })
                  }
                >
                  <SelectTrigger aria-label={t.tags.rulesOperator}>
                    <SelectValue placeholder={t.tags.rulesOperator} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="contains">
                      {t.tags.rulesOperatorContains}
                    </SelectItem>
                    <SelectItem value="equals">
                      {t.tags.rulesOperatorEquals}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </label>
            )}

            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-xs font-bold text-foreground-secondary">
                {t.tags.rulesValue}
              </span>
              {form.field === "category" ? (
                <SearchableSelect
                  value={form.value || "all"}
                  options={[
                    { value: "all", label: "—" },
                    ...categories.map((category) => ({
                      value: category.id,
                      label: category.name,
                    })),
                  ]}
                  onValueChange={(value) => patch({ value: value === "all" ? "" : value })}
                  placeholder={t.tags.rulesValue}
                  searchPlaceholder={t.transactions.searchCategoryPlaceholder}
                  emptyText={t.transactions.noCategoryFound}
                />
              ) : form.field === "account" ? (
                <SearchableSelect
                  value={form.value || "all"}
                  options={[
                    { value: "all", label: "—" },
                    ...accounts.map((account) => ({
                      value: account.id,
                      label: account.name,
                    })),
                  ]}
                  onValueChange={(value) => patch({ value: value === "all" ? "" : value })}
                  placeholder={t.tags.rulesValue}
                  searchPlaceholder={t.common.search}
                  emptyText={t.tags.rulesNoRules}
                />
              ) : form.field === "type" ? (
                <Select
                  value={form.value || "all"}
                  onValueChange={(value) => patch({ value: value === "all" ? "" : value })}
                >
                  <SelectTrigger aria-label={t.tags.rulesValue}>
                    <SelectValue placeholder={t.tags.rulesValue} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">—</SelectItem>
                    <SelectItem value="expense">
                      {t.transactions.expenseCategoryFilter}
                    </SelectItem>
                    <SelectItem value="income">
                      {t.transactions.incomeCategoryFilter}
                    </SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <input
                  className={inputClass}
                  value={form.value}
                  placeholder={t.tags.rulesValuePlaceholder}
                  onChange={(event) => patch({ value: event.target.value })}
                />
              )}
            </label>

            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-xs font-bold text-foreground-secondary">
                {t.tags.rulesTags}
              </span>
              <TagInput
                value={form.tags}
                onChange={(tagList) => patch({ tags: tagList })}
                suggestions={allTags}
                placeholder={t.tags.rulesTagsPlaceholder}
                suggestionsLabel={t.tags.manageSearch}
              />
            </label>
            </div>

            <div className="glass-soft flex flex-wrap items-center justify-between gap-3 rounded-xl p-3">
              <button
                type="button"
                role="switch"
                aria-checked={form.isActive}
                onClick={() => patch({ isActive: !form.isActive })}
                className="flex items-center gap-2 text-xs font-bold text-foreground-secondary"
              >
                <span
                  className={cn(
                    "relative h-5 w-9 shrink-0 rounded-full border transition-colors",
                    form.isActive
                      ? "gloss-strong border border-primary/20"
                      : "glass-soft",
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all",
                      form.isActive
                        ? "left-[18px] bg-surface-inverse"
                        : "left-0.5 bg-foreground-muted",
                    )}
                  />
                </span>
                {t.tags.rulesActive}
              </button>

              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={handlePreview}>
                    {t.tags.rulesPreview}
                  </Button>
                  {preview !== null && (
                    <span className="text-xs font-semibold text-primary">
                      {t.tags.rulesPreviewResult.replace("{count}", String(preview))}
                    </span>
                  )}
                </div>
                {preview !== null && preview > 0 && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.applyToOld}
                    onClick={() => patch({ applyToOld: !form.applyToOld })}
                    className="flex w-fit items-center gap-2 text-xs font-bold text-foreground-secondary"
                  >
                    <span
                      className={cn(
                        "relative h-5 w-9 shrink-0 rounded-full border transition-colors",
                        form.applyToOld
                          ? "gloss-strong border border-primary/20"
                          : "glass-soft",
                      )}
                    >
                      <span
                        className={cn(
                          "absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all",
                          form.applyToOld
                            ? "left-[18px] bg-surface-inverse"
                            : "left-0.5 bg-foreground-muted",
                        )}
                      />
                    </span>
                    {t.tags.rulesApplyToOld}
                  </button>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" size="sm" onClick={() => setForm(null)}>
                {t.tags.rulesCancel}
              </Button>
              <Button size="sm" onClick={handleSave} isLoading={isSaving}>
                {t.tags.rulesSave}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
