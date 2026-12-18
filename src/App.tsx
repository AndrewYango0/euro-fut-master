import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bot,
  BrainCircuit,
  Calculator,
  Calendar,
  Cloud,
  Compass,
  Database,
  GitCompare,
  Info,
  Layers,
  Loader2,
  Moon,
  Radio,
  ScrollText,
  Siren,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { AiReviewCenterView } from './components/AiReviewCenterView';
import { AgentCopilotDrawer } from './components/AgentCopilotDrawer';
import { BackupSyncModal } from './components/BackupSyncModal';
import { CardDetailModal } from './components/CardDetailModal';
import { ComparePkView } from './components/ComparePkView';
import { ComplianceFooter } from './components/ComplianceFooter';
import { DatabaseExplorerView } from './components/DatabaseExplorerView';
import { EuropeanCupsView } from './components/EuropeanCupsView';
import { LeagueDatabaseView } from './components/LeagueDatabaseView';
import { LiveMatchTicker } from './components/LiveMatchTicker';
import { MatchAnalysisModal } from './components/MatchAnalysisModal';
import { MatchCenterView } from './components/MatchCenterView';
import { PredictionSimulatorView } from './components/PredictionSimulatorView';
import { SystemLogsView } from './components/SystemLogsView';
import { TacticalBoardView } from './components/TacticalBoardView';
import { TeamFormationsView } from './components/TeamFormationsView';
import { TrendsLeaderboardView } from './components/TrendsLeaderboardView';
import { WeeklyIntelView } from './components/WeeklyIntelView';
import { formatShortBilingualName } from './utils/nameFormat';
import {
  AiReviewLedgerDataset,
  DatasetIndex,
  EuroCupsDataset,
  FutCard,
  LeagueId,
  MatchHubDataset,
  MatchItem,
  MatchLineupBadgeInfo,
  MatchReviewRecord,
  MonthlyDataset,
  SystemLogsDataset,
  TeamFormationsDataset,
} from './types/football';
import {
  buildLiveMatchReviewRecord,
  getMatchingCustomExperienceRules,
  mergeLedgerWithLiveReviews,
} from './utils/aiReviewEngine';
import { useCloudSync } from './utils/cloudSync';
import {
  DataSourceMode,
  loadBootstrapDatasets,
  loadMonthlyDatasetWithFallback,
} from './utils/dataLoader';
import { fetchLiveEspnUpdatesForDates } from './utils/liveScoreService';
import {
  buildLineupBadgeFromSnapshot,
  getNextPreKickoffScheduleDelayMs,
  getPersistedLineupBadges,
  loadOfficialMatchLineupSnapshot,
  prefetchImminentMatchLineupBadges,
} from './utils/officialLineupService';
import { resolveLastAiPredictionTime } from './utils/predictionTime';
import { logAiPredictionUpdate } from './utils/systemLogService';
import { ActiveTab, useUserPreferences } from './utils/userPreferences';

