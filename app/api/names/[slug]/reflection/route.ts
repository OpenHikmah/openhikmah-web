import { NextRequest, NextResponse } from "next/server";
import { callAI } from "@/lib/ai/ai";
import { AiRefusedError, looksLikeRefusal } from "@/lib/ai/refusal";
import { getNameBySlug } from "@/lib/names/divine-names";
import { getOrGenerateNameContent, hashNameSource } from "@/lib/names/name-content";
import { verifyReflection } from "@/lib/names/name-verify";
import { consume, RateLimitError } from "@/lib/infra/rate-limit";
import { clientKey } from "@/lib/infra/http";
import { getUiLocale } from "@/lib/i18n/request-prefs";
import { LOCALE_LANGUAGE_NAME, type Locale } from "@/lib/i18n/config";
import { TANZIH_CONSTRAINT, containsTashbih } from "@/lib/ai/theological-constraints";
import { translateReason } from "@/lib/ai/translate";
import { incr } from "@/lib/infra/metrics";

// Bump to force regeneration after a prompt change. Exported so page.tsx can
// use the same version when checking the cache for a server-side prefetch.
export const REFLECTION_VERSION = 2;

function buildPrompt(
  arabic: string,
  transliteration: string,
  meaning: string,
  description: string
): string {
  return `You are a classical Islamic scholar grounded in the Maturidi/Hanafi tradition (Ahl al-Sunnah wal-Jama'ah).

The divine name ${transliteration} (${arabic}) means "${meaning}".
Theological context: ${description}

Task: Write a "Believer's Reflection" — a single paragraph (3–5 sentences) describing the orthodox Maturidi/Hanafi framework for how a believer internalises and realises this divine name in their own life.

Critical rules:
1. NEVER equate the divine attribute directly to a human action or quality.
2. ALWAYS maintain ${TANZIH_CONSTRAINT}. The attribute belongs exclusively and infinitely to Allah.
3. Frame the reflection as the believer's RESPONSE to the name, not a possession of it.
4. Use the language of trust (tawakkul), striving (sa'y), and certainty (yaqin) as appropriate.
5. Keep the tone reverent, orthodox, and practically grounded.
6. Return ONLY the paragraph — no title, no labels, no JSON, just the reflection text.

Example for Al-Razzaq: "The believer's realisation of Al-Razzaq is not to claim any power over provision, but to strive with full effort in lawful means while maintaining absolute certainty in the heart that the outcome belongs solely to Allah. The servant plants, waters, and labours — yet knows that it is Allah who causes the grain to grow."`;
}

const isBlank = (s: string) => s.trim() === "";

/**
 * Always generated in English, so the English-only containsTashbih() scan sees
 * the text before it is cached (issue #649). A non-English locale gets a
 * translation of that already-scanned reflection, never one written directly
 * in the target language.
 */
async function getReflection(
  slug: string,
  locale: Locale,
  onBeforeGenerate: () => Promise<void>
): Promise<string> {
  const name = getNameBySlug(slug);
  if (!name) return "";

  // Generating the English source and translating it serve one request, so a
  // cold non-English load charges the rate limit once, not twice.
  let charged = false;
  const onBeforeGenerateOnce = async () => {
    if (charged) return;
    charged = true;
    await onBeforeGenerate();
  };

  const english = await getOrGenerateNameContent(
    slug,
    "reflection",
    "en",
    REFLECTION_VERSION,
    async (ctx) => {
      try {
        const text = await callAI(
          buildPrompt(name.arabic, name.transliteration, name.meaning, name.description),
          { feature: "names", provider: ctx.provider, model: ctx.model }
        );
        if (looksLikeRefusal(text)) {
          // A soft refusal / disclaimer is not canonical theology — treat it
          // like an empty result (not cached, retried) rather than version-pin
          // it as this name's reflection. markRefusal() also stops
          // resolveAndGenerate from silently backing this with Gemini.
          console.error(`Reflection: model returned a refusal for ${slug}, not caching`);
          incr("names_ai_refusal");
          ctx.markRefusal();
          return "";
        }
        if (containsTashbih(text)) {
          // Not markRefusal(): the model answered, just unacceptably, so a
          // Gemini retry is a legitimate second attempt. Empty = not cached.
          console.error(`Reflection: Tashbih phrasing in AI output for ${slug}, not caching`);
          incr("names_rejected_tashbih");
          return "";
        }
        // Second-pass review before this is cached for every user. Fails
        // closed: an unapproved reflection is empty, so not cached and retried.
        if (!(await verifyReflection(name, text, ctx))) return "";
        return text;
      } catch (err) {
        // Not cached (empty result), so the next request retries — mirrors how
        // buildReasons/fallbackAIVerses in verses/route.ts tolerate a provider
        // failure instead of 500ing the whole page section.
        console.error(`Reflection: AI call failed for ${slug}:`, err);
        if (err instanceof AiRefusedError) {
          incr("names_ai_refusal");
          ctx.markRefusal();
          return "";
        }
        incr("names_ai_call_error");
        return "";
      }
    },
    isBlank,
    onBeforeGenerateOnce
  );
  if (locale === "en" || isBlank(english)) return english;

  const translated = await getOrGenerateNameContent(
    slug,
    "reflection",
    locale,
    REFLECTION_VERSION,
    (ctx) =>
      translateReason(
        english,
        LOCALE_LANGUAGE_NAME[locale],
        { feature: "names", provider: ctx.provider, model: ctx.model },
        (reason) => {
          if (reason === "refusal") ctx.markRefusal();
        }
      ).catch((err) => {
        console.error(`Reflection: translation call failed for ${slug}/${locale}:`, err);
        incr("names_ai_call_error");
        return "";
      }),
    isBlank,
    onBeforeGenerateOnce,
    hashNameSource(english)
  );
  // Same as verses/route.ts: a failed translation (uncached, so retried on the
  // next request) falls back to the already-scanned English, never to blank.
  if (isBlank(translated)) {
    console.error(`Reflection: empty translation for ${slug}/${locale}, serving English`);
    return english;
  }
  return translated;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const name = getNameBySlug(slug);
  if (!name) {
    return NextResponse.json({ error: "Name not found" }, { status: 404 });
  }

  try {
    const locale = await getUiLocale();
    const reflection = await getReflection(slug, locale, async () => {
      if (!(await consume(`names-gen:${clientKey(req)}`))) throw new RateLimitError();
    });
    return NextResponse.json({ reflection });
  } catch (err) {
    if (err instanceof RateLimitError) {
      return NextResponse.json({ error: "Too many requests — please slow down." }, { status: 429 });
    }
    console.error("Reflection error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
