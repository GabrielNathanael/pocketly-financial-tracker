import test from "node:test";
import assert from "node:assert/strict";
import { POCKY_ACTION_KINDS } from "../src/lib/pocky/ai/types.ts";
import {
  ACTION_FAMILY_SELECTION_MAX,
  POCKY_ACTION_FAMILIES,
  POCKY_ACTION_MANIFEST,
  POCKY_ACTION_MANIFEST_ENTRIES,
  actionFamilyFor,
  actionKindsForFamily,
  actionManifestEntry,
  actionProposalTier,
  isPockyActionFamily,
  selectActionFamilies,
} from "../src/lib/pocky/action-manifest.ts";
import {
  POCKY_PROPOSAL_TOOLS,
  POCKY_PROPOSAL_TOOLS_PER_TURN_MAX,
  findProposalTool,
  proposalToolsForFamilies,
} from "../src/lib/pocky/ai/action-tools.ts";
import { isActionIntent } from "../src/lib/pocky/ai/planner.ts";

// ---------------------------------------------------------------------------
// Manifest completeness
// ---------------------------------------------------------------------------

test("every action kind has exactly one manifest entry", () => {
  assert.equal(POCKY_ACTION_KINDS.length, 52);
  assert.equal(new Set(POCKY_ACTION_KINDS).size, POCKY_ACTION_KINDS.length);
  assert.equal(POCKY_ACTION_MANIFEST_ENTRIES.length, POCKY_ACTION_KINDS.length);
  // Same order as the canonical kind list, one entry each.
  assert.deepEqual(
    POCKY_ACTION_MANIFEST_ENTRIES.map((entry) => entry.kind),
    [...POCKY_ACTION_KINDS],
  );
  for (const kind of POCKY_ACTION_KINDS) {
    assert.equal(POCKY_ACTION_MANIFEST[kind].kind, kind, kind);
    assert.equal(actionManifestEntry(kind)?.kind, kind, kind);
  }
  assert.equal(actionManifestEntry("notAKind"), undefined);
});

const PROPOSAL_TIERS = new Set(["specific", "generic", "builder-only"]);
const RISKS = new Set(["read", "reversible-write", "guarded-write"]);

test("every entry has a valid family, proposal tier and risk", () => {
  const usedFamilies = new Set();
  for (const entry of POCKY_ACTION_MANIFEST_ENTRIES) {
    assert.ok(isPockyActionFamily(entry.family), `${entry.kind}: ${entry.family}`);
    usedFamilies.add(entry.family);
    assert.ok(PROPOSAL_TIERS.has(entry.proposal), entry.kind);
    assert.ok(RISKS.has(entry.risk), entry.kind);
    assert.equal(typeof entry.undoable, "boolean", entry.kind);
    assert.equal(typeof entry.autoConfirmable, "boolean", entry.kind);
    if (entry.proposal === "builder-only") {
      assert.ok((entry.reason ?? "").length > 20, `${entry.kind} needs a reason`);
    }
    // A cache-only action has nothing of the user's to undo.
    if (entry.risk === "read") assert.equal(entry.undoable, false, entry.kind);
    // Nothing may be auto-confirmed without being a create/cache action.
    if (entry.autoConfirmable && entry.risk === "guarded-write") {
      assert.fail(`${entry.kind} is a guarded write but marked auto-confirmable`);
    }
  }
  // Every declared family is used, and no entry invents one.
  assert.deepEqual([...usedFamilies].sort(), [...POCKY_ACTION_FAMILIES].sort());
  for (const family of POCKY_ACTION_FAMILIES) {
    assert.ok(actionKindsForFamily(family).length > 0, family);
  }
});

test("lookup helpers read the same entries", () => {
  assert.equal(actionFamilyFor("stockTrade"), "investment");
  assert.equal(actionFamilyFor("tagRuleToggle"), "tag");
  assert.equal(actionFamilyFor("nope"), null);
  assert.deepEqual(actionKindsForFamily("investment"), [
    "stockTrade",
    "cryptoTrade",
    "etfTrade",
    "stockTradeUpdate",
    "cryptoTradeUpdate",
    "etfTradeUpdate",
    "stockTradeDelete",
    "cryptoTradeDelete",
    "etfTradeDelete",
    "investmentAsset",
    "investmentAssetEvent",
    "investmentAssetEventUpdate",
    "investmentAssetEventDelete",
    "depositRollover",
    "legacyInvestmentIncome",
    "legacyInvestmentIncomeDelete",
  ]);
  assert.equal(actionProposalTier("transaction"), "specific");
  assert.equal(actionProposalTier("budget"), "specific");
  assert.equal(actionProposalTier("tagRuleDelete"), "specific");
  assert.equal(actionProposalTier("investmentCashTransfer"), "generic");
  // Batches 2/3: the shipped proposal tools are specific...
  for (const kind of [
    "accountUpdate",
    "categoryUpdate",
    "goalUpdate",
    "debtUpdate",
    "tagMerge",
    "tagRemove",
    "pinnedTemplate",
    "pinnedTemplateDelete",
    "refreshPrices",
  ]) {
    assert.equal(actionProposalTier(kind), "specific", kind);
  }
  // ...while the two deletes whose undo check needs DB reads stay builder-only.
  for (const kind of ["accountDelete", "categoryDelete"]) {
    assert.equal(actionProposalTier(kind), "builder-only", kind);
    assert.ok((actionManifestEntry(kind)?.reason ?? "").length > 20, kind);
  }
  assert.equal(actionProposalTier("nope"), null);
  assert.ok(isPockyActionFamily("tag"));
  assert.equal(isPockyActionFamily("notAFamily"), false);
});

