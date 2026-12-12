"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";

/**
 * 50/30/20 bucket assignments stored on the category row (migration 054),
 * replacing the budget-ratio tool's browser-only name-keyed localStorage map.
 */

export type CategoryBucket = "needs" | "wants" | "savings" | "excluded";

export interface CategoryBucketRow {
  id: string;
  name: string;
  bucket: CategoryBucket | null;
}

const bucketSchema = z.enum(["needs", "wants", "savings", "excluded"]);

export async function getCategoryBuckets(): Promise<CategoryBucketRow[]> {
  const { supabase, user } = await getCachedAuthClient();
  if (!user) return [];

  const { data, error } = await supabase
    .from("categories")
    .select("id, name, bucket")
    .eq("user_id", user.id)
    .eq("type", "expense")
    .order("name", { ascending: true });

  if (error) {
    console.error("Error loading category buckets:", error);
    throw new Error("Failed to load category buckets.");
  }
  return ((data ?? []) as CategoryBucketRow[]).map((row) => ({
    id: row.id,
    name: row.name,
    bucket:
      row.bucket && bucketSchema.safeParse(row.bucket).success
        ? (row.bucket as CategoryBucket)
        : null,
  }));
}

export async function setCategoryBucket(
  categoryId: string,
  bucket: CategoryBucket | null,
): Promise<boolean> {
  const parsedId = z.string().uuid().safeParse(categoryId);
  if (!parsedId.success) return false;
  if (bucket !== null && !bucketSchema.safeParse(bucket).success) return false;

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return false;

  const { error } = await supabase
    .from("categories")
    .update({ bucket })
    .eq("id", parsedId.data)
    .eq("user_id", user.id);

  if (error) {
    console.error("Error saving category bucket:", error);
    return false;
  }
  revalidatePath("/utilities/budget-ratio");
  return true;
}
