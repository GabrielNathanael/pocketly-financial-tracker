"use server";

import type { MutualFundCatalogItem } from "@/types/investments";

interface CachedCatalog {
  fetchedAt: number;
  items: MutualFundCatalogItem[];
}

const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4500;
let cachedCatalog: CachedCatalog | null = null;

function mapFundType(raw: string | null | undefined): string {
  const s = String(raw || "").toLowerCase();
  if (s.includes("money") || s.includes("pasar uang") || s === "mm") return "money_market";
  if (s.includes("fixed") || s.includes("pendapatan tetap") || s === "fi") return "fixed_income";
  if (s.includes("mixed") || s.includes("campuran") || s === "mx") return "mixed";
  if (s.includes("equity") || s.includes("saham") || s === "eq") return "equity";
  return "money_market";
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

async function loadCatalog(): Promise<MutualFundCatalogItem[] | null> {
  if (cachedCatalog && Date.now() - cachedCatalog.fetchedAt < CATALOG_TTL_MS) {
    return cachedCatalog.items;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // Try JSON products list first, fallback to funds.csv
    const jsonRes = await fetch(
      "https://raw.githubusercontent.com/risan/reksadana-id/main/data/bibit/products.json",
      { cache: "no-store", signal: controller.signal },
    );
    if (jsonRes.ok) {
      const raw = (await jsonRes.json()) as unknown;
      const list = Array.isArray(raw)
        ? raw
        : raw && typeof raw === "object" && Array.isArray((raw as { data?: unknown[] }).data)
          ? (raw as { data: unknown[] }).data
          : [];
      const items: MutualFundCatalogItem[] = [];
      for (const entry of list) {
        if (!entry || typeof entry !== "object") continue;
        const r = entry as Record<string, unknown>;
        const code = String(r.symbol ?? r.code ?? r.id ?? "").trim();
        const name = String(r.name ?? "").trim();
        const navObj =
          r.nav && typeof r.nav === "object"
            ? (r.nav as Record<string, unknown>)
            : null;
        const navVal = Number(navObj?.value ?? r.nav ?? r.last_nav ?? 0);
        const navDate = navObj?.date
          ? String(navObj.date).slice(0, 10)
          : r.nav_date
            ? String(r.nav_date).slice(0, 10)
            : null;
        const cur = String(r.currency || "IDR").toUpperCase();
        if (!name) continue;
        items.push({
          code: code || name.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16),
          name,
          type: mapFundType(String(r.type ?? r.category ?? "")),
          nav: Number.isFinite(navVal) && navVal > 0 ? navVal : 0,
          navDate,
          currency: cur === "USD" || cur === "SGD" ? cur : "IDR",
        });
      }
      if (items.length > 0) {
        cachedCatalog = { fetchedAt: Date.now(), items };
        return items;
      }
    }

    const csvRes = await fetch(
      "https://raw.githubusercontent.com/risan/reksadana-id/main/data/funds.csv",
      { cache: "no-store", signal: controller.signal },
    );
    if (csvRes.ok) {
      const text = await csvRes.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length > 1) {
        const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
        const idxName = headers.findIndex((h) => h === "name" || h === "fund_name");
        const idxType = headers.findIndex((h) => h === "type" || h === "category");
        const idxCode = headers.findIndex(
          (h) => h === "bibit" || h === "symbol" || h === "code" || h === "id",
        );
        const idxCurrency = headers.findIndex((h) => h === "currency");
        const items: MutualFundCatalogItem[] = [];
        for (let i = 1; i < lines.length; i++) {
          const cols = parseCsvLine(lines[i]);
          const name = (idxName >= 0 ? cols[idxName] : cols[1] || "").trim();
          const code = (idxCode >= 0 ? cols[idxCode] : cols[0] || "").trim();
          const type = mapFundType(idxType >= 0 ? cols[idxType] : "");
          const cur = (idxCurrency >= 0 ? cols[idxCurrency] : "IDR").trim().toUpperCase();
          if (!name) continue;
          items.push({
            code: code || name.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16),
            name,
            type,
            nav: 0,
            navDate: null,
            currency: cur === "USD" || cur === "SGD" ? cur : "IDR",
          });
        }
        if (items.length > 0) {
          cachedCatalog = { fetchedAt: Date.now(), items };
          return items;
        }
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchMutualFundCatalogAction(
  query: string,
): Promise<{ available: boolean; items: MutualFundCatalogItem[] }> {
  const catalog = await loadCatalog();
  if (!catalog) return { available: false, items: [] };
  const q = query.trim().toLowerCase();
  const filtered = q
    ? catalog.filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          item.code.toLowerCase().includes(q),
      )
    : catalog;
  return { available: true, items: filtered.slice(0, 20) };
}

export async function lookupMutualFundNavAction(codeOrName: string): Promise<{
  available: boolean;
  nav: number | null;
  navDate: string | null;
}> {
  const key = codeOrName.trim();
  if (!key) return { available: false, nav: null, navDate: null };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://raw.githubusercontent.com/risan/reksadana-id/main/data/bibit/funds/${encodeURIComponent(key)}.json`,
      { cache: "no-store", signal: controller.signal },
    );
    if (res.ok) {
      const json = (await res.json()) as Record<string, unknown>;
      const navArr = Array.isArray(json.nav) ? json.nav : null;
      if (navArr && navArr.length > 0) {
        const last = navArr[navArr.length - 1] as Record<string, unknown>;
        const nav = Number(last?.value ?? last?.nav ?? 0);
        const navDate = last?.date ? String(last.date).slice(0, 10) : null;
        if (Number.isFinite(nav) && nav > 0) {
          return { available: true, nav, navDate };
        }
      }
      const directNav = Number(
        (json.nav as Record<string, unknown> | undefined)?.value ?? json.nav ?? 0,
      );
      if (Number.isFinite(directNav) && directNav > 0) {
        return { available: true, nav: directNav, navDate: null };
      }
    }

    const catalog = await loadCatalog();
    if (catalog) {
      const match = catalog.find(
        (c) =>
          c.code.toLowerCase() === key.toLowerCase() ||
          c.name.toLowerCase() === key.toLowerCase(),
      );
      if (match && match.nav > 0) {
        return { available: true, nav: match.nav, navDate: match.navDate };
      }
    }
    return { available: false, nav: null, navDate: null };
  } catch {
    return { available: false, nav: null, navDate: null };
  } finally {
    clearTimeout(timer);
  }
}