test("proposal tools and manifest tiers agree", () => {
  for (const tool of POCKY_PROPOSAL_TOOLS) {
    const tier = actionProposalTier(tool.kind);
    // Specific tools match their kind; the one generic dispatcher is the
    // manifest's generic kind.
    assert.equal(
      tier,
      tool.name === "propose_action" ? "generic" : "specific",
      tool.name,
    );
  }
  const specificKinds = POCKY_ACTION_MANIFEST_ENTRIES.filter(
    (entry) => entry.proposal === "specific",
  ).map((entry) => entry.kind);
  const specificTools = POCKY_PROPOSAL_TOOLS.filter(
    (tool) => tool.name !== "propose_action",
  ).map((tool) => tool.kind);
  assert.deepEqual(specificKinds.sort(), specificTools.sort());
  // Exactly one kind is dispatched generically today.
  const genericKinds = POCKY_ACTION_MANIFEST_ENTRIES.filter(
    (entry) => entry.proposal === "generic",
  ).map((entry) => entry.kind);
  assert.deepEqual(genericKinds, ["investmentCashTransfer"]);
  assert.equal(findProposalTool("propose_action")?.kind, "investmentCashTransfer");
});

// ---------------------------------------------------------------------------
// Family selection
// ---------------------------------------------------------------------------

test("the selector never returns more than the two-family cap", () => {
  assert.equal(ACTION_FAMILY_SELECTION_MAX, 2);
  const all = selectActionFamilies({
    message: "transfer saham pakai tag dan budget",
  });
  assert.deepEqual(all, ["investment", "tag"]);
  for (const message of [
    "transfer saham pakai tag dan budget",
    "hapus BCA tag budget",
    "refresh harga crypto utang langganan goal",
  ]) {
    assert.ok(selectActionFamilies({ message }).length <= ACTION_FAMILY_SELECTION_MAX);
  }
});

test("one cue per family selects that family", () => {
  const cases = [
    ["beli saham BBCA 2 lot", ["investment"]],
    ["jual crypto ethereum 100rb", ["investment"]],
    ["beli ETH 1 unit", ["investment"]],
    ["hapus tag kopi", ["tag"]],
    ["merge #kopi ke #coffee", ["tag"]],
    ["buat budget makan 1jt", ["budget"]],
    ["setor goal motor 500rb", ["goal"]],
    ["pause langganan netflix", ["recurring"]],
    ["bayar utang kartu kredit 500rb", ["debt"]],
    ["transfer 100rb ke mandiri", ["transfer"]],
    ["catat pengeluaran 50rb", ["transaction"]],
    ["refresh harga", ["price"]],
    ["update kurs terbaru", ["price"]],
    ["refresh harga saham", ["investment", "price"]],
    ["simpan template kopi", ["template"]],
    ["pin transaksi kopi", ["template", "transaction"]],
  ];
  for (const [message, expected] of cases) {
    assert.deepEqual(selectActionFamilies({ message }), expected, message);
  }
});

test("account and category need a known name (or the word) plus a mutation verb", () => {
  assert.deepEqual(
    selectActionFamilies({ message: "hapus BCA", accountNames: ["BCA Utama"] }),
    ["account"],
  );
  assert.deepEqual(
    selectActionFamilies({ message: "aktifkan akun DBS", accountNames: ["DBS"] }),
    ["account"],
  );
  // A name without a mutation verb is not an account action.
  assert.deepEqual(
    selectActionFamilies({
      message: "transfer 100rb dari BCA ke Mandiri",
      accountNames: ["BCA Utama", "Mandiri"],
    }),
    ["transfer"],
  );
  assert.deepEqual(
    selectActionFamilies({ message: "ubah kategori Makan", categoryNames: ["Makan"] }),
    ["category"],
  );
  assert.deepEqual(selectActionFamilies({ message: "hapus BCA" }), []);
});

test("an uppercase ticker counts as investment only when it is not an account", () => {
  assert.deepEqual(
    selectActionFamilies({ message: "beli BBCA 2 lot", accountNames: ["BCA Utama"] }),
    ["investment"],
  );
  // BCA is an account name, so it is not read as a ticker.
  assert.deepEqual(
    selectActionFamilies({ message: "transfer BCA 100rb", accountNames: ["BCA Utama"] }),
    ["transfer"],
  );
  // A currency code is never a ticker.
  assert.deepEqual(selectActionFamilies({ message: "beli IDR 100rb" }), ["transaction"]);
});

