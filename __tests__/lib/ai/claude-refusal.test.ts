import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockCreate } = vi.hoisted(() => ({ mockCreate: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: mockCreate };
  },
}));
vi.mock("@/lib/admin/feature-flags", () => ({
  getFlagString: async (_key: string, fallback: string) => fallback,
}));

import { callAI } from "@/lib/ai/ai";
import { AiRefusedError } from "@/lib/ai/refusal";
import { translateReason } from "@/lib/ai/translate";

const EN = "The believer rests the heart in certainty of Allah's subtle awareness.";
const AZ = "Mömin qəlbini Allahın lətif elminin yəqinliyinə bağlayır.";
const reply = (stop_reason: string, text?: string) => ({
  stop_reason,
  content: text === undefined ? [] : [{ type: "text", text }],
});
const opts = { provider: "claude" as const, model: "claude-opus-4-7" };

beforeEach(() => {
  mockCreate.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("callAI with a Claude refusal stop reason", () => {
  it.each([
    ["before any text", undefined],
    ["part-way through the answer", "The believer's realisation of this name begins with"],
  ])("throws AiRefusedError when refused %s", async (_label, text) => {
    mockCreate.mockResolvedValue(reply("refusal", text));
    await expect(callAI("prompt", opts)).rejects.toBeInstanceOf(AiRefusedError);
  });

  it("passes the cancel signal to the request", async () => {
    mockCreate.mockResolvedValue(reply("end_turn", "ok"));
    const { signal } = new AbortController();
    await expect(callAI("prompt", { ...opts, signal })).resolves.toBe("ok");
    expect(mockCreate.mock.calls[0][1]).toEqual({ signal });
  });
});

describe("translateReason with a Claude refusal stop reason", () => {
  it("reports a refused translation as a refusal", async () => {
    mockCreate.mockResolvedValue(reply("refusal", "Mömin qəlbini"));
    const onRejected = vi.fn();
    const noteRequest = vi.fn();
    const pacer = { waitTurn: async () => {}, noteRequest };
    expect(await translateReason(EN, "Azerbaijani", opts, onRejected, {}, { pacer })).toBe("");
    expect(onRejected).toHaveBeenCalledExactlyOnceWith("refusal");
    expect(noteRequest).toHaveBeenCalledOnce();
  });

  it("reports a refused meaning check as a refusal", async () => {
    mockCreate
      .mockResolvedValueOnce(reply("end_turn", AZ))
      .mockResolvedValue(reply("refusal", "The believer"));
    const onRejected = vi.fn();
    expect(await translateReason(EN, "Azerbaijani", opts, onRejected)).toBe("");
    expect(onRejected).toHaveBeenCalledExactlyOnceWith("refusal");
  });
});
