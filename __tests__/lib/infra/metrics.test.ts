import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Counters and the start time live in module state, so each test loads a fresh copy.
async function loadMetrics() {
  vi.resetModules();
  return import("@/lib/infra/metrics");
}

describe("incr", () => {
  it("creates a counter on first use and adds 1 by default", async () => {
    const { incr, counterSnapshot } = await loadMetrics();
    incr("hits");
    expect(counterSnapshot()).toEqual({ hits: 1 });
    incr("hits");
    expect(counterSnapshot()).toEqual({ hits: 2 });
  });

  it("adds the given amount and leaves other counters alone", async () => {
    const { incr, counterSnapshot } = await loadMetrics();
    incr("misses");
    incr("hits", 5);
    incr("hits", 3);
    expect(counterSnapshot()).toEqual({ hits: 8, misses: 1 });
  });
});

describe("counterSnapshot", () => {
  it("returns the counters sorted by name", async () => {
    const { incr, counterSnapshot } = await loadMetrics();
    incr("cache.miss");
    incr("ai.calls");
    incr("cache.hit");
    expect(Object.keys(counterSnapshot())).toEqual(["ai.calls", "cache.hit", "cache.miss"]);
  });

  it("returns a copy that does not change the counters or follow later changes", async () => {
    const { incr, counterSnapshot } = await loadMetrics();
    incr("hits");
    const snapshot = counterSnapshot();

    snapshot.hits = 99;
    expect(counterSnapshot()).toEqual({ hits: 1 });

    incr("hits");
    expect(snapshot.hits).toBe(99);
  });
});

describe("uptimeSeconds", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts whole seconds since the module was loaded", async () => {
    const { uptimeSeconds } = await loadMetrics();
    expect(uptimeSeconds()).toBe(0);
    vi.advanceTimersByTime(1_999);
    expect(uptimeSeconds()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(uptimeSeconds()).toBe(2);
  });
});
