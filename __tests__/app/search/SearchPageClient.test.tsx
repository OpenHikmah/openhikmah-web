import { screen, act, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import en from "@/messages/en.json";
import { renderWithIntl } from "../../test-utils/render-with-intl";

let mockSearchParams = new URLSearchParams({ q: "mercy" });
const mockReplace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: mockReplace }),
  useSearchParams: () => mockSearchParams,
  usePathname: () => "/search",
}));

import { SearchPageClient } from "@/app/search/SearchPageClient";
import { usePreferencesStore } from "@/store/preferences";
import { useAuthStore } from "@/store/auth";
import { TooltipProvider } from "@/components/ui";

describe("SearchPageClient — rate-limit vs. genuine empty results", () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a distinct rate-limited message (with retry) for a 429 response", async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 429 }));

    await act(async () => {
      renderWithIntl(<SearchPageClient />);
    });

    expect(screen.getByText(/searching a bit fast/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
    expect(screen.queryByText(/something went wrong/i)).not.toBeInTheDocument();
  });

  it("shows the generic error message for a non-429 failure", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network down"));

    await act(async () => {
      renderWithIntl(<SearchPageClient />);
    });

    expect(screen.getByText(/something went wrong/i)).toBeInTheDocument();
  });

  it("shows genuine no-match copy for a real empty 200 response", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ results: [], total: 0, page: 1, pageSize: 20 }), {
        status: 200,
      })
    );

    await act(async () => {
      renderWithIntl(<SearchPageClient />);
    });

    expect(screen.getByText(/no exact matches/i)).toBeInTheDocument();
  });
});

describe("SearchPageClient — re-fetches when the UI language changes", () => {
  const mockFetch = vi.fn();
  const previousUiLocale = usePreferencesStore.getState().uiLocale;

  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockReset();
    usePreferencesStore.setState({ uiLocale: "en" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    usePreferencesStore.setState({ uiLocale: previousUiLocale });
  });

  it("re-fetches results with the newly selected language once already on screen", async () => {
    const englishResult = {
      ref: "2:255",
      surahName: "Al-Baqarah",
      surahNameArabic: "البقرة",
      snippet: "Allah - there is no deity except Him.",
      arabicText: "الله لا إله إلا هو",
      translation: "Allah - there is no deity except Him.",
    };
    const turkishResult = { ...englishResult, translation: "Allah, O'ndan başka ilah yoktur." };

    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ results: [englishResult], total: 1, page: 1, pageSize: 20 }), {
        status: 200,
      })
    );

    await act(async () => {
      renderWithIntl(<SearchPageClient />);
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(screen.getByText(englishResult.translation)).toBeInTheDocument();

    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ results: [turkishResult], total: 1, page: 1, pageSize: 20 }), {
        status: 200,
      })
    );

    await act(async () => {
      usePreferencesStore.setState({ uiLocale: "tr" });
    });

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(screen.getByText(turkishResult.translation)).toBeInTheDocument();
  });
});

describe("SearchPageClient — bookmark button busy state", () => {
  const mockFetch = vi.fn();
  const previousAuthState = useAuthStore.getState();

  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useAuthStore.setState(previousAuthState);
  });

  it("disables a search result's bookmark button while that ref is busy", async () => {
    const result = {
      ref: "2:255",
      surahName: "Al-Baqarah",
      surahNameArabic: "البقرة",
      snippet: "Allah - there is no deity except Him.",
      arabicText: "الله لا إله إلا هو",
      // en.sahih (Saheeh International, alquran.cloud) excerpt.
      translation: "Allah - there is no deity except Him.",
    };

    useAuthStore.setState({
      accessToken: "token-123",
      bookmarks: [],
      bookmarkBusy: { "2:255": true },
    });

    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ results: [result], total: 1, page: 1, pageSize: 20 }), {
        status: 200,
      })
    );

    await act(async () => {
      renderWithIntl(
        <TooltipProvider>
          <SearchPageClient />
        </TooltipProvider>
      );
    });

    expect(screen.getByRole("button", { name: /bookmark verse/i })).toBeDisabled();
  });
});

