import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WaveBackground } from "@/components/home/WaveBackground";

function mockCanvas() {
  const gradient = { addColorStop: vi.fn() };
  const ctx = {
    fillStyle: "",
    fillRect: vi.fn(),
    setTransform: vi.fn(),
    createRadialGradient: vi.fn(() => gradient),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D
  );
  return ctx;
}

function mockReducedMotion(matches: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches,
      media: "(prefers-reduced-motion: reduce)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MediaQueryList),
  );
}

describe("WaveBackground", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("draws one static frame and schedules no animation loop under prefers-reduced-motion", () => {
    const ctx = mockCanvas();
    mockReducedMotion(true);
    const raf = vi.spyOn(window, "requestAnimationFrame");

    render(<WaveBackground />);

    expect(raf).not.toHaveBeenCalled();
    expect(ctx.fillRect).toHaveBeenCalled();
  });

  it("still schedules the animation loop when motion is allowed", () => {
    mockCanvas();
    mockReducedMotion(false);
    const raf = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);

    render(<WaveBackground />);

    expect(raf).toHaveBeenCalled();
  });
});
