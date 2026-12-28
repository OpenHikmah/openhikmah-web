import { renderToString } from "react-dom/server";
import { screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import { EmptyState } from "@/components/canvas/EmptyState";
import {
  searchShortcutLabel,
  shortcutPlatform,
  useSearchShortcut,
} from "@/hooks/useSearchShortcut";
import { renderWithIntl } from "../test-utils/render-with-intl";

function Shortcut() {
  return <span>{useSearchShortcut()}</span>;
}

describe("search shortcut hint", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses ⌘K on Apple platforms and Ctrl K on Windows and Linux", () => {
    const mac = {
      platform: "MacIntel",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    };
    const windows = { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" };
    const linux = { platform: "Linux x86_64", userAgent: "Mozilla/5.0 (X11; Linux x86_64)" };

    expect(searchShortcutLabel(shortcutPlatform(mac))).toBe("⌘K");
    expect(searchShortcutLabel(shortcutPlatform(windows))).toBe("Ctrl K");
    expect(searchShortcutLabel(shortcutPlatform(linux))).toBe("Ctrl K");
  });

  it("renders Ctrl K in the empty state on Windows and Linux", () => {
    vi.spyOn(window.navigator, "platform", "get").mockReturnValue("Win32");
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
    );

    renderWithIntl(<EmptyState onSearchOpen={vi.fn()} />);

    expect(screen.getByText("Ctrl K")).toBeInTheDocument();
  });

  it("renders ⌘K in the empty state on macOS", () => {
    vi.spyOn(window.navigator, "platform", "get").mockReturnValue("MacIntel");
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"
    );

    renderWithIntl(<EmptyState onSearchOpen={vi.fn()} />);

    expect(screen.getByText("⌘K")).toBeInTheDocument();
  });

  it("uses the ⌘K snapshot for the server render without reading navigator", () => {
    const platform = vi.spyOn(window.navigator, "platform", "get").mockReturnValue("Win32");

    const html = renderToString(
      <NextIntlClientProvider locale="en" messages={en}>
        <Shortcut />
      </NextIntlClientProvider>
    );

    expect(html).toContain("⌘K");
    expect(platform).not.toHaveBeenCalled();
  });
});
