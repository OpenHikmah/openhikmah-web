import { NextRequest, NextResponse } from "next/server";
import { callAI } from "@/lib/ai/ai";
import { translateReason } from "@/lib/ai/translate";
import { AiRefusedError, looksLikeRefusal } from "@/lib/ai/refusal";
import { getNameBySlug } from "@/lib/names/divine-names";
import { verseMentionsName } from "@/lib/names/name-verse-match";
import { isValidRef } from "@/lib/quran/quran-corpus";
import { resolveVerse } from "@/lib/quran/verse-resolver";
import { stripTags } from "@/lib/quran/html-text";
import {
  getOrGenerateNameContent,
  getOrGenerateVerseReason,
  hashNameSource,
  type GenerationContext,
} from "@/lib/names/name-content";
import { consume, RateLimitError } from "@/lib/infra/rate-limit";
import { clientKey } from "@/lib/infra/http";
import { incr } from "@/lib/infra/metrics";
import { getUiLocale, getQuranEdition } from "@/lib/i18n/request-prefs";
import { LOCALE_LANGUAGE_NAME, DEFAULT_EDITION_BY_LOCALE, type Locale } from "@/lib/i18n/config";
import { TANZIH_CONSTRAINT, containsTashbih } from "@/lib/ai/theological-constraints";
import type { VerseRef } from "@/types/quran";

// Bump to force regeneration after a prompt/search change. 3: flushes
// name_content entries cached with placeholder-only reasons before issue #665's
// fix (name_verse_reasons is unversioned and is not flushed by this). 4:
// flushes selections cached before the AI-fallback verses had to contain the
// name (verseMentionsName), so they regenerate under that check.
export const VERSES_VERSION = 4;

interface NameVerse {
  ref: VerseRef;
  surah: number;
  ayah: number;
  arabicText: string;
  translation: string;
  surahName: string;
  surahNameArabic: string;
  reason: string;
}

async function fetchVerseData(ref: string): Promise<Omit<NameVerse, "reason"> | null> {
  if (!isValidRef(ref)) return null;
  const verse = await resolveVerse(ref);
  if (!verse) {
    // resolveVerse already logs the underlying corpus/live-fetch failure —
    // this just keeps the metric so an upstream outage stays visible on
    // /api/metrics, not silent.
    incr("quran_api_fetch_error");
    return null;
  }
  return verse;
}

// Search quran.com for verses containing this name's Arabic text
async function searchVerseRefs(arabic: string): Promise<string[]> {
  try {
    const url = `https://api.quran.com/api/v4/search?q=${encodeURIComponent(arabic)}&size=8&language=en&page=1`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const results = (data?.search?.results ?? []) as Array<{ verse_key?: string }>;
    return results
      .filter((r) => r.verse_key && /^\d+:\d+$/.test(r.verse_key))
      .map((r) => r.verse_key as string)
      .slice(0, 5);
  } catch (err) {
    // Same reasoning as fetchVerseData: a failed search must be distinguishable
    // from "genuinely no matching verses" in logs and /api/metrics.
    console.error(`Name verses: quran.com search failed for "${arabic}":`, err);
    incr("quran_search_api_error");
    return [];
  }
}

// The per-verse reason shown when the model gave none for a ref.
function defaultReason(transliteration: string): string {
  return `Contains a form of ${transliteration}.`;
}

