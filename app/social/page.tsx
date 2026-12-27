"use client";

import {
  useEffect,
  useId,
  useState,
  useCallback,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslations } from "next-intl";
import { useAuthStore } from "@/store/auth";
import { useSocialStore } from "@/store/social";
import { AddFriendForm } from "@/components/social/AddFriendForm";
import { FriendList } from "@/components/social/FriendList";
import { LeaderboardTable } from "@/components/social/LeaderboardTable";
import { CreateChallengeForm } from "@/components/social/CreateChallengeForm";
import type { ChallengePrefill } from "@/components/social/CreateChallengeForm";
import { ChallengeList } from "@/components/social/ChallengeList";
import type { EnrichedChallenge } from "@/components/social/ChallengeList";
import { ChallengeSuggestions } from "@/components/social/ChallengeSuggestions";
import type { Suggestion } from "@/components/social/ChallengeSuggestions";
import { Loader2, Users, Trophy, Swords } from "lucide-react";
import Link from "next/link";
import { AuthShell } from "@/components/layout/AuthShell";
import { usePaginatedSocialList } from "@/hooks/usePaginatedSocialList";
import { countPendingReceived } from "@/lib/social/friends";
import { authFetch } from "@/lib/auth/auth-fetch";

type Tab = "friends" | "leaderboard" | "challenges";

const TABS: Tab[] = ["leaderboard", "friends", "challenges"];

interface FriendEntry {
  id: number;
  status: "pending" | "accepted" | "declined";
  direction: "sent" | "received";
  friend: { id: number; username: string; streak: number } | null;
  createdAt: string;
}

interface LeaderboardEntry {
  rank: number;
  id: number;
  username: string;
  displayName: string | null;
  streak: number;
  longestStreak: number;
  isYou: boolean;
}

/** Count of incoming challenges awaiting my response — drives the challenges badge. */
function countIncomingChallenges(list: EnrichedChallenge[], myId: number | null): number {
  if (!myId) return 0;
  return list.filter((c) => c.status === "pending" && c.challengedId === myId).length;
}

