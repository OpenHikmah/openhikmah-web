"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Search, Network, Heart, BookOpen } from "lucide-react";
import { useTranslations } from "next-intl";
import { LandingHeader } from "@/components/layout/LandingHeader";
import { MobileNavBar } from "@/components/layout/MobileNavBar";
import { SurahResultCard } from "@/components/search/SurahResultCard";
import { SurahListItem } from "@/components/search/SurahListItem";
import { Card, Input, IconButton, Tooltip, Pagination, buttonVariants } from "@/components/ui";
import { useAuthStore } from "@/store/auth";
import { usePreferencesStore } from "@/store/preferences";
import { cn } from "@/lib/utils";
import type { SearchResponse, SearchResult } from "@/types/quran";

const PAGE_SIZE = 20;

// Curated starting points for the empty state. Kept untranslated: topic chips
// search against the English corpus (see the nonEnglishHint message), so a
// translated chip would search for a phrase the backend can't match.
const EXAMPLE_SEARCHES = [
  "2:255 — Ayat al-Kursi",
  "Patience",
  "Mercy",
  "Gratitude",
  "Forgiveness",
  "The Night Journey",
];

function buildHref(q: string, page: number) {
  const params = new URLSearchParams({ q, page: String(page) });
  return `/search?${params.toString()}`;
}

