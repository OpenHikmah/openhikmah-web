import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// Mocks must be declared before static imports so Vitest hoists them first
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
}));

// The routes now call getUiLocale()/getQuranEdition() (lib/i18n/request-prefs.ts),
// which read next/headers' cookies() — unavailable outside a real Next request
// scope. Mock the module directly (same pattern as __tests__/api/search.test.ts)
// so individual tests can override the locale/edition; the defaults below match
// this suite's pre-existing English-only fixtures/assertions.
const { mockGetUiLocale, mockGetQuranEdition } = vi.hoisted(() => ({
  mockGetUiLocale: vi.fn(async (): Promise<"en" | "tr" | "ru" | "az"> => "en"),
  mockGetQuranEdition: vi.fn(async () => "en.sahih"),
}));
vi.mock("@/lib/i18n/request-prefs", () => ({
  getUiLocale: mockGetUiLocale,
  getQuranEdition: mockGetQuranEdition,
}));

// The name routes now read/write a durable `name_content` cache via lib/infra/db
// (see lib/names/name-content.ts). Mock the DB so the cache check is always a miss and
// the persist is a no-op — the routes then exercise their real generation path.
function makeDbChain(resolveWith: unknown[] = []) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = new Proxy(
    function () {
      return chain;
    },
    {
      get(_t, prop) {
        if (prop === "then")
          return (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
            Promise.resolve(resolveWith).then(res, rej);
        return () => chain;
      },
      apply() {
        return chain;
      },
    }
  );
  return chain;
}
// A test can put a name_content row here to simulate a cache hit.
const { cacheRows } = vi.hoisted(() => ({ cacheRows: { value: [] as unknown[] } }));
vi.mock("@/lib/infra/db", () => ({
  db: {
    select: () => makeDbChain(cacheRows.value), // cache miss by default
    insert: () => ({
      values: () => ({
        onConflictDoUpdate: async () => undefined,
        onConflictDoNothing: () => ({ returning: async () => [{ reason: "unused" }] }),
      }),
    }),
  },
}));

// Shared (not per-instance) so tests can inspect every prompt sent to the AI
// across the module's several `new Anthropic()` call sites (callAI creates a
// fresh client per call).
const { mockCreate, defaultAiCreate } = vi.hoisted(() => {
  const defaultAiCreate = async (_args: { messages: Array<{ content: string }> }) => ({
    content: [
      {
        type: "text",
        text: JSON.stringify([
          { ref: "2:255", reason: "Verse of the Throne manifests Al-Hayy and Al-Qayyum." },
          { ref: "3:18", reason: "Allah witnesses His own oneness." },
          { ref: "59:22", reason: "Enumerates divine attributes directly." },
          { ref: "112:1", reason: "Al-Ahad — pure singularity." },
          { ref: "24:35", reason: "The Light verse expresses An-Nur." },
        ]),
      },
    ],
  });
  return { mockCreate: vi.fn(defaultAiCreate), defaultAiCreate };
});

vi.mock("@anthropic-ai/sdk", () => {
  class MockAnthropic {
    messages = { create: mockCreate };
  }

  return { default: MockAnthropic };
});

// Static imports — must come after vi.mock declarations so mocks are active
import { GET as getAllNames } from "@/app/api/names/route";
import { GET as getNameVerses, VERSES_VERSION } from "@/app/api/names/[slug]/verses/route";
import { TANZIH_CONSTRAINT } from "@/lib/ai/theological-constraints";

// Stub fetch AFTER static imports so vi.stubGlobal wins over any fetch patch
// that next/server applies during module initialization
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

// Plausible Arabic that contains the divine names under test (ar-rahman, al-alim):
// the AI-fallback verse selection now requires the name to appear in the verse text.
const ARABIC_WITH_NAMES = "هُوَ ٱلرَّحْمَٰنُ ٱلرَّحِيمُ ٱلْعَلِيمُ ٱلْقَدِيرُ";
function arabicResp(text = ARABIC_WITH_NAMES) {
  return { ok: true, json: async () => ({ data: { text } }) };
}
function transResp(text = "A noble verse.") {
  return { ok: true, json: async () => ({ data: { text } }) };
}