export const App: React.FC = () => {
  const [indexData, setIndexData] = useState<DatasetIndex | null>(null);
  const [dataSource, setDataSource] = useState<DataSourceMode>('local');
  const [datasetCache, setDatasetCache] = useState<Record<string, MonthlyDataset>>({});
  const [matchHub, setMatchHub] = useState<MatchHubDataset | null>(null);
  const [euroCups, setEuroCups] = useState<EuroCupsDataset | null>(null);
  const [staticReviewLedger, setStaticReviewLedger] = useState<AiReviewLedgerDataset | null>(null);
  const [teamFormations, setTeamFormations] = useState<TeamFormationsDataset | null>(null);
  const [systemLogsDataset, setSystemLogsDataset] = useState<SystemLogsDataset | null>(null);
  const [livePatches, setLivePatches] = useState<Map<string, Partial<MatchItem>>>(
    () => new Map()
  );
  const [lineupBadges, setLineupBadges] = useState<Map<string, MatchLineupBadgeInfo>>(
    () => getPersistedLineupBadges()
  );
  const [scoreChangedIds, setScoreChangedIds] = useState<Set<string>>(() => new Set());
  const [liveStatus, setLiveStatus] = useState<{
    loading: boolean;
    lastFetchedAt: string | null;
    online: boolean | null;
  }>({
    loading: false,
    lastFetchedAt: null,
    online: null,
  });
  const lastLiveFetchTsRef = useRef<number>(0);
  const initialCalibratedRef = useRef<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Modals (transient UI overlays)
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [activeCard, setActiveCard] = useState<FutCard | null>(null);
  const [showPipelineModal, setShowPipelineModal] = useState<boolean>(false);
  const [showBackupModal, setShowBackupModal] = useState<boolean>(false);
  const [showAgentDrawer, setShowAgentDrawer] = useState<boolean>(false);
  const [agentInitialPrompt, setAgentInitialPrompt] = useState<string | null>(null);

  const openAgentWithPrompt = useCallback((prompt?: string) => {
    if (prompt && prompt.trim()) {
      setAgentInitialPrompt(prompt.trim());
    }
    setShowAgentDrawer(true);
  }, []);

  const {
    prefs,
    localMutationVersion,
    toggleThemeMode,
    togglePinnedMatch,
    toggleFavoriteClub,
    toggleFavoriteCard,
    saveSimSlip,
    deleteSimSlip,
    setActiveTab,
    setSelectedMonth,
    toggleAutoRefreshLive,
    toggleCompareCard,
    removeComparedCard,
    setComparedCardIds,
    clearComparedCards,
    toggleSimOutcome,
    toggleSimBanker,
    importSimSelections,
    clearSimSelections,
    updateSimSettings,
    updateMatchCenterPrefs,
    setTickerScope,
    updateTacticalBoardPrefs,
    updateTeamFormationsPrefs,
    updateLeagueDbPrefs,
    updateReviewCenterPrefs,
    updateLogCenterPrefs,
    upsertLiveReviews,
    saveMatchReviewNote,
    deleteMatchReviewNote,
    addCustomExperienceRule,
    toggleCustomExperienceRule,
    deleteCustomExperienceRule,
    applyExternalPrefs,
    resetAllPrefs,
  } = useUserPreferences();

  const {
    config: cloudConfig,
    isConnected: isCloudConnected,
    syncState: cloudSyncState,
    connectAndSync,
    syncNow,
    setAutoSync,
    disconnect,
  } = useCloudSync({
    prefs,
    localMutationVersion,
    applyExternalPrefs,
  });

  const activeTab = prefs.activeTab;
  const comparedIds = prefs.comparedCardIds;
  const simSelections = prefs.simSelections;

  const effectiveMonth = useMemo(() => {
    if (!indexData) return '';
    if (
      prefs.selectedMonth &&
      indexData.availableMonths.some((m) => m.month === prefs.selectedMonth)
    ) {
      return prefs.selectedMonth;
    }
    return indexData.latestMonth || indexData.availableMonths[0]?.month || '';
  }, [indexData, prefs.selectedMonth]);

  const pinnedIdSet = useMemo(() => new Set(prefs.pinnedMatchIds), [prefs.pinnedMatchIds]);
  const favoriteClubIdSet = useMemo(
    () => new Set(prefs.favoriteClubIds),
    [prefs.favoriteClubIds]
  );
  const favoriteCardIdSet = useMemo(
    () => new Set(prefs.favoriteCardIds),
    [prefs.favoriteCardIds]
  );

  // Load dataset index & match_hub.json on mount (remote data-live branch first -> ./data/ fallback)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const {
          index,
          matchHub: hubJson,
          aiReviewLedger: ledgerJson,
          teamFormations: formationsJson,
          systemLogs: logsJson,
          euroCups: euroJson,
          source,
        } = await loadBootstrapDatasets();
        if (cancelled) return;
        setDataSource(source);
        setIndexData(index);
        if (hubJson) {
          setMatchHub(hubJson);
        }
        if (euroJson) {
          setEuroCups(euroJson);
        }
        if (ledgerJson) {
          setStaticReviewLedger(ledgerJson);
        }
        if (formationsJson) {
          setTeamFormations(formationsJson);
        }
        if (logsJson) {
          setSystemLogsDataset(logsJson);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '数据索引加载失败');
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load monthly FIFA cards dataset whenever effectiveMonth changes
  useEffect(() => {
    if (!effectiveMonth) return;
    if (datasetCache[effectiveMonth]) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const { dataset: ds } = await loadMonthlyDatasetWithFallback(
          effectiveMonth,
          indexData,
          dataSource
        );
        if (cancelled) return;
        setDatasetCache((prev) => ({ ...prev, [effectiveMonth]: ds }));
        setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : `无法加载 ${effectiveMonth} 月刊数据`);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [effectiveMonth, datasetCache, indexData, dataSource]);

  const currentDataset = effectiveMonth ? datasetCache[effectiveMonth] : null;

  // Merge static matchHub matches with any live ESPN updates
  const mergedMatches = useMemo(() => {
    if (!matchHub) return [];
    if (livePatches.size === 0) return matchHub.matches;
    return matchHub.matches.map((m) => {
      const patch = livePatches.get(m.id);
      return patch ? { ...m, ...patch } : m;
    });
  }, [matchHub, livePatches]);

  const mergedHub = useMemo<MatchHubDataset | null>(() => {
    if (!matchHub) return null;
    return {
      ...matchHub,
      matches: mergedMatches,
    };
  }, [matchHub, mergedMatches]);

  // Reference Beijing date (today, clamped neatly if viewing historical snapshot)
  const referenceDateBj = useMemo(() => {
    const nowBj = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    return nowBj;
  }, []);

  const inProgressCount = useMemo(
    () => mergedMatches.filter((m) => m.status === 'in').length,
    [mergedMatches]
  );

  // Live ESPN refresh handler (covers UTC date + Beijing today & tomorrow so late-night European games never slip)
  const handleRefreshLiveScores = useCallback(async () => {
    if (!matchHub) return;
    lastLiveFetchTsRef.current = Date.now();
    setLiveStatus((prev) => ({ ...prev, loading: true }));
    const todayUtc = new Date().toISOString().slice(0, 10);
    const tomorrowBj = new Date(Date.now() + 32 * 3600000).toISOString().slice(0, 10);
    const res = await fetchLiveEspnUpdatesForDates(
      [todayUtc, referenceDateBj, tomorrowBj],
      mergedMatches
    );
    if (res.updatedMatches.size > 0) {
      setLivePatches((prev) => {
        const next = new Map(prev);
        res.updatedMatches.forEach((v, k) => next.set(k, v));
        return next;
      });
    }
    if (res.scoreChangedIds.size > 0) {
      setScoreChangedIds(res.scoreChangedIds);
      window.setTimeout(() => setScoreChangedIds(new Set()), 8000);
    }
    if (currentDataset) {
      const badgeUpdates = await prefetchImminentMatchLineupBadges({
        matches: mergedMatches,
        clubs: currentDataset.clubs,
        cards: currentDataset.cards,
        trigger: 'live_refresh',
      });
      if (badgeUpdates.size > 0) {
        setLineupBadges((prev) => {
          const next = new Map(prev);
          badgeUpdates.forEach((v, k) => next.set(k, v));
          return next;
        });
      }
    }
    setLiveStatus((prev) => ({
      ...prev,
      loading: false,
      lastFetchedAt: res.fetchedAt,
      online: res.online,
    }));
  }, [matchHub, referenceDateBj, mergedMatches, currentDataset]);

  // Global Pre-Kickoff Lineup Scheduler:
  // Probes matches entering [T-85m .. T-16m], then wakes up at exact T-15m for the FINAL pre-kickoff pull & lock!
  useEffect(() => {
    if (!currentDataset || mergedMatches.length === 0) return;
    let cancelled = false;
    let timer: number | null = null;

    const clearNext = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const runSweepAndSchedule = async () => {
      clearNext();
      if (cancelled) return;
      const badgeUpdates = await prefetchImminentMatchLineupBadges({
        matches: mergedMatches,
        clubs: currentDataset.clubs,
        cards: currentDataset.cards,
        trigger: 'auto_scheduler',
      });
      if (!cancelled && badgeUpdates.size > 0) {
        setLineupBadges((prev) => {
          const next = new Map(prev);
          badgeUpdates.forEach((v, k) => next.set(k, v));
          return next;
        });
      }
      if (cancelled) return;
      const delayMs = getNextPreKickoffScheduleDelayMs(mergedMatches);
      if (delayMs !== null) {
        timer = window.setTimeout(() => {
          void runSweepAndSchedule();
        }, delayMs);
      }
    };

    void runSweepAndSchedule();

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void runSweepAndSchedule();
      }
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      cancelled = true;
      clearNext();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [mergedMatches, currentDataset]);

  // 1. Silent initial calibration once match_hub.json finishes loading
  useEffect(() => {
    if (!matchHub || initialCalibratedRef.current) return;
    initialCalibratedRef.current = true;
    handleRefreshLiveScores();
  }, [matchHub, handleRefreshLiveScores]);

  // 2. Smart Adaptive Polling: 45s when any match is live ('in'), 15m standby + visibility wakeup otherwise
  useEffect(() => {
    if (!prefs.autoRefreshLive || !matchHub) return;
    const intervalMs = inProgressCount > 0 ? 45_000 : 15 * 60_000;
    const timer = window.setInterval(handleRefreshLiveScores, intervalMs);

    const onVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastLiveFetchTsRef.current >= 5 * 60_000
      ) {
        handleRefreshLiveScores();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [prefs.autoRefreshLive, matchHub, inProgressCount, handleRefreshLiveScores]);

  const activeMatch = useMemo(
    () =>
      activeMatchId ? mergedMatches.find((m) => m.id === activeMatchId) || null : null,
    [activeMatchId, mergedMatches]
  );

  // Merge static AI review ledger with any newly live-settled match comparisons
  const mergedReviewLedger = useMemo(
    () => mergeLedgerWithLiveReviews(staticReviewLedger, prefs.savedLiveReviews),
    [staticReviewLedger, prefs.savedLiveReviews]
  );

  // Auto-compare & persist any newly finished live matches not yet in staticReviewLedger
  useEffect(() => {
    if (!staticReviewLedger || !currentDataset || mergedMatches.length === 0) return;
    const knownIds = new Set(staticReviewLedger.reviews.map((r) => r.matchId));
    const clubLookup = new Map(currentDataset.clubs.map((c) => [c.id, c]));
    const freshRecords: MatchReviewRecord[] = [];

    for (const m of mergedMatches) {
      if (
        m.status === 'post' &&
        m.homeScore !== null &&
        m.awayScore !== null &&
        !knownIds.has(m.id) &&
        !prefs.savedLiveReviews[m.id]
      ) {
        const rec = buildLiveMatchReviewRecord(m, clubLookup);
        if (rec) freshRecords.push(rec);
      }
    }
    if (freshRecords.length > 0) {
      upsertLiveReviews(freshRecords);
      for (const rec of freshRecords) {
        const matchLabel = `${rec.homeNameZh} vs ${rec.awayNameZh}`;
        logAiPredictionUpdate({
          level: rec.comparison.primaryHit ? 'success' : 'warn',
          source: '实时完场 AI 自动复盘引擎',
          action: 'LIVE_MATCH_SETTLED',
          title: `${matchLabel} 完场实况结算（${rec.actual.scoreText} · ${rec.comparison.primaryHit ? '预测命中' : '方向偏差'}）`,
          summary: `赛前推荐【${rec.predicted.pickLabel}】，实际赛果 ${rec.actual.resultLabel}（契合度 ${rec.comparison.alignmentScore}分）。${rec.rootCauseSummary}`,
          leagueId: rec.leagueId,
          leagueName: rec.leagueName,
          matchId: rec.matchId,
          matchLabel,
          predictionStage: 'frozen_prematch',
          pickAfter: rec.predicted.pickLabel,
          probSummary: `主 ${rec.predicted.homeWinProb}% / 平 ${rec.predicted.drawProb}% / 客 ${rec.predicted.awayWinProb}%`,
          deltaSummary: `实况 ${rec.actual.scoreText} · Brier ${rec.comparison.brierScore}`,
          details: {
            discrepancyLevel: rec.comparison.discrepancyLevel,
            primaryVerdict: rec.comparison.primaryVerdict,
            alignmentScore: rec.comparison.alignmentScore,
            extractedLesson: rec.extractedLesson,
          },
          dedupeKey: `live_settle_${rec.matchId}`,
          dedupeWindowMs: 60_000,
        });
      }
    }
  }, [
    mergedMatches,
    staticReviewLedger,
    currentDataset,
    prefs.savedLiveReviews,
    upsertLiveReviews,
  ]);

  const reviewByMatchId = useMemo(() => {
    const map = new Map<string, MatchReviewRecord>();
    if (mergedReviewLedger) {
      for (const r of mergedReviewLedger.reviews) {
        map.set(r.matchId, r);
      }
    }
    return map;
  }, [mergedReviewLedger]);

  const prematchSnapshotTimes = useMemo(() => {
    const map = new Map<string, string>();
    const snaps = mergedReviewLedger?.prematchSnapshots;
    if (snaps) {
      for (const [mid, entry] of Object.entries(snaps)) {
        const ts = entry?.prediction?.predictedAt || entry?.capturedAt;
        if (typeof ts === 'string' && ts) {
          map.set(mid, ts);
        }
      }
    }
    return map;
  }, [mergedReviewLedger]);

  const handleLineupBadgeUpdate = useCallback((badge: MatchLineupBadgeInfo) => {
    setLineupBadges((prev) => {
      const existing = prev.get(badge.matchId);
      if (
        existing &&
        existing.confirmed === badge.confirmed &&
        existing.finalLocked === badge.finalLocked &&
        existing.recalibratedAtIso === badge.recalibratedAtIso &&
        existing.fetchedAt === badge.fetchedAt
      ) {
        return prev;
      }
      const next = new Map(prev);
      next.set(badge.matchId, badge);
      return next;
    });
  }, []);

  const handleProbeImminentLineups = useCallback(async () => {
    if (!currentDataset || mergedMatches.length === 0) return;
    const badgeUpdates = await prefetchImminentMatchLineupBadges({
      matches: mergedMatches,
      clubs: currentDataset.clubs,
      cards: currentDataset.cards,
      trigger: 'log_center_probe',
      forceProbe: true,
    });
    if (badgeUpdates.size > 0) {
      setLineupBadges((prev) => {
        const next = new Map(prev);
        badgeUpdates.forEach((v, k) => next.set(k, v));
        return next;
      });
    }
  }, [currentDataset, mergedMatches]);

  const handleProbeSingleMatchLineup = useCallback(
    async (match: MatchItem) => {
      if (!currentDataset) return;
      const snap = await loadOfficialMatchLineupSnapshot({
        match,
        clubs: currentDataset.clubs,
        cards: currentDataset.cards,
        forceProbe: true,
        trigger: 'log_center_probe',
      });
      const badge = buildLineupBadgeFromSnapshot(snap);
      if (badge) {
        handleLineupBadgeUpdate(badge);
      }
    },
    [currentDataset, handleLineupBadgeUpdate]
  );

  const clubExpById = useMemo(() => {
    const map = new Map(
      (mergedReviewLedger?.experienceStore.clubProfiles || []).map((c) => [c.clubId, c])
    );
    return map;
  }, [mergedReviewLedger]);

  const activeMatchReview = useMemo(() => {
    if (!activeMatch) return null;
    const found = reviewByMatchId.get(activeMatch.id);
    if (found) return found;
    if (activeMatch.status === 'post' && currentDataset) {
      const clubLookup = new Map(currentDataset.clubs.map((c) => [c.id, c]));
      return buildLiveMatchReviewRecord(activeMatch, clubLookup);
    }
    return null;
  }, [activeMatch, reviewByMatchId, currentDataset]);

  const activeMatchCustomRules = useMemo(
    () =>
      activeMatch
        ? getMatchingCustomExperienceRules(activeMatch, prefs.customExperienceRules)
        : [],
    [activeMatch, prefs.customExperienceRules]
  );

  const comparedIdSet = useMemo(() => new Set(comparedIds), [comparedIds]);
  const comparedCards = useMemo(() => {
    if (!currentDataset) return [];
    const map = new Map(currentDataset.cards.map((c) => [c.id, c]));
    return comparedIds.map((id) => map.get(id)).filter((x): x is FutCard => Boolean(x));
  }, [currentDataset, comparedIds]);

  const activeSimCount = useMemo(
    () => Object.values(simSelections).filter((s) => s.outcomes.length > 0).length,
    [simSelections]
  );

  const handleCompareToggle = (card: FutCard, e?: React.MouseEvent) => {
    e?.stopPropagation();
    toggleCompareCard(card.id);
  };

  const handleJumpToClub = (clubId: string) => {
    const club = currentDataset?.clubs.find((c) => c.id === clubId);
    updateTacticalBoardPrefs({
      selectedClubId: clubId,
      ...(club ? { selectedLeague: club.leagueId } : {}),
      overrideFormation: null,
    });
    setActiveTab('tactics');
  };

  const handleJumpToClubFormation = (clubId: string) => {
    updateTeamFormationsPrefs({ selectedClubId: clubId });
    setActiveTab('formations');
  };

  const handleJumpToLeague = (leagueId: LeagueId) => {
    updateLeagueDbPrefs({ selectedLeague: leagueId });
    setActiveTab('leagues');
  };

  const handleJumpToSimulator = (subTab: 'ai' | 'slip' | 'calendar' = 'ai') => {
    updateSimSettings({ subTab });
    setActiveTab('simulator');
  };

  const activeCardNextMatch = useMemo(() => {
    if (!activeCard || !mergedMatches.length) return null;
    return (
      mergedMatches.find(
        (m) =>
          (m.status === 'pre' || m.status === 'in') &&
          (m.homeClubId === activeCard.clubId || m.awayClubId === activeCard.clubId)
      ) || null
    );
  }, [activeCard, mergedMatches]);

  const statsSummary = useMemo(() => {
    if (!currentDataset) return { potm: 0, totw: 0, risers: 0 };
    let potm = 0;
    let totw = 0;
    let risers = 0;
    for (const c of currentDataset.cards) {
      if (c.rarity === 'potm') potm++;
      else if (c.rarity === 'totw') totw++;
      if (c.ovrDelta > 0) risers++;
    }
    return { potm, totw, risers };
  }, [currentDataset]);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Sticky Top Portal Header (Two-Tier Portal Bar: Brand/Utilities + Full-Width Menu without Scrollbar) */}
      <header className="sticky top-0 z-40 bg-[#070b14]/95 backdrop-blur-xl border-b border-slate-800/90">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 space-y-2">
          {/* Row 1: Brand Logo & Right Utility Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              onClick={() => setActiveTab('matches')}
              className="flex items-center gap-3 cursor-pointer"
            >
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-300 via-amber-500 to-yellow-700 flex items-center justify-center shadow-[0_0_20px_rgba(250,204,21,0.35)] shrink-0">
                <Trophy className="w-5 h-5 text-slate-950 stroke-[2.5]" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-fut text-lg sm:text-xl font-bold tracking-wider text-white">
                    EURO FUT <span className="text-amber-400">MASTER</span>
                  </span>
                  <span className="hidden md:inline-block px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/30 text-[10px] font-bold text-amber-300">
                    赛事比分 · 盘路指数 · FIFA卡门户
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 hidden sm:block">
                  五大联赛即时赛程比分 · 11v11对阵推演 · 欧亚盘路资料库 · 3100+月度动态角色卡
                </p>
              </div>
            </div>

            {/* Unified Right Utility Controls (Theme Switcher + Month Selector + Pipeline Info) */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => openAgentWithPrompt()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 hover:from-amber-300 hover:to-amber-200 text-slate-950 text-xs font-extrabold shadow-[0_0_16px_rgba(251,191,36,0.3)] transition-all cursor-pointer"
                title="打开交互式足球大师 Agent 战术与滚球推演副驾"
              >
                <Bot className="w-3.5 h-3.5 stroke-[2.4]" />
                <span>大师 Agent</span>
              </button>

              <button
                type="button"
                onClick={toggleThemeMode}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 transition-colors cursor-pointer"
                title={
                  prefs.themeMode === 'light'
                    ? '当前为浅色模式，点击切换至深色模式'
                    : '当前为深色模式，点击切换至浅色模式'
                }
              >
                {prefs.themeMode === 'light' ? (
                  <>
                    <Sun className="w-3.5 h-3.5 text-amber-500" />
                    <span>浅色</span>
                  </>
                ) : (
                  <>
                    <Moon className="w-3.5 h-3.5 text-sky-400" />
                    <span>深色</span>
                  </>
                )}
              </button>

              {indexData && (
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-amber-400/40">
                  <Calendar className="w-3.5 h-3.5 text-amber-400 hidden sm:block" />
                  <select
                    value={effectiveMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="bg-transparent text-xs font-extrabold text-amber-300 focus:outline-none cursor-pointer"
                  >
                    {indexData.availableMonths.map((m) => (
                      <option key={m.month} value={m.month} className="bg-slate-900 text-white">
                        {m.label} ({m.totalCards}卡)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowBackupModal(true)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  cloudSyncState.status === 'error'
                    ? 'bg-rose-950/50 border-rose-500/50 text-rose-300 hover:bg-rose-950/80'
                    : isCloudConnected
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300 hover:bg-emerald-950/60'
                    : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                }`}
                title={
                  isCloudConnected
                    ? `已连接 GitHub Gist 私有云同步${
                        cloudConfig.lastSyncedAt ? ` · 最近同步 ${cloudConfig.lastSyncedAt}` : ''
                      }`
                    : '本地导入/导出备份 & GitHub Gist 私有云同步'
                }
              >
                {cloudSyncState.status === 'syncing' ? (
                  <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" />
                ) : (
                  <Cloud
                    className={`w-3.5 h-3.5 ${
                      cloudSyncState.status === 'error'
                        ? 'text-rose-400'
                        : isCloudConnected
                        ? 'text-emerald-400'
                        : 'text-sky-400'
                    }`}
                  />
                )}
                <span>
                  {cloudSyncState.status === 'syncing'
                    ? '同步中…'
                    : isCloudConnected
                    ? '云同步'
                    : '备份/同步'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowPipelineModal(true)}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-300 transition-colors cursor-pointer"
                title="查看数据自动同步与部署说明"
              >
                <Terminal className="w-3.5 h-3.5 text-sky-400" />
                数据管线
              </button>
            </div>
          </div>

          {/* Row 2: Full-Width Primary Navigation Bar (Wraps cleanly on small screens, zero scrollbar) */}
          <nav className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-800/60">
            {[
              { id: 'matches', label: '赛事比分', icon: Radio },
              { id: 'euro', label: '欧冠/欧战专区', icon: Trophy },
              { id: 'leagues', label: '联赛资料库', icon: BarChart3 },
              {
                id: 'simulator',
                label: `模拟预测${activeSimCount ? ` (${activeSimCount})` : ''}`,
                icon: Calculator,
              },
              {
                id: 'review',
                label: 'AI复盘与经验库',
                icon: BrainCircuit,
              },
              { id: 'explorer', label: '角色卡库', icon: Database },
              { id: 'weekly', label: '伤停与更衣室', icon: Siren },
              { id: 'trends', label: '月度风云榜', icon: Sparkles },
              { id: 'formations', label: '球队常用阵型', icon: Layers },
              { id: 'tactics', label: '96队战术板', icon: Compass },
              {
                id: 'pk',
                label: `PK对比台${comparedIds.length ? ` (${comparedIds.length})` : ''}`,
                icon: GitCompare,
              },
              {
                id: 'logs',
                label: '日志中心',
                icon: ScrollText,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const isAct = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as ActiveTab)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    isAct
                      ? 'bg-amber-400 text-slate-950 shadow-[0_4px_14px_rgba(245,158,11,0.28)]'
                      : 'bg-slate-900/90 text-slate-300 border border-slate-800 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Global Top Horizontal Live & Upcoming Match Ticker (对标 500.com 顶部滚动赛事条) */}
      {mergedHub && (
        <LiveMatchTicker
          matches={mergedHub.matches}
          pinnedIds={pinnedIdSet}
          scoreChangedIds={scoreChangedIds}
          referenceDateBj={referenceDateBj}
          scope={prefs.tickerScope}
          onChangeScope={setTickerScope}
          onSelectMatch={(m) => setActiveMatchId(m.id)}
        />
      )}

      {/* Sub-Header Dataset & Weekly Intel KPI Strip */}
      {currentDataset && (
        <div className="border-b border-slate-800/70 bg-slate-950/50">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                角色卡期数: <strong className="text-amber-300">{currentDataset.month}</strong> (
                {currentDataset.season})
              </span>
              {mergedHub && (
                <span>
                  收录赛事: <strong className="text-white">{mergedHub.totalMatches}</strong> 场 (待赛{' '}
                  <strong className="text-emerald-400">{mergedHub.upcomingCount}</strong> · 完场{' '}
                  <strong className="text-slate-200">{mergedHub.completedCount}</strong>)
                </span>
              )}
              {mergedReviewLedger && (
                <button
                  type="button"
                  onClick={() => setActiveTab('review')}
                  className="hover:underline cursor-pointer text-left"
                  title="点击查看每次AI分析与当天实况比对档案、错因总结与降错经验库"
                >
                  AI复盘:{' '}
                  {mergedReviewLedger.frozenLiveValidation &&
                  mergedReviewLedger.frozenLiveValidation.totalMatches > 0 ? (
                    <strong className="text-emerald-400">
                      实盘冻结 {mergedReviewLedger.frozenLiveValidation.totalMatches}场(命中
                      {mergedReviewLedger.frozenLiveValidation.hitRatePct}%) · 回测错误率{' '}
                      {mergedReviewLedger.walkForwardValidation.baselineErrorRatePct}%→
                      {mergedReviewLedger.walkForwardValidation.calibratedErrorRatePct}%
                    </strong>
                  ) : (
                    <strong className="text-emerald-400">
                      错误率 {mergedReviewLedger.walkForwardValidation.baselineErrorRatePct}% →{' '}
                      {mergedReviewLedger.walkForwardValidation.calibratedErrorRatePct}%
                    </strong>
                  )}
                </button>
              )}
              <span>
                96队动态卡: <strong className="text-white">{currentDataset.totalPlayers}</strong> 球员 +{' '}
                <strong className="text-white">{currentDataset.totalCoaches}</strong> 主帅
              </span>
              <span>
                POTM: <strong className="text-fuchsia-300">{statsSummary.potm}</strong> · TOTW:{' '}
                <strong className="text-amber-300">{statsSummary.totw}</strong> · 本月涨分:{' '}
                <strong className="text-emerald-400">{statsSummary.risers}</strong>
              </span>
              {currentDataset.weeklyIntel && (
                <button
                  type="button"
                  onClick={() => setActiveTab('weekly')}
                  className="hover:underline cursor-pointer text-left"
                  title="点击进入每周伤停、红黄牌禁赛与队内更衣室矛盾情报中心"
                >
                  周报伤停:{' '}
                  <strong className="text-rose-300">
                    {currentDataset.weeklyIntel.totalInjured}伤 /{' '}
                    {currentDataset.weeklyIntel.totalSuspended}停 /{' '}
                    {currentDataset.weeklyIntel.totalYellowWarning}黄牌预警
                  </strong>
                  {' · '}更衣室风波:{' '}
                  <strong className="text-orange-300">
                    {currentDataset.weeklyIntel.conflictClubsCount}队
                  </strong>
                </button>
              )}
            </div>
            <span className="text-slate-500 hidden md:inline">
              点击任意场次「析」查看双队 11v11 首发对位与欧亚盘路 · 点击球员直达高清 FIFA 卡面
            </span>
          </div>
        </div>
      )}

      {/* Main Portal Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
        {loading && !currentDataset ? (
          <div className="flex flex-col items-center justify-center py-28 gap-3">
            <Loader2 className="w-9 h-9 text-amber-400 animate-spin" />
            <p className="text-sm font-semibold text-slate-300">
              正在加载五大联赛赛事指数门户与 FIFA 动态角色卡库...
            </p>
          </div>
        ) : error ? (
          <div className="rounded-2xl bg-rose-950/30 border border-rose-500/40 p-8 text-center space-y-2">
            <p className="text-rose-300 font-bold">{error}</p>
            <p className="text-xs text-slate-400">
              请先在项目根目录运行 <code>pnpm run generate:all</code> 生成月度角色卡与赛事资料库数据。
            </p>
          </div>
        ) : currentDataset ? (
          <>
            {activeTab === 'matches' && mergedHub && (
              <MatchCenterView
                hub={mergedHub}
                clubs={currentDataset.clubs}
                referenceDateBj={referenceDateBj}
                pinnedIds={pinnedIdSet}
                favoriteClubIds={favoriteClubIdSet}
                simSelections={simSelections}
                scoreChangedIds={scoreChangedIds}
                lineupBadges={lineupBadges}
                prematchSnapshotTimes={prematchSnapshotTimes}
                reviewByMatchId={reviewByMatchId}
                matchCenterPrefs={prefs.matchCenter}
                onUpdatePrefs={updateMatchCenterPrefs}
                liveStatus={{
                  ...liveStatus,
                  autoRefresh: prefs.autoRefreshLive,
                  inProgressCount,
                }}
                onRefreshLive={handleRefreshLiveScores}
                onToggleAutoRefresh={toggleAutoRefreshLive}
                onTogglePin={togglePinnedMatch}
                onToggleSimOutcome={toggleSimOutcome}
                onSelectMatch={(m) => setActiveMatchId(m.id)}
                onJumpToLeague={handleJumpToLeague}
                onJumpToClub={handleJumpToClub}
                onJumpToSimulator={handleJumpToSimulator}
                onJumpToReview={() => setActiveTab('review')}
                onOpenAgent={openAgentWithPrompt}
              />
            )}

            {activeTab === 'euro' && (
              <EuropeanCupsView
                euroCups={euroCups}
                favoriteClubIds={favoriteClubIdSet}
                onJumpToClub={handleJumpToClub}
                onAskAgent={(p) => openAgentWithPrompt(p)}
              />
            )}

            {activeTab === 'leagues' && mergedHub && (
              <LeagueDatabaseView
                hub={mergedHub}
                dbPrefs={prefs.leagueDb}
                onUpdateDbPrefs={updateLeagueDbPrefs}
                cards={currentDataset.cards}
                favoriteClubIds={favoriteClubIdSet}
                onToggleFavoriteClub={toggleFavoriteClub}
                onSelectMatch={(m) => setActiveMatchId(m.id)}
                onSelectCard={setActiveCard}
                onJumpToClub={handleJumpToClub}
              />
            )}

            {activeTab === 'simulator' && mergedHub && (
              <PredictionSimulatorView
                hub={mergedHub}
                reviewLedger={mergedReviewLedger}
                simSettings={prefs.simSettings}
                onUpdateSimSettings={updateSimSettings}
                simSelections={simSelections}
                savedSlips={prefs.savedSlips}
                onToggleSimOutcome={toggleSimOutcome}
                onToggleSimBanker={toggleSimBanker}
                onImportSelections={importSimSelections}
                onClearSimSelections={clearSimSelections}
                onSaveSlip={saveSimSlip}
                onDeleteSlip={deleteSimSlip}
                onSelectMatch={(m) => setActiveMatchId(m.id)}
              />
            )}

            {activeTab === 'review' && mergedReviewLedger && (
              <AiReviewCenterView
                ledger={mergedReviewLedger}
                matches={mergedMatches}
                clubs={currentDataset.clubs}
                reviewPrefs={prefs.reviewCenter}
                userNotes={prefs.userReviewNotes}
                customRules={prefs.customExperienceRules}
                onUpdatePrefs={updateReviewCenterPrefs}
                onSaveNote={saveMatchReviewNote}
                onDeleteNote={deleteMatchReviewNote}
                onAddCustomRule={addCustomExperienceRule}
                onToggleCustomRule={toggleCustomExperienceRule}
                onDeleteCustomRule={deleteCustomExperienceRule}
                onSelectMatch={(m) => setActiveMatchId(m.id)}
                onJumpToClub={handleJumpToClub}
              />
            )}

            {activeTab === 'explorer' && (
              <DatabaseExplorerView
                cards={currentDataset.cards}
                leagues={currentDataset.leagues}
                clubs={currentDataset.clubs}
                onSelectCard={setActiveCard}
                onCompareToggle={handleCompareToggle}
                comparedIds={comparedIdSet}
                favoriteCardIds={favoriteCardIdSet}
              />
            )}

            {activeTab === 'weekly' && (
              <WeeklyIntelView
                weeklyMeta={currentDataset.weeklyIntel}
                cards={currentDataset.cards}
                clubs={currentDataset.clubs}
                leagues={currentDataset.leagues}
                onSelectCard={setActiveCard}
                onCompareToggle={handleCompareToggle}
                comparedIds={comparedIdSet}
                onJumpToClub={handleJumpToClub}
              />
            )}

            {activeTab === 'trends' && (
              <TrendsLeaderboardView
                month={currentDataset.month}
                cards={currentDataset.cards}
                leagues={currentDataset.leagues}
                onSelectCard={setActiveCard}
                onCompareToggle={handleCompareToggle}
                comparedIds={comparedIdSet}
              />
            )}

            {activeTab === 'formations' && (
              <TeamFormationsView
                dataset={teamFormations}
                cards={currentDataset.cards}
                clubs={currentDataset.clubs}
                leagues={currentDataset.leagues}
                matches={mergedMatches}
                prefs={prefs.teamFormations}
                onUpdatePrefs={updateTeamFormationsPrefs}
                onSelectCard={setActiveCard}
                onJumpToTactics={handleJumpToClub}
                onSelectMatch={(m) => setActiveMatchId(m.id)}
                favoriteClubIds={favoriteClubIdSet}
                onToggleFavoriteClub={toggleFavoriteClub}
              />
            )}

            {activeTab === 'tactics' && (
              <TacticalBoardView
                cards={currentDataset.cards}
                clubs={currentDataset.clubs}
                leagues={currentDataset.leagues}
                teamFormations={teamFormations}
                boardPrefs={prefs.tacticalBoard}
                onUpdateBoardPrefs={updateTacticalBoardPrefs}
                onSelectCard={setActiveCard}
                onCompareToggle={handleCompareToggle}
                comparedIds={comparedIdSet}
                favoriteClubIds={favoriteClubIdSet}
                onToggleFavoriteClub={toggleFavoriteClub}
                matches={mergedMatches}
                onSelectMatch={(m) => setActiveMatchId(m.id)}
                onJumpToFormation={handleJumpToClubFormation}
              />
            )}

            {activeTab === 'pk' && (
              <ComparePkView
                allCards={currentDataset.cards}
                comparedCards={comparedCards}
                onAddCard={(c) => handleCompareToggle(c)}
                onRemoveCard={removeComparedCard}
                onClearAll={clearComparedCards}
                onSetCards={(list) => setComparedCardIds(list.slice(0, 3).map((c) => c.id))}
                onSelectCard={setActiveCard}
              />
            )}

            {activeTab === 'logs' && (
              <SystemLogsView
                pipelineLogs={systemLogsDataset}
                indexData={indexData}
                dataSource={dataSource}
                matches={mergedMatches}
                lineupBadges={lineupBadges}
                logPrefs={prefs.logCenter}
                liveStatus={{
                  ...liveStatus,
                  autoRefresh: prefs.autoRefreshLive,
                  inProgressCount,
                }}
                onUpdatePrefs={updateLogCenterPrefs}
                onRefreshLive={handleRefreshLiveScores}
                onProbeImminentLineups={handleProbeImminentLineups}
                onProbeSingleMatchLineup={handleProbeSingleMatchLineup}
                onSelectMatch={(m) => setActiveMatchId(m.id)}
                onJumpToReview={() => setActiveTab('review')}
              />
            )}
          </>
        ) : null}
      </main>

      {/* Portal Directory & Compliance Footer */}
      <ComplianceFooter onNavigateTab={(tab) => setActiveTab(tab as ActiveTab)} />

      {/* Floating 3/1/0 Bet-Slip Summary Dock (when selections exist outside simulator tab) */}
      {activeSimCount > 0 && activeTab !== 'simulator' && (
        <div className="fixed bottom-5 left-5 z-40 flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-emerald-400/50 shadow-[0_12px_36px_rgba(0,0,0,0.65)]">
          <div className="text-xs text-slate-200">
            模拟选号单已选 <strong className="text-amber-300 font-fut text-base">{activeSimCount}</strong> 场
          </div>
          <button
            type="button"
            onClick={() => handleJumpToSimulator('slip')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer"
          >
            <Calculator className="w-3.5 h-3.5" />
            计算过关组合
          </button>
          <button
            type="button"
            onClick={clearSimSelections}
            className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
            title="清空已选场次"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Floating PK Comparison Dock (when not on PK tab) */}
      {comparedCards.length > 0 && activeTab !== 'pk' && (
        <div className="fixed bottom-5 right-5 z-40 flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-amber-400/50 shadow-[0_12px_36px_rgba(0,0,0,0.65)]">
          <div className="flex items-center gap-2">
            {comparedCards.map((c) => (
              <span
                key={c.id}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-bold text-white border border-slate-700"
              >
                {formatShortBilingualName(c)}
                <strong className="text-amber-300 font-fut">{c.ovr}</strong>
                <button
                  type="button"
                  onClick={() => removeComparedCard(c.id)}
                  className="text-slate-400 hover:text-rose-400 ml-0.5 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('pk')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer"
          >
            <GitCompare className="w-3.5 h-3.5" />
            进入 PK 对比 ({comparedCards.length}/3)
          </button>
        </div>
      )}

      {/* Single-Match Deep Tactical, H2H, Handicap & Odds Modal */}
      {currentDataset && (
        <MatchAnalysisModal
          match={activeMatch}
          allMatches={mergedMatches}
          leagueHub={activeMatch && mergedHub ? mergedHub.leagueHubs[activeMatch.leagueId] : undefined}
          clubs={currentDataset.clubs}
          cards={currentDataset.cards}
          isPinned={activeMatch ? pinnedIdSet.has(activeMatch.id) : false}
          selectedSimOutcomes={activeMatch ? simSelections[activeMatch.id]?.outcomes || [] : []}
          onClose={() => setActiveMatchId(null)}
          onTogglePin={togglePinnedMatch}
          onToggleSimOutcome={toggleSimOutcome}
          onSelectCard={(c) => setActiveCard(c)}
          onJumpToClub={handleJumpToClub}
          onSendToPk={(list) => {
            setComparedCardIds(list.slice(0, 3).map((c) => c.id));
            setActiveTab('pk');
          }}
          reviewRecord={activeMatchReview}
          userReviewNote={activeMatch ? prefs.userReviewNotes[activeMatch.id] || null : null}
          matchingCustomRules={activeMatchCustomRules}
          homeClubExp={activeMatch ? clubExpById.get(activeMatch.homeClubId) || null : null}
          awayClubExp={activeMatch ? clubExpById.get(activeMatch.awayClubId) || null : null}
          onSaveReviewNote={saveMatchReviewNote}
          onAddCustomRule={addCustomExperienceRule}
          onJumpToReviewCenter={(dateBj) => {
            if (dateBj) {
              updateReviewCenterPrefs({ subTab: 'daily', selectedDate: dateBj });
            }
            setActiveTab('review');
          }}
          lastPredictionTimeInfo={
            activeMatch
              ? resolveLastAiPredictionTime({
                  match: activeMatch,
                  hubGeneratedAt: mergedHub?.generatedAt,
                  snapshotCapturedAt: prematchSnapshotTimes.get(activeMatch.id),
                  reviewRecord: activeMatchReview,
                  xiBadge: lineupBadges.get(activeMatch.id),
                })
              : null
          }
          onLineupBadgeUpdate={handleLineupBadgeUpdate}
          teamFormations={teamFormations}
          onAskAgent={(prompt) => openAgentWithPrompt(prompt)}
        />
      )}

      {/* Interactive Football Master Agent Copilot & Sandbox Drawer */}
      <AgentCopilotDrawer
        open={showAgentDrawer}
        initialPrompt={agentInitialPrompt}
        onConsumeInitialPrompt={() => setAgentInitialPrompt(null)}
        onClose={() => setShowAgentDrawer(false)}
        dataContext={{
          hub: mergedHub,
          euroCups,
          clubs: currentDataset?.clubs || [],
          cards: currentDataset?.cards || [],
          reviewLedger: mergedReviewLedger,
          teamFormations,
          focusedMatch: activeMatch,
          favoriteClubIds: prefs.favoriteClubIds,
        }}
        simSelections={simSelections}
        onImportSimSelections={importSimSelections}
        onOpenMatch={(mid) => setActiveMatchId(mid)}
        onOpenCard={(cid) => {
          const found = currentDataset?.cards.find((c) => c.id === cid);
          if (found) setActiveCard(found);
        }}
        onSwitchTab={(tab) => setActiveTab(tab)}
      />

      {/* FIFA Card Detail & HD PNG Export Modal (rendered after MatchAnalysisModal so z-index stacks cleanly on top!) */}
      <CardDetailModal
        card={activeCard}
        onClose={() => setActiveCard(null)}
        onCompareToggle={(c) => handleCompareToggle(c)}
        isCompared={activeCard ? comparedIdSet.has(activeCard.id) : false}
        isFavorite={activeCard ? favoriteCardIdSet.has(activeCard.id) : false}
        onToggleFavorite={toggleFavoriteCard}
        nextClubMatch={activeCardNextMatch}
        onSelectMatch={(m) => setActiveMatchId(m.id)}
        onSelectClub={handleJumpToClub}
      />

      {/* Backup Export/Import & GitHub Gist Private Cloud Sync Modal */}
      <BackupSyncModal
        open={showBackupModal}
        onClose={() => setShowBackupModal(false)}
        prefs={prefs}
        onApplyImport={(incoming, mode) => applyExternalPrefs(incoming, mode, 'local_import')}
        onResetPrefs={resetAllPrefs}
        cloudConfig={cloudConfig}
        isCloudConnected={isCloudConnected}
        cloudSyncState={cloudSyncState}
        onConnectCloud={connectAndSync}
        onSyncCloudNow={(dir) => syncNow(dir)}
        onToggleAutoSync={setAutoSync}
        onDisconnectCloud={disconnect}
      />

      {/* Pipeline Info Modal */}
      {showPipelineModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowPipelineModal(false)}
        >
          <div
            className="w-full max-w-xl rounded-2xl bg-[#0c1322] border border-slate-700 p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Info className="w-5 h-5 text-sky-400" />
                <h3 className="text-base font-bold text-white">赛事比分、盘路指数与角色卡更新指南</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPipelineModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
              <div className="flex items-center justify-between rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-2">
                <span className="text-slate-400">当前静态快照通道</span>
                <span
                  className={
                    dataSource === 'remote'
                      ? 'font-bold text-emerald-400'
                      : 'font-bold text-amber-300'
                  }
                >
                  {dataSource === 'remote'
                    ? 'GitHub data-live 分支实时直连（免重部署）'
                    : '本地静态快照兜底 (./data/)'}
                </span>
              </div>

              <p>
                本项目内置双引擎数据管线，自动融合{' '}
                <strong className="text-amber-300">EA Sports FC 官方评分底盘</strong>、
                <strong className="text-sky-300">ESPN 五大联赛赛果/赛程/国际盘口</strong> 与{' '}
                <strong className="text-rose-300">每周伤停红黄牌情报</strong>：
              </p>

              <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 font-mono text-[11px] space-y-1.5 text-emerald-300">
                <div className="text-slate-400"># 1. 每周抓取球员伤病、红黄牌禁赛与队内更衣室矛盾（或双击 update-weekly.bat）</div>
                <div>pnpm run sync:weekly</div>
                <div className="text-slate-400 pt-1"># 2. 一键全量同步角色卡 + 赛事盘路与AI预测库（或双击 update-monthly.bat）</div>
                <div>pnpm run generate:all</div>
                <div className="text-slate-400 pt-1"># 3. 构建纯静态网页（支持部署至 Vercel 或 GitHub Pages）</div>
                <div>pnpm run build</div>
              </div>

              <p className="text-slate-400">
                在网页端「赛事比分」大厅也可随时点击 <strong>刷新即时比分</strong>（或开启 60 秒自动刷新），前端会直连 ESPN 公开接口实时合并当日进行中比分与最新赔率。
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default App;
