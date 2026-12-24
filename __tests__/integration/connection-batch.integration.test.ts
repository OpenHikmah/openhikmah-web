import { describe, it, expect, beforeEach, vi } from "vitest";
import { sql } from "drizzle-orm";

// Real Postgres (Testcontainers) — only the LLM call is mocked. Both connection
// generation (legacy path) and reason translation funnel through callAIDetailed.
const { mockCallAI, mockCheckCall } = vi.hoisted(() => ({
  mockCallAI: vi.fn(),
  // translateReason's back-translation meaning check (two extra calls per translation).
  mockCheckCall: vi.fn(),
}));
vi.mock("@/lib/ai/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/ai")>();
  // The verification pass fails closed, so its prompt is answered with a verdict
  // array (still routed through mockCallAI so call counts include it).
  const { approveAllVerdicts, isVerificationPrompt } = await import("../test-utils/verification");
  return {
    ...actual,
    // translateReason's back-translation meaning check fails closed, so its two
    // extra prompts go to their own mock (default: approve); mockCallAI keeps
    // counting generation/translation/verification.
    callAI: vi.fn(async (prompt: string) => {
      if (
        prompt.startsWith("Render the following") ||
        prompt.includes("comparing two English sentences")
      )
        return mockCheckCall(prompt);
      return mockCallAI(prompt);
    }),
    callAIDetailed: vi.fn(async (prompt: string) => {
      const text = await mockCallAI(prompt);
      return {
        text: isVerificationPrompt(prompt) ? approveAllVerdicts(prompt) : text,
        usage: { inputTokens: 100, outputTokens: 20 },
        provider: "claude" as const,
        model: "claude-opus-4-7",
      };
    }),
  };
});
vi.stubGlobal(
  "fetch",
  vi.fn(async () => ({ ok: false }))
);

// Count the pacing delays without actually waiting them out.
const { mockSleep } = vi.hoisted(() => ({
  mockSleep: vi.fn(async (_ms: number, _signal?: AbortSignal): Promise<void> => {}),
}));
vi.mock("@/lib/infra/sleep", () => ({
  interruptibleSleep: (ms: number, signal?: AbortSignal) => mockSleep(ms, signal),
}));

import { db } from "@/lib/infra/db";
import { verses, connections, connectionCoverage, aiGenerations } from "@/lib/infra/db/schema";
import { runConnectionBatch } from "@/lib/ai/connection-batch";
import {
  GeminiDailyQuotaError,
  GeminiKeyInvalidError,
  GeminiRateLimitError,
} from "@/lib/ai/gemini-errors";
import { getCoverageReport } from "@/lib/admin/coverage-report";
import { isVerificationPrompt } from "../test-utils/verification";
import { counterSnapshot } from "@/lib/infra/metrics";

async function reset() {
  await db.execute(
    sql`TRUNCATE verses, connections, connection_coverage, ai_generations, rate_limits, word_morphology RESTART IDENTITY CASCADE`
  );
}

async function seed(ref: string) {
  const [s, a] = ref.split(":");
  await db.insert(verses).values({
    ref,
    surah: Number(s),
    ayah: Number(a),
    // Sacred-data rule: plausible Arabic even in fixtures (AGENTS.md §Theological
    // standards). "In the name of God, the Most Gracious, the Most Merciful."
    arabicText: "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ",
    translation: `translation-${ref}`,
  });
}

const hooks = { onProgress: () => {} };

const approveCheck = async (prompt: string) =>
  prompt.startsWith("Render the following") ? "A faithful English rendering." : '{ "same": true }';

beforeEach(async () => {
  mockCheckCall.mockReset().mockImplementation(approveCheck);
  mockCallAI.mockReset();
  mockSleep.mockClear();
  await reset();
});

// Real target-language text: translations are checked for the locale's script.
const TR_REASON = "Bu ayet tahtı ve geniş ilahi bilgiyi anlatır.";
const RU_REASON = "Этот аят описывает трон и обширное божественное знание.";