// Generate AI reasons for why each verse is connected to this name. An empty
// map means the call failed (refusal, unparsable output, or a thrown error) or
// every reason was dropped; callers must not persist a result built from it.
async function buildReasons(
  refs: string[],
  transliteration: string,
  meaning: string,
  ctx: GenerationContext
): Promise<Map<string, string>> {
  if (refs.length === 0) return new Map();
  const prompt = `You are a classical Islamic scholar (Maturidi/Hanafi tradition).

Divine name: ${transliteration} — "${meaning}"

For each verse reference below, write ONE concise sentence (max 20 words) explaining how this verse manifests or relates to this divine name.
Maintain ${TANZIH_CONSTRAINT}. Return ONLY a JSON object mapping ref → reason.

Refs: ${refs.join(", ")}

Output format:
{ "surah:ayah": "one sentence", ... }`;

  try {
    const text = await callAI(prompt, {
      feature: "names",
      provider: ctx.provider,
      model: ctx.model,
    });
    if (looksLikeRefusal(text)) {
      // Every verse then falls back to its default reason, and that
      // placeholder-only result is not cached (see isUncacheable). The refusal
      // must also not be silently answered by Gemini, so it is gated here.
      console.error(`Name verses: model returned a refusal for ${transliteration}, not caching`);
      incr("names_ai_refusal");
      ctx.markRefusal();
      return new Map();
    }
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) {
      noteMalformedReply(transliteration, "reasons reply had no JSON object");
      return new Map();
    }
    const obj: unknown = JSON.parse(match[0]);
    if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
      noteMalformedReply(transliteration, "reasons reply was not a JSON object");
      return new Map();
    }
    const entries = Object.entries(obj);
    const reasons = new Map(
      entries.filter((e): e is [string, string] => {
        if (typeof e[1] !== "string") return false;
        if (!containsTashbih(e[1])) return true;
        // Dropped reasons fall back to the default "Contains a form of ..." text.
        console.error(`Name verses: dropping Tashbih-phrased reason for ${e[0]}`);
        incr("names_rejected_tashbih");
        return false;
      })
    );
    if (entries.length === 0)
      noteMalformedReply(transliteration, "reasons reply was an empty object");
    return reasons;
  } catch (err) {
    // The response is still served with default reasons, but not cached, so
    // a later request retries — log so a persistently failing call is visible.
    console.error(`Name verses: failed to parse AI reasons for ${transliteration}:`, err);
    if (err instanceof AiRefusedError) {
      incr("names_ai_refusal");
      ctx.markRefusal();
    }
    return new Map();
  }
}

// A reply that parses but has the wrong shape degrades to empty (fail closed,
// not cached), so it must be visible in logs and metrics, not just a re-billed retry.
function noteMalformedReply(transliteration: string, what: string): void {
  console.error(`Name verses: AI ${what} for ${transliteration}`);
  incr("names_ai_malformed_reply");
}

// Fallback: AI-only verse finding (used when search returns no results)
async function fallbackAIVerses(
  arabic: string,
  transliteration: string,
  meaning: string,
  description: string,
  ctx: GenerationContext
): Promise<Array<{ ref: string; reason: string }>> {
  const prompt = `You are a classical Islamic scholar (Maturidi/Hanafi tradition).

The divine name ${transliteration} (${arabic}) means "${meaning}".
Context: ${description}

Find exactly 5 Quran verse references where this name's Arabic root appears or the verse concludes with a form of this name.
Maintain ${TANZIH_CONSTRAINT}.
Return ONLY a JSON array:
[{ "ref": "surah:ayah", "reason": "one sentence" }, ...]`;

  try {
    const text = await callAI(prompt, {
      feature: "names",
      provider: ctx.provider,
      model: ctx.model,
    });
    if (looksLikeRefusal(text)) {
      // This is the sole content generator when search found nothing, so an
      // empty result gates the overall verses fallback. As in buildReasons, a
      // detected refusal must call markRefusal() to stop resolveAndGenerate
      // from silently backing it with Gemini.
      console.error(`Name verses: model returned a refusal for ${transliteration}, not caching`);
      incr("names_ai_refusal");
      ctx.markRefusal();
      return [];
    }
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) {
      noteMalformedReply(transliteration, "fallback reply had no JSON array");
      return [];
    }
    const raw: unknown = JSON.parse(match[0]);
    // The model proposes refs from memory here — validate shape AND that each
    // ref is a real Quran reference before anything downstream touches it.
    if (!Array.isArray(raw)) {
      noteMalformedReply(transliteration, "fallback reply was not a JSON array");
      return [];
    }
    const wellFormed = raw.filter(
      (item): item is { ref: string; reason: string } =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as Record<string, unknown>).ref === "string" &&
        isValidRef((item as Record<string, unknown>).ref as string) &&
        typeof (item as Record<string, unknown>).reason === "string"
    );
    if (wellFormed.length === 0) {
      noteMalformedReply(transliteration, "fallback reply had no validly-shaped entries");
    }
    return wellFormed.filter((item) => {
      if (!containsTashbih(item.reason)) return true;
      console.error(`Name verses: dropping Tashbih-phrased AI-fallback reason for ${item.ref}`);
      incr("names_rejected_tashbih");
      return false;
    });
  } catch (err) {
    // Empty result is not cached (it retries), but log the parse failure so a
    // broken prompt surfaces instead of silently re-invoking the AI forever.
    console.error(`Name verses: AI fallback failed for ${transliteration}:`, err);
    if (err instanceof AiRefusedError) {
      incr("names_ai_refusal");
      ctx.markRefusal();
    }
    return [];
  }
}