export function SearchPageClient() {
  const t = useTranslations("search");
  const uiLocale = usePreferencesStore((s) => s.uiLocale);
  const router = useRouter();
  const searchParams = useSearchParams();

  const q = searchParams.get("q") ?? "";
  const page = Math.max(1, parseInt(searchParams.get("page") ?? "1", 10) || 1);

  const [inputValue, setInputValue] = useState(q);
  const [data, setData] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(!!q.trim());
  const [error, setError] = useState(false);
  // Keyword search calls an upstream API — this distinguishes "the search itself
  // failed" from a genuine zero-match result, which call for different copy.
  const [keywordUnavailable, setKeywordUnavailable] = useState(false);
  // 429s are also not a genuine zero-match result — distinct copy from both
  // "no results" and a generic upstream failure.
  const [rateLimited, setRateLimited] = useState(false);
  // Bumped by the "Try again" button so the fetch effect re-runs even when
  // q/page are unchanged (router.replace to the same URL is a no-op).
  const [retryCount, setRetryCount] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep the input in sync when navigating via browser back/forward.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setInputValue(q);
  }, [q]);

  // Clear pending debounce on unmount to avoid a stale navigation firing
  // after the user has already clicked away (e.g. to "Map on Canvas").
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  useEffect(() => {
    abortRef.current?.abort();
    const trimmed = q.trim();
    if (!trimmed) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setData(null);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    let redirecting = false;
    setLoading(true);
    setError(false);
    setKeywordUnavailable(false);
    setRateLimited(false);

    fetch(`/api/search?q=${encodeURIComponent(trimmed)}&page=${page}&pageSize=${PAGE_SIZE}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (res.status === 429) {
          setRateLimited(true);
          setData({ results: [], total: 0, page, pageSize: PAGE_SIZE });
          return;
        }
        if (!res.ok) throw new Error();
        const json: SearchResponse = await res.json();
        // A page past the last one (an edited URL, or fewer hits after a language
        // switch) has matches but no rows. Stay in the loading state until the
        // navigation lands, so "no exact matches" never flashes.
        if (page > 1 && json.total > 0 && json.results.length === 0) {
          redirecting = true;
          router.replace(buildHref(q, 1));
          return;
        }
        setKeywordUnavailable(res.headers.get("x-search-error") === "keyword-unavailable");
        setData(json);
      })
      .catch((err) => {
        if ((err as Error).name !== "AbortError") {
          setError(true);
          setData({ results: [], total: 0, page, pageSize: PAGE_SIZE });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && !redirecting) setLoading(false);
      });

    return () => controller.abort();
  }, [q, page, retryCount, uiLocale, router]);

  // Any direct navigation (example chip, navigate() calls in general) should win
  // over a still-pending debounced navigation from earlier typing — otherwise
  // the stale debounce fires ~400ms later and silently reverts the URL/search
  // back to the query the user has already moved past. Pagination links
  // navigate via plain <Link> rather than navigate(), so they call this
  // directly too (see the Pagination onClick below).
  const cancelPendingDebounce = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, []);

  const navigate = useCallback(
    (nextQ: string, nextPage: number) => {
      cancelPendingDebounce();
      if (!nextQ.trim()) {
        router.replace("/search");
        return;
      }
      router.replace(buildHref(nextQ.trim(), nextPage));
    },
    [router, cancelPendingDebounce]
  );

  const onInputChange = (value: string) => {
    setInputValue(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => navigate(value, 1), 400);
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="min-h-screen bg-bg pb-[calc(72px+env(safe-area-inset-bottom))] text-text-primary md:pb-0">
      <LandingHeader />
      <MobileNavBar />

      <main className="mx-auto w-full max-w-[800px] px-6 py-10">
        <h1 className="sr-only">{t("dialogTitle")}</h1>
        {/* Search bar */}
        <div className="mb-4 flex items-center gap-3">
          <Search className="h-4 w-4 shrink-0 text-text-muted" />
          <Input
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            aria-label={t("searchVersesAria")}
            placeholder={t("placeholder")}
            className="flex-1"
          />
        </div>

        {!q.trim() ? (
          <div className="py-16 text-center">
            <Search className="mx-auto mb-4 h-8 w-8 text-text-muted/40" />
            <p className="mb-6 text-sm text-text-muted">{t("enterSearchTerm")}</p>
            <div className="mx-auto flex max-w-md flex-wrap justify-center gap-2">
              {EXAMPLE_SEARCHES.map((example) => {
                const [term] = example.split(" — ");
                return (
                  <button
                    key={example}
                    type="button"
                    onClick={() => navigate(term, 1)}
                    className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs text-text-secondary transition-colors hover:border-teal/40 hover:text-teal-bright"
                  >
                    {example}
                  </button>
                );
              })}
            </div>
          </div>
        ) : loading ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="animate-pulse rounded-xl border border-border bg-surface p-5">
                <div className="mb-4 flex items-center gap-2">
                  <div className="h-5 w-14 rounded bg-surface-overlay" />
                  <div className="h-4 w-24 rounded bg-surface-overlay" />
                </div>
                <div className="mb-2 h-5 w-full rounded bg-surface-overlay" />
                <div className="h-4 w-3/4 rounded bg-surface-overlay" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="py-20 text-center">
            <p className="text-sm text-text-muted">{t("somethingWentWrong")}</p>
          </div>
        ) : !data ||
          (!data.matchedSurahs?.length && data.results.length === 0 && !data.related?.length) ? (
          <div className="py-20 text-center">
            <BookOpen className="mx-auto mb-4 h-8 w-8 text-text-muted/40" />
            <p className="text-sm text-text-muted">
              {rateLimited
                ? t("rateLimited")
                : keywordUnavailable
                  ? t("searchUnavailable")
                  : t("noExactMatches")}
            </p>
            {(rateLimited || keywordUnavailable) && (
              <button
                type="button"
                onClick={() => setRetryCount((c) => c + 1)}
                className="mt-3 text-sm text-teal-bright hover:underline"
              >
                {t("tryAgain")}
              </button>
            )}
          </div>
        ) : (
          <>
            {data.matchedSurahs && data.matchedSurahs.length === 1 ? (
              <div className="mb-8">
                <SurahResultCard surah={data.matchedSurahs[0]} />
              </div>
            ) : data.matchedSurahs && data.matchedSurahs.length > 1 ? (
              <div className="mb-8 space-y-2">
                {data.matchedSurahs.map((surah) => (
                  <SurahListItem key={surah.number} surah={surah} />
                ))}
              </div>
            ) : null}
            {data.results.length > 0 ? (
              <>
                <p className="mb-4 text-sm text-text-muted">
                  {t.rich("showingResults", {
                    count: data.total,
                    query: q,
                    b: (chunks) => <span className="font-medium text-text-primary">{chunks}</span>,
                  })}
                </p>
                <div className="space-y-3">
                  {data.results.map((result) => (
                    <ResultCard key={result.ref} result={result} />
                  ))}
                </div>
                <Pagination
                  page={page}
                  totalPages={totalPages}
                  href={(p) => buildHref(q, p)}
                  onClick={cancelPendingDebounce}
                  className="mt-8"
                />
              </>
            ) : (
              // Keyword search itself hit a rate limit or upstream failure, but
              // semantic search still turned up something — surface both instead
              // of letting the related section silently stand in for the error.
              (rateLimited || keywordUnavailable) && (
                <div className="mb-4">
                  <p className="text-sm text-text-muted">
                    {rateLimited ? t("rateLimited") : t("searchUnavailable")}
                  </p>
                  <button
                    type="button"
                    onClick={() => setRetryCount((c) => c + 1)}
                    className="mt-1 text-sm text-teal-bright hover:underline"
                  >
                    {t("tryAgain")}
                  </button>
                </div>
              )
            )}
            {!!data.related?.length && (
              <div className={data.results.length > 0 ? "mt-8" : ""}>
                <p className="mb-4 text-sm font-medium text-text-primary">
                  {t("relatedByMeaning")}
                </p>
                {uiLocale !== "en" && (
                  <p className="mb-4 text-xs text-text-muted">{t("nonEnglishHint")}</p>
                )}
                <div className="space-y-3">
                  {data.related.map((result) => (
                    <ResultCard key={result.ref} result={result} />
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function ResultCard({ result }: { result: SearchResult }) {
  const t = useTranslations("common");
  const tSearch = useTranslations("search");
  const accessToken = useAuthStore((s) => s.accessToken);
  const isBookmarked = useAuthStore((s) => s.isBookmarked(result.ref));
  const bookmarkBusy = useAuthStore((s) => s.isBookmarkBusy(result.ref));
  const toggleBookmark = useAuthStore((s) => s.toggleBookmark);

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="rounded border border-gold bg-gold/[0.08] px-1.5 py-0.5 font-mono text-xs text-gold">
            {result.ref}
          </span>
          <span className="text-xs text-text-muted">{result.surahName}</span>
        </div>
        <div className="flex items-center gap-2">
          {accessToken && (
            <Tooltip label={isBookmarked ? t("removeBookmark") : t("bookmarkVerse")}>
              <IconButton
                tone="gold"
                size="xs"
                onClick={() => toggleBookmark(result.ref)}
                disabled={bookmarkBusy}
                aria-label={isBookmarked ? t("removeBookmark") : t("bookmarkVerse")}
                className={cn(isBookmarked && "border-gold-muted text-gold")}
              >
                <Heart fill={isBookmarked ? "currentColor" : "none"} />
              </IconButton>
            </Tooltip>
          )}
          <Link
            href={`/canvas?verse=${result.ref}`}
            className={buttonVariants({ variant: "primary", size: "sm" })}
          >
            <Network className="w-3.5 h-3.5" />
            {tSearch("mapOnCanvas")}
          </Link>
        </div>
      </div>

      <div className="mt-4 space-y-3">
        <p
          lang="ar"
          dir="rtl"
          className="font-arabic text-right text-lg leading-loose text-text-primary"
        >
          {result.arabicText}
        </p>
        <p className="text-sm leading-relaxed text-text-secondary">{result.translation}</p>
      </div>
    </Card>
  );
}