describe("runConnectionBatch (integration, real Postgres)", () => {
  it("baseline: generates + persists en rows and translates them per locale", async () => {
    await seed("1:1");
    await seed("2:255");
    await seed("3:18");
    // Legacy generation returns a JSON array of refs; translation returns a
    // single localized sentence.
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence"))
        return prompt.includes("into Russian") ? RU_REASON : TR_REASON;
      return JSON.stringify([
        { ref: "2:255", reason: "This verse describes the throne and vast divine knowledge." },
        { ref: "3:18", reason: "Both verses bear witness to the absolute oneness of God." },
      ]);
    });

    const summary = await runConnectionBatch(
      {
        mode: "baseline",
        provider: "claude",
        locales: ["tr", "ru"],
        maxCalls: 500,
        maxCostUsd: 100,
      },
      hooks
    );

    expect(summary.stoppedReason).toBe("completed");
    expect(summary.generated).toBeGreaterThan(0);

    const enRows = await db
      .select()
      .from(connections)
      .where(
        sql`${connections.locale} = 'en' and ${connections.fromRef} = '1:1' and ${connections.kind} = 'thematic'`
      );
    expect(enRows.length).toBe(2);

    const trRows = await db
      .select()
      .from(connections)
      .where(
        sql`${connections.locale} = 'tr' and ${connections.fromRef} = '1:1' and ${connections.kind} = 'thematic'`
      );
    expect(trRows.length).toBe(2);
    expect(trRows[0].reason).toBe(TR_REASON);
    expect(enRows.map((r) => r.toRef).sort()).toEqual(trRows.map((r) => r.toRef).sort());
    expect(trRows.every((r) => r.reviewedAt === null)).toBe(true);

    // Re-run over the same state → no new LLM calls.
    mockCallAI.mockClear();
    const rerun = await runConnectionBatch(
      {
        mode: "baseline",
        provider: "claude",
        locales: ["tr", "ru"],
        maxCalls: 500,
        maxCostUsd: 100,
      },
      hooks
    );
    expect(mockCallAI).not.toHaveBeenCalled();
    expect(rerun.generated).toBe(0);
  });

  it("a translation whose meaning drifted is not persisted, and the gap is retried on the next pass", async () => {
    await seed("1:1");
    await seed("2:255");
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence"))
        return "localized reason text for testing purposes";
      return JSON.stringify([
        { ref: "2:255", reason: "This verse describes the throne and vast divine knowledge." },
      ]);
    });
    // Pass 1: the comparison says the meaning changed.
    mockCheckCall.mockImplementation(async (prompt: string) =>
      prompt.startsWith("Render the following")
        ? "A different claim entirely."
        : '{ "same": false }'
    );
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const pass1 = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    errSpy.mockRestore();

    expect(pass1.generated).toBeGreaterThan(0);
    expect(pass1.translated).toBe(0);
    expect(
      await db
        .select()
        .from(connections)
        .where(sql`${connections.locale} = 'tr'`)
    ).toHaveLength(0);
    expect(
      (
        await db
          .select()
          .from(connections)
          .where(sql`${connections.locale} = 'en'`)
      ).length
    ).toBeGreaterThan(0);

    // Pass 2: the check now approves; the same gap is translated, English is not regenerated.
    mockCheckCall.mockImplementation(approveCheck);
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence"))
        return "localized reason text for testing purposes";
      throw new Error("unexpected generation call - English rows already exist");
    });
    const pass2 = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    expect(pass2.generated).toBe(0);
    expect(pass2.translated).toBeGreaterThan(0);
    expect(
      (
        await db
          .select()
          .from(connections)
          .where(sql`${connections.locale} = 'tr'`)
      ).length
    ).toBeGreaterThan(0);
  });

  it("spend guard: a budget that pays for the translation but not its meaning check persists no translation and stops cleanly", async () => {
    await seed("1:1");
    await seed("2:255");
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence"))
        return "localized reason text for testing purposes";
      return JSON.stringify([
        { ref: "2:255", reason: "This verse describes the throne and vast divine knowledge." },
      ]);
    });
    // generation (1) + English verification (2) + translation (3); the check has no call left.
    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: ["tr"], maxCalls: 3, maxCostUsd: 100 },
      hooks
    );

    expect(summary.stoppedReason).toBe("call-budget");
    expect(summary.cellsFailed).toBe(0);
    expect(mockCheckCall).not.toHaveBeenCalled();
    expect(
      await db
        .select()
        .from(connections)
        .where(sql`${connections.locale} = 'tr'`)
    ).toHaveLength(0);
  });

  it("a junk translation (model refusal) is not persisted and the gap is retried on the next pass", async () => {
    await seed("1:1");
    await seed("2:255");
    await seed("3:18");

    // Pass 1: English generates fine, but every translation call refuses.
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence"))
        return "I'm sorry, but I can't help with that.";
      return JSON.stringify([
        { ref: "2:255", reason: "This verse describes the throne and vast divine knowledge." },
        { ref: "3:18", reason: "Both verses bear witness to the absolute oneness of God." },
      ]);
    });

    const pass1 = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    expect(pass1.stoppedReason).toBe("completed");
    const trAfterPass1 = await db
      .select()
      .from(connections)
      .where(sql`${connections.locale} = 'tr'`);
    expect(trAfterPass1).toHaveLength(0);

    // Pass 2: translation now succeeds — the still-open gap is picked up, no
    // regeneration of the English rows.
    mockCallAI.mockReset();
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence"))
        return "localized reason text for testing purposes";
      throw new Error("unexpected generation call — English rows already exist");
    });
    const pass2 = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    expect(pass2.generated).toBe(0);
    const trAfterPass2 = await db
      .select()
      .from(connections)
      .where(sql`${connections.locale} = 'tr'`);
    expect(trAfterPass2.length).toBeGreaterThan(0);
    expect(
      trAfterPass2.every((r) => r.reason === "localized reason text for testing purposes")
    ).toBe(true);
  });

  it("stops translating the cell when Stop aborts a translation in flight", async () => {
    await seed("1:1");
    await seed("2:255");
    await seed("3:18");
    const ac = new AbortController();
    let translations = 0;
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence")) {
        translations++;
        ac.abort();
        throw new DOMException("Request was aborted.", "AbortError");
      }
      return JSON.stringify([
        { ref: "2:255", reason: "This verse describes the throne and vast divine knowledge." },
        { ref: "3:18", reason: "Both verses bear witness to the absolute oneness of God." },
      ]);
    });

    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks,
      ac.signal
    );

    expect(summary.stoppedReason).toBe("cancelled");
    expect(translations).toBe(1);
    // The interrupted cell is not written up as done.
    const coverage = await db.select().from(connectionCoverage);
    expect(coverage.filter((row) => row.lastAttemptAt !== null)).toEqual([]);
  });

  it("counts translations already saved when Stop aborts a later one in the same cell", async () => {
    await seed("1:1");
    await seed("2:255");
    await seed("3:18");
    const ac = new AbortController();
    let translations = 0;
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence")) {
        translations++;
        if (translations === 1) return "localized reason text for testing purposes";
        ac.abort();
        throw new DOMException("Request was aborted.", "AbortError");
      }
      return JSON.stringify([
        { ref: "2:255", reason: "This verse describes the throne and vast divine knowledge." },
        { ref: "3:18", reason: "Both verses bear witness to the absolute oneness of God." },
      ]);
    });

    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks,
      ac.signal
    );

    expect(summary.stoppedReason).toBe("cancelled");
    const saved = await db
      .select()
      .from(connections)
      .where(sql`${connections.locale} = 'tr'`);
    expect(saved).toHaveLength(1);
    expect(summary.translated).toBe(1);
    // The interrupted cell is still not written up as done.
    const coverage = await db.select().from(connectionCoverage);
    expect(coverage.filter((row) => row.lastAttemptAt !== null)).toEqual([]);
  });

  it("stops immediately with reason 'cancelled' when the signal is already aborted", async () => {
    await seed("1:1");
    await seed("2:255");
    mockCallAI.mockResolvedValue(
      JSON.stringify([{ ref: "2:255", reason: "A well-formed placeholder reason for this test." }])
    );

    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks,
      AbortSignal.abort()
    );

    expect(summary.stoppedReason).toBe("cancelled");
    expect(summary.cellsProcessed).toBe(0);
    expect(mockCallAI).not.toHaveBeenCalled();
  });

  it("topup: marks a cell exhausted when generation returns nothing new, then skips it", async () => {
    await seed("1:1");
    await seed("2:255");
    // Pre-seed one en connection so topup has an excludeRefs set.
    await db.insert(connections).values({
      fromRef: "1:1",
      toRef: "2:255",
      kind: "thematic",
      reason: "existing",
      locale: "en",
    });
    // Generation returns an empty array → nothing new.
    mockCallAI.mockResolvedValue(JSON.stringify([]));

    const first = await runConnectionBatch(
      { mode: "topup", provider: "claude", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    expect(first.exhausted).toBeGreaterThanOrEqual(1);

    const cov = await db
      .select()
      .from(connectionCoverage)
      .where(
        sql`${connectionCoverage.fromRef} = '1:1' and ${connectionCoverage.kind} = 'thematic'`
      );
    expect(cov).toHaveLength(1);
    expect(cov[0].exhaustedAt).not.toBeNull();

    // Second topup run → the exhausted cell is not revisited.
    mockCallAI.mockClear();
    await runConnectionBatch(
      { mode: "topup", provider: "claude", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    const calledForCell = mockCallAI.mock.calls.some(([p]) => String(p).includes("1:1"));
    expect(calledForCell).toBe(false);
  });

  it("spend guard: stops at maxCalls and commits completed work", async () => {
    for (const r of ["1:1", "1:2", "1:3", "2:1"]) await seed(r);
    mockCallAI.mockResolvedValue(
      JSON.stringify([{ ref: "2:1", reason: "A well-formed placeholder reason for this test." }])
    );

    // Two calls pay for one cell's generation + its verification.
    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: [], maxCalls: 2, maxCostUsd: 100 },
      hooks
    );

    expect(summary.stoppedReason).toBe("call-budget");
    expect(summary.callsUsed).toBe(2);
    // The one processed cell's rows + coverage row are committed.
    expect((await db.select().from(connections)).length).toBeGreaterThan(0);
    expect((await db.select().from(connectionCoverage)).length).toBeGreaterThanOrEqual(1);
    expect((await db.select().from(aiGenerations)).length).toBeGreaterThanOrEqual(1);
  });

  it("spend guard: a budget that pays for generation but not verification persists nothing for that cell", async () => {
    for (const r of ["1:1", "2:1"]) await seed(r);
    mockCallAI.mockResolvedValue(
      JSON.stringify([{ ref: "2:1", reason: "A well-formed placeholder reason for this test." }])
    );

    const lines: string[] = [];
    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: [], maxCalls: 1, maxCostUsd: 100 },
      { onProgress: (l) => lines.push(l) }
    );

    // A clean budget stop, not a cell failure — and no unverified edge saved.
    expect(summary.stoppedReason).toBe("call-budget");
    expect(summary.cellsFailed).toBe(0);
    expect(await db.select().from(connections)).toHaveLength(0);
    expect(lines.some((l) => l.includes("budget exhausted before verifying"))).toBe(true);
  });

  it("verifier error: nothing is persisted, the cell is recorded as failed, and the next pass retries it", async () => {
    await seed("1:1");
    await seed("2:255");
    const generated = JSON.stringify([
      { ref: "2:255", reason: "This verse describes the throne and vast divine knowledge." },
    ]);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // Pass 1: generation works, the verifier is down.
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (isVerificationPrompt(prompt)) throw new Error("503 verifier unavailable");
      return generated;
    });
    const pass1 = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    errSpy.mockRestore();

    expect(pass1.generated).toBe(0);
    expect(pass1.cellsFailed).toBeGreaterThan(0);
    expect(pass1.stoppedReason).toBe("error");
    expect(await db.select().from(connections)).toHaveLength(0);
    // 2:255's only candidate is itself (filtered), so only the 1:1 cells reach the verifier.
    const failed = (await db.select().from(connectionCoverage)).filter((c) => c.fromRef === "1:1");
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.every((c) => c.lastError?.includes("503 verifier unavailable"))).toBe(true);

    // Pass 2: the verifier is back — the same cells are generated and verified.
    mockCallAI.mockReset();
    mockCallAI.mockResolvedValue(generated);
    const pass2 = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    expect(pass2.generated).toBeGreaterThan(0);
    expect((await db.select().from(connections)).length).toBeGreaterThan(0);
  });

  it("spend guard: refuses the call that would cross maxCostUsd (no overspend)", async () => {
    for (const r of ["1:1", "2:255"]) await seed(r);
    mockCallAI.mockResolvedValue(JSON.stringify([{ ref: "2:255", reason: "x" }]));

    // One generation call costs ~$0.019 (DEFAULT_TOKENS at the claude-opus-4-7
    // rate). A ceiling below that must stop the run before any request.
    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: [], maxCalls: 500, maxCostUsd: 0.001 },
      hooks
    );

    expect(summary.stoppedReason).toBe("cost-budget");
    expect(summary.callsUsed).toBe(0);
    expect(summary.costUsd).toBe(0);
    expect(mockCallAI).not.toHaveBeenCalled();
    expect(await db.select().from(connections)).toHaveLength(0);
  });

  it("spend guard: translations cannot push a cell past maxCalls", async () => {
    await seed("1:1");
    await seed("2:255");
    await seed("3:18");
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence"))
        return "localized reason text for testing purposes";
      return JSON.stringify([
        { ref: "2:255", reason: "This verse describes the throne and vast divine knowledge." },
        { ref: "3:18", reason: "Both verses bear witness to the absolute oneness of God." },
      ]);
    });

    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: ["tr", "ru"], maxCalls: 1, maxCostUsd: 100 },
      hooks
    );

    // One generation call, then the budget is spent — no translation calls.
    expect(summary.callsUsed).toBe(1);
    expect(summary.stoppedReason).toBe("call-budget");
    expect(summary.translated).toBe(0);
    const translateCalls = mockCallAI.mock.calls.filter(([p]) =>
      String(p).startsWith("Translate the following sentence")
    );
    expect(translateCalls).toHaveLength(0);
    const nonEnRows = await db
      .select()
      .from(connections)
      .where(sql`${connections.locale} <> 'en'`);
    expect(nonEnRows).toHaveLength(0);
  });

  it("provider down: aborts fast and reports the reason instead of a green empty run", async () => {
    await seed("1:1");
    await seed("2:255");
    await seed("3:18");
    mockCallAI.mockRejectedValue(new Error("[GoogleGenerativeAI Error] 429 Too Many Requests"));

    const lines: string[] = [];
    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: [], maxCalls: 500, maxCostUsd: 100 },
      { onProgress: (l) => lines.push(l) }
    );

    expect(summary.stoppedReason).toBe("error");
    expect(summary.error).toContain("consecutive cell failures");
    expect(summary.error).toContain("429 Too Many Requests");
    expect(summary.generated).toBe(0);
    // Fail-fast: it stops after ~5 cells, not all 9.
    expect(summary.cellsProcessed).toBeLessThanOrEqual(6);
    expect(summary.cellsFailed).toBeGreaterThanOrEqual(5);
    expect(lines.some((l) => l.includes("FAILED:") && l.includes("429"))).toBe(true);
  });

  it("all cells fail below the fail-fast threshold: run is still marked error, not completed", async () => {
    await seed("1:1");
    mockCallAI.mockRejectedValue(new Error("bad api key"));

    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );

    // 1 verse = 3 cells, all fail — under FAIL_FAST_THRESHOLD, so the post-loop
    // promotion is what catches it.
    expect(summary.cellsProcessed).toBe(3);
    expect(summary.cellsFailed).toBe(3);
    expect(summary.stoppedReason).toBe("error");
    expect(summary.error).toContain("0 generated");
    expect(summary.lastError).toBe("bad api key");
  });

  it("a failed coverage write while recording a cell failure is logged and metered, and does not abort the run", async () => {
    await seed("1:1");
    mockCallAI.mockRejectedValue(new Error("bad api key"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const realInsert = db.insert.bind(db);
    const insertSpy = vi.spyOn(db, "insert").mockImplementation(((table: unknown) =>
      table === connectionCoverage
        ? {
            values: () => ({
              onConflictDoUpdate: () => Promise.reject(new Error("coverage down")),
            }),
          }
        : realInsert(table as never)) as never);
    const before = counterSnapshot()["connection_batch_coverage_write_failed"] ?? 0;

    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    insertSpy.mockRestore();

    expect(summary.cellsFailed).toBe(3);
    expect(counterSnapshot()["connection_batch_coverage_write_failed"]).toBe(before + 3);
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining("recording the failure of"),
      expect.any(Error)
    );
    errSpy.mockRestore();
  });

  it("daily quota: ends the pass 'quota-daily' without a cell failure or fail-fast", async () => {
    for (const r of ["1:1", "2:255", "3:18"]) await seed(r);
    mockCallAI.mockRejectedValue(
      new GeminiDailyQuotaError({ cls: "daily", status: 429, raw: "PerDay" })
    );

    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );

    expect(summary.stoppedReason).toBe("quota-daily");
    expect(summary.generated).toBe(0);
    expect(summary.cellsFailed).toBe(0);
    // Stops at the first cell — no fail-fast draining of the work list.
    expect(summary.cellsProcessed).toBe(0);
    expect((await db.select().from(connections)).length).toBe(0);
    // The quota hit is not recorded as a coverage last_error.
    expect((await db.select().from(connectionCoverage)).length).toBe(0);
  });

  it("invalid key: ends the pass 'key-invalid' without a cell failure or fail-fast", async () => {
    for (const r of ["1:1", "2:255", "3:18"]) await seed(r);
    mockCallAI.mockRejectedValue(
      new GeminiKeyInvalidError({ cls: "key-invalid", status: 400, raw: "API_KEY_INVALID" })
    );

    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );

    expect(summary.stoppedReason).toBe("key-invalid");
    expect(summary.generated).toBe(0);
    expect(summary.cellsFailed).toBe(0);
    expect(summary.cellsProcessed).toBe(0);
    expect((await db.select().from(connections)).length).toBe(0);
    expect((await db.select().from(connectionCoverage)).length).toBe(0);
  });

  it("baseline picks up cells whose translations were never finished — no new generation", async () => {
    await seed("1:1");
    await seed("2:255");
    // Both refs in every response → each verse gets the other as a connection,
    // so after pass 1 every cell has English coverage (self-refs are filtered).
    mockCallAI.mockResolvedValue(
      JSON.stringify([
        { ref: "1:1", reason: "A well-formed reason connecting these two verses directly." },
        { ref: "2:255", reason: "A well-formed reason connecting these two verses directly." },
      ])
    );

    // Pass 1: generate English only (no target locales).
    await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    const enCount = (
      await db
        .select()
        .from(connections)
        .where(sql`${connections.locale} = 'en'`)
    ).length;
    expect(enCount).toBeGreaterThan(0);

    // Pass 2: same mode, now with a target locale. The English cell must be
    // revisited as translate-only — only translation prompts, no generation.
    mockCallAI.mockReset();
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (!prompt.startsWith("Translate the following sentence")) {
        throw new Error(
          `unexpected generation call in translate-only pass: ${prompt.slice(0, 40)}`
        );
      }
      return "localized text for testing purposes";
    });
    const pass2 = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );

    expect(pass2.generated).toBe(0);
    expect(pass2.cellsFailed).toBe(0);
    expect(pass2.translated).toBe(enCount);
    const trCount = (
      await db
        .select()
        .from(connections)
        .where(sql`${connections.locale} = 'tr'`)
    ).length;
    expect(trCount).toBe(enCount);

    // Pass 3: fully translated now → nothing to do, no calls.
    mockCallAI.mockClear();
    const pass3 = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    expect(mockCallAI).not.toHaveBeenCalled();
    expect(pass3.generated).toBe(0);
    expect(pass3.translated).toBe(0);
  });

  it("a flagged translation is settled: it is neither a gap nor re-translated on later passes (issue #747)", async () => {
    await seed("1:1");
    await seed("2:255");
    mockCallAI.mockResolvedValue(
      JSON.stringify([
        { ref: "1:1", reason: "A well-formed reason connecting these two verses directly." },
        { ref: "2:255", reason: "A well-formed reason connecting these two verses directly." },
      ])
    );
    await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );

    mockCallAI.mockReset();
    mockCallAI.mockResolvedValue("localized text for testing purposes");
    const translate = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    expect(translate.translated).toBeGreaterThan(0);

    // Moderation hides every translation (verify job / admin flag).
    await db.execute(sql`UPDATE connections SET status = 'flagged' WHERE locale = 'tr'`);

    mockCallAI.mockClear();
    mockCheckCall.mockClear();
    const after = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );

    expect(after.translated).toBe(0);
    expect(after.cellsProcessed).toBe(0);
    expect(mockCallAI).not.toHaveBeenCalled();
    expect(mockCheckCall).not.toHaveBeenCalled();
    const stillFlagged = await db
      .select()
      .from(connections)
      .where(sql`${connections.locale} = 'tr' AND ${connections.status} = 'flagged'`);
    expect(stillFlagged.length).toBeGreaterThan(0);
  });

  it("a retired translation stays settled while a genuinely missing one in another cell is still translated (issue #747)", async () => {
    for (const r of ["1:1", "2:255", "3:18"]) await seed(r);
    const opts = {
      mode: "baseline" as const,
      provider: "gemini" as const,
      locales: ["tr" as const],
      maxCalls: 500,
      maxCostUsd: 100,
    };
    mockCallAI.mockImplementation(async (prompt: string) =>
      prompt.startsWith("Translate the following sentence")
        ? TR_REASON
        : JSON.stringify([
            { ref: "2:255", reason: "A well-formed reason connecting these two verses directly." },
            { ref: "3:18", reason: "A well-formed reason connecting these two verses directly." },
          ])
    );
    await runConnectionBatch(opts, hooks);

    const tr = (from: string) =>
      sql`${connections.fromRef} = ${from} AND ${connections.kind} = 'thematic' AND ${connections.locale} = 'tr'`;
    expect((await db.select().from(connections).where(tr("1:1"))).length).toBe(1);
    expect((await db.select().from(connections).where(tr("2:255"))).length).toBe(1);

    // One cell's translation is hidden by moderation; another cell's is genuinely missing.
    await db.execute(
      sql`UPDATE connections SET status = 'retired' WHERE from_ref = '1:1' AND kind = 'thematic' AND locale = 'tr'`
    );
    await db.execute(
      sql`DELETE FROM connections WHERE from_ref = '2:255' AND kind = 'thematic' AND locale = 'tr'`
    );

    mockCallAI.mockClear();
    const after = await runConnectionBatch(opts, hooks);
    expect(after.translated).toBe(1);
    // Only the missing translation is paid for; the retired one costs no call.
    const translateCalls = mockCallAI.mock.calls.filter(([prompt]) =>
      String(prompt).startsWith("Translate the following sentence")
    );
    expect(translateCalls).toHaveLength(1);

    const retired = await db.select().from(connections).where(tr("1:1"));
    expect(retired.map((r) => r.status)).toEqual(["retired"]);
    const refilled = await db.select().from(connections).where(tr("2:255"));
    expect(refilled.map((r) => r.status)).toEqual(["active"]);
  });

  it("per-minute retries exhausted: ends the pass 'rate-limited' so the loop rotates, not a fail-fast error (issue #567 C1)", async () => {
    for (const r of ["1:1", "2:255", "3:18"]) await seed(r);
    mockCallAI.mockRejectedValue(
      new GeminiRateLimitError({ cls: "per-minute", status: 429, raw: "PerMinute" }, 6)
    );

    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );

    expect(summary.stoppedReason).toBe("rate-limited");
    expect(summary.generated).toBe(0);
    expect(summary.cellsFailed).toBe(0);
    // Stops at the first cell — no fail-fast draining of the work list, same
    // as the quota-daily/key-invalid clean-stop paths above.
    expect(summary.cellsProcessed).toBe(0);
    expect((await db.select().from(connections)).length).toBe(0);
    expect((await db.select().from(connectionCoverage)).length).toBe(0);
  });

  it("a per-minute rate limit on a translation call ends the pass 'rate-limited' instead of being swallowed", async () => {
    for (const r of ["1:1", "2:255", "3:18"]) await seed(r);
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence")) {
        throw new GeminiRateLimitError({ cls: "per-minute", status: 429, raw: "PerMinute" }, 6);
      }
      return JSON.stringify([
        { ref: "2:255", reason: "This verse describes the throne and vast divine knowledge." },
        { ref: "3:18", reason: "Both verses bear witness to the absolute oneness of God." },
      ]);
    });

    const summary = await runConnectionBatch(
      { mode: "baseline", provider: "gemini", locales: ["tr"], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );

    expect(summary.stoppedReason).toBe("rate-limited");
    expect(summary.cellsFailed).toBe(0);
  });

  it("callDelayMs: exactly one delay between consecutive real LLM requests", async () => {
    await seed("1:1");
    await seed("2:255");
    // Each cell generates one English connection and then translates it once.
    // The pacer must leave exactly one delay in each gap between consecutive
    // real requests — i.e. (requests - 1) — with no double-delay across the
    // generation → first-translation boundary.
    mockCallAI.mockImplementation(async (prompt: string) => {
      if (prompt.startsWith("Translate the following sentence"))
        return "localized text for testing purposes";
      return JSON.stringify([
        { ref: "1:1", reason: "A well-formed reason connecting these two verses directly." },
        { ref: "2:255", reason: "A well-formed reason connecting these two verses directly." },
      ]);
    });

    const summary = await runConnectionBatch(
      {
        mode: "baseline",
        provider: "gemini",
        locales: ["tr"],
        maxCalls: 500,
        maxCostUsd: 100,
        callDelayMs: 5,
      },
      hooks
    );

    expect(summary.stoppedReason).toBe("completed");
    expect(summary.generated).toBeGreaterThan(0);
    expect(summary.translated).toBe(summary.generated);
    // Each translation also makes two paced meaning-check calls.
    const realRequests = mockCallAI.mock.calls.length + mockCheckCall.mock.calls.length;
    expect(mockSleep).toHaveBeenCalledTimes(realRequests - 1);
  });

  it("callDelayMs: a paced run still completes", async () => {
    await seed("1:1");
    mockCallAI.mockResolvedValue(
      JSON.stringify([{ ref: "2:255", reason: "A well-formed placeholder reason for this test." }])
    );
    await seed("2:255");

    const summary = await runConnectionBatch(
      {
        mode: "baseline",
        provider: "gemini",
        locales: [],
        maxCalls: 500,
        maxCostUsd: 100,
        callDelayMs: 5,
      },
      hooks
    );
    expect(summary.stoppedReason).toBe("completed");
    expect(summary.generated).toBeGreaterThan(0);
  });

  it("resumability: a second run picks up cells the budget-stopped run did not reach", async () => {
    for (const r of ["1:1", "1:2", "2:1"]) await seed(r);
    mockCallAI.mockResolvedValue(
      JSON.stringify([{ ref: "2:1", reason: "A well-formed placeholder reason for this test." }])
    );

    await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: [], maxCalls: 2, maxCostUsd: 100 },
      hooks
    );
    const afterFirst = (await db.selectDistinct({ f: connections.fromRef }).from(connections))
      .length;

    await runConnectionBatch(
      { mode: "baseline", provider: "claude", locales: [], maxCalls: 500, maxCostUsd: 100 },
      hooks
    );
    const afterSecond = (await db.selectDistinct({ f: connections.fromRef }).from(connections))
      .length;
    expect(afterSecond).toBeGreaterThanOrEqual(afterFirst);
  });
});

