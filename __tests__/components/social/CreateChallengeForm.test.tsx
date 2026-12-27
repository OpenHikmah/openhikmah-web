import { fireEvent, screen, within } from "@testing-library/react";
import { renderWithIntl } from "../../test-utils/render-with-intl";
import { describe, expect, it } from "vitest";
import { CreateChallengeForm } from "@/components/social/CreateChallengeForm";

const friends = [
  { id: 1, username: "alice" },
  { id: 2, username: "bob" },
];

describe("CreateChallengeForm — friend select accessible label", () => {
  it("gives the friend select a programmatic accessible name in the full layout", () => {
    renderWithIntl(<CreateChallengeForm friends={friends} onCreated={() => {}} />);
    expect(screen.getByRole("combobox", { name: "Choose a friend" })).toBeInTheDocument();
  });

  it("gives the friend select a programmatic accessible name in the compact layout", () => {
    renderWithIntl(<CreateChallengeForm friends={friends} onCreated={() => {}} compact />);
    expect(screen.getByRole("combobox", { name: "Choose a friend" })).toBeInTheDocument();
  });
});

describe("CreateChallengeForm — duration picker selected state", () => {
  it.each([
    ["full", false],
    ["compact", true],
  ])("exposes the chosen duration via aria-pressed in the %s layout", (_layout, compact) => {
    renderWithIntl(
      <CreateChallengeForm friends={friends} onCreated={() => {}} compact={compact} />
    );
    const group = within(screen.getByRole("group", { name: "Duration" }));
    expect(group.getAllByRole("button")).toHaveLength(3);
    expect(group.getByRole("button", { pressed: true })).toHaveTextContent("24h");

    fireEvent.click(group.getByRole("button", { name: "7d" }));

    expect(group.getByRole("button", { pressed: true })).toHaveTextContent("7d");
    expect(group.getAllByRole("button", { pressed: false })).toHaveLength(2);
  });
});
