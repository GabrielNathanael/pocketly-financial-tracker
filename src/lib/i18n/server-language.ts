import { cookies } from "next/headers";

// Same cookie name the client language context persists (see
// src/lib/i18n/language-context.tsx) so server actions can localize errors.
const LANGUAGE_COOKIE_NAME = "pocketly_lang";

export async function getServerLanguage(): Promise<"id" | "en"> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(LANGUAGE_COOKIE_NAME)?.value;
    return raw === "en" ? "en" : "id";
  } catch {
    return "id";
  }
}
