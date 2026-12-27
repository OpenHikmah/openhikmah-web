"use client";

import {
  Search,
  RotateCcw,
  Share2,
  ListMusic,
  Maximize2,
  MoreHorizontal,
  Save,
  Image as ImageIcon,
  FileText,
  Loader2,
  Check,
  AlertCircle,
  LogIn,
} from "lucide-react";
import { FocusScope } from "@radix-ui/react-focus-scope";
import { useTranslations, useFormatter } from "next-intl";
import { useCanvasStore, serializeCanvas } from "@/store/canvas";
import { useAuthStore } from "@/store/auth";
import { useSocialStore } from "@/store/social";
import { useAudioStore } from "@/store/audio";
import type { AudioVerse } from "@/store/audio";
import type { Verse } from "@/types/quran";
import { buildShareUrl } from "@/hooks/useCanvasPersistence";
import { useState, useEffect, useRef, forwardRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useCopyFeedback } from "@/hooks/useCopyFeedback";
import { useArmedConfirm } from "@/hooks/useArmedConfirm";
import { useSignIn } from "@/hooks/useSignIn";
import {
  exportCanvasToPng,
  exportCanvasToPdf,
  downloadDataUrl,
  downloadBlob,
} from "@/lib/canvas/canvas-export";
import { AccountMenu } from "./AccountMenu";
import { Wordmark } from "./Wordmark";
import { HeaderNavLinks } from "./HeaderNavLinks";
import { LanguagePopover } from "./LanguagePopover";
import { CANVAS_LEGEND_ITEMS } from "@/components/canvas/CanvasLegend";
import { authFetch } from "@/lib/auth/auth-fetch";

interface HeaderProps {
  onSearchOpen: () => void;
}

/** A thumb-sized icon+label button for the mobile bottom action bar (≥56px tap target). */
const BarButton = forwardRef<
  HTMLButtonElement,
  {
    icon: ReactNode;
    label: string;
    onClick: () => void;
    active?: boolean;
    disabled?: boolean;
    danger?: boolean;
  }
>(function BarButton({ icon, label, onClick, active, disabled, danger }, ref) {
  return (
    <button
      ref={ref}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex flex-1 flex-col items-center justify-center gap-1 min-h-[58px] px-1 text-[11px] font-medium transition-colors",
        "text-text-secondary [&_svg]:size-[20px] active:bg-white/5 disabled:opacity-40",
        active && "text-teal",
        danger && "text-error"
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
});

/** The mobile bar's overflow — export, save (signed-in only), and the edge-color
 * legend, none of which fit as a first-class bottom-bar button on a phone screen. */
function MoreSheet({
  onClose,
  onExport,
  exporting,
  onSave,
  onSignIn,
  signingIn,
  saving,
  saved,
  saveError,
  canSave,
  triggerRef,
}: {
  onClose: () => void;
  onExport: (format: "png" | "pdf") => void;
  exporting: boolean;
  /** Null when signed out — the sheet then offers sign-in in Save's place. */
  onSave: (() => void) | null;
  onSignIn: () => void;
  signingIn: boolean;
  saving: boolean;
  saved: boolean;
  saveError: boolean;
  canSave: boolean;
  /** The "More" bar button that opens this sheet — excluded from the outside-click
   *  check, otherwise tapping it to close the sheet immediately reopens it (the
   *  mousedown-driven close runs before the button's own click-toggle handler). */
  triggerRef: React.RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("canvas");
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        sheetRef.current &&
        !sheetRef.current.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        onClose();
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [onClose, triggerRef]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <FocusScope asChild trapped loop>
      <div
        ref={sheetRef}
        className="fixed inset-x-3 bottom-[calc(58px+env(safe-area-inset-bottom)+8px)] z-50 rounded-lg border border-border bg-surface-overlay shadow-floating md:hidden"
      >
        {!onSave && (
          // Don't hide Save when signed out — offer the way to enable it. The
          // canvas is kept in localStorage, so it is still here after sign-in.
          <button
            onClick={onSignIn}
            disabled={signingIn}
            className="flex w-full items-center gap-2.5 px-4 py-3 text-left disabled:opacity-40"
          >
            <LogIn className="h-4 w-4 shrink-0 text-text-muted" />
            <span className="text-sm font-medium text-text-primary">{t("signInToSave")}</span>
          </button>
        )}
        {onSave && (
          <button
            onClick={onSave}
            disabled={saving || !canSave}
            className="flex w-full items-center gap-2.5 px-4 py-3 text-left disabled:opacity-40"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-text-muted" />
            ) : saved ? (
              <Check className="h-4 w-4 shrink-0 text-teal" />
            ) : saveError ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-error" />
            ) : (
              <Save className="h-4 w-4 shrink-0 text-text-muted" />
            )}
            <span
              className={cn("text-sm font-medium text-text-primary", saveError && "text-error")}
            >
              {saving
                ? t("saving")
                : saved
                  ? t("saved")
                  : saveError
                    ? t("saveFailedRetry")
                    : t("saveWorkspace")}
            </span>
          </button>
        )}
        <button
          onClick={() => onExport("png")}
          disabled={exporting}
          className="flex w-full items-center gap-2.5 px-4 py-3 text-left disabled:opacity-40"
        >
          <ImageIcon className="h-4 w-4 shrink-0 text-text-muted" />
          <span className="text-sm font-medium text-text-primary">{t("exportAsPng")}</span>
        </button>
        <button
          onClick={() => onExport("pdf")}
          disabled={exporting}
          className="flex w-full items-center gap-2.5 px-4 py-3 text-left disabled:opacity-40"
        >
          <FileText className="h-4 w-4 shrink-0 text-text-muted" />
          <span className="text-sm font-medium text-text-primary">{t("exportAsPdf")}</span>
        </button>
        <div className="flex items-center gap-3 border-t border-border-subtle px-4 py-3">
          {CANVAS_LEGEND_ITEMS.map((item) => (
            <div key={item.key} className="flex items-center gap-1.5">
              <span className={`h-0.5 w-3.5 rounded-full ${item.className}`} />
              <span aria-hidden="true" className="text-sm text-text-secondary">
                {item.glyph}
              </span>
              <span className="text-[11px] text-text-secondary">{t(item.key)}</span>
            </div>
          ))}
        </div>
      </div>
    </FocusScope>
  );
}

