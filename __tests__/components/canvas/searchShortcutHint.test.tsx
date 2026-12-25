import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "../../test-utils/render-with-intl";
import { CanvasToolbar } from "@/components/canvas/CanvasToolbar";
import { CanvasTour } from "@/components/canvas/CanvasTour";
import { EmptyState } from "@/components/canvas/EmptyState";

vi.mock("@xyflow/react", () => ({
  Panel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useReactFlow: () => ({ fitView: vi.fn() }),
}));

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  ["MacIntel", "⌘K"],
  ["iPad", "⌘K"],
  ["Win32", "Ctrl K"],
  ["Linux x86_64", "Ctrl K"],
])("search shortcut hint on %s", (platform, shortcut) => {
  beforeEach(() => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  });

  it.each([
    ["empty state", <EmptyState key="empty" onSearchOpen={vi.fn()} />],
    ["toolbar", <CanvasToolbar key="toolbar" onSearchOpen={vi.fn()} />],
  ])("labels the %s button and hides the label on touch", (_, ui) => {
    renderWithIntl(ui);

    expect(screen.getByText(shortcut)).toHaveClass("pointer-coarse:hidden");
  });

  it.each(["en", "tr", "az", "ru"] as const)("names it in the %s tour", async (locale) => {
    renderWithIntl(<CanvasTour />, locale);

    expect(await screen.findByRole("dialog")).toHaveTextContent(shortcut);
  });
});