describe("getCoverageReport (integration, real Postgres)", () => {
  it("reports missing counts, surah rollup, exhausted counts and a missing sample", async () => {
    await seed("1:1");
    await seed("1:2");
    await db.insert(connections).values([
      { fromRef: "1:1", toRef: "2:255", kind: "thematic", reason: "r", locale: "en" },
      { fromRef: "1:1", toRef: "2:255", kind: "thematic", reason: "r-tr", locale: "tr" },
    ]);
    await db.insert(connectionCoverage).values({
      fromRef: "1:2",
      kind: "root",
      locale: "en",
      exhaustedAt: new Date(),
    });

    const report = await getCoverageReport({ kind: "thematic", locale: "en" });

    expect(report.totalVerses).toBe(6236);
    const enThematic = report.matrix.find((c) => c.kind === "thematic" && c.locale === "en")!;
    expect(enThematic.covered).toBe(1);
    expect(enThematic.missing).toBe(6235);

    const enRootExhausted = report.matrix.find((c) => c.kind === "root" && c.locale === "en")!;
    expect(enRootExhausted.exhausted).toBe(1);

    const surah1 = report.surahs.find((s) => s.surah === 1)!;
    expect(surah1.thematic).toBe(1);
    expect(report.missingSample).toContain("1:2");
    expect(report.missingSample).not.toContain("1:1");
  });
});
