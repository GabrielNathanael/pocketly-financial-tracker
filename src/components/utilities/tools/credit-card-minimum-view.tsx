"use client";

import { useEffect, useMemo, useState } from "react";
import { addMonths, format } from "date-fns";
import { id as idLocale, enUS } from "date-fns/locale";
import { Input } from "@/components/ui/input";
import {
  CurrencySelect,
  FieldLabel,
  MetricTile,
  ToolSection,
  ToolSelect,
  ToolShell,
  useUtilityMoney,
} from "@/components/utilities/tool-ui";
import { Button } from "@/components/ui/button";
import { Mascot } from "@/components/ui/mascot";
import { getAccounts } from "@/actions/accounts";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import { clamp, parseNumberInput } from "@/lib/utilities/tool-math";
import { roundMoney } from "@/lib/utils/currency";
import { zonedTodayLocalNoon } from "@/lib/utils/date";
import { usePersistentState } from "../use-persistent-state";

const MAX_MONTHS = 600;
const SCHEDULE_PREVIEW_MONTHS = 12;
const DEFAULT_CARD_TERMS = { apr: "24", minPct: "3", floor: "50000" };

interface ScheduleRow {
  month: number;
  payment: number;
  interest: number;
  remaining: number;
}

interface ScenarioResult {
  months: number | null;
  totalInterest: number | null;
  schedule: ScheduleRow[];
}

type BalanceProvenance = "manual" | "live" | "manualEdited";

