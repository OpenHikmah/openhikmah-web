import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { useAudioStore, type AudioVerse } from "@/store/audio";
import { usePreferencesStore } from "@/store/preferences";
import { DEFAULT_RECITER } from "@/lib/quran/audio";

const verseA: AudioVerse = { ref: "2:255", surah: 2, ayah: 255, surahName: "Al-Baqarah" };
const verseB: AudioVerse = { ref: "1:1", surah: 1, ayah: 1, surahName: "Al-Fatiha" };
const verseC: AudioVerse = { ref: "112:1", surah: 112, ayah: 1, surahName: "Al-Ikhlas" };

// jsdom's HTMLMediaElement.play()/pause()/load() are stubs that throw "not
// implemented" — replace them with controllable mocks so tests can decide
// exactly when a play() promise settles (needed to exercise the playGen
// race guard, which depends on settlement order).
let pendingPlays: Array<{ resolve: () => void; reject: (e: unknown) => void }>;

// The module-level Audio instance (store/audio.ts's `_audio`) is created once
// and reused for the whole file — capture it via a constructor spy so tests
// can dispatch real `error`/`ended` events on it directly, the same way a
// browser would, rather than reaching into the store's private closures.
// `store/audio.ts` also constructs a second, hidden `Audio` for verse
// prefetching (`_prefetchAudio`) — both are singletons, each constructed
// once for the whole file and reused (`.src` reassigned) on every later
// call, so capture each by construction order rather than per-test.
let capturedAudioEl: HTMLAudioElement | null = null;
let capturedPrefetchEl: HTMLAudioElement | null = null;
const RealAudio = window.Audio;