describe("SearchPageClient — direct navigation clears a pending debounced navigation", () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    mockSearchParams = new URLSearchParams();
    mockReplace.mockReset();
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ results: [], total: 0, page: 1, pageSize: 20 }), {
        status: 200,
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("clicking an example chip before the debounce fires wins, not the stale typed query", async () => {
    renderWithIntl(<SearchPageClient />);

    fireEvent.change(screen.getByRole("textbox", { name: /search verses/i }), {
      target: { value: "some other query" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Mercy" }));

    await act(async () => {
      vi.advanceTimersByTime(500);
    });

    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith(
      expect.stringContaining(`q=${encodeURIComponent("Mercy")}`)
    );
  });

  it("clicking a pagination link before the debounce fires cancels the stale debounce", async () => {
    // Pagination navigates via a plain <Link>, not navigate() — it needs its
    // own explicit debounce-cancel, unlike the chip/mode-toggle paths above.
    mockSearchParams = new URLSearchParams({ q: "mercy" });
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              // en.sahih (Saheeh International, alquran.cloud) — Al-Baqarah 2:255.
              ref: "2:255",
              surahName: "Al-Baqarah",
              surahNameArabic: "البقرة",
              snippet: "Allah - there is no deity except Him.",
              arabicText: "الله لا إله إلا هو",
              translation: "Allah - there is no deity except Him.",
            },
          ],
          total: 25,
          page: 1,
          pageSize: 20,
        }),
        { status: 200 }
      )
    );

    await act(async () => {
      renderWithIntl(<SearchPageClient />);
    });

    // Type a new query — arms the 400ms debounce for a *different* navigation.
    fireEvent.change(screen.getByRole("textbox", { name: /search verses/i }), {
      target: { value: "some other query" },
    });

    // Click a pagination link before the debounce elapses.
    fireEvent.click(screen.getByRole("link", { name: "2" }));

    await act(async () => {
      vi.advanceTimersByTime(500);
    });

    // The stale debounced navigate() for the typed query must never fire.
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

describe("SearchPageClient — input stays in sync with the URL query", () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    mockSearchParams = new URLSearchParams();
    mockReplace.mockReset();
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockReset();
    mockFetch.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ results: [], total: 0, page: 1, pageSize: 20 }), {
          status: 200,
        })
      )
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    mockSearchParams = new URLSearchParams({ q: "mercy" });
  });

  it("keeps a trailing space when the debounce navigates to the trimmed query", async () => {
    const { rerender } = renderWithIntl(<SearchPageClient />);
    const input = screen.getByRole("textbox", { name: /search verses/i });

    fireEvent.change(input, { target: { value: "day " } });
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(mockReplace).toHaveBeenCalledWith("/search?q=day&page=1");

    mockSearchParams = new URLSearchParams({ q: "day", page: "1" });
    await act(async () => {
      rerender(
        <NextIntlClientProvider locale="en" messages={en}>
          <SearchPageClient />
        </NextIntlClientProvider>
      );
    });

    expect(input).toHaveValue("day ");
  });

  it("updates the input when back/forward changes the query", async () => {
    mockSearchParams = new URLSearchParams({ q: "mercy" });
    const { rerender } = renderWithIntl(<SearchPageClient />);
    const input = screen.getByRole("textbox", { name: /search verses/i });
    expect(input).toHaveValue("mercy");

    mockSearchParams = new URLSearchParams({ q: "patience" });
    await act(async () => {
      rerender(
        <NextIntlClientProvider locale="en" messages={en}>
          <SearchPageClient />
        </NextIntlClientProvider>
      );
    });

    expect(input).toHaveValue("patience");
  });
});

