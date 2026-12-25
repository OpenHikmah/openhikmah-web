import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

function getSnapshot() {
  return /^(Mac|iP)/.test(navigator.platform) ? "⌘K" : "Ctrl K";
}

export function useSearchShortcut() {
  return useSyncExternalStore(subscribe, getSnapshot, () => "Ctrl K");
}