export function Header({ onSearchOpen }: HeaderProps) {
  const t = useTranslations("canvas");
  const format = useFormatter();
  const { copied, copy } = useCopyFeedback();
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState(false);
  const { signIn, signingIn } = useSignIn();
  const [moreOpen, setMoreOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);

  const reset = useCanvasStore((s) => s.reset);
  const { armed: clearArmed, trigger: triggerClear } = useArmedConfirm(reset);
  const nodes = useCanvasStore((s) => s.nodes);
  const edges = useCanvasStore((s) => s.edges);
  const requestFit = useCanvasStore((s) => s.requestFit);
  const nodeCount = nodes.length;

  const accessToken = useAuthStore((s) => s.accessToken);

  const userId = useSocialStore((s) => s.userId);
  const bumpStreak = useSocialStore((s) => s.bumpStreak);
  const setPendingFriendCount = useSocialStore((s) => s.setPendingFriendCount);
  const setPendingMentionCount = useSocialStore((s) => s.setPendingMentionCount);

  const playGraph = useAudioStore((s) => s.playGraph);
  const audioCurrentRef = useAudioStore((s) => s.currentRef);
  const stopAudio = useAudioStore((s) => s.stop);

  // Hydrate streak from server after sign-in
  useEffect(() => {
    if (!accessToken || !userId) return;
    authFetch("/api/social/activity")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.streak !== undefined)
          // asOf = the day the server decayed the streak against (streakDate) —
          // see components/providers.tsx for why not lastActivityDate / the
          // browser's day.
          bumpStreak(data.streak, data.longestStreak, data.streakDate);
      })
      .catch((e) => console.error("header: streak hydration failed", e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, userId]);

  // Poll for incoming friend requests every 60 s while signed in
  useEffect(() => {
    if (!accessToken || !userId) return;
    // A dedicated COUNT endpoint, not a page of friendship rows filtered
    // client-side — a user with more pending requests than any single page
    // would otherwise have their badge silently undercount.
    const load = () =>
      authFetch("/api/social/friends/pending-count")
        // A failed poll keeps the previously-displayed count rather than
        // resetting it to 0 — a transient 5xx/network hiccup shouldn't make
        // an already-shown badge disappear.
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { count: number } | null) => {
          if (!data) return;
          setPendingFriendCount(data.count);
        })
        .catch((e) => console.error("header: friend-request poll failed", e));
    load();
    const interval = setInterval(load, 60_000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, userId]);

  // Poll for unread @mentions every 60 s while signed in — same cadence and
  // pattern as the friend-request poll above.
  useEffect(() => {
    if (!accessToken || !userId) return;
    const load = () =>
      authFetch("/api/social/mentions?limit=1")
        // Same reasoning as the friend-request poll above: keep the
        // previously-displayed count on failure instead of zeroing it.
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { unreadCount: number } | null) => {
          if (!data) return;
          setPendingMentionCount(data.unreadCount);
        })
        .catch((e) => console.error("header: mention poll failed", e));
    load();
    const interval = setInterval(load, 60_000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, userId]);

  const handlePlayGraph = () => {
    if (audioCurrentRef) {
      stopAudio();
      return;
    }
    const verses: AudioVerse[] = [...nodes]
      .map((n) => n.data as unknown as Verse)
      .filter((v) => v?.surah && v?.ayah)
      .sort((a, b) => (a.surah !== b.surah ? a.surah - b.surah : a.ayah - b.ayah))
      .map((v) => ({ ref: v.ref, surah: v.surah, ayah: v.ayah, surahName: v.surahName }));
    if (verses.length > 0) playGraph(verses);
  };

  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      const url = await buildShareUrl(serializeCanvas(nodes, edges));
      // `copy` swallows clipboard errors and reports them as `false`.
      if (!(await copy(url))) throw new Error("clipboard write failed");
    } catch (err) {
      console.error("Header: share failed", err);
      setShareError(true);
      setTimeout(() => setShareError(false), 2500);
    } finally {
      setSharing(false);
    }
  };

  const handleExport = async (format: "png" | "pdf") => {
    if (exporting) return;
    setExporting(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === "png") {
        const dataUrl = await exportCanvasToPng(nodes);
        downloadDataUrl(dataUrl, `hikmah-canvas-${stamp}.png`);
      } else {
        const blob = await exportCanvasToPdf(nodes);
        downloadBlob(blob, `hikmah-canvas-${stamp}.pdf`);
      }
      setMoreOpen(false);
    } catch {
      setExportError(true);
      setTimeout(() => setExportError(false), 2500);
    } finally {
      setExporting(false);
    }
  };

  const handleSave = async () => {
    if (saving || !accessToken || nodes.length === 0) return;
    setSaving(true);
    try {
      const count = nodes.length;
      const date = format.dateTime(new Date(), { month: "short", day: "numeric" });
      const name = t("workspaceName", { count, date });
      const res = await authFetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, data: serializeCanvas(nodes, edges), nodeCount: count }),
      });
      if (res.ok) {
        setSaved(true);
        setTimeout(() => {
          setSaved(false);
          setMoreOpen(false);
        }, 1200);
      } else {
        setSaveError(true);
        setTimeout(() => setSaveError(false), 2500);
      }
    } catch {
      setSaveError(true);
      setTimeout(() => setSaveError(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <header className="flex items-center justify-between px-6 md:px-12 h-[60px] shrink-0 bg-bg border-b border-border">
        <div className="flex items-center h-full gap-6">
          <Wordmark />
          <HeaderNavLinks />
        </div>
        <div className="flex items-center gap-3">
          <LanguagePopover />
          <AccountMenu />
        </div>
      </header>

      {/* Mobile: bottom action bar — primary canvas actions (<md, only with nodes) */}
      {nodeCount > 0 && (
        <>
          <div className="fixed inset-x-0 bottom-0 z-40 flex md:hidden bg-surface/95 backdrop-blur border-t border-border pb-[env(safe-area-inset-bottom)]">
            <BarButton icon={<Search />} label={t("toolbarSearch")} onClick={onSearchOpen} />
            <BarButton icon={<Maximize2 />} label={t("fit")} onClick={requestFit} />
            <BarButton
              icon={<ListMusic />}
              label={audioCurrentRef ? t("stop") : t("playAll")}
              onClick={handlePlayGraph}
              active={!!audioCurrentRef}
            />
            <BarButton
              icon={shareError ? <AlertCircle /> : <Share2 />}
              label={
                sharing
                  ? t("sharing")
                  : copied
                    ? t("copied")
                    : shareError
                      ? t("shareFailed")
                      : t("share")
              }
              onClick={handleShare}
              disabled={sharing}
              active={copied}
              danger={shareError}
            />
            <BarButton
              ref={moreButtonRef}
              icon={exportError ? <AlertCircle /> : <MoreHorizontal />}
              label={exportError ? t("exportFailed") : t("more")}
              onClick={() => setMoreOpen((v) => !v)}
              active={moreOpen}
            />
            <BarButton
              icon={<RotateCcw />}
              label={clearArmed ? t("clearConfirm") : t("clear")}
              onClick={triggerClear}
              danger
            />
          </div>
          {moreOpen && (
            <MoreSheet
              onClose={() => setMoreOpen(false)}
              onExport={handleExport}
              exporting={exporting}
              onSave={accessToken ? handleSave : null}
              onSignIn={signIn}
              signingIn={signingIn}
              saving={saving}
              saved={saved}
              saveError={saveError}
              canSave={nodes.length > 0}
              triggerRef={moreButtonRef}
            />
          )}
        </>
      )}
    </>
  );
}