describe("SearchPageClient — related-by-meaning results", () => {
  const mockFetch = vi.fn();
  const relatedResult = {
    ref: "94:5",
    surahName: "Ash-Sharh",
    surahNameArabic: "الشرح",
    snippet: "For indeed, with hardship will be ease.",
    arabicText: "فَإِنَّ مَعَ الْعُسْرِ يُسْرًا",
    translation: "For indeed, with hardship will be ease.",
  };
  const primaryResult = {
    ref: "2:255",
    surahName: "Al-Baqarah",
    surahNameArabic: "البقرة",
    snippet: "Allah - there is no deity except Him.",
    arabicText: "الله لا إله إلا هو",
    translation: "Allah - there is no deity except Him.",
  };

  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ q: "mercy" });
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a related-by-meaning section alongside primary results", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [primaryResult],
          related: [relatedResult],
          total: 1,
          page: 1,
          pageSize: 20,
        }),
        { status: 200 }
      )
    );

    await act(async () => {
      renderWithIntl(<SearchPageClient />);
    });

    expect(screen.getByText(primaryResult.translation)).toBeInTheDocument();
    expect(screen.getByText("Related by meaning")).toBeInTheDocument();
    expect(screen.getByText(relatedResult.translation)).toBeInTheDocument();
  });

  it("shows only the related section, with no 'no exact matches' empty state, when keyword search found nothing", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ results: [], related: [relatedResult], total: 0, page: 1, pageSize: 20 }),
        { status: 200 }
      )
    );

    await act(async () => {
      renderWithIntl(<SearchPageClient />);
    });

    expect(screen.queryByText(/no exact matches/i)).not.toBeInTheDocument();
    expect(screen.getByText("Related by meaning")).toBeInTheDocument();
    expect(screen.getByText(relatedResult.translation)).toBeInTheDocument();
  });

  it("still surfaces the keyword-unavailable notice when related results are present", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ results: [], related: [relatedResult], total: 0, page: 1, pageSize: 20 }),
        { status: 200, headers: { "x-search-error": "keyword-unavailable" } }
      )
    );

    await act(async () => {
      renderWithIntl(<SearchPageClient />);
    });

    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument();
    expect(screen.getByText("Related by meaning")).toBeInTheDocument();
  });
});

describe("SearchPageClient — matched-surah results", () => {
  const mockFetch = vi.fn();
  const matchedSurah = { number: 34, name: "Saba", nameArabic: "سبأ", ayahCount: 54 };
  const verseResult = {
    ref: "1:1",
    surahName: "Al-Fatiha",
    surahNameArabic: "الفاتحة",
    snippet: "In the name of Allah.",
    arabicText: "بِسْمِ اللَّهِ",
    translation: "In the name of Allah.",
  };

  beforeEach(() => {
    mockSearchParams = new URLSearchParams({ q: "sa" });
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders both the matched-surah section and verse results when the response has both", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [verseResult],
          total: 1,
          page: 1,
          pageSize: 20,
          matchedSurahs: [matchedSurah],
        }),
        { status: 200 }
      )
    );

    await act(async () => {
      renderWithIntl(<SearchPageClient />);
    });

    expect(screen.getByText(matchedSurah.name)).toBeInTheDocument();
    expect(screen.getByText(verseResult.translation)).toBeInTheDocument();
    expect(screen.queryByText(/no exact matches/i)).not.toBeInTheDocument();
  });

  it("renders only the matched-surah section, with no 'no exact matches' empty state, when there are no verse results", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [],
          total: 0,
          page: 1,
          pageSize: 20,
          matchedSurahs: [matchedSurah],
        }),
        { status: 200 }
      )
    );

    await act(async () => {
      renderWithIntl(<SearchPageClient />);
    });

    expect(screen.getByText(matchedSurah.name)).toBeInTheDocument();
    expect(screen.queryByText(/no exact matches/i)).not.toBeInTheDocument();
  });
});