export default function SocialPage() {
  const t = useTranslations("social.page");
  const accessToken = useAuthStore((s) => s.accessToken);
  const userId = useSocialStore((s) => s.userId);
  const username = useSocialStore((s) => s.username);
  const setPendingFriendCount = useSocialStore((s) => s.setPendingFriendCount);
  const setPendingChallengeCount = useSocialStore((s) => s.setPendingChallengeCount);
  const pendingChallengeCount = useSocialStore((s) => s.pendingChallengeCount);

  const [tab, setTab] = useState<Tab>("leaderboard");
  const baseId = useId();
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const [challengesList, setChallengesList] = useState<EnrichedChallenge[]>([]);
  // Two paths load challenges (the mount effect and fetchChallenges after a
  // create/respond). Only the most recently started request may apply its result,
  // so an older response can't land after a newer one.
  const challengesSeq = useRef(0);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [prefill, setPrefill] = useState<ChallengePrefill | null>(null);
  const [prefillKey, setPrefillKey] = useState(0);
  // Default true, not false: this section only renders once userId is resolved
  // (see the !userId guard below), at which point the fetch effect is about to
  // run (or has just run) and its `finally` always clears these. Defaulting to
  // false let the empty-state UI (e.g. "Add friends to see them here.") flash
  // for one frame before the real data arrived.
  const [loadingChallenges, setLoadingChallenges] = useState(true);
  // Tracked per section (not one shared flag) — otherwise a later-resolving
  // fetch that succeeds would clear the banner even though a different
  // section actually failed and is showing stale/missing data.
  const [challengesError, setChallengesError] = useState(false);
  const [profileTimedOut, setProfileTimedOut] = useState(false);

  const {
    items: friends,
    hasMore: friendsHasMore,
    loading: loadingFriends,
    loadingMore: loadingMoreFriends,
    error: friendsError,
    refresh: fetchFriends,
    loadMore: loadMoreFriends,
  } = usePaginatedSocialList<FriendEntry>({
    accessToken,
    enabled: !!userId,
    baseUrl: "/api/social/friends",
    onData: (items) => setPendingFriendCount(countPendingReceived(items)),
  });

  const {
    items: leaderboard,
    hasMore: leaderboardHasMore,
    loading: loadingLeaderboard,
    loadingMore: loadingMoreLeaderboard,
    error: leaderboardError,
    refresh: fetchLeaderboard,
    loadMore: loadMoreLeaderboard,
  } = usePaginatedSocialList<LeaderboardEntry>({
    accessToken,
    enabled: !!userId,
    baseUrl: "/api/social/leaderboard",
  });

  const loadError = friendsError || leaderboardError || challengesError;

  // Picking a suggestion seeds the create form (remounted via key) and clears on send.
  const pickSuggestion = (s: Suggestion) => {
    setPrefill({
      duration: s.suggestedDuration,
      verseRef: s.verseRef,
      suggestionId: s.id,
      title: s.title,
    });
    setPrefillKey((k) => k + 1);
  };
  const clearPrefill = () => {
    setPrefill(null);
    setPrefillKey((k) => k + 1);
  };

  const fetchChallenges = useCallback(async () => {
    if (!accessToken) return;
    const seq = ++challengesSeq.current;
    const isLatest = () => seq === challengesSeq.current;
    setLoadingChallenges(true);
    try {
      const res = await authFetch("/api/social/challenges");
      if (!isLatest()) return;
      if (res.ok) {
        const data: EnrichedChallenge[] = await res.json();
        if (!isLatest()) return;
        setChallengesList(data);
        setPendingChallengeCount(countIncomingChallenges(data, userId));
        setChallengesError(false);
      } else {
        setChallengesError(true);
      }
    } catch {
      if (isLatest()) setChallengesError(true);
    } finally {
      if (isLatest()) setLoadingChallenges(false);
    }
  }, [accessToken, userId, setPendingChallengeCount]);

  const fetchSuggestions = useCallback(async () => {
    if (!accessToken) return;
    try {
      const res = await authFetch("/api/social/challenge-suggestions");
      if (res.ok) {
        const data = (await res.json()) as { suggestions: Suggestion[] };
        setSuggestions(data.suggestions);
      }
    } catch {
      /* non-fatal — suggestions are optional */
    }
  }, [accessToken]);

  // 4s timeout in case userId never resolves
  useEffect(() => {
    if (userId) return;
    if (!accessToken) return;
    const timer = setTimeout(() => setProfileTimedOut(true), 4000);
    return () => clearTimeout(timer);
  }, [userId, accessToken]);

  useEffect(() => {
    if (!accessToken || !userId) return;
    const ctrl = new AbortController();
    const { signal } = ctrl;

    const seq = ++challengesSeq.current;
    const isLatest = () => seq === challengesSeq.current && !signal.aborted;

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoadingChallenges(true);
    authFetch("/api/social/challenges", { signal })
      .then((r) => (r.ok ? r.json() : []))
      .then((data: EnrichedChallenge[]) => {
        if (!isLatest()) return;
        setChallengesList(data);
        setPendingChallengeCount(countIncomingChallenges(data, userId));
      })
      .catch((e) => {
        if (!signal.aborted) console.error("social: challenges fetch failed", e);
      })
      .finally(() => {
        if (isLatest()) setLoadingChallenges(false);
      });

    authFetch("/api/social/challenge-suggestions", {
      signal,
    })
      .then((r) => (r.ok ? r.json() : { suggestions: [] }))
      .then((data: { suggestions: Suggestion[] }) => {
        if (!signal.aborted) setSuggestions(data.suggestions);
      })
      .catch((e) => {
        if (!signal.aborted) console.error("social: challenge-suggestions fetch failed", e);
      });

    return () => ctrl.abort();
  }, [accessToken, userId, setPendingChallengeCount]);

  const onTabKeyDown = (ev: ReactKeyboardEvent, index: number) => {
    const last = TABS.length - 1;
    const target =
      ev.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : ev.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : ev.key === "Home"
            ? 0
            : ev.key === "End"
              ? last
              : null;
    if (target === null) return;
    ev.preventDefault();
    setTab(TABS[target]);
    tabRefs.current[TABS[target]]?.focus();
  };

  const tabId = (key: Tab) => `${baseId}-tab-${key}`;
  const panelId = (key: Tab) => `${baseId}-panel-${key}`;
  const panelProps = (key: Tab) => ({
    role: "tabpanel" as const,
    id: panelId(key),
    "aria-labelledby": tabId(key),
  });

  return (
    <AuthShell>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 md:px-6">
        {/* Profile still loading */}
        {!userId && !profileTimedOut ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-5 w-5 animate-spin text-teal" />
          </div>
        ) : !userId && profileTimedOut ? (
          <div className="space-y-3 py-20 text-center">
            <p className="text-sm text-text-secondary">{t("profileLoadFailed")}</p>
            <Link href="/" className="text-xs text-teal underline">
              {t("backToHome")}
            </Link>
          </div>
        ) : (
          <>
            {/* Page heading */}
            <div className="mb-6 flex items-center justify-between">
              <h1 className="text-lg font-medium text-text-primary">{t("pageTitle")}</h1>
              {username && <span className="font-mono text-xs text-text-muted">@{username}</span>}
            </div>

            {/* Tab bar */}
            <div
              role="tablist"
              aria-label={t("pageTitle")}
              className="mb-6 flex divide-x divide-border overflow-hidden rounded-lg border border-border"
            >
              {TABS.map((tabKey, i) => (
                <button
                  key={tabKey}
                  ref={(el) => {
                    tabRefs.current[tabKey] = el;
                  }}
                  type="button"
                  role="tab"
                  id={tabId(tabKey)}
                  aria-selected={tab === tabKey}
                  aria-controls={tab === tabKey ? panelId(tabKey) : undefined}
                  tabIndex={tab === tabKey ? 0 : -1}
                  onClick={() => setTab(tabKey)}
                  onKeyDown={(ev) => onTabKeyDown(ev, i)}
                  className={`flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 px-1 py-2 text-[13px] font-medium capitalize transition-colors ${
                    tab === tabKey
                      ? "bg-surface-raised text-text-primary"
                      : "text-text-muted hover:text-text-secondary"
                  }`}
                >
                  {tabKey === "leaderboard" ? (
                    <Trophy className="h-4 w-4" />
                  ) : tabKey === "friends" ? (
                    <Users className="h-4 w-4" />
                  ) : (
                    <Swords className="h-4 w-4" />
                  )}
                  {tabKey === "leaderboard"
                    ? t("tabLeaderboard")
                    : tabKey === "friends"
                      ? t("tabFriends")
                      : t("tabChallenges")}
                  {tabKey === "challenges" && pendingChallengeCount > 0 && (
                    <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-semibold text-ink">
                      {pendingChallengeCount}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {loadError && !loadingFriends && !loadingLeaderboard && !loadingChallenges && (
              <p className="mb-3 text-center text-xs text-error">
                {t("couldntLoad")}{" "}
                <button
                  onClick={() => {
                    fetchFriends();
                    fetchLeaderboard();
                    fetchChallenges();
                    fetchSuggestions();
                  }}
                  className="cursor-pointer underline"
                >
                  {t("retry")}
                </button>
              </p>
            )}

            {tab === "friends" && (
              <div {...panelProps("friends")} className="mx-auto max-w-2xl space-y-4">
                <AddFriendForm
                  onAdded={() => {
                    fetchFriends();
                    fetchLeaderboard();
                  }}
                />
                {loadingFriends ? (
                  <div className="flex justify-center py-4">
                    <Loader2 className="h-4 w-4 animate-spin text-teal" />
                  </div>
                ) : (
                  <>
                    <FriendList
                      friends={friends}
                      onUpdate={() => {
                        fetchFriends();
                        fetchLeaderboard();
                      }}
                    />
                    {friendsHasMore && (
                      <div className="flex justify-center pt-2">
                        <button
                          onClick={loadMoreFriends}
                          disabled={loadingMoreFriends}
                          className="cursor-pointer text-xs text-teal underline disabled:cursor-wait disabled:opacity-50"
                        >
                          {loadingMoreFriends ? t("loading") : t("loadMore")}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {tab === "challenges" && (
              <div {...panelProps("challenges")} className="space-y-6">
                <ChallengeSuggestions suggestions={suggestions} onPick={pickSuggestion} />
                <CreateChallengeForm
                  key={prefillKey}
                  friends={friends
                    .filter((f) => f.status === "accepted" && f.friend)
                    .map((f) => f.friend!)}
                  loadingFriends={loadingFriends}
                  onCreated={fetchChallenges}
                  prefill={prefill}
                  onClearPrefill={clearPrefill}
                  compact
                />
                <section className="space-y-2">
                  <h3 className="px-0.5 text-[11px] font-medium uppercase tracking-wide text-text-muted">
                    {t("yourChallenges")}
                  </h3>
                  {loadingChallenges ? (
                    <div className="flex justify-center py-4">
                      <Loader2 className="h-4 w-4 animate-spin text-teal" />
                    </div>
                  ) : (
                    <ChallengeList
                      challenges={challengesList}
                      onUpdate={fetchChallenges}
                      layout="grid"
                    />
                  )}
                </section>
              </div>
            )}

            {tab === "leaderboard" && (
              <div
                {...panelProps("leaderboard")}
                tabIndex={0}
                className="mx-auto max-w-2xl space-y-2"
              >
                {loadingLeaderboard ? (
                  <div className="flex justify-center py-4">
                    <Loader2 className="h-4 w-4 animate-spin text-teal" />
                  </div>
                ) : (
                  <LeaderboardTable entries={leaderboard} />
                )}
                {!loadingLeaderboard && leaderboardHasMore && (
                  <div className="flex justify-center pt-2">
                    <button
                      onClick={loadMoreLeaderboard}
                      disabled={loadingMoreLeaderboard}
                      className="cursor-pointer text-xs text-teal underline disabled:cursor-wait disabled:opacity-50"
                    >
                      {loadingMoreLeaderboard ? t("loading") : t("loadMore")}
                    </button>
                  </div>
                )}
                {!loadingLeaderboard && leaderboard.length <= 1 && (
                  <p className="text-center text-xs text-text-muted">
                    {t("addFriendsToSeeThemHere")}{" "}
                    <button
                      onClick={() => {
                        tabRefs.current.friends?.focus();
                        setTab("friends");
                      }}
                      className="cursor-pointer text-teal underline"
                    >
                      {t("goToFriends")}
                    </button>
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </AuthShell>
  );
}