describe("GET /api/names", () => {
  it("returns all 99 divine names", async () => {
    const res = await getAllNames();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(99);
  });

  it("each name has id, slug, arabic, meaning, and category", async () => {
    const res = await getAllNames();
    const body = await res.json();
    for (const name of body) {
      expect(name).toHaveProperty("id");
      expect(name).toHaveProperty("slug");
      expect(name).toHaveProperty("arabic");
      expect(name).toHaveProperty("meaning");
      expect(name).toHaveProperty("category");
    }
  });
});

describe("GET /api/names/[slug]/verses", () => {
  beforeEach(() => {
    cacheRows.value = [];
    mockFetch.mockReset();
    mockGetUiLocale.mockReset();
    mockGetUiLocale.mockResolvedValue("en");
    mockGetQuranEdition.mockReset();
    mockGetQuranEdition.mockResolvedValue("en.sahih");
  });

  afterEach(() => {
    // Restore the default AI response — individual tests may replace it with a
    // rejecting implementation to simulate a provider outage.
    mockCreate.mockReset();
    mockCreate.mockImplementation(defaultAiCreate);
  });

  function params(slug: string) {
    return { params: Promise.resolve({ slug }) };
  }

  it("returns 404 for unknown slug", async () => {
    const req = new NextRequest("http://localhost/api/names/not-a-name/verses");
    const res = await getNameVerses(req, params("not-a-name"));
    expect(res.status).toBe(404);
  });

  it("returns verses array for known slug", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (typeof url !== "string") return { ok: false };
      if (url.includes("ar.alafasy")) return arabicResp();
      if (url.includes("en.sahih")) return transResp();
      return { ok: false };
    });

    const req = new NextRequest("http://localhost/api/names/ar-rahman/verses");
    const res = await getNameVerses(req, params("ar-rahman"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
  });

  it("each verse has ref, arabicText, translation, surahName, and reason", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (typeof url !== "string") return { ok: false };
      if (url.includes("ar.alafasy")) return arabicResp();
      if (url.includes("en.sahih")) return transResp("English translation");
      return { ok: false };
    });

    const req = new NextRequest("http://localhost/api/names/al-alim/verses");
    const res = await getNameVerses(req, params("al-alim"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.length).toBeGreaterThan(0);
    for (const verse of body) {
      expect(verse).toHaveProperty("ref");
      expect(verse).toHaveProperty("arabicText");
      expect(verse).toHaveProperty("translation");
      expect(verse).toHaveProperty("reason");
      expect(verse).toHaveProperty("surahName");
    }
  });

  it("strips footnote markup from AI-fallback verse translations (search returned nothing)", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (typeof url !== "string") return { ok: false };
      // quran.com search finds nothing → the route takes the AI-fallback path.
      if (new URL(url).hostname === "api.quran.com")
        return { ok: true, json: async () => ({ search: { results: [] } }) };
      if (url.includes("ar.alafasy")) return arabicResp();
      if (url.includes("en.sahih"))
        return transResp('And He is the Most Merciful.<sup foot_note="12345">1</sup>');
      return { ok: false };
    });

    const req = new NextRequest("http://localhost/api/names/ar-rahman/verses");
    const res = await getNameVerses(req, params("ar-rahman"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.length).toBeGreaterThan(0);
    for (const verse of body) {
      expect(verse.translation).not.toMatch(/<sup/);
      expect(verse.translation).toBe("And He is the Most Merciful.1");
    }
  });

  it("de-duplicates repeated refs in the AI-fallback verse list", async () => {
    mockCreate.mockReset();
    mockCreate.mockImplementation(async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify([
            { ref: "2:255", reason: "Verse of the Throne manifests Al-Hayy and Al-Qayyum." },
            { ref: "2:255", reason: "The same verse proposed a second time." },
            { ref: "3:18", reason: "Allah witnesses His own oneness." },
            { ref: "59:22", reason: "Enumerates divine attributes directly." },
            { ref: "112:1", reason: "Al-Ahad — pure singularity." },
            { ref: "24:35", reason: "The Light verse expresses An-Nur." },
          ]),
        },
      ],
    }));
    mockFetch.mockImplementation(async (url: string) => {
      if (typeof url !== "string") return { ok: false };
      if (new URL(url).hostname === "api.quran.com")
        return { ok: true, json: async () => ({ search: { results: [] } }) };
      if (url.includes("ar.alafasy")) return arabicResp();
      if (url.includes("en.sahih")) return transResp();
      return { ok: false };
    });

    const req = new NextRequest("http://localhost/api/names/ar-rahman/verses");
    const res = await getNameVerses(req, params("ar-rahman"));
    expect(res.status).toBe(200);
    const body = await res.json();
    const refs = body.map((verse: { ref: string }) => verse.ref);
    expect(refs).toEqual(["2:255", "3:18", "59:22", "112:1", "24:35"]);
    expect(new Set(refs).size).toBe(refs.length);
  });

  // CodeQL js/incomplete-multi-character-sanitization: a single
  // `/<[^>]*>/g` pass leaves `ipt>` from a nested tag and keeps an
  // unterminated `<script` untouched.
  const HOSTILE_TRANSLATION =
    "Allah - there is no deity except Him<scr<script>ipt>alert(1)</script>, the Ever-Living.<script src=x";

  it.each([
    { path: "search", searchResults: [{ verse_key: "2:255" }], edition: "en.sahih" },
    { path: "AI-fallback", searchResults: [], edition: "en.sahih" },
    { path: "edition hydration", searchResults: [{ verse_key: "2:255" }], edition: "tr.diyanet" },
  ])(
    "leaves no angle brackets in $path translations with nested or unterminated tags",
    async ({ searchResults, edition }) => {
      mockGetQuranEdition.mockResolvedValue(edition);
      mockFetch.mockImplementation(async (url: string) => {
        if (typeof url !== "string") return { ok: false };
        if (new URL(url).hostname === "api.quran.com")
          return { ok: true, json: async () => ({ search: { results: searchResults } }) };
        if (url.includes("ar.alafasy")) return arabicResp();
        if (url.includes(edition)) return transResp(HOSTILE_TRANSLATION);
        if (url.includes("en.sahih")) return transResp("English translation");
        return { ok: false };
      });

      const req = new NextRequest("http://localhost/api/names/ar-rahman/verses");
      const res = await getNameVerses(req, params("ar-rahman"));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.length).toBeGreaterThan(0);
      for (const verse of body) {
        expect(verse.translation).not.toMatch(/[<>]/);
        expect(verse.translation).toContain("the Ever-Living.");
      }
    }
  );

  it.each(["en.sahih", "tr.diyanet"])(
    "re-sanitizes a translation cached before the stripTags fix (%s, hydration unavailable)",
    async (edition) => {
      mockGetQuranEdition.mockResolvedValue(edition);
      cacheRows.value = [
        {
          data: JSON.stringify([
            {
              ref: "2:255",
              surah: 2,
              ayah: 255,
              arabicText: "ٱللَّهُ لَآ إِلَٰهَ إِلَّا هُوَ ٱلْحَىُّ ٱلْقَيُّومُ",
              translation: HOSTILE_TRANSLATION,
              surahName: "Al-Baqarah",
              surahNameArabic: "البقرة",
              reason: "The Verse of the Throne names Al-Hayy and Al-Qayyum.",
            },
          ]),
          version: VERSES_VERSION,
          sourceHash: null,
        },
      ];
      mockFetch.mockResolvedValue({ ok: false });

      const req = new NextRequest("http://localhost/api/names/al-hayy/verses");
      const res = await getNameVerses(req, params("al-hayy"));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toHaveLength(1);
      expect(body[0].translation).not.toMatch(/[<>]/);
      expect(body[0].translation).toContain("the Ever-Living.");
    }
  );

  it("quran.com search fetch passes an abort signal so a hung upstream fails fast", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (typeof url !== "string") return { ok: false };
      if (url.includes("ar.alafasy")) return arabicResp();
      if (url.includes("en.sahih")) return transResp();
      return { ok: false };
    });

    const req = new NextRequest("http://localhost/api/names/ar-rahman/verses");
    await getNameVerses(req, params("ar-rahman"));

    const searchCall = mockFetch.mock.calls.find(
      ([url]) => new URL(String(url)).hostname === "api.quran.com"
    );
    expect(searchCall).toBeDefined();
    expect(searchCall?.[1]).toEqual(expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("hydrates verse translation for the requester's edition, not the en.sahih the selection was cached with", async () => {
    mockGetQuranEdition.mockResolvedValue("tr.diyanet");
    mockFetch.mockImplementation(async (url: string) => {
      if (typeof url !== "string") return { ok: false };
      if (url.includes("ar.alafasy")) return arabicResp();
      if (url.includes("tr.diyanet")) return transResp("Türkçe çeviri");
      if (url.includes("en.sahih")) return transResp("English translation");
      return { ok: false };
    });

    const req = new NextRequest("http://localhost/api/names/al-alim/verses");
    const res = await getNameVerses(req, params("al-alim"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.length).toBeGreaterThan(0);
    for (const verse of body) {
      expect(verse.translation).toBe("Türkçe çeviri");
    }
  });

  it("returns 200 with the English reason (never 500) for a non-English locale when every AI call fails", async () => {
    // Reproduces the production outage: with the paid-AI budget spent, every
    // Claude call throws. English pages serve cached content, but a non-English
    // request must still translate each verse reason — that call path had no
    // guard and 500'd the whole response. It must now degrade to the English
    // reason instead.
    mockGetUiLocale.mockResolvedValue("tr");
    mockGetQuranEdition.mockResolvedValue("tr.diyanet");
    mockFetch.mockImplementation(async (url: string) => {
      if (typeof url !== "string") return { ok: false };
      // quran.com search returns real verse keys so selection succeeds with no AI.
      if (new URL(url).hostname === "api.quran.com")
        return {
          ok: true,
          json: async () => ({
            search: { results: [{ verse_key: "2:255" }, { verse_key: "3:18" }] },
          }),
        };
      if (url.includes("ar.alafasy")) return arabicResp();
      if (url.includes("tr.diyanet")) return transResp("Türkçe çeviri");
      if (url.includes("en.sahih")) return transResp("English translation");
      return { ok: false };
    });
    mockCreate.mockReset();
    mockCreate.mockImplementation(async () => {
      throw new Error("provider unavailable");
    });

    const req = new NextRequest("http://localhost/api/names/al-alim/verses");
    const res = await getNameVerses(req, params("al-alim"));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
    for (const verse of body) {
      expect(typeof verse.reason).toBe("string");
      expect(verse.reason.trim().length).toBeGreaterThan(0);
    }
  });

  it("translateReason's prompt carries the shared TANZIH_CONSTRAINT text, not a hardcoded duplicate", async () => {
    mockGetUiLocale.mockResolvedValue("tr");
    mockGetQuranEdition.mockResolvedValue("tr.diyanet");
    mockFetch.mockImplementation(async (url: string) => {
      if (typeof url !== "string") return { ok: false };
      if (url.includes("ar.alafasy")) return arabicResp("هُوَ ٱلسَّلَٰمُ ٱلْمُؤْمِنُ");
      if (url.includes("tr.diyanet")) return transResp("Türkçe çeviri");
      if (url.includes("en.sahih")) return transResp("English translation");
      return { ok: false };
    });
    mockCreate.mockClear();

    const req = new NextRequest("http://localhost/api/names/as-salam/verses");
    const res = await getNameVerses(req, params("as-salam"));
    expect(res.status).toBe(200);

    const translationPrompts = mockCreate.mock.calls
      .map(([arg]) => arg.messages[0].content as string)
      .filter((prompt: string) => prompt.startsWith("Translate the following sentence"));
    expect(translationPrompts.length).toBeGreaterThan(0);
    for (const prompt of translationPrompts) {
      expect(prompt).toContain(TANZIH_CONSTRAINT);
    }
  });
});