// Not worth caching: nothing found, or every reason is the default placeholder
// (the reason call failed). Persisting the latter would freeze placeholder
// content for this name until VERSES_VERSION is bumped. A result where only
// some refs lack a reason is still cached.
function isUncacheable(verses: NameVerse[], transliteration: string): boolean {
  const fallback = defaultReason(transliteration);
  return verses.length === 0 || verses.every((v) => v.reason === fallback);
}

async function getVersesBySlug(
  slug: string,
  locale: Locale,
  edition: string,
  onBeforeGenerate: () => Promise<void>
): Promise<NameVerse[]> {
  const name = getNameBySlug(slug);
  if (!name) return [];

  const selected = await getOrGenerateNameContent(
    slug,
    "verses",
    // Verse selection is always cached/generated as "en" regardless of the
    // requester's locale — see name_verse_reasons below for why.
    "en",
    VERSES_VERSION,
    async (ctx): Promise<NameVerse[]> => {
      // Try actual quran.com search first
      const refs = await searchVerseRefs(name.arabic);

      // If search found results, fetch verse data + AI reasons
      if (refs.length > 0) {
        const [verseDataResults, reasonMap] = await Promise.all([
          Promise.all(refs.map((ref) => fetchVerseData(ref))),
          buildReasons(refs, name.transliteration, name.meaning, ctx),
        ]);

        const verses: NameVerse[] = refs
          .map((ref, i) => {
            const vd = verseDataResults[i];
            if (!vd) return null;
            return {
              ...vd,
              translation: stripTags(vd.translation),
              reason: reasonMap.get(ref) ?? defaultReason(name.transliteration),
            } as NameVerse;
          })
          .filter((v): v is NameVerse => v !== null);

        if (verses.length > 0) return verses;
      }

      // Fallback: pure AI verse selection
      const aiItems = await fallbackAIVerses(
        name.arabic,
        name.transliteration,
        name.meaning,
        name.description,
        ctx
      );
      if (aiItems.length === 0) return [];

      const picked = aiItems.slice(0, 5);
      const verseDataResults = await Promise.all(picked.map((item) => fetchVerseData(item.ref)));
      const checked = await Promise.all(
        picked.map(async (item, i): Promise<NameVerse | null> => {
          const vd = verseDataResults[i];
          if (!vd) return null;
          // The model proposed this ref from memory and its reason asserts a
          // relation to the name: only keep verses whose own corpus text really
          // contains it (deterministic, no AI). A rejection is safe: the verse
          // is dropped, and an empty result is not cached, so it is retried.
          if (!(await verseMentionsName(vd.ref, vd.arabicText, name))) {
            console.error(`Name verses: dropping ${item.ref}, it does not contain ${name.slug}`);
            incr("names_rejected_root_mismatch");
            return null;
          }
          // Same as the search path above: Saheeh International text carries
          // footnote markup (<sup foot_note=…>) that must be stripped before it
          // is cached and rendered.
          return {
            ...vd,
            translation: stripTags(vd.translation),
            reason: item.reason,
          } as NameVerse;
        })
      );
      return checked.filter((v): v is NameVerse => v !== null);
    },
    (v) => isUncacheable(v, name.transliteration),
    onBeforeGenerate
  );

  // Rows cached under this VERSES_VERSION before stripTags replaced a
  // single-pass tag regex can still hold markup, and the en.sahih path below
  // serves them as stored. Re-sanitizing on read covers them without
  // regenerating every name's selection.
  const verses = selected.map((v) => ({ ...v, translation: stripTags(v.translation) }));

  if (verses.length === 0) return verses;

  // The cache above is keyed to "en" regardless of locale — verse *selection*
  // (and its arabicText/translation as generated) never varies by request, so
  // it isn't re-fetched per locale. But the displayed translation must still
  // honor the requester's edition, so re-hydrate it here when it differs from
  // the canonical en.sahih the cache was built with. arabicText is left as-is
  // — resolveVerse always sources it from ar.alafasy regardless of `edition`,
  // so re-fetching it would be a same-value round trip.
  const hydratedVerses =
    edition === DEFAULT_EDITION_BY_LOCALE.en
      ? verses
      : await Promise.all(
          verses.map(async (v) => {
            const localized = await resolveVerse(v.ref, edition);
            if (!localized) {
              // Same reasoning as fetchVerseData: falling back to the cached
              // en.sahih text (rather than failing the whole names/verses
              // response over one edition) must still be visible, not silent.
              console.error(`Name verses: edition hydration failed for ${v.ref}/${edition}`);
              incr("quran_api_fetch_error");
              return v;
            }
            return {
              ...v,
              translation: stripTags(localized.translation),
            };
          })
        );

  // An uncached placeholder-only result is served in English for this response:
  // translating it would permanently cache the translated placeholder in
  // name_verse_reasons, shadowing the real reasons a later request generates.
  if (locale === "en" || isUncacheable(hydratedVerses, name.transliteration)) {
    return hydratedVerses;
  }

  // Localize only the per-verse reason text (a translation of the canonical
  // English reason, cached in name_verse_reasons) — the verse list itself
  // stays exactly as selected above, so it never differs by locale.
  //
  // The translation batch below shares ONE rate-limit charge, not one per
  // verse — without this guard, Promise.all would call onBeforeGenerate once
  // per uncached verse (up to 5), burning a non-English client's budget
  // several times faster than an English client's for the same page load. A
  // request can still consume up to 2 total (this shared charge plus the
  // canonical-selection charge above), matching "one charge per distinct
  // generation effort" — selecting verses and translating reasons are two
  // separate AI-generation events, same as reflection/pairings each charging
  // once for their one event.
  let rateLimitChecked = false;
  const onBeforeGenerateOnce = async () => {
    if (rateLimitChecked) return;
    rateLimitChecked = true;
    await onBeforeGenerate();
  };

  const language = LOCALE_LANGUAGE_NAME[locale];
  const localizedReasons = await Promise.all(
    hydratedVerses.map(async (v) => {
      const translated = await getOrGenerateVerseReason(
        slug,
        v.ref,
        locale,
        (ctx) =>
          translateReason(
            v.reason,
            language,
            { feature: "names", provider: ctx.provider, model: ctx.model },
            (reason) => {
              // A refusal on translating a reason must not be silently backed
              // by Gemini either — same rationale as reflection/pairings/
              // fallbackAIVerses above. The other rejection reasons (label
              // wrapper, English echo, length ratio) are ordinary malformed
              // output, not a refusal, so they still fall back as before.
              if (reason === "refusal") ctx.markRefusal();
            }
          ).catch((err) => {
            // A provider failure on the translation call must degrade to the
            // English reason (handled just below), never 500 the whole verses
            // response — mirrors the callAI try/catch in reflection/pairings.
            // Returned "" is treated as a blank translation by the caller.
            console.error(
              `Name verses: translation call failed for ${slug}/${v.ref}/${locale}:`,
              err
            );
            incr("names_ai_call_error");
            return "";
          }),
        onBeforeGenerateOnce,
        hashNameSource(v.reason)
      );
      // A blank/failed translation must never silently replace an
      // already-generated, already-Tanzih-checked English reason — fall back
      // to it and log, rather than serve empty text.
      if (translated.trim() === "") {
        console.error(`Name verses: empty translation for ${slug}/${v.ref}/${locale}`);
        return v.reason;
      }
      return translated;
    })
  );
  return hydratedVerses.map((v, i) => ({ ...v, reason: localizedReasons[i] }));
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const name = getNameBySlug(slug);
  if (!name) {
    return NextResponse.json({ error: "Name not found" }, { status: 404 });
  }

  try {
    const locale = await getUiLocale();
    const edition = await getQuranEdition();
    const verses = await getVersesBySlug(slug, locale, edition, async () => {
      if (!(await consume(`names-gen:${clientKey(req)}`))) throw new RateLimitError();
    });
    return NextResponse.json(verses);
  } catch (err) {
    if (err instanceof RateLimitError) {
      return NextResponse.json({ error: "Too many requests — please slow down." }, { status: 429 });
    }
    console.error("Name verses error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