test("common action phrases and lowercase tickers select their family", () => {
  assert.deepEqual(selectActionFamilies({ message: "buat akun baru" }), ["account"]);
  assert.deepEqual(
    selectActionFamilies({ message: "bikin kategori liburan", categoryNames: ["Liburan"] }),
    ["category"],
  );
  assert.deepEqual(selectActionFamilies({ message: "tambah kategori makan" }), ["category"]);
  assert.deepEqual(selectActionFamilies({ message: "isi saldo 100rb" }), ["transfer"]);
  assert.deepEqual(selectActionFamilies({ message: "pindahin 50rb ke mandiri" }), ["transfer"]);
  // A lowercase ticker next to a nominal is an investment, not a transaction.
  assert.deepEqual(selectActionFamilies({ message: "beli aapl 100rb" }), ["investment"]);
  // An ordinary lowercase word with a nominal stays a transaction.
  assert.deepEqual(selectActionFamilies({ message: "beli bakso 18rb" }), ["transaction"]);
});

test("an amount defaults to transaction and the routed domain is the last hint", () => {
  assert.deepEqual(selectActionFamilies({ message: "catat 50rb" }), ["transaction"]);
  assert.deepEqual(selectActionFamilies({ message: "jual 100rb", domain: "wealth" }), [
    "transaction",
  ]);
  // No amount, no cue: the domain decides.
  assert.deepEqual(selectActionFamilies({ message: "lanjut yang tadi", domain: "wealth" }), [
    "investment",
  ]);
  assert.deepEqual(selectActionFamilies({ message: "lanjut yang tadi", domain: "ledger" }), [
    "transaction",
  ]);
  assert.deepEqual(selectActionFamilies({ message: "lanjut yang tadi", domain: "planning" }), []);
  assert.deepEqual(selectActionFamilies({ message: "halo pocky" }), []);
  assert.deepEqual(selectActionFamilies({ message: "" }), []);
});

test("proposal offering follows the family selector, not the verb intent", () => {
  // A bare amount with no action verb: isActionIntent rejects it, yet the
  // transaction family still applies (the old gate withheld every proposal).
  const message = "bakso 18rb";
  assert.equal(isActionIntent(message), false);
  assert.deepEqual(selectActionFamilies({ message }), ["transaction"]);
  assert.ok(proposalToolsForFamilies(selectActionFamilies({ message })).length > 0);

  // The task's phrasing selects the family too (the amount default, no
  // transaction word needed).
  assert.deepEqual(selectActionFamilies({ message: "tadi beli bakso 18rb" }), [
    "transaction",
  ]);

  // No family and no amount: nothing to propose.
  assert.deepEqual(selectActionFamilies({ message: "halo pocky" }), []);
  assert.deepEqual(proposalToolsForFamilies([]), []);
});

// ---------------------------------------------------------------------------
// Gating: only the selected families' proposal tools are offered
// ---------------------------------------------------------------------------

test("family gating offers only the selected families' proposal tools", () => {
  assert.deepEqual(
    proposalToolsForFamilies(["investment"]).map((tool) => tool.name),
    [
      "proposeStockTrade",
      "proposeCryptoTrade",
      "proposeEtfTrade",
      "proposeInvestmentAsset",
      "proposeInvestmentAssetEvent",
      "proposeInvestmentAssetEventUpdate",
      "proposeInvestmentAssetEventDelete",
      "proposeLegacyInvestmentIncome",
      "proposeLegacyInvestmentIncomeDelete",
      "proposeStockTradeUpdate",
      "proposeCryptoTradeUpdate",
      "proposeEtfTradeUpdate",
      "proposeDepositRollover",
      "proposeStockTradeDelete",
      "proposeCryptoTradeDelete",
      "proposeEtfTradeDelete",
    ],
  );
  assert.deepEqual(
    proposalToolsForFamilies(["tag"]).map((tool) => tool.name),
    [
      "proposeTagRuleCreate",
      "proposeTagRuleToggle",
      "proposeTagRuleDelete",
      "proposeTagMerge",
      "proposeTagRemove",
    ],
  );
  assert.equal(proposalToolsForFamilies(["investment", "tag"]).length, 16);
  // No family: no tools (the model asks for the missing detail instead).
  assert.deepEqual(proposalToolsForFamilies([]), []);
  // A family only offers its own specific tools.
  assert.deepEqual(
    proposalToolsForFamilies(["account"]).map((tool) => tool.name),
    ["proposeAccountUpdate", "proposeAccount"],
  );
});

test("the proposal cap is respected and never exceeds the per-turn maximum", () => {
  assert.equal(POCKY_PROPOSAL_TOOLS_PER_TURN_MAX, 16);
  assert.equal(proposalToolsForFamilies(["investment", "tag"], 2).length, 2);
  assert.equal(proposalToolsForFamilies(["investment", "tag"], 0).length, 0);
  assert.equal(proposalToolsForFamilies(["investment", "tag"], -1).length, 0);
  // Asking for more than the hard maximum still clamps to it.
  assert.equal(proposalToolsForFamilies(["investment", "tag"], 999).length, 16);
  for (const max of [0, 1, 2, 3, 7, 12, 16]) {
    assert.ok(proposalToolsForFamilies(["investment", "tag"], max).length <= max, String(max));
  }
});