beforeEach(() => {
  pendingPlays = [];
  window.HTMLMediaElement.prototype.play = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        pendingPlays.push({ resolve, reject });
      })
  );
  window.HTMLMediaElement.prototype.pause = vi.fn();
  window.HTMLMediaElement.prototype.load = vi.fn();
  // Re-installed each test (restored by afterEach's restoreAllMocks) — but
  // store/audio.ts's module-level `_audio`/`_prefetchAudio` are each only
  // ever constructed once for the whole file, so the captured refs naturally
  // stay set after that.
  vi.spyOn(window, "Audio").mockImplementation(function (...args: unknown[]) {
    const el = new (RealAudio as unknown as new (...a: unknown[]) => HTMLAudioElement)(...args);
    if (!capturedAudioEl) capturedAudioEl = el;
    else if (!capturedPrefetchEl) capturedPrefetchEl = el;
    return el;
  } as unknown as typeof Audio);

  useAudioStore.setState({
    currentRef: null,
    currentSurahName: null,
    isPlaying: false,
    isLoading: false,
    queue: [],
    queueIndex: 0,
  });
  usePreferencesStore.setState({ reciter: DEFAULT_RECITER });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("audio store", () => {
  it("playVerse synchronously sets the current verse, playing, and loading state", () => {
    useAudioStore.getState().playVerse(verseA);
    const s = useAudioStore.getState();
    expect(s.currentRef).toBe("2:255");
    expect(s.currentSurahName).toBe("Al-Baqarah");
    expect(s.isPlaying).toBe(true);
    expect(s.isLoading).toBe(true);
    expect(s.queue).toEqual([verseA]);
    expect(s.queueIndex).toBe(0);
  });

  it("playVerse clears isLoading once play() resolves", async () => {
    useAudioStore.getState().playVerse(verseA);
    pendingPlays[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(useAudioStore.getState().isLoading).toBe(false);
    expect(useAudioStore.getState().isPlaying).toBe(true);
  });

  it("playVerse clears isPlaying and isLoading if play() rejects (e.g. autoplay blocked)", async () => {
    useAudioStore.getState().playVerse(verseA);
    pendingPlays[0].reject(new Error("NotAllowedError"));
    await Promise.resolve();
    await Promise.resolve();
    expect(useAudioStore.getState().isPlaying).toBe(false);
    expect(useAudioStore.getState().isLoading).toBe(false);
  });

  it("playGraph queues all verses starting at the first, and clears isLoading on resolve", async () => {
    useAudioStore.getState().playGraph([verseA, verseB, verseC]);
    let s = useAudioStore.getState();
    expect(s.currentRef).toBe("2:255");
    expect(s.queue).toEqual([verseA, verseB, verseC]);
    expect(s.queueIndex).toBe(0);

    pendingPlays[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    s = useAudioStore.getState();
    expect(s.isLoading).toBe(false);
  });

  it("playGraph is a no-op for an empty verse list", () => {
    const before = useAudioStore.getState();
    useAudioStore.getState().playGraph([]);
    expect(useAudioStore.getState()).toEqual(before);
  });

  it("a stale play() resolution does not clobber state from a newer play() call (playGen race guard)", async () => {
    // Rapidly switch tracks before the first play() settles — mirrors a user
    // skipping tracks faster than playback can start. B is still loading when
    // A's stale promise settles: this is the only ordering where the guard's
    // effect is observable — if settled in the other order, isLoading would
    // land on the same value (false) whether or not the guard exists.
    useAudioStore.getState().playVerse(verseA);
    useAudioStore.getState().playVerse(verseB);
    expect(pendingPlays).toHaveLength(2);
    expect(useAudioStore.getState().isLoading).toBe(true);

    // The stale (A) call settles first, while B is still loading. Without the
    // playGen check, A's .then would incorrectly clear isLoading for B's
    // still-in-flight play().
    pendingPlays[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(useAudioStore.getState()).toMatchObject({ currentRef: "1:1", isLoading: true });

    // B's own play() now settles — this is what should actually clear isLoading.
    pendingPlays[1].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(useAudioStore.getState()).toMatchObject({ currentRef: "1:1", isLoading: false });
  });

  it("a stale settlement through next() does not clobber state from a newer next() call", async () => {
    useAudioStore.getState().playGraph([verseA, verseB, verseC]);
    pendingPlays[0].resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Two rapid next() calls before either play() settles.
    useAudioStore.getState().next(); // -> verseB, token N
    useAudioStore.getState().next(); // -> verseC, token N+1 (stale: pendingPlays[2])
    expect(pendingPlays).toHaveLength(3);
    expect(useAudioStore.getState()).toMatchObject({ currentRef: "112:1", isLoading: true });

    // The stale (verseB) call settles first — must not clear isLoading for verseC.
    pendingPlays[1].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(useAudioStore.getState()).toMatchObject({ currentRef: "112:1", isLoading: true });

    pendingPlays[2].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(useAudioStore.getState()).toMatchObject({ currentRef: "112:1", isLoading: false });
  });

  it("a stale play() rejection does not clobber isPlaying/isLoading from a newer call", async () => {
    useAudioStore.getState().playVerse(verseA);
    useAudioStore.getState().playVerse(verseB);

    // Newer call succeeds and is actively playing.
    pendingPlays[1].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(useAudioStore.getState()).toMatchObject({ isPlaying: true, isLoading: false });

    // Stale call's play() promise rejects after the fact — must not stop playback.
    pendingPlays[0].reject(new Error("stale"));
    await Promise.resolve();
    await Promise.resolve();
    expect(useAudioStore.getState()).toMatchObject({
      currentRef: "1:1",
      isPlaying: true,
      isLoading: false,
    });
  });

  it("next() advances the queue and clears isLoading once settled", async () => {
    useAudioStore.getState().playGraph([verseA, verseB, verseC]);
    pendingPlays[0].resolve();
    await Promise.resolve();
    await Promise.resolve();

    useAudioStore.getState().next();
    let s = useAudioStore.getState();
    expect(s.currentRef).toBe("1:1");
    expect(s.queueIndex).toBe(1);
    expect(s.isLoading).toBe(true);

    pendingPlays[1].resolve();
    await Promise.resolve();
    await Promise.resolve();
    s = useAudioStore.getState();
    expect(s.isLoading).toBe(false);
  });

  it("next() at the end of the queue stops playback instead of advancing", async () => {
    useAudioStore.getState().playVerse(verseA); // single-item queue
    pendingPlays[0].resolve();
    await Promise.resolve();
    await Promise.resolve();

    useAudioStore.getState().next();
    const s = useAudioStore.getState();
    expect(s.currentRef).toBeNull();
    expect(s.isPlaying).toBe(false);
    expect(s.queue).toEqual([]);
  });

  it("prev() moves back through the queue", async () => {
    useAudioStore.getState().playGraph([verseA, verseB, verseC]);
    pendingPlays[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    useAudioStore.getState().next();
    pendingPlays[1].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(useAudioStore.getState().currentRef).toBe("1:1");

    useAudioStore.getState().prev();
    expect(useAudioStore.getState().currentRef).toBe("2:255");
    expect(useAudioStore.getState().queueIndex).toBe(0);
  });

  it("next() and prev() from a paused state mark playback as playing", async () => {
    useAudioStore.getState().playGraph([verseA, verseB, verseC]);
    pendingPlays[0].resolve();
    await Promise.resolve();
    await Promise.resolve();

    useAudioStore.getState().pause();
    useAudioStore.getState().next();
    expect(useAudioStore.getState().isPlaying).toBe(true);

    useAudioStore.getState().pause();
    useAudioStore.getState().prev();
    expect(useAudioStore.getState().isPlaying).toBe(true);
  });

  it("prev() at the start of the queue is a no-op", () => {
    useAudioStore.getState().playVerse(verseA);
    useAudioStore.getState().prev();
    expect(useAudioStore.getState().currentRef).toBe("2:255");
    expect(useAudioStore.getState().queueIndex).toBe(0);
  });

  it("_onEnded advances to the next track (used as the <audio> onended handler)", async () => {
    useAudioStore.getState().playGraph([verseA, verseB]);
    pendingPlays[0].resolve();
    await Promise.resolve();
    await Promise.resolve();

    useAudioStore.getState()._onEnded();
    expect(useAudioStore.getState().currentRef).toBe("1:1");
  });

  it("resume() sets isPlaying once play() resolves", async () => {
    useAudioStore.getState().playVerse(verseA); // creates the module-level Audio instance
    pendingPlays[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    useAudioStore.getState().pause();
    expect(useAudioStore.getState().isPlaying).toBe(false);

    useAudioStore.getState().resume();
    expect(pendingPlays).toHaveLength(2);
    pendingPlays[1].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(useAudioStore.getState().isPlaying).toBe(true);
  });

  it("pause() stops playback state without clearing the queue", () => {
    useAudioStore.getState().playVerse(verseA);
    useAudioStore.getState().pause();
    const s = useAudioStore.getState();
    expect(s.isPlaying).toBe(false);
    expect(s.currentRef).toBe("2:255");
    expect(window.HTMLMediaElement.prototype.pause).toHaveBeenCalled();
  });

  it("stop() clears the current track, queue, and playback state", () => {
    useAudioStore.getState().playVerse(verseA);
    useAudioStore.getState().stop();
    const s = useAudioStore.getState();
    expect(s.currentRef).toBeNull();
    expect(s.currentSurahName).toBeNull();
    expect(s.isPlaying).toBe(false);
    expect(s.isLoading).toBe(false);
    expect(s.queue).toEqual([]);
    expect(s.queueIndex).toBe(0);
  });

  describe("a track failing to load (CDN 404/network error)", () => {
    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    // Every load failure is now retried a couple of times (with backoff)
    // before falling back to the old skip/stop behavior — repeatedly fail
    // the same track until retries are exhausted, matching the worst case a
    // real CDN blip would produce.
    async function exhaustRetries() {
      for (let i = 0; i < 3; i++) {
        capturedAudioEl!.dispatchEvent(new Event("error"));
        await vi.advanceTimersByTimeAsync(600);
        const last = pendingPlays[pendingPlays.length - 1];
        last?.resolve();
        await vi.advanceTimersByTimeAsync(0);
      }
    }

    it("advances to the next track instead of freezing the queue", async () => {
      vi.useFakeTimers();
      useAudioStore.getState().playGraph([verseA, verseB, verseC]);
      pendingPlays[0].resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(useAudioStore.getState().currentRef).toBe("2:255");

      // Simulate the CDN failing to serve verseA's audio — the browser fires
      // `error` on the element, never `ended`.
      await exhaustRetries();
      expect(useAudioStore.getState().currentRef).toBe("1:1");
      expect(useAudioStore.getState().queueIndex).toBe(1);
      vi.useRealTimers();
    });

    it("stops cleanly (rather than looping) when a single playVerse() track fails", async () => {
      vi.useFakeTimers();
      useAudioStore.getState().playVerse(verseA);
      pendingPlays[0].resolve();
      await vi.advanceTimersByTimeAsync(0);

      await exhaustRetries();
      const s = useAudioStore.getState();
      expect(s.currentRef).toBeNull();
      expect(s.isPlaying).toBe(false);
      expect(s.queue).toEqual([]);
      vi.useRealTimers();
    });

    it("stops cleanly instead of autoplaying the next track when the user had paused", async () => {
      useAudioStore.getState().playGraph([verseA, verseB, verseC]);
      pendingPlays[0].resolve();
      await Promise.resolve();
      await Promise.resolve();

      useAudioStore.getState().pause();
      expect(useAudioStore.getState().isPlaying).toBe(false);
      const playCallsBeforeError = pendingPlays.length;

      // The paused track's load still fails in the background — must not
      // resume playback by advancing into the next track.
      capturedAudioEl!.dispatchEvent(new Event("error"));

      expect(pendingPlays.length).toBe(playCallsBeforeError); // no new play() call
      const s = useAudioStore.getState();
      expect(s.isPlaying).toBe(false);
      expect(s.currentRef).toBeNull();
      expect(s.queue).toEqual([]);
    });

    it("ignores the error fired by stop() clearing src (no stop → error → stop loop)", async () => {
      useAudioStore.getState().playVerse(verseA);
      pendingPlays[0].resolve();
      await Promise.resolve();

      const realStop = useAudioStore.getState().stop;
      realStop();
      const reentered = vi.fn();
      useAudioStore.setState({ stop: reentered });
      // Browsers fire `error` when src is set to "" — jsdom doesn't, so simulate it.
      capturedAudioEl!.dispatchEvent(new Event("error"));

      expect(reentered).not.toHaveBeenCalled();
      expect(console.error).not.toHaveBeenCalled();
      useAudioStore.setState({ stop: realStop });
    });

    it("retries a failed load before giving up, instead of skipping immediately", async () => {
      vi.useFakeTimers();
      useAudioStore.getState().playGraph([verseA, verseB]);
      pendingPlays[0].resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(useAudioStore.getState().currentRef).toBe("2:255");

      // First failure: still verseA, retry scheduled instead of advancing.
      capturedAudioEl!.dispatchEvent(new Event("error"));
      expect(useAudioStore.getState().currentRef).toBe("2:255");
      expect(useAudioStore.getState().queueIndex).toBe(0);

      // Retry fires after the backoff delay and fails again — still verseA
      // (one retry left).
      await vi.advanceTimersByTimeAsync(600);
      pendingPlays[1].resolve();
      await vi.advanceTimersByTimeAsync(0);
      capturedAudioEl!.dispatchEvent(new Event("error"));
      expect(useAudioStore.getState().currentRef).toBe("2:255");

      // Final retry also fails — retries exhausted, now it advances.
      await vi.advanceTimersByTimeAsync(600);
      pendingPlays[2].resolve();
      await vi.advanceTimersByTimeAsync(0);
      capturedAudioEl!.dispatchEvent(new Event("error"));
      expect(useAudioStore.getState().currentRef).toBe("1:1");
      expect(useAudioStore.getState().queueIndex).toBe(1);

      vi.useRealTimers();
    });
  });

  describe("changing reciter mid-playback", () => {
    it("restarts the currently playing verse under the new reciter", async () => {
      useAudioStore.getState().playGraph([verseA, verseB]);
      pendingPlays[0].resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(useAudioStore.getState().currentRef).toBe("2:255");
      const playCallsBefore = pendingPlays.length;

      usePreferencesStore.getState().setReciter("ar.husary");

      // Same verse, restarted — a new play() call, queue position unchanged.
      expect(pendingPlays.length).toBe(playCallsBefore + 1);
      expect(useAudioStore.getState()).toMatchObject({
        currentRef: "2:255",
        queueIndex: 0,
        isLoading: true,
      });
    });

    it("does not restart a paused track", async () => {
      useAudioStore.getState().playGraph([verseA, verseB]);
      pendingPlays[0].resolve();
      await Promise.resolve();
      await Promise.resolve();
      useAudioStore.getState().pause();
      const playCallsBefore = pendingPlays.length;

      usePreferencesStore.getState().setReciter("ar.husary");

      expect(pendingPlays.length).toBe(playCallsBefore); // no new play() call
    });

    it("resuming a paused track after a reciter change reloads it under the new reciter", async () => {
      useAudioStore.getState().playGraph([verseA, verseB]);
      pendingPlays[0].resolve();
      await Promise.resolve();
      await Promise.resolve();
      useAudioStore.getState().pause();
      expect(capturedAudioEl!.src).toContain(`/${DEFAULT_RECITER}/`);

      usePreferencesStore.getState().setReciter("ar.husary");
      const playCallsBefore = pendingPlays.length;
      useAudioStore.getState().resume();

      expect(pendingPlays.length).toBe(playCallsBefore + 1);
      expect(capturedAudioEl!.src).toContain("/ar.husary/");
      expect(useAudioStore.getState()).toMatchObject({
        currentRef: "2:255",
        queueIndex: 0,
        isPlaying: true,
        isLoading: true,
      });
    });

    it("resuming without a reciter change keeps the loaded source (plain resume)", async () => {
      useAudioStore.getState().playGraph([verseA, verseB]);
      pendingPlays[0].resolve();
      await Promise.resolve();
      await Promise.resolve();
      useAudioStore.getState().pause();
      const srcBefore = capturedAudioEl!.src;
      const loadCallsBefore = vi.mocked(window.HTMLMediaElement.prototype.load).mock.calls.length;

      useAudioStore.getState().resume();
      pendingPlays[pendingPlays.length - 1].resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(capturedAudioEl!.src).toBe(srcBefore);
      expect(vi.mocked(window.HTMLMediaElement.prototype.load).mock.calls.length).toBe(
        loadCallsBefore
      );
      expect(useAudioStore.getState().isPlaying).toBe(true);
    });

    it("does nothing when nothing is queued", () => {
      expect(() => usePreferencesStore.getState().setReciter("ar.husary")).not.toThrow();
      expect(useAudioStore.getState().currentRef).toBeNull();
    });
  });

  describe("verse audio prefetching", () => {
    it("prefetches the next verse's audio URL once the current track starts", () => {
      useAudioStore.getState().playGraph([verseA, verseB, verseC]);
      expect(capturedPrefetchEl).not.toBeNull();
      expect(capturedPrefetchEl!.src).toContain("/ar.alafasy/");
      // verseB is 1:1 -> global ayah 1
      expect(capturedPrefetchEl!.src).toContain("/1.mp3");
    });

    it("does not prefetch past the end of the queue", () => {
      useAudioStore.getState().playGraph([verseA, verseB]);
      const srcAfterFirst = capturedPrefetchEl?.src;

      useAudioStore.getState().playVerse(verseC); // single-item queue, no next verse to prefetch
      expect(capturedPrefetchEl?.src).toBe(srcAfterFirst); // unchanged, no prefetch attempted
    });
  });
});