export function CreditCardMinimumView() {
  const { t, language } = useLanguage();
  const formatMoney = useUtilityMoney();
  const timeZone = useTimeZone();
  const dateFnsLocale = language === "id" ? idLocale : enUS;
  const [currency, setCurrency] = useState("IDR");
  const [balance, setBalance] = useState("5000000");
  const [terms, setTerms, resetTerms] = usePersistentState(
    "credit-card-terms",
    DEFAULT_CARD_TERMS,
  );
  const { apr, minPct: percentOfBalance, floor: floorAmount } = terms;
  const [fixedPayment, setFixedPayment] = useState("500000");
  const [accounts, setAccounts] = useState<
    Awaited<ReturnType<typeof getAccounts>>
  >([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [provenance, setProvenance] =
    useState<BalanceProvenance>("manual");
  const [showAllMinimumSchedule, setShowAllMinimumSchedule] = useState(false);
  const [showAllFixedSchedule, setShowAllFixedSchedule] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getAccounts()
      .then((list) => {
        if (cancelled) return;
        setAccounts(
          list.filter(
            (account) => account.type === "credit_card" && account.is_active,
          ),
        );
      })
      .catch(() => {
        if (!cancelled) setAccounts([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedAccount =
    accounts.find((account) => account.id === selectedAccountId) ?? null;

  const syncFromAccount = (accountId: string) => {
    const account = accounts.find((item) => item.id === accountId);
    if (!account) return;
    setCurrency(account.currency || "IDR");
    setBalance(String(Math.abs(Number(account.current_balance) || 0)));
    setProvenance("live");
  };

  const handleAccountChange = (accountId: string) => {
    setSelectedAccountId(accountId);
    if (!accountId) {
      setProvenance("manual");
      return;
    }
    syncFromAccount(accountId);
  };

  const handleBalanceChange = (value: string) => {
    setBalance(value);
    if (provenance === "live") setProvenance("manualEdited");
  };

  const handleResyncBalance = () => {
    if (selectedAccountId) syncFromAccount(selectedAccountId);
  };

  const result = useMemo(() => {
    const startBalance = roundMoney(
      Math.max(0, parseNumberInput(balance)),
      currency,
    );
    const aprPercent = clamp(parseNumberInput(apr), 0, 1000);
    const monthlyRate = aprPercent / 100 / 12;
    const minPercent = clamp(parseNumberInput(percentOfBalance), 0, 100);
    const floor = roundMoney(
      Math.max(0, parseNumberInput(floorAmount)),
      currency,
    );
    const fixed = roundMoney(
      Math.max(0, parseNumberInput(fixedPayment)),
      currency,
    );

    const simulateMinimum = (): ScenarioResult => {
      if (startBalance <= 0)
        return { months: 0, totalInterest: 0, schedule: [] };
      let current = startBalance;
      let totalInterest = 0;
      const schedule: ScheduleRow[] = [];
      for (let month = 1; month <= MAX_MONTHS; month += 1) {
        const interest = roundMoney(current * monthlyRate, currency);
        const owed = roundMoney(current + interest, currency);
        const minimumRaw = Math.max(floor, (current * minPercent) / 100);
        const payment = roundMoney(Math.min(owed, minimumRaw), currency);
        totalInterest = roundMoney(totalInterest + interest, currency);
        current = roundMoney(owed - payment, currency);
        schedule.push({ month, payment, interest, remaining: current });
        if (current <= 0) {
          return { months: month, totalInterest, schedule };
        }
      }
      return { months: null, totalInterest: null, schedule };
    };

    const simulateFixed = (): ScenarioResult => {
      if (startBalance <= 0)
        return { months: 0, totalInterest: 0, schedule: [] };
      let current = startBalance;
      let totalInterest = 0;
      const schedule: ScheduleRow[] = [];
      for (let month = 1; month <= MAX_MONTHS; month += 1) {
        const interest = roundMoney(current * monthlyRate, currency);
        const owed = roundMoney(current + interest, currency);
        const payment = roundMoney(Math.min(owed, fixed), currency);
        totalInterest = roundMoney(totalInterest + interest, currency);
        current = roundMoney(owed - payment, currency);
        schedule.push({ month, payment, interest, remaining: current });
        if (current <= 0) {
          return { months: month, totalInterest, schedule };
        }
      }
      return { months: null, totalInterest: null, schedule };
    };

    const firstInterest = roundMoney(startBalance * monthlyRate, currency);
    const fixedNeverCoversInterest =
      startBalance > 0 && fixed <= firstInterest;

    const minimumScenario = simulateMinimum();
    const fixedScenario = fixedNeverCoversInterest
      ? { months: null, totalInterest: null, schedule: [] }
      : simulateFixed();

    const neverPayoff =
      startBalance > 0 &&
      (fixedNeverCoversInterest || fixedScenario.months === null);

    const interestDifference =
      minimumScenario.totalInterest !== null &&
      fixedScenario.totalInterest !== null
        ? roundMoney(
            minimumScenario.totalInterest - fixedScenario.totalInterest,
            currency,
          )
        : null;

    return {
      startBalance,
      minimumScenario,
      fixedScenario,
      neverPayoff,
      interestDifference,
    };
  }, [balance, apr, percentOfBalance, floorAmount, fixedPayment, currency]);

  const fmt = (value: number) => formatMoney(value, currency);
  const monthsValue = (months: number | null) =>
    months !== null ? String(months) : "—";
  const interestValue = (interest: number | null) =>
    interest !== null ? fmt(interest) : "—";
  const totalPaidValue = (totalInterest: number | null) =>
    totalInterest !== null
      ? fmt(roundMoney(result.startBalance + totalInterest, currency))
      : "—";

  const isZeroBalance = result.startBalance <= 0;
  const primaryMonths =
    result.fixedScenario.months ?? result.minimumScenario.months;
  const heroDate =
    primaryMonths !== null
      ? format(
          addMonths(zonedTodayLocalNoon(timeZone), primaryMonths),
          "dd MMM yyyy",
          { locale: dateFnsLocale },
        )
      : "—";

  const monthsSaved =
    result.minimumScenario.months !== null &&
    result.fixedScenario.months !== null
      ? result.minimumScenario.months - result.fixedScenario.months
      : null;
  const savingsSublabel =
    monthsSaved !== null &&
    monthsSaved > 0 &&
    result.interestDifference !== null
      ? t.utilities.creditCardMinimumSavingsVsMinimum
          .replace("{months}", String(monthsSaved))
          .replace("{amount}", fmt(result.interestDifference))
      : undefined;

  const renderSchedule = (
    title: string,
    schedule: ScheduleRow[],
    showAll: boolean,
    onShowAll: () => void,
  ) => {
    if (schedule.length === 0) return null;
    const visible = showAll
      ? schedule
      : schedule.slice(0, SCHEDULE_PREVIEW_MONTHS);
    return (
      <details className="glass-soft rounded-xl p-3 min-w-0">
        <summary className="cursor-pointer text-xs font-bold text-foreground break-words">
          {title}
        </summary>
        <div className="mt-2 flex flex-col min-w-0">
          {visible.map((row) => (
            <div
              key={row.month}
              className="grid grid-cols-2 gap-x-3 gap-y-1 border-b border-border/60 py-1.5 text-[11px] text-foreground-secondary last:border-b-0"
            >
              <span className="col-span-2 min-w-0 break-words font-semibold text-foreground">
                {t.utilities.creditCardMinimumScheduleMonth} {row.month}
              </span>
              <span className="min-w-0 break-words font-mono tnum">
                {t.utilities.creditCardMinimumSchedulePayment}: {fmt(row.payment)}
              </span>
              <span className="min-w-0 break-words font-mono tnum">
                {t.utilities.creditCardMinimumScheduleInterest}: {fmt(row.interest)}
              </span>
              <span className="col-span-2 min-w-0 break-words font-mono tnum">
                {t.utilities.creditCardMinimumScheduleRemaining}:{" "}
                {fmt(row.remaining)}
              </span>
            </div>
          ))}
          {schedule.length > SCHEDULE_PREVIEW_MONTHS && !showAll ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onShowAll}
              className="mt-1 self-start"
            >
              {t.utilities.showMore}
            </Button>
          ) : null}
        </div>
      </details>
    );
  };

  return (
    <ToolShell
      title={t.utilities.creditCardMinimumTitle}
      description={t.utilities.creditCardMinimumDesc}
    >
      <ToolSection>
        <div className="flex flex-col gap-3 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.creditCardMinimumAccountSection}
          </h3>
          <div className="grid sm:grid-cols-2 gap-3 min-w-0">
          {accounts.length > 0 ? (
            <ToolSelect
              className="min-w-0 [&_button>div]:whitespace-normal [&_button>div]:overflow-visible [&_button>div>span]:whitespace-normal [&_button>div>span]:overflow-visible [&_button>div>span]:break-words [&_button>span]:whitespace-normal [&_button>span]:overflow-visible [&_button>span]:break-words"
              label={t.utilities.creditCardMinimumAccountLabel}
              info={t.utilities.toolInfoCreditCardAccount}
              value={selectedAccountId}
              onChange={handleAccountChange}
              options={[
                {
                  value: "",
                  label: t.utilities.creditCardMinimumManualAccount,
                },
                ...accounts.map((account) => ({
                  value: account.id,
                  label: account.name,
                })),
              ]}
            />
          ) : null}
          <CurrencySelect
            label={t.utilities.toolCurrencyLabel}
            info={t.utilities.toolInfoCreditCardCurrency}
            value={currency}
            onChange={setCurrency}
          />
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoCreditCardBalance}>
              {t.utilities.creditCardMinimumBalance}
            </FieldLabel>
            <Input
              type="number"
              currency={currency}
              step="any"
              placeholder="0"
              value={balance}
              onChange={(e) => handleBalanceChange(e.target.value)}
              aria-label={t.utilities.creditCardMinimumBalance}
              className="font-mono tnum"
            />
            {selectedAccount && provenance === "live" ? (
              <p className="text-[11px] text-foreground-secondary min-w-0 break-words [overflow-wrap:anywhere]">
                {t.utilities.creditCardMinimumBalanceFromAccount.replace(
                  "{name}",
                  selectedAccount.name,
                )}
              </p>
            ) : null}
            {selectedAccount && provenance === "manualEdited" ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                <span className="text-[11px] text-foreground-secondary min-w-0 break-words [overflow-wrap:anywhere]">
                  {t.utilities.creditCardMinimumBalanceManualEdited.replace(
                    "{name}",
                    selectedAccount.name,
                  )}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleResyncBalance}
                  className="h-auto px-1 py-0.5 underline underline-offset-2"
                >
                  {t.utilities.creditCardMinimumUseAccountBalance}
                </Button>
              </div>
            ) : null}
          </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.creditCardMinimumTermsSection}
          </h3>
          <div className="grid sm:grid-cols-2 gap-3 min-w-0">
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoCreditCardApr}>
              {t.utilities.creditCardMinimumApr}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="0"
              value={apr}
              onChange={(e) =>
                setTerms((prev) => ({ ...prev, apr: e.target.value }))
              }
              aria-label={t.utilities.creditCardMinimumApr}
              className="font-mono tnum"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoCreditCardMinPercent}>
              {t.utilities.creditCardMinimumPercentOfBalance}
            </FieldLabel>
            <Input
              type="number"
              numberMode="decimal"
              step="any"
              placeholder="0"
              value={percentOfBalance}
              onChange={(e) =>
                setTerms((prev) => ({ ...prev, minPct: e.target.value }))
              }
              aria-label={t.utilities.creditCardMinimumPercentOfBalance}
              className="font-mono tnum"
            />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <FieldLabel info={t.utilities.toolInfoCreditCardFloor}>
              {t.utilities.creditCardMinimumFloorAmount}
            </FieldLabel>
            <Input
              type="number"
              currency={currency}
              step="any"
              placeholder="0"
              value={floorAmount}
              onChange={(e) =>
                setTerms((prev) => ({ ...prev, floor: e.target.value }))
              }
              aria-label={t.utilities.creditCardMinimumFloorAmount}
              className="font-mono tnum"
            />
          </div>
          </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <span className="text-[11px] text-foreground-secondary min-w-0 break-words">
            {t.utilities.savedOnThisDevice}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={resetTerms}
            className="h-auto px-1 py-0.5 underline underline-offset-2"
          >
            {t.utilities.resetToDefaults}
          </Button>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 min-w-0">
          <h3 className="text-sm font-bold text-foreground">
            {t.utilities.creditCardMinimumYourScenarioSection}
          </h3>
          <div className="grid sm:grid-cols-2 gap-3 min-w-0">
            <div className="flex flex-col gap-1.5 min-w-0">
              <FieldLabel info={t.utilities.toolInfoCreditCardFixedPayment}>
                {t.utilities.creditCardMinimumFixedPayment}
              </FieldLabel>
              <Input
                type="number"
                currency={currency}
                step="any"
                placeholder="0"
                value={fixedPayment}
                onChange={(e) => setFixedPayment(e.target.value)}
                aria-label={t.utilities.creditCardMinimumFixedPayment}
                className="font-mono tnum"
              />
            </div>
          </div>
        </div>

      <div className="flex flex-col gap-4 border-t border-border pt-4 min-w-0">
        <h3 className="text-sm font-bold text-foreground">
          {t.utilities.toolResultLabel}
        </h3>
        {isZeroBalance ? (
          <div className="flex items-center gap-3 min-w-0">
            <Mascot mood="trophy" interactive={false} showTip={false} className="w-10 h-10 sm:w-12 sm:h-12 object-contain shrink-0" />
            <MetricTile
              className="flex-1 min-w-0"
              label={t.utilities.creditCardMinimumDebtFreeDate}
              value={t.utilities.creditCardMinimumAlreadyPaidOff}
              info={t.utilities.toolInfoCreditCardDebtFreeDate}
              size="hero"
            />
          </div>
        ) : (
          <>
            {result.neverPayoff ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs font-semibold text-destructive break-words min-w-0">
                {t.utilities.creditCardMinimumNeverPayoffBanner}
              </div>
            ) : null}
            <MetricTile
              label={t.utilities.creditCardMinimumDebtFreeDate}
              value={heroDate}
              sublabel={savingsSublabel}
              info={t.utilities.toolInfoCreditCardDebtFreeDate}
              size="hero"
              tone={primaryMonths === null ? "danger" : "default"}
            />
            <div className="grid sm:grid-cols-2 gap-3 min-w-0">
              <div className="glass-soft rounded-xl p-3 flex flex-col gap-2 min-w-0">
                <div className="text-xs font-bold text-foreground break-words min-w-0">
                  {t.utilities.creditCardMinimumOnlyTitle}
                </div>
                <div className="grid grid-cols-1 gap-2 min-w-0">
                  <MetricTile
                    label={t.utilities.creditCardMinimumMinMonths}
                    value={monthsValue(result.minimumScenario.months)}
                    info={t.utilities.toolInfoCreditCardMinimumOnly}
                  />
                  <MetricTile
                    label={t.utilities.creditCardMinimumMinInterest}
                    value={interestValue(result.minimumScenario.totalInterest)}
                    info={t.utilities.toolInfoCreditCardMinimumOnly}
                  />
                  <MetricTile
                    label={t.utilities.creditCardMinimumTotalPaid}
                    value={totalPaidValue(result.minimumScenario.totalInterest)}
                    info={t.utilities.toolInfoCreditCardMinimumOnly}
                  />
                </div>
              </div>
              <div className="glass-soft rounded-xl p-3 flex flex-col gap-2 min-w-0">
                <div className="text-xs font-bold text-foreground break-words min-w-0">
                  {t.utilities.creditCardMinimumFixedTitle}
                </div>
                <div className="grid grid-cols-1 gap-2 min-w-0">
                  <MetricTile
                    label={t.utilities.creditCardMinimumFixedMonths}
                    value={monthsValue(result.fixedScenario.months)}
                    info={t.utilities.toolInfoCreditCardFixedScenario}
                  />
                  <MetricTile
                    label={t.utilities.creditCardMinimumFixedInterest}
                    value={interestValue(result.fixedScenario.totalInterest)}
                    info={t.utilities.toolInfoCreditCardFixedScenario}
                  />
                  <MetricTile
                    label={t.utilities.creditCardMinimumTotalPaid}
                    value={totalPaidValue(result.fixedScenario.totalInterest)}
                    info={t.utilities.toolInfoCreditCardFixedScenario}
                  />
                </div>
              </div>
            </div>
            {renderSchedule(
              t.utilities.creditCardMinimumScheduleMinimum,
              result.minimumScenario.schedule,
              showAllMinimumSchedule,
              () => setShowAllMinimumSchedule(true),
            )}
            {renderSchedule(
              t.utilities.creditCardMinimumScheduleFixed,
              result.fixedScenario.schedule,
              showAllFixedSchedule,
              () => setShowAllFixedSchedule(true),
            )}
          </>
        )}
        <p className="text-[11px] text-foreground-secondary">
          {t.utilities.toolDisclaimerEstimate}
        </p>
      </div>
      </ToolSection>
    </ToolShell>
  );
}
