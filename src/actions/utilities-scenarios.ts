"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import type { Json } from "@/types/database";

/**
 * Named saved scenarios for the planning calculators. One table, payload
 * validated per slug with the schemas below — the views must build payloads
 * in exactly these shapes.
 */

export type ScenarioSlug =
  | "investment-simulator"
  | "rent-vs-buy"
  | "rental-compare"
  | "retirement-calculator"
  | "hpp-calculator";

const SLUG_ROUTES: Record<ScenarioSlug, string> = {
  "investment-simulator": "/utilities/investment-simulator",
  "rent-vs-buy": "/utilities/rent-vs-buy",
  "rental-compare": "/utilities/rental-compare",
  "retirement-calculator": "/utilities/retirement-calculator",
  "hpp-calculator": "/utilities/hpp-calculator",
};

const currency = z.string().trim().length(3).default("IDR");
const money = z.number().finite().min(0).max(1e12);
const pct = z.number().finite().min(0).max(10000);

const investmentPayload = z.object({
  currency,
  initial: money,
  monthly: money,
  years: z.number().finite().min(0).max(100),
  returnPct: pct,
  inflationPct: pct,
});

const rentVsBuyPayload = z.object({
  currency,
  propertyPrice: money,
  downPaymentPct: pct,
  mortgageRatePct: pct,
  tenorYears: z.number().finite().min(0).max(50),
  monthlyRent: money,
  rentIncreasePct: pct,
  appreciationPct: pct,
  maintenancePct: pct,
  horizonYears: z.number().finite().min(0).max(50),
});

const rentalOption = z.object({
  label: z.string().max(80).default(""),
  rent: money,
  electricity: money,
  water: money,
  internet: money,
  transport: money,
  upfront: money,
  leaseMonths: z.number().finite().min(0).max(120),
});

const rentalComparePayload = z.object({
  currency,
  options: z.array(rentalOption).length(2),
});

const retirementPayload = z.object({
  currency,
  currentAge: z.number().finite().min(0).max(120),
  retirementAge: z.number().finite().min(0).max(120),
  currentSavings: money,
  monthlyContribution: money,
  annualReturnPct: pct,
  inflationPct: pct,
  monthlyBudgetToday: money,
  retirementLengthYears: z.number().finite().min(0).max(80),
});

const hppPayload = z.object({
  currency,
  portions: money,
  marginPct: pct,
  otherCost: money,
  fixedOverhead: money,
  ingredients: z
    .array(
      z.object({
        name: z.string().max(120).default(""),
        costUsed: money,
      }),
    )
    .max(200),
});

const PAYLOAD_SCHEMAS: Record<ScenarioSlug, z.ZodTypeAny> = {
  "investment-simulator": investmentPayload,
  "rent-vs-buy": rentVsBuyPayload,
  "rental-compare": rentalComparePayload,
  "retirement-calculator": retirementPayload,
  "hpp-calculator": hppPayload,
};

export interface UtilityScenario {
  id: string;
  slug: ScenarioSlug;
  name: string;
  payload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface ScenarioRow {
  id: string;
  slug: string;
  name: string;
  payload: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

const SCENARIO_SELECT = "id, slug, name, payload, created_at, updated_at";

function mapRow(row: ScenarioRow): UtilityScenario {
  return {
    id: row.id,
    slug: row.slug as ScenarioSlug,
    name: row.name,
    payload: row.payload ?? {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isScenarioSlug(value: string): value is ScenarioSlug {
  return value in PAYLOAD_SCHEMAS;
}

export async function listScenarios(
  slug: ScenarioSlug,
): Promise<UtilityScenario[]> {
  if (!isScenarioSlug(slug)) return [];
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];

  const { data, error } = await supabase
    .from("utilities_scenarios")
    .select(SCENARIO_SELECT)
    .eq("user_id", user.id)
    .eq("slug", slug)
    .order("updated_at", { ascending: false })
    .limit(100);

  if (error) {
    console.error("Error listing utility scenarios:", error);
    throw new Error("Failed to list utility scenarios.");
  }
  return ((data ?? []) as ScenarioRow[]).map(mapRow);
}

export async function createScenario(
  slug: ScenarioSlug,
  name: string,
  payload: unknown,
): Promise<UtilityScenario | null> {
  if (!isScenarioSlug(slug)) return null;
  const parsedName = z.string().trim().min(1).max(80).safeParse(name);
  const parsedPayload = PAYLOAD_SCHEMAS[slug].safeParse(payload);
  if (!parsedName.success || !parsedPayload.success) return null;

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return null;

  const { data, error } = await supabase
    .from("utilities_scenarios")
    .insert({
      user_id: user.id,
      slug,
      name: parsedName.data,
      payload: parsedPayload.data as Json,
    })
    .select(SCENARIO_SELECT)
    .single();

  if (error) {
    console.error("Error creating utility scenario:", error);
    return null;
  }
  revalidatePath(SLUG_ROUTES[slug]);
  return mapRow(data as ScenarioRow);
}

export async function updateScenario(
  id: string,
  input: { name?: string; payload?: unknown },
): Promise<UtilityScenario | null> {
  const parsedId = z.string().uuid().safeParse(id);
  if (!parsedId.success) return null;

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return null;

  const { data: existing, error: fetchError } = await supabase
    .from("utilities_scenarios")
    .select(SCENARIO_SELECT)
    .eq("id", parsedId.data)
    .eq("user_id", user.id)
    .single();
  if (fetchError || !existing) return null;

  const slug = (existing as ScenarioRow).slug as ScenarioSlug;
  if (!isScenarioSlug(slug)) return null;

  const patch: { name?: string; payload?: Json; updated_at?: string } = {};
  if (input.name !== undefined) {
    const parsedName = z.string().trim().min(1).max(80).safeParse(input.name);
    if (!parsedName.success) return null;
    patch.name = parsedName.data;
  }
  if (input.payload !== undefined) {
    const parsedPayload = PAYLOAD_SCHEMAS[slug].safeParse(input.payload);
    if (!parsedPayload.success) return null;
    patch.payload = parsedPayload.data as Json;
  }
  if (Object.keys(patch).length === 0) return mapRow(existing as ScenarioRow);
  patch.updated_at = new Date().toISOString();

  const { data, error } = await supabase
    .from("utilities_scenarios")
    .update(patch)
    .eq("id", parsedId.data)
    .eq("user_id", user.id)
    .select(SCENARIO_SELECT)
    .single();

  if (error) {
    console.error("Error updating utility scenario:", error);
    return null;
  }
  revalidatePath(SLUG_ROUTES[slug]);
  return mapRow(data as ScenarioRow);
}

export async function deleteScenario(id: string): Promise<boolean> {
  const parsedId = z.string().uuid().safeParse(id);
  if (!parsedId.success) return false;

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return false;

  const { data, error } = await supabase
    .from("utilities_scenarios")
    .delete()
    .eq("id", parsedId.data)
    .eq("user_id", user.id)
    .select("slug")
    .single();

  if (error) {
    console.error("Error deleting utility scenario:", error);
    return false;
  }
  const slug = (data as { slug?: string } | null)?.slug;
  if (slug && isScenarioSlug(slug)) revalidatePath(SLUG_ROUTES[slug]);
  return true;
}
