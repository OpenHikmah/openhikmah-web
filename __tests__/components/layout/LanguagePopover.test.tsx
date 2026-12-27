import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "../../test-utils/render-with-intl";
import { LanguagePopover } from "@/components/layout/LanguagePopover";
import { LOCALES, LOCALE_LABELS } from "@/lib/i18n/config";
import { usePreferencesStore } from "@/store/preferences";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

describe("LanguagePopover", () => {
  const previousPreferences = usePreferencesStore.getState();

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    usePreferencesStore.setState({ uiLocale: "en" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    usePreferencesStore.setState(previousPreferences);
  });

  it("exposes the current language via aria-pressed", () => {
    renderWithIntl(<LanguagePopover />);
    fireEvent.click(screen.getByRole("button", { name: "Change language" }));

    expect(screen.getByRole("button", { pressed: true })).toHaveTextContent(LOCALE_LABELS.en);
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(LOCALES.length - 1);

    fireEvent.click(screen.getByRole("button", { name: LOCALE_LABELS.tr }));

    expect(screen.getByRole("button", { pressed: true })).toHaveTextContent(LOCALE_LABELS.tr);
  });
});
