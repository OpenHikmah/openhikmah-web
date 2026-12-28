"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

export type ShortcutPlatform = "mac" | "other";

/** The search shortcut hint: ⌘K on Apple devices, Ctrl K on Windows and Linux. */
export function searchShortcutLabel(platform: ShortcutPlatform): string {
  return platform === "mac" ? "⌘K" : "Ctrl K";
}

/** Detect the platform from navigator strings; Apple devices use ⌘K. */
export function shortcutPlatform(nav: { platform?: string; userAgent?: string }): ShortcutPlatform {
  return /Mac|iPhone|iPad|iPod/i.test(`${nav.platform ?? ""} ${nav.userAgent ?? ""}`)
    ? "mac"
    : "other";
}

export function getSearchShortcut(): string {
  return searchShortcutLabel(shortcutPlatform(navigator));
}

/**
 * The search shortcut for this device. Server and first client renders show ⌘K, then a
 * non-Apple platform switches to Ctrl K after hydration, so hydration never mismatches.
 */
export function useSearchShortcut(): string {
  return useSyncExternalStore(subscribe, getSearchShortcut, () => searchShortcutLabel("mac"));
}
