import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithIntl as render } from "../../test-utils/render-with-intl";
import { CanvasLegend } from "@/components/canvas/CanvasLegend";
import messages from "@/messages/en.json";

describe("CanvasLegend", () => {
  it.each([
    [messages.canvas.legendTheme, "◈"],
    [messages.canvas.legendRoot, "ع"],
    [messages.canvas.legendContrast, "↔"],
  ])("shows the correct glyph for %s", (label, glyph) => {
    render(<CanvasLegend />);

    const symbol = screen.getByText(glyph);
    expect(screen.getByText(label).parentElement).toContainElement(symbol);
    expect(symbol).toHaveAttribute("aria-hidden", "true");
  });
});
