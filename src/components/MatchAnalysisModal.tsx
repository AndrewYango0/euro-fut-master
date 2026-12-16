import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  BrainCircuit,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Flame,
  GitCompare,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  Shield,
  Sparkles,
  Star,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import {
  AiClubExperienceProfile,
  ClubSummary,
  CustomExperienceRule,
  FutCard,
  LeagueHubData,
  MatchItem,
  MatchLineupBadgeInfo,
  MatchReviewRecord,
  OfficialMatchLineupSnapshot,
  OfficialPlayerMatchMeta,
  SimOutcomeCode,
  TeamFormationsDataset,
  UserMatchReviewNote,
} from '../types/football';
import { buildBestLineupForClub } from '../utils/lineupBuilder';
import {
  buildLineupBadgeFromSnapshot,
  FINAL_LINEUP_CUTOFF_MINUTES,
  getNextPreKickoffScheduleDelayMs,
  loadOfficialMatchLineupSnapshot,
  PRE_KICKOFF_PROBE_MINUTES,
} from '../utils/officialLineupService';
import {
  formatLeadBeforeKickoff,
  formatTimestampBj,
  ResolvedPredictionTimeInfo,
} from '../utils/predictionTime';
import { humanizeExperienceBullet, resolveMatchCorrectionReason } from '../utils/correctionReason';
import { InPlaySandboxPanel } from './InPlaySandboxPanel';

interface MatchAnalysisModalProps {
  match: MatchItem | null;
  allMatches: MatchItem[];
  leagueHub?: LeagueHubData;
  clubs: ClubSummary[];
  cards: FutCard[];
  isPinned: boolean;
  selectedSimOutcomes: SimOutcomeCode[];
  onClose: () => void;
  onTogglePin: (matchId: string) => void;
  onToggleSimOutcome: (matchId: string, code: SimOutcomeCode) => void;
  onSelectCard: (card: FutCard) => void;
  onJumpToClub: (clubId: string) => void;
  onSendToPk: (cardsToCompare: FutCard[]) => void;
  reviewRecord?: MatchReviewRecord | null;
  userReviewNote?: UserMatchReviewNote | null;
  matchingCustomRules?: CustomExperienceRule[];
  homeClubExp?: AiClubExperienceProfile | null;
  awayClubExp?: AiClubExperienceProfile | null;
  onSaveReviewNote?: (note: UserMatchReviewNote) => void;
  onAddCustomRule?: (rule: CustomExperienceRule) => void;
  onJumpToReviewCenter?: (dateBj?: string) => void;
  lastPredictionTimeInfo?: ResolvedPredictionTimeInfo | null;
  onLineupBadgeUpdate?: (badge: MatchLineupBadgeInfo) => void;
  teamFormations?: TeamFormationsDataset | null;
  onAskAgent?: (prompt: string) => void;
}

type ModalTab = 'lineup' | 'inplay_sandbox' | 'h2h' | 'odds' | 'events' | 'review';

function OddsTrendValue({ openVal, closeVal }: { openVal: number; closeVal: number }) {
  const diff = Number((closeVal - openVal).toFixed(2));
  if (diff > 0.01) {
    return (
      <span className="font-mono font-bold text-rose-400">
        {closeVal.toFixed(2)} <span className="text-[10px]">↑</span>
      </span>
    );
  }
  if (diff < -0.01) {
    return (
      <span className="font-mono font-bold text-emerald-400">
        {closeVal.toFixed(2)} <span className="text-[10px]">↓</span>
      </span>
    );
  }
  return <span className="font-mono font-bold text-slate-200">{closeVal.toFixed(2)}</span>;
}

export const MatchAnalysisModal: React.FC<MatchAnalysisModalProps> = ({
  match,
  allMatches,
  leagueHub,
  clubs,
  cards,
  isPinned,
  selectedSimOutcomes,
  onClose,
  onTogglePin,
  onToggleSimOutcome,
  onSelectCard,
  onJumpToClub,
  onSendToPk,
  reviewRecord,
  userReviewNote,
  matchingCustomRules = [],
  homeClubExp,
  awayClubExp,
  onSaveReviewNote,
  onAddCustomRule,
  onJumpToReviewCenter,
  lastPredictionTimeInfo,
  onLineupBadgeUpdate,
  teamFormations,
  onAskAgent,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('lineup');
  const [sameVenueOnly, setSameVenueOnly] = useState<boolean>(false);
  const [noteInput, setNoteInput] = useState<string>('');
  const [causeTagInput, setCauseTagInput] = useState<string>('');
  const [lessonInput, setLessonInput] = useState<string>('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Official Matchday Starting XI state (probed ~85m pre-kickoff, live, and post-match)
  const [officialSnapshot, setOfficialSnapshot] =
    useState<OfficialMatchLineupSnapshot | null>(null);
  const [lineupLoading, setLineupLoading] = useState<boolean>(false);
  const [lineupViewMode, setLineupViewMode] = useState<'official' | 'projected'>('official');

  useEffect(() => {
    if (!match) return;
    if (match.status === 'in') {
      setActiveTab('inplay_sandbox');
    } else if (activeTab === 'review' && match.status !== 'post') {
      setActiveTab('lineup');
    }
    setNoteInput(userReviewNote?.note || reviewRecord?.rootCauseSummary || '');
    setCauseTagInput(
      userReviewNote?.customCauseTag || reviewRecord?.errorCauses[0]?.label || '赛后实况复盘'
    );
    setLessonInput(userReviewNote?.lessonForNextTime || reviewRecord?.extractedLesson || '');
    setSavedNotice(null);
    setLineupViewMode('official');
  }, [match?.id]);

  // Fetch official ESPN/Opta starting XI with exact T-15m final pre-kickoff pull & lock
  useEffect(() => {
    if (!match || cards.length === 0) {
      setOfficialSnapshot(null);
      return;
    }
    let cancelled = false;
    let nextTimer: number | null = null;

    const clearScheduled = () => {
      if (nextTimer !== null) {
        window.clearTimeout(nextTimer);
        nextTimer = null;
      }
    };

    const scheduleNextMilestone = (snap: OfficialMatchLineupSnapshot) => {
      clearScheduled();
      if (cancelled) return;
      // Once T-15m final pull has locked a pre-kickoff match, stop all automatic pre-kickoff fetches!
      if (match.status === 'pre' && snap.finalPreKickoffLocked) {
        return;
      }
      if (match.status === 'pre') {
        const delayMs = getNextPreKickoffScheduleDelayMs([match]);
        if (delayMs !== null) {
          nextTimer = window.setTimeout(() => {
            void runFetch(false);
          }, delayMs);
        }
      }
    };

    const runFetch = async (forceProbe = false) => {
      if (!cancelled) setLineupLoading(true);
      const snap = await loadOfficialMatchLineupSnapshot({
        match,
        clubs,
        cards,
        forceProbe,
        trigger: forceProbe ? 'manual_probe' : 'modal_open',
      });
      if (!cancelled) {
        setOfficialSnapshot(snap);
        const badge = buildLineupBadgeFromSnapshot(snap);
        if (badge) onLineupBadgeUpdate?.(badge);
        setLineupLoading(false);
        scheduleNextMilestone(snap);
      }
    };

    void runFetch(false);

    return () => {
      cancelled = true;
      clearScheduled();
    };
  }, [match?.id, match?.status, clubs, cards]);

  const handleManualProbeLineup = async () => {
    if (!match || lineupLoading) return;
    setLineupLoading(true);
    const snap = await loadOfficialMatchLineupSnapshot({
      match,
      clubs,
      cards,
      forceProbe: true,
      trigger: 'manual_probe',
    });
    setOfficialSnapshot(snap);
    const badge = buildLineupBadgeFromSnapshot(snap);
    if (badge) onLineupBadgeUpdate?.(badge);
    setLineupLoading(false);
  };

  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const homeClub = useMemo(
    () => (match ? clubs.find((c) => c.id === match.homeClubId) || null : null),
    [clubs, match]
  );
  const awayClub = useMemo(
    () => (match ? clubs.find((c) => c.id === match.awayClubId) || null : null),
    [clubs, match]
  );

  const homeSquad = useMemo(
    () =>
      match
        ? cards.filter((c) => c.clubId === match.homeClubId && c.role === 'player')
        : [],
    [cards, match]
  );
  const awaySquad = useMemo(
    () =>
      match
        ? cards.filter((c) => c.clubId === match.awayClubId && c.role === 'player')
        : [],
    [cards, match]
  );

  const homeCoach = useMemo(
    () =>
      match
        ? cards.find((c) => c.clubId === match.homeClubId && c.role === 'coach') || null
        : null,
    [cards, match]
  );
  const awayCoach = useMemo(
    () =>
      match
        ? cards.find((c) => c.clubId === match.awayClubId && c.role === 'coach') || null
        : null,
    [cards, match]
  );

  const homeFormationProfile = useMemo(
    () =>
      match && teamFormations
        ? teamFormations.clubs.find((c) => c.clubId === match.homeClubId) || null
        : null,
    [teamFormations, match]
  );
  const awayFormationProfile = useMemo(
    () =>
      match && teamFormations
        ? teamFormations.clubs.find((c) => c.clubId === match.awayClubId) || null
        : null,
    [teamFormations, match]
  );

  const homeLineup = useMemo(
    () =>
      buildBestLineupForClub(
        homeSquad,
        homeCoach?.formation || homeClub?.formation,
        homeFormationProfile
      ),
    [homeSquad, homeCoach, homeClub, homeFormationProfile]
  );
  const awayLineup = useMemo(
    () =>
      buildBestLineupForClub(
        awaySquad,
        awayCoach?.formation || awayClub?.formation,
        awayFormationProfile
      ),
    [awaySquad, awayCoach, awayClub, awayFormationProfile]
  );

  // H2H, Recent Form, and Upcoming Congestion Schedule
  const h2hMatches = useMemo(() => {
    if (!match) return [];
    return allMatches
      .filter(
        (m) =>
          m.id !== match.id &&
          m.status === 'post' &&
          ((m.homeClubId === match.homeClubId && m.awayClubId === match.awayClubId) ||
            (m.homeClubId === match.awayClubId && m.awayClubId === match.homeClubId))
      )
      .sort((a, b) => b.kickoffUtc.localeCompare(a.kickoffUtc));
  }, [allMatches, match]);

  const getRecentMatchesForClub = (clubId: string, venueFilter: 'all' | 'home' | 'away') => {
    if (!match) return [];
    return allMatches
      .filter((m) => {
        if (m.status !== 'post' || m.id === match.id) return false;
        if (m.kickoffUtc >= match.kickoffUtc && match.status === 'post') return false;
        if (venueFilter === 'home') return m.homeClubId === clubId;
        if (venueFilter === 'away') return m.awayClubId === clubId;
        return m.homeClubId === clubId || m.awayClubId === clubId;
      })
      .sort((a, b) => b.kickoffUtc.localeCompare(a.kickoffUtc))
      .slice(0, 6);
  };

  const getUpcomingForClub = (clubId: string) => {
    if (!match) return [];
    return allMatches
      .filter(
        (m) =>
          m.id !== match.id &&
          m.kickoffUtc > match.kickoffUtc &&
          (m.homeClubId === clubId || m.awayClubId === clubId)
      )
      .sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc))
      .slice(0, 3);
  };

  // Disciplinary / card risk players from leagueHub.seasonLeaders.discipline
  const disciplineAlerts = useMemo(() => {
    if (!match || !leagueHub) return [];
    return leagueHub.seasonLeaders.discipline.filter(
      (d) =>
        (d.clubId === match.homeClubId || d.clubId === match.awayClubId) &&
        (d.redCards > 0 || d.yellowCards >= 2)
    );
  }, [match, leagueHub]);

  if (!match) return null;

  const homeRecent = getRecentMatchesForClub(
    match.homeClubId,
    sameVenueOnly ? 'home' : 'all'
  );
  const awayRecent = getRecentMatchesForClub(
    match.awayClubId,
    sameVenueOnly ? 'away' : 'all'
  );
  const homeUpcoming = getUpcomingForClub(match.homeClubId);
  const awayUpcoming = getUpcomingForClub(match.awayClubId);

  const homeStandingsTotal = leagueHub?.standings.total.find((r) => r.clubId === match.homeClubId);
  const homeStandingsVenue = leagueHub?.standings.home.find((r) => r.clubId === match.homeClubId);
  const awayStandingsTotal = leagueHub?.standings.total.find((r) => r.clubId === match.awayClubId);
  const awayStandingsVenue = leagueHub?.standings.away.find((r) => r.clubId === match.awayClubId);

  const anyOfficialConfirmed = Boolean(
    officialSnapshot && (officialSnapshot.home.isOfficial || officialSnapshot.away.isOfficial)
  );
  const bothOfficialConfirmed = Boolean(
    officialSnapshot && officialSnapshot.home.isOfficial && officialSnapshot.away.isOfficial
  );
  const showingOfficial = anyOfficialConfirmed && lineupViewMode === 'official';
  const recalibrated = officialSnapshot?.recalibratedPrediction || null;

  const displayHomeStarters: {
    slot: (typeof homeLineup.starters)[number]['slot'];
    player: FutCard;
    meta?: OfficialPlayerMatchMeta;
  }[] =
    showingOfficial && officialSnapshot?.home.isOfficial
      ? officialSnapshot.home.starters
      : homeLineup.starters;

  const displayAwayStarters: {
    slot: (typeof awayLineup.starters)[number]['slot'];
    player: FutCard;
    meta?: OfficialPlayerMatchMeta;
  }[] =
    showingOfficial && officialSnapshot?.away.isOfficial
      ? officialSnapshot.away.starters
      : awayLineup.starters;

  const displayHomeAvgOvr =
    showingOfficial && officialSnapshot?.home.isOfficial
      ? officialSnapshot.home.avgStarterOvr
      : homeLineup.avgStarterOvr;
  const displayAwayAvgOvr =
    showingOfficial && officialSnapshot?.away.isOfficial
      ? officialSnapshot.away.avgStarterOvr
      : awayLineup.avgStarterOvr;

  const displayHomeAtt =
    showingOfficial && officialSnapshot?.home.isOfficial
      ? officialSnapshot.home.rotation.attRating
      : homeClub?.attRating ?? 78;
  const displayAwayAtt =
    showingOfficial && officialSnapshot?.away.isOfficial
      ? officialSnapshot.away.rotation.attRating
      : awayClub?.attRating ?? 78;

  const displayHomeMid =
    showingOfficial && officialSnapshot?.home.isOfficial
      ? officialSnapshot.home.rotation.midRating
      : homeClub?.midRating ?? 78;
  const displayAwayMid =
    showingOfficial && officialSnapshot?.away.isOfficial
      ? officialSnapshot.away.rotation.midRating
      : awayClub?.midRating ?? 78;

  const displayHomeDef =
    showingOfficial && officialSnapshot?.home.isOfficial
      ? officialSnapshot.home.rotation.defRating
      : homeClub?.defRating ?? 78;
  const displayAwayDef =
    showingOfficial && officialSnapshot?.away.isOfficial
      ? officialSnapshot.away.rotation.defRating
      : awayClub?.defRating ?? 78;

  const homeTopStar = displayHomeStarters[0]
    ? [...displayHomeStarters].sort((a, b) => b.player.ovr - a.player.ovr)[0]?.player
    : null;
  const awayTopStar = displayAwayStarters[0]
    ? [...displayAwayStarters].sort((a, b) => b.player.ovr - a.player.ovr)[0]?.player
    : null;

  const summarizeRecentForm = (clubId: string, list: MatchItem[]) => {
    let w = 0;
    let d = 0;
    let l = 0;
    let ahW = 0;
    for (const rm of list) {
      const isHome = rm.homeClubId === clubId;
      const myScore = (isHome ? rm.homeScore : rm.awayScore) ?? 0;
      const opScore = (isHome ? rm.awayScore : rm.homeScore) ?? 0;
      if (myScore > opScore) w++;
      else if (myScore === opScore) d++;
      else l++;

      const ah = rm.settlement?.asianResult;
      if ((isHome && ah === 'win') || (!isHome && ah === 'loss')) ahW++;
    }
    const n = Math.max(1, list.length);
    return {
      w,
      d,
      l,
      winPct: Math.round((w / n) * 100),
      ahWinPct: Math.round((ahW / n) * 100),
    };
  };

  const homeRecentSum = summarizeRecentForm(match.homeClubId, homeRecent);
  const awayRecentSum = summarizeRecentForm(match.awayClubId, awayRecent);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-6xl max-h-[92vh] flex flex-col rounded-2xl bg-[#0a101d] border border-slate-700/80 shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Match Header Scoreboard Banner */}
        <div className="bg-gradient-to-r from-slate-950 via-[#10192e] to-slate-950 border-b border-slate-800 px-4 sm:px-6 py-4 shrink-0">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 text-amber-300 font-bold">
                {match.leagueName} · {match.roundLabel}
              </span>
              <span className="font-mono">{match.issueCode}</span>
              <span>·</span>
              <span className="font-mono">
                {match.dateBj} {match.timeBj}
              </span>
              {match.venue && <span className="hidden md:inline text-slate-500">· {match.venue}</span>}
            </div>

            <div className="flex items-center gap-2">
              {onAskAgent && (
                <button
                  type="button"
                  onClick={() =>
                    onAskAgent(
                      `深度剖析 ${match.issueCode} ${match.homeNameZh} vs ${match.awayNameZh} 的五维战术因子、伤停与推荐逻辑`
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer transition-colors"
                >
                  <Bot className="w-3.5 h-3.5" />
                  问 Agent
                </button>
              )}
              <button
                type="button"
                onClick={() => onTogglePin(match.id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                  isPinned
                    ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${isPinned ? 'fill-amber-400 text-amber-400' : ''}`} />
                {isPinned ? '已置顶' : '置顶比赛'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Center Scoreboard Duel */}
          <div className="grid grid-cols-12 items-center gap-2">
            {/* Home Team */}
            <div className="col-span-5 flex items-center justify-end gap-3 text-right">
              <div>
                <div className="flex items-center justify-end gap-1.5">
                  <span className="text-xs text-slate-400 font-mono">[{match.homeRank}]</span>
                  <h2 className="text-base sm:text-xl font-extrabold text-white">
                    {match.homeNameZh}
                  </h2>
                </div>
                <div className="flex items-center justify-end gap-2 mt-1 text-[11px] text-slate-400">
                  <span>均评 {homeClub?.avgSquadOvr ?? homeLineup.avgStarterOvr}</span>
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToClub(match.homeClubId);
                      onClose();
                    }}
                    className="text-amber-400 hover:underline cursor-pointer"
                  >
                    战术板 →
                  </button>
                </div>
              </div>
              {match.homeLogo && (
                <img
                  src={match.homeLogo}
                  alt={match.homeNameZh}
                  className="w-11 h-11 sm:w-14 sm:h-14 object-contain shrink-0"
                />
              )}
            </div>

            {/* Score / Status / Quick AI */}
            <div className="col-span-2 flex flex-col items-center justify-center text-center">
              {match.status === 'pre' ? (
                <>
                  <span className="font-fut text-2xl sm:text-3xl font-bold text-amber-300">VS</span>
                  <span className="mt-1 px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] font-bold text-slate-300">
                    {match.odds.asian.closeLineZh}
                  </span>
                </>
              ) : (
                <>
                  <div className="font-fut text-2xl sm:text-3xl font-bold text-amber-300 tracking-wider">
                    {match.homeScore} : {match.awayScore}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {match.status === 'in' ? (
                      <span className="text-emerald-400 font-bold animate-pulse">
                        进行中 {match.statusLabel}
                      </span>
                    ) : (
                      <span>半场 {match.htHomeScore}-{match.htAwayScore} · 完场</span>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Away Team */}
            <div className="col-span-5 flex items-center justify-start gap-3 text-left">
              {match.awayLogo && (
                <img
                  src={match.awayLogo}
                  alt={match.awayNameZh}
                  className="w-11 h-11 sm:w-14 sm:h-14 object-contain shrink-0"
                />
              )}
              <div>
                <div className="flex items-center gap-1.5">
                  <h2 className="text-base sm:text-xl font-extrabold text-white">
                    {match.awayNameZh}
                  </h2>
                  <span className="text-xs text-slate-400 font-mono">[{match.awayRank}]</span>
                </div>
                <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400">
                  <span>均评 {awayClub?.avgSquadOvr ?? awayLineup.avgStarterOvr}</span>
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToClub(match.awayClubId);
                      onClose();
                    }}
                    className="text-sky-400 hover:underline cursor-pointer"
                  >
                    战术板 →
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Sub-Navigation Tabs (对标 odds.500.com 多维分析导航) */}
          <div className="flex flex-wrap items-center justify-between gap-2 mt-4 pt-3 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                {
                  id: 'lineup',
                  label: bothOfficialConfirmed
                    ? '11v11 阵容战术对位 (✓官方首发)'
                    : anyOfficialConfirmed
                    ? '11v11 阵容战术对位 (⚡单方官方)'
                    : '11v11 阵容战术对位 (主力推演)',
                  icon: Compass,
                },
                {
                  id: 'inplay_sandbox',
                  label:
                    match.status === 'in'
                      ? `📡 滚球实时推演 (${match.statusLabel})`
                      : '⚡ 滚球推演 & 战术沙盘',
                  icon: Radio,
                },
                { id: 'h2h', label: '积分交锋 & 近期盘路', icon: Users },
                { id: 'odds', label: '欧亚大小指数 & AI波胆', icon: TrendingUp },
                {
                  id: 'events',
                  label: `事件与技术统计${match.events.length ? ` (${match.events.length})` : ''}`,
                  icon: Activity,
                },
                ...(match.status === 'post' && reviewRecord
                  ? [
                      {
                        id: 'review',
                        label: reviewRecord.comparison.primaryHit
                          ? `AI赛后比对 (✓吻合 ${reviewRecord.comparison.alignmentScore}分)`
                          : `AI赛后比对 (✗出入复盘)`,
                        icon: ClipboardCheck,
                      },
                    ]
                  : []),
              ].map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id as ModalTab)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-all ${
                      active
                        ? 'bg-amber-400 text-slate-950 shadow'
                        : 'bg-slate-900/90 text-slate-300 border border-slate-800 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Quick 3/1/0 Simulation Buttons inside Modal */}
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-[11px] text-slate-400 hidden sm:inline">模拟选号:</span>
              {(['3', '1', '0'] as SimOutcomeCode[]).map((code, idx) => {
                const isSel = selectedSimOutcomes.includes(code);
                const lbl = code === '3' ? '主胜' : code === '1' ? '平' : '客胜';
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => onToggleSimOutcome(match.id, code)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-all ${
                      isSel
                        ? 'bg-amber-400 text-slate-950 border-amber-300'
                        : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-amber-400/60'
                    }`}
                  >
                    {lbl}({code}) {match.odds.euro.close[idx].toFixed(2)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {/* AI Tactical Summary Strip + Historical Experience Injection / Post-Match Verification */}
          <div className="rounded-xl bg-gradient-to-r from-amber-500/10 via-slate-900 to-sky-500/10 border border-amber-400/25 p-3.5 space-y-2.5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs text-slate-200 leading-relaxed">
                  <strong className="text-amber-300 mr-1.5">
                    {match.status === 'pre' ? 'AI 赛前战术锦囊:' : '🔒 开赛前锁定 AI 预测快照:'}
                  </strong>
                  {match.prediction.insight}
                  {match.status !== 'pre' && (
                    <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[10px] font-extrabold">
                      <Lock className="w-2.5 h-2.5" />
                      开赛前已锁定 · 比赛期间绝不修改
                    </span>
                  )}
                  {match.prediction.baselinePickCode &&
                    match.prediction.baselinePickCode !== match.prediction.pickCode && (
                      <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 text-[10px] font-extrabold">
                        经验纠偏: 基线【{match.prediction.baselinePickLabel}】→ 校准【
                        {match.prediction.pickLabel}】
                      </span>
                    )}
                  {lastPredictionTimeInfo && (
                    <span
                      title={lastPredictionTimeInfo.tooltip}
                      className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-950/90 border border-slate-700/80 text-slate-300 text-[10px] font-mono"
                    >
                      {lastPredictionTimeInfo.timestampIso
                        ? `最后推演 ${lastPredictionTimeInfo.shortBj} · ${lastPredictionTimeInfo.stageTag}`
                        : `${lastPredictionTimeInfo.stageTag} · ${lastPredictionTimeInfo.shortBj}`}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {match.status === 'post' && reviewRecord && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('review')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-extrabold cursor-pointer ${
                      reviewRecord.comparison.primaryHit
                        ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                        : 'bg-rose-500/20 border-rose-400/45 text-rose-300'
                    }`}
                  >
                    <BrainCircuit className="w-3.5 h-3.5" />
                    {reviewRecord.comparison.primaryHit
                      ? `赛后比对：主推命中 (${reviewRecord.comparison.alignmentScore}分)`
                      : '赛后比对：存在出入 · 查看错因'}
                  </button>
                )}
                {homeTopStar && awayTopStar && (
                  <button
                    type="button"
                    onClick={() => {
                      onSendToPk([homeTopStar, awayTopStar]);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-amber-400/40 text-amber-300 text-xs font-bold shrink-0 cursor-pointer"
                  >
                    <GitCompare className="w-3.5 h-3.5" />
                    头牌球星一键 PK ({homeTopStar.nameZh || homeTopStar.shortName} vs{' '}
                    {awayTopStar.nameZh || awayTopStar.shortName})
                  </button>
                )}
              </div>
            </div>

            {/* Human-Readable Direction Correction Reason Banner */}
            {(() => {
              const correctionReason = resolveMatchCorrectionReason(match);
              if (!correctionReason) return null;
              const bp = match.prediction.baselineProbs;
              return (
                <div className="pt-2.5 border-t border-emerald-500/25">
                  <div className="rounded-xl bg-emerald-950/35 border border-emerald-400/35 px-3 py-2.5 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1 font-extrabold text-emerald-300">
                        <BrainCircuit className="w-3.5 h-3.5" />
                        经验库方向修正原因
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-950/85 border border-emerald-400/35 text-emerald-200 font-bold text-[10px]">
                        初判【{match.prediction.baselinePickLabel}】→ 修正【
                        {match.prediction.pickLabel}】
                      </span>
                      {bp && (
                        <span className="text-[10px] text-slate-400 font-mono">
                          胜平负由 主{bp[0]}%/平{bp[1]}%/客{bp[2]}% → 主
                          {match.prediction.homeWinProb}%/平{match.prediction.drawProb}%/客
                          {match.prediction.awayWinProb}%
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-100 leading-relaxed">{correctionReason}</p>
                  </div>
                </div>
              );
            })()}

            {/* Active Experience Lessons & Risk Tags for Upcoming/In-Progress Matches */}
            {((match.prediction.appliedExperiences &&
              match.prediction.appliedExperiences.length > 0) ||
              (match.prediction.riskTags && match.prediction.riskTags.length > 0) ||
              matchingCustomRules.length > 0 ||
              (match.status !== 'post' && (homeClubExp?.tags.length || awayClubExp?.tags.length))) && (
              <div className="pt-2 border-t border-slate-800/80 space-y-1.5 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 font-extrabold text-emerald-300">
                    <BrainCircuit className="w-3.5 h-3.5" />
                    历史复盘经验库注入:
                  </span>
                  {(match.prediction.riskTags || []).map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/30 text-amber-300 font-bold text-[10px]"
                    >
                      {tag}
                    </span>
                  ))}
                  {match.status !== 'post' &&
                    [homeClubExp, awayClubExp].map((cp) =>
                      cp && cp.aiMissCount > 0 ? (
                        <span
                          key={cp.clubId}
                          className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300 text-[10px]"
                        >
                          {cp.clubNameZh}历史AI失误率 {cp.aiErrorPct}% ({cp.topErrorCause})
                        </span>
                      ) : null
                    )}
                </div>

                {match.prediction.appliedExperiences &&
                  match.prediction.appliedExperiences.length > 0 && (
                    <ul className="space-y-0.5 text-slate-300 pl-4 list-disc">
                      {match.prediction.appliedExperiences.map((exp, idx) => (
                        <li key={idx}>{humanizeExperienceBullet(exp)}</li>
                      ))}
                    </ul>
                  )}

                {matchingCustomRules.length > 0 && (
                  <div className="rounded-lg bg-sky-500/10 border border-sky-400/30 px-2.5 py-1.5 text-sky-200 space-y-0.5">
                    {matchingCustomRules.map((cr) => (
                      <div key={cr.id}>
                        <strong>★ 自定义避坑经验 [{cr.scopeName}]：</strong>
                        {cr.ruleText}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Deep 5-Factor Tactical, xSOT, Stakes & Weather Readout */}
            {match.prediction.deepFactors && (
              <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
                <span className="font-extrabold text-sky-300">🧬 五维深层校准:</span>
                <span className="px-2 py-0.5 rounded bg-slate-950/90 border border-slate-800">
                  {match.prediction.deepFactors.homeFormation}({match.prediction.deepFactors.homePostureZh}) vs{' '}
                  {match.prediction.deepFactors.awayFormation}({match.prediction.deepFactors.awayPostureZh})
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-950/90 border border-slate-800 font-mono">
                  射正支配(xSOT): 主{' '}
                  {(match.prediction.deepFactors.homeSotDominance ?? 0) >= 0 ? '+' : ''}
                  {match.prediction.deepFactors.homeSotDominance ?? 0} / 客{' '}
                  {(match.prediction.deepFactors.awaySotDominance ?? 0) >= 0 ? '+' : ''}
                  {match.prediction.deepFactors.awaySotDominance ?? 0}
                </span>
                {(match.prediction.deepFactors.homeStakeZh ||
                  match.prediction.deepFactors.awayStakeZh) && (
                  <span className="px-2 py-0.5 rounded bg-slate-950/90 border border-slate-800">
                    战意: 主[{match.prediction.deepFactors.homeStakeZh}] vs 客[
                    {match.prediction.deepFactors.awayStakeZh}]
                  </span>
                )}
                {match.prediction.deepFactors.weather && (
                  <span className="px-2 py-0.5 rounded bg-sky-950/50 border border-sky-500/30 text-sky-200">
                    气象: {match.prediction.deepFactors.weather.conditionZh}{' '}
                    {match.prediction.deepFactors.weather.tempC}°C
                  </span>
                )}
              </div>
            )}

            {/* Live Official Starting XI AI Recalibration Strip (strictly pre-kickoff locked) */}
            {recalibrated && anyOfficialConfirmed && (
              <div className="pt-2.5 border-t border-emerald-500/25 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-slate-200 leading-relaxed">
                    <strong className="text-emerald-300 mr-1.5">
                      {match.status === 'pre' ? '⚡ 赛前官方首发重算:' : '🔒 赛前官方首发锁定推演:'}
                    </strong>
                    {recalibrated.adjustmentNote}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0 text-[11px]">
                  <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 font-mono text-slate-300">
                    实时 xG:{' '}
                    <strong className="text-amber-300">{recalibrated.homeXg}</strong> :{' '}
                    <strong className="text-sky-300">{recalibrated.awayXg}</strong>
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 font-mono text-slate-300">
                    胜平负:{' '}
                    <strong className="text-amber-300">{recalibrated.homeWinProb}%</strong> /{' '}
                    {recalibrated.drawProb}% /{' '}
                    <strong className="text-sky-300">{recalibrated.awayWinProb}%</strong>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border font-extrabold ${
                      recalibrated.pickChanged
                        ? 'bg-rose-500/20 border-rose-400/45 text-rose-200'
                        : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                    }`}
                  >
                    {recalibrated.pickChanged
                      ? `异动转向: ${recalibrated.pickLabel}`
                      : `维持方向: ${recalibrated.pickLabel}`}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* TAB 1: 11v11 Lineup & Tactical Comparison */}
          {activeTab === 'lineup' && (
            <div className="space-y-5">
              {/* Official Team-Sheet Status & Mode Toggle Banner */}
              <div
                className={`rounded-xl border p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                  bothOfficialConfirmed
                    ? 'bg-emerald-950/35 border-emerald-500/40'
                    : officialSnapshot?.phase === 'awaiting_sheet' ||
                      officialSnapshot?.phase === 'partial'
                    ? 'bg-amber-950/30 border-amber-500/35'
                    : 'bg-slate-900/90 border-slate-800'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {bothOfficialConfirmed && officialSnapshot?.finalPreKickoffLocked ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-xs font-extrabold">
                        <Lock className="w-3.5 h-3.5" />
                        🔒 终版官方首发已锁定（已完成开赛前 {FINAL_LINEUP_CUTOFF_MINUTES} 分钟最后拉取）
                      </span>
                    ) : bothOfficialConfirmed ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/45 text-emerald-300 text-xs font-extrabold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        ✓ 官方初版首发已同步（将于开赛前 {FINAL_LINEUP_CUTOFF_MINUTES} 分钟最后一次拉取终检）
                      </span>
                    ) : anyOfficialConfirmed ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/45 text-amber-300 text-xs font-extrabold">
                        ⚡ 单方官方首发已公布 ·{officialSnapshot?.finalPreKickoffLocked ? ' 已达赛前15分钟封盘线' : ' 90秒轮询等待对手提交'}
                      </span>
                    ) : officialSnapshot?.phase === 'awaiting_sheet' ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-extrabold">
                        ⏳ 已进入赛前名单窗口（距开赛 {Math.max(0, officialSnapshot.minutesToKickoff)} 分钟）·{officialSnapshot.finalPreKickoffLocked ? ' 已完成赛前15分最后核验' : ` 开赛前 ${FINAL_LINEUP_CUTOFF_MINUTES} 分钟执行最后一次拉取`}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-200 text-xs font-bold">
                        📋 当前展示：剔除伤停后的「纸面健康最佳推演阵容」（非官方临场首发）
                      </span>
                    )}

                    {officialSnapshot?.finalLockedAt ? (
                      <span className="text-[11px] text-emerald-400/90 font-mono">
                        终检锁定于 {officialSnapshot.finalLockedAt}
                      </span>
                    ) : (
                      officialSnapshot?.fetchedAt && (
                        <span className="text-[11px] text-slate-400 font-mono">
                          检测于 {officialSnapshot.fetchedAt}
                        </span>
                      )
                    )}
                  </div>

                  <p className="text-[11px] text-slate-400">
                    {bothOfficialConfirmed
                      ? showingOfficial
                        ? officialSnapshot?.finalPreKickoffLocked
                          ? `已完成开赛前 ${FINAL_LINEUP_CUTOFF_MINUTES} 分钟最后一次真实首发核验并停止赛前自动拉取，当前展示赛事官方确认终版 11 人首发。`
                          : `当前已获取官方初版 11 人首发，系统将在开赛前 ${FINAL_LINEUP_CUTOFF_MINUTES} 分钟自动执行最后一次强制拉取以捕获热身临场换人并封盘锁定。`
                        : '当前已切换为「赛前纸面最强推演」视角，点击右侧按钮可切回官方真实首发。'
                      : match.status === 'pre'
                      ? officialSnapshot && officialSnapshot.minutesToKickoff > PRE_KICKOFF_PROBE_MINUTES
                        ? `五大联赛俱乐部通常在开赛前 60~75 分钟提交官方名单（当前距开赛约 ${Math.floor(
                            officialSnapshot.minutesToKickoff / 60
                          )}小时${officialSnapshot.minutesToKickoff % 60}分）；系统将于 T-${PRE_KICKOFF_PROBE_MINUTES}m 开启探测并在 T-${FINAL_LINEUP_CUTOFF_MINUTES}m 执行最后一次终检锁定。`
                        : '俱乐部尚未完成官方首发提报，当前暂以剔除已知伤病/红黄牌停赛后的理论最强 11 人作为参考。'
                      : '当前未能读取单场官方名单接口，暂以剔除伤停后的主力框架展示。'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {anyOfficialConfirmed && (
                    <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setLineupViewMode('official')}
                        className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-colors ${
                          lineupViewMode === 'official'
                            ? 'bg-emerald-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        ✓ 官方真实首发
                      </button>
                      <button
                        type="button"
                        onClick={() => setLineupViewMode('projected')}
                        className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-colors ${
                          lineupViewMode === 'projected'
                            ? 'bg-amber-400 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        纸面最强对比
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleManualProbeLineup}
                    disabled={lineupLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer disabled:opacity-60"
                  >
                    {lineupLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                    {anyOfficialConfirmed ? '刷新名单' : '探测官方首发'}
                  </button>
                </div>
              </div>

              {/* Late Warm-Up Replacement Alert (detected between initial T-60m pull and final T-15m pull!) */}
              {officialSnapshot && officialSnapshot.lateWarmupSwaps.length > 0 && (
                <div className="rounded-xl bg-rose-950/45 border border-rose-500/45 p-3 flex flex-wrap items-center gap-2 text-xs text-rose-100">
                  <span className="px-2 py-0.5 rounded bg-rose-500 text-white font-extrabold text-[11px]">
                    🚨 赛前15分钟热身临场换将
                  </span>
                  {officialSnapshot.lateWarmupSwaps.map((sw, idx) => (
                    <span key={`${sw.clubNameZh}_${idx}`} className="text-rose-200">
                      [{sw.clubNameZh}] <strong>{sw.inPlayer.nameZh || sw.inPlayer.shortName}</strong>{' '}
                      临场顶替 <strong>{sw.outPlayer.nameZh || sw.outPlayer.shortName}</strong> 进入终版首发
                    </span>
                  ))}
                </div>
              )}

              {/* Official Starting XI vs Paper Best Rotation Audit Panel */}
              {anyOfficialConfirmed && officialSnapshot && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {[
                    {
                      clubName: match.homeNameZh,
                      team: officialSnapshot.home,
                      tone: 'amber',
                    },
                    {
                      clubName: match.awayNameZh,
                      team: officialSnapshot.away,
                      tone: 'sky',
                    },
                  ].map((item) => {
                    const rot = item.team.rotation;
                    const sevBadge = !item.team.isOfficial
                      ? {
                          text: '待官方提交',
                          cls: 'bg-slate-800 text-slate-300 border-slate-700',
                        }
                      : rot.severity === 'heavy_rotation'
                      ? {
                          text: `⚠️ 大幅轮换 (${rot.ovrDelta >= 0 ? '+' : ''}${rot.ovrDelta})`,
                          cls: 'bg-rose-500/20 text-rose-300 border-rose-400/45',
                        }
                      : rot.severity === 'minor_rotation'
                      ? {
                          text: `局部轮换 (${rot.ovrDelta >= 0 ? '+' : ''}${rot.ovrDelta})`,
                          cls: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
                        }
                      : {
                          text: `✓ 全主力尽出 (${rot.ovrDelta >= 0 ? '+' : ''}${rot.ovrDelta})`,
                          cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40',
                        };

                    return (
                      <div
                        key={item.clubName}
                        className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-white">
                            {item.clubName} · 临场首发轮换审计
                          </span>
                          <span className={`px-2 py-0.5 rounded border text-[11px] font-bold ${sevBadge.cls}`}>
                            {sevBadge.text}
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-300">{rot.summaryText}</p>

                        {item.team.isOfficial &&
                          (rot.rotatedToBench.length > 0 ||
                            rot.rotatedOutOfSquad.length > 0 ||
                            rot.surpriseStarters.length > 0) && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {rot.rotatedToBench.map((p) => (
                                <button
                                  key={`bench_${p.id}`}
                                  type="button"
                                  onClick={() => onSelectCard(p)}
                                  className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-[11px] text-amber-200 cursor-pointer"
                                >
                                  主力替补: <strong>{p.nameZh || p.shortName}</strong> ({p.ovr})
                                </button>
                              ))}
                              {rot.rotatedOutOfSquad.map((p) => (
                                <button
                                  key={`out_${p.id}`}
                                  type="button"
                                  onClick={() => onSelectCard(p)}
                                  className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-400/35 text-[11px] text-rose-200 cursor-pointer"
                                >
                                  未进名单: <strong>{p.nameZh || p.shortName}</strong> ({p.ovr})
                                </button>
                              ))}
                              {rot.surpriseStarters.slice(0, 4).map((p) => (
                                <button
                                  key={`surp_${p.id}`}
                                  type="button"
                                  onClick={() => onSelectCard(p)}
                                  className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-[11px] text-sky-200 cursor-pointer"
                                >
                                  轮换首发: <strong>{p.nameZh || p.shortName}</strong> ({p.ovr})
                                </button>
                              ))}
                            </div>
                          )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 4-Line Strength Comparison Bars */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                {[
                  {
                    label: showingOfficial ? '真实首发均评 OVR' : '推演首发均评 OVR',
                    h: displayHomeAvgOvr,
                    a: displayAwayAvgOvr,
                  },
                  {
                    label: '锋线终结 ATT',
                    h: displayHomeAtt,
                    a: displayAwayAtt,
                  },
                  {
                    label: '中场控制 MID',
                    h: displayHomeMid,
                    a: displayAwayMid,
                  },
                  {
                    label: '后防稳固 DEF',
                    h: displayHomeDef,
                    a: displayAwayDef,
                  },
                ].map((metric) => {
                  const hLead = metric.h >= metric.a;
                  return (
                    <div
                      key={metric.label}
                      className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span
                          className={`font-fut text-base font-bold ${
                            hLead ? 'text-amber-300' : 'text-slate-400'
                          }`}
                        >
                          {metric.h}
                        </span>
                        <span className="text-[11px] font-bold text-slate-400">{metric.label}</span>
                        <span
                          className={`font-fut text-base font-bold ${
                            !hLead ? 'text-sky-300' : 'text-slate-400'
                          }`}
                        >
                          {metric.a}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden flex gap-0.5">
                        <div
                          style={{ width: `${(metric.h / (metric.h + metric.a)) * 100}%` }}
                          className="bg-amber-400 rounded-l-full"
                        />
                        <div
                          style={{ width: `${(metric.a / (metric.h + metric.a)) * 100}%` }}
                          className="bg-sky-400 rounded-r-full"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Twin Green Pitches (11v11 Official Confirmed or Projected Starting Lineups) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {[
                  {
                    isOfficial: Boolean(showingOfficial && officialSnapshot?.home.isOfficial),
                    sideTitle:
                      showingOfficial && officialSnapshot?.home.isOfficial
                        ? `${match.homeNameZh} 官方首发`
                        : `${match.homeNameZh} 主力推演首发`,
                    accent: 'amber',
                    coach: homeCoach,
                    formation:
                      showingOfficial && officialSnapshot?.home.isOfficial
                        ? officialSnapshot.home.formation
                        : homeLineup.formation,
                    starters: displayHomeStarters,
                    officialBench:
                      showingOfficial && officialSnapshot?.home.isOfficial
                        ? officialSnapshot.home.bench
                        : null,
                    projectedBench: homeLineup.bench,
                    unavailable: homeLineup.unavailable,
                  },
                  {
                    isOfficial: Boolean(showingOfficial && officialSnapshot?.away.isOfficial),
                    sideTitle:
                      showingOfficial && officialSnapshot?.away.isOfficial
                        ? `${match.awayNameZh} 官方首发`
                        : `${match.awayNameZh} 主力推演首发`,
                    accent: 'sky',
                    coach: awayCoach,
                    formation:
                      showingOfficial && officialSnapshot?.away.isOfficial
                        ? officialSnapshot.away.formation
                        : awayLineup.formation,
                    starters: displayAwayStarters,
                    officialBench:
                      showingOfficial && officialSnapshot?.away.isOfficial
                        ? officialSnapshot.away.bench
                        : null,
                    projectedBench: awayLineup.bench,
                    unavailable: awayLineup.unavailable,
                  },
                ].map((side) => (
                  <div
                    key={side.sideTitle}
                    className={`rounded-2xl bg-slate-900/85 border p-4 space-y-3 ${
                      side.isOfficial ? 'border-emerald-500/35' : 'border-slate-800'
                    }`}
                  >
                    {/* Coach & Formation Header */}
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm font-extrabold text-white">{side.sideTitle}</h4>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold border ${
                              side.isOfficial
                                ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-300'
                                : 'bg-slate-800 border-slate-700 text-slate-400'
                            }`}
                          >
                            {side.isOfficial ? '✓ 官方名单' : '纸面推演'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400">
                          主帅:{' '}
                          {side.coach ? (
                            <button
                              type="button"
                              onClick={() => onSelectCard(side.coach!)}
                              className="text-amber-300 hover:underline font-semibold cursor-pointer"
                            >
                              {side.coach.nameZh || side.coach.name} (OVR {side.coach.ovr})
                            </button>
                          ) : (
                            '教练组'
                          )}{' '}
                          · {side.coach?.tacticalStyle || '均衡攻防'}
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-fut font-bold">
                        {side.formation}
                      </span>
                    </div>

                    {/* Visual Pitch */}
                    <div className="theme-preserve-dark relative w-full h-[360px] rounded-xl bg-gradient-to-b from-emerald-950/90 via-emerald-900/65 to-emerald-950/90 border border-emerald-500/30 overflow-hidden select-none">
                      {/* Pitch Lines */}
                      <div className="absolute inset-3 border border-emerald-400/20 rounded-lg pointer-events-none" />
                      <div className="absolute left-3 right-3 top-1/2 border-t border-emerald-400/20 pointer-events-none" />
                      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-20 h-20 rounded-full border border-emerald-400/20 pointer-events-none" />

                      {side.starters.map(({ slot, player, meta }, idx) => (
                        <button
                          key={`${slot.role}_${player.id}_${idx}`}
                          type="button"
                          onClick={() => onSelectCard(player)}
                          style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center group cursor-pointer"
                          title={`点击查看 ${player.nameZh || player.name} 月度动态角色卡`}
                        >
                          <div
                            className={`relative w-9 h-9 rounded-xl flex flex-col items-center justify-center border shadow-lg transition-transform group-hover:scale-110 ${
                              player.rarity === 'potm'
                                ? 'bg-fuchsia-950/95 border-fuchsia-400 text-fuchsia-200'
                                : player.rarity === 'totw'
                                ? 'bg-slate-950 border-amber-400 text-amber-300'
                                : meta?.isSurpriseStarter
                                ? 'bg-sky-950/95 border-sky-400 text-sky-200'
                                : 'bg-slate-900/95 border-slate-500 text-white'
                            }`}
                          >
                            <span className="font-fut text-sm font-bold leading-none">
                              {player.ovr}
                            </span>
                            <span className="text-[8px] text-slate-300 leading-none mt-0.5">
                              {slot.role}
                            </span>
                            {meta?.isSurpriseStarter && (
                              <span
                                title="相比纸面最强阵容的本场轮换首发"
                                className="absolute -top-1.5 -left-1.5 px-1 rounded bg-sky-500 text-slate-950 text-[8px] font-extrabold leading-tight"
                              >
                                轮
                              </span>
                            )}
                            {meta && meta.goals > 0 && (
                              <span className="absolute -top-1.5 -right-1.5 px-1 rounded-full bg-emerald-400 text-slate-950 text-[8px] font-extrabold leading-tight">
                                ⚽{meta.goals > 1 ? meta.goals : ''}
                              </span>
                            )}
                            {meta?.redCard ? (
                              <span className="absolute -bottom-1 -right-1 w-2.5 h-3 rounded-xs bg-rose-600 border border-white" />
                            ) : meta?.yellowCard ? (
                              <span className="absolute -bottom-1 -right-1 w-2.5 h-3 rounded-xs bg-amber-400 border border-slate-950" />
                            ) : null}
                          </div>
                          <span className="mt-0.5 px-1.5 py-0.2 rounded bg-slate-950/90 text-[10px] font-bold text-slate-100 max-w-[84px] truncate border border-slate-800">
                            {player.nameZh || player.shortName}
                            {meta?.subbedOut ? ` ↓${meta.subOutMinute || ''}` : ''}
                          </span>
                        </button>
                      ))}
                    </div>

                    {/* Official Matchday Bench or Projected Key Bench */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-slate-500 font-semibold">
                        {side.officialBench ? `官方替补席 (${side.officialBench.length}人):` : '主要替补:'}
                      </span>
                      {side.officialBench
                        ? side.officialBench.slice(0, 9).map(({ player: bp, meta }) => (
                            <button
                              key={`${bp.id}_${meta.espnAthleteId}`}
                              type="button"
                              onClick={() => onSelectCard(bp)}
                              className={`px-2 py-0.5 rounded border cursor-pointer ${
                                meta.subbedIn
                                  ? 'bg-emerald-950/60 border-emerald-500/45 text-emerald-200'
                                  : 'bg-slate-950 border-slate-800 hover:border-amber-400/50 text-slate-300'
                              }`}
                            >
                              {bp.nameZh || bp.shortName}{' '}
                              <strong className="text-amber-300 font-fut">{bp.ovr}</strong>
                              {meta.subbedIn && (
                                <span className="ml-1 text-[10px] text-emerald-400 font-mono">
                                  ↑{meta.subInMinute || '替补'}
                                </span>
                              )}
                            </button>
                          ))
                        : side.projectedBench.slice(0, 5).map((bp) => (
                            <button
                              key={bp.id}
                              type="button"
                              onClick={() => onSelectCard(bp)}
                              className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 hover:border-amber-400/50 text-slate-300 cursor-pointer"
                            >
                              {bp.nameZh || bp.shortName}{' '}
                              <strong className="text-amber-300 font-fut">{bp.ovr}</strong>
                            </button>
                          ))}
                    </div>

                    {/* Real Injuries & Suspensions (伤停阵容 - 对标 odds.500.com) */}
                    <div className="pt-2 border-t border-slate-800/70 space-y-1">
                      <span className="text-[11px] font-bold text-rose-300">
                        伤停与禁赛缺阵 ({side.unavailable.length}人):
                      </span>
                      {side.unavailable.length === 0 ? (
                        <div className="text-[11px] text-emerald-400/90">全员齐整，无主力伤停缺席</div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {side.unavailable.slice(0, 8).map((up) => (
                            <button
                              key={up.id}
                              type="button"
                              onClick={() => onSelectCard(up)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-950/40 border border-rose-500/35 hover:border-rose-400 text-[11px] text-rose-200 cursor-pointer"
                            >
                              <span className="font-bold">{up.nameZh || up.shortName}</span>
                              <span className="font-fut text-amber-300">{up.ovr}</span>
                              <span className="text-[10px] text-rose-300/90">
                                ({up.weeklyIntel?.isSuspended
                                  ? '停赛'
                                  : up.weeklyIntel?.injuryType || '伤缺'})
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Disciplinary & Suspension Risk Box */}
              <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-4">
                <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-amber-300 mb-2.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  本季红黄牌纪律与停赛风险观察
                </h4>
                {disciplineAlerts.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    两队主力阵容近期纪律良好，暂无高频红黄牌累计停赛高危球员。
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {disciplineAlerts.map((d, idx) => {
                      const cObj = d.cardId ? cardById.get(d.cardId) : null;
                      return (
                        <button
                          key={`${d.clubId}_${d.name}_${idx}`}
                          type="button"
                          onClick={() => cObj && onSelectCard(cObj)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 hover:border-amber-400/50 text-xs cursor-pointer"
                        >
                          <span className="text-slate-400">[{d.clubNameZh}]</span>
                          <span className="font-bold text-white">{d.name}</span>
                          {d.redCards > 0 && (
                            <span className="px-1 rounded bg-rose-600 text-[10px] font-bold text-white">
                              红{d.redCards}
                            </span>
                          )}
                          {d.yellowCards > 0 && (
                            <span className="px-1 rounded bg-amber-400 text-[10px] font-bold text-slate-950">
                              黄{d.yellowCards}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Standings Split, H2H, Recent Form with Handicap/OU, and Schedule Congestion */}
          {activeTab === 'h2h' && (
            <div className="space-y-6">
              {/* Pre-Match Total / Venue Standings Split (对标 odds.500.com 赛前联赛积分排名) */}
              <div className="rounded-xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
                <h4 className="text-xs font-extrabold text-white">
                  赛前联赛积分与主客场表现对比
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-center">
                    <thead>
                      <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                        <th className="py-2 text-left">球队 / 维度</th>
                        <th className="py-2">排名</th>
                        <th className="py-2">已赛</th>
                        <th className="py-2">胜 / 平 / 负</th>
                        <th className="py-2">进 / 失 / 净</th>
                        <th className="py-2">积分</th>
                        <th className="py-2">胜率</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {[
                        { label: `${match.homeNameZh} (总成绩)`, row: homeStandingsTotal, tone: 'text-amber-300' },
                        { label: `${match.homeNameZh} (主场战绩)`, row: homeStandingsVenue, tone: 'text-amber-200/80' },
                        { label: `${match.awayNameZh} (总成绩)`, row: awayStandingsTotal, tone: 'text-sky-300' },
                        { label: `${match.awayNameZh} (客场战绩)`, row: awayStandingsVenue, tone: 'text-sky-200/80' },
                      ].map((item) =>
                        item.row ? (
                          <tr key={item.label}>
                            <td className={`py-2 text-left font-bold ${item.tone}`}>{item.label}</td>
                            <td className="py-2 font-fut font-bold text-white">#{item.row.rank}</td>
                            <td className="py-2 font-mono">{item.row.played}</td>
                            <td className="py-2 font-mono">
                              {item.row.wins} / {item.row.draws} / {item.row.losses}
                            </td>
                            <td className="py-2 font-mono">
                              {item.row.gf} / {item.row.ga} /{' '}
                              {item.row.gd >= 0 ? `+${item.row.gd}` : item.row.gd}
                            </td>
                            <td className="py-2 font-fut font-bold text-amber-300">
                              {item.row.points}
                            </td>
                            <td className="py-2 font-mono">{item.row.winPct}%</td>
                          </tr>
                        ) : null
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Head-to-Head History */}
              <div className="rounded-xl bg-slate-900/85 border border-slate-800 p-4 space-y-2.5">
                <h4 className="text-xs font-extrabold text-white">
                  本季交战记录 ({h2hMatches.length} 场)
                </h4>
                {h2hMatches.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    本场为两队本赛季联赛首回合较量，请重点参考下方两队近期主客场盘路走势。
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {h2hMatches.map((hm) => (
                      <div
                        key={hm.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs"
                      >
                        <span className="font-mono text-slate-400">{hm.dateBj}</span>
                        <span className="font-bold text-white">
                          {hm.homeNameZh}{' '}
                          <strong className="text-amber-300 font-fut mx-1">
                            {hm.homeScore} - {hm.awayScore}
                          </strong>{' '}
                          {hm.awayNameZh}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          盘口: {hm.odds.asian.closeLineZh} · 半全场: {hm.settlement?.htFt || '-'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Form & Asian Handicap / O-U Road */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-extrabold text-white">
                    近期战绩与盘路走势（含让球赢输盘 & 大小球）
                  </h4>
                  <label className="inline-flex items-center gap-1.5 text-xs text-amber-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={sameVenueOnly}
                      onChange={(e) => setSameVenueOnly(e.target.checked)}
                      className="accent-amber-400"
                    />
                    仅看主队主场 / 客队客场 (同主客)
                  </label>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {[
                    {
                      clubId: match.homeClubId,
                      title: `${match.homeNameZh} 近期战绩`,
                      sum: homeRecentSum,
                      list: homeRecent,
                    },
                    {
                      clubId: match.awayClubId,
                      title: `${match.awayNameZh} 近期战绩`,
                      sum: awayRecentSum,
                      list: awayRecent,
                    },
                  ].map((block) => (
                    <div
                      key={block.clubId}
                      className="rounded-xl bg-slate-900/85 border border-slate-800 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-extrabold text-white">{block.title}</span>
                        <span className="text-[11px] text-slate-300">
                          {block.sum.w}胜{block.sum.d}平{block.sum.l}负 · 胜率{' '}
                          <strong className="text-amber-300">{block.sum.winPct}%</strong> · 赢盘率{' '}
                          <strong className="text-emerald-400">{block.sum.ahWinPct}%</strong>
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        {block.list.map((rm) => {
                          const isHome = rm.homeClubId === block.clubId;
                          const myScore = (isHome ? rm.homeScore : rm.awayScore) ?? 0;
                          const opScore = (isHome ? rm.awayScore : rm.homeScore) ?? 0;
                          const oppName = isHome ? rm.awayNameZh : rm.homeNameZh;
                          const wdl = myScore > opScore ? '胜' : myScore === opScore ? '平' : '负';
                          const ahRaw = rm.settlement?.asianResult;
                          const myAh =
                            ahRaw === 'push'
                              ? '走'
                              : (isHome && ahRaw === 'win') || (!isHome && ahRaw === 'loss')
                              ? '赢'
                              : '输';
                          const ouZh =
                            rm.settlement?.ouResult === 'over'
                              ? '大'
                              : rm.settlement?.ouResult === 'under'
                              ? '小'
                              : '走';

                          return (
                            <div
                              key={rm.id}
                              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/85 border border-slate-800/80 text-[11px]"
                            >
                              <span className="font-mono text-slate-500">{rm.dateBj.slice(5)}</span>
                              <span className="text-slate-300 truncate flex-1">
                                {isHome ? '主' : '客'} vs <strong className="text-white">{oppName}</strong>
                              </span>
                              <span className="font-fut text-sm font-bold text-amber-300">
                                {rm.homeScore}-{rm.awayScore}
                              </span>
                              <span className="text-[10px] text-slate-400 w-14 text-center truncate">
                                {rm.odds.asian.closeLineZh}
                              </span>
                              <div className="flex items-center gap-1">
                                <span
                                  className={`px-1.5 py-0.2 rounded font-bold text-[10px] ${
                                    wdl === '胜'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : wdl === '平'
                                      ? 'bg-slate-800 text-slate-300'
                                      : 'bg-rose-500/20 text-rose-300'
                                  }`}
                                >
                                  {wdl}
                                </span>
                                <span
                                  className={`px-1.5 py-0.2 rounded font-bold text-[10px] ${
                                    myAh === '赢'
                                      ? 'bg-rose-500/20 text-rose-300'
                                      : myAh === '输'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : 'bg-slate-800 text-slate-400'
                                  }`}
                                >
                                  盘:{myAh}
                                </span>
                                <span className="px-1 py-0.2 rounded bg-slate-900 border border-slate-700 text-[10px] text-sky-300">
                                  {ouZh}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Fixture Congestion, European/Cup Cross-Comp Schedule & Rest Days */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  {
                    title: `${match.homeNameZh} 跨赛事体能与赛程密度`,
                    rest: match.scheduleContext.homeRestDays,
                    prevOpp: match.scheduleContext.homePrevOpponent,
                    prevComp: match.scheduleContext.homePrevCompetition,
                    alert: match.scheduleContext.homeCrossCompAlert,
                    cups: match.scheduleContext.homeCrossCompMatches || [],
                    upcoming: homeUpcoming,
                    clubId: match.homeClubId,
                  },
                  {
                    title: `${match.awayNameZh} 跨赛事体能与赛程密度`,
                    rest: match.scheduleContext.awayRestDays,
                    prevOpp: match.scheduleContext.awayPrevOpponent,
                    prevComp: match.scheduleContext.awayPrevCompetition,
                    alert: match.scheduleContext.awayCrossCompAlert,
                    cups: match.scheduleContext.awayCrossCompMatches || [],
                    upcoming: awayUpcoming,
                    clubId: match.awayClubId,
                  },
                ].map((cg) => (
                  <div
                    key={cg.title}
                    className="rounded-xl bg-slate-900/85 border border-slate-800 p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-extrabold text-white">
                        <CalendarClock className="w-3.5 h-3.5 text-sky-400" />
                        {cg.title}
                      </span>
                      {cg.rest !== null && (
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            cg.rest <= 3
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/35'
                              : 'bg-emerald-500/15 text-emerald-300'
                          }`}
                        >
                          距上战休整 {cg.rest} 天
                          {cg.prevComp ? ` (${cg.prevComp})` : ''}
                          {cg.rest <= 3 ? ' · 密集预警' : ''}
                        </span>
                      )}
                    </div>

                    {cg.alert && (
                      <div className="rounded-lg bg-rose-950/40 border border-rose-500/40 px-2.5 py-1.5 text-[11px] text-rose-200 font-semibold">
                        ⚡ 跨赛事双赛预警：{cg.alert}
                      </div>
                    )}

                    {cg.cups.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[10px] font-bold text-amber-300">
                          前后 10 天欧战 / 国内杯赛穿插：
                        </div>
                        {cg.cups.map((cup, idx) => (
                          <div
                            key={`${cup.competition}_${cup.dateBj}_${idx}`}
                            className="flex items-center justify-between text-[11px] px-2.5 py-1 rounded bg-amber-500/10 border border-amber-400/30"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`px-1.5 py-0.2 rounded text-[10px] font-extrabold shrink-0 ${
                                  cup.isEuropean
                                    ? 'bg-fuchsia-500/25 text-fuchsia-200'
                                    : 'bg-sky-500/20 text-sky-200'
                                }`}
                              >
                                {cup.competition}
                              </span>
                              <span className="font-mono text-slate-400 shrink-0">{cup.dateBj.slice(5)}</span>
                              <span className="text-slate-100 truncate">
                                {cup.isHome ? '主' : '客'} vs <strong>{cup.opponent}</strong>
                                {cup.scoreText ? ` (${cup.scoreText})` : ''}
                              </span>
                            </div>
                            <span className="font-bold text-amber-300 shrink-0 ml-2">
                              {cup.direction === 'prev' ? `${cup.gapDays}天前` : `${cup.gapDays}天后`}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {cg.upcoming.length === 0 ? (
                      <p className="text-[11px] text-slate-500">本阶段后续暂无近期密集联赛排期。</p>
                    ) : (
                      <div className="space-y-1">
                        {cg.upcoming.map((um) => {
                          const gapDays = Math.max(
                            1,
                            Math.round(
                              (new Date(um.kickoffUtc).getTime() -
                                new Date(match.kickoffUtc).getTime()) /
                                86400000
                            )
                          );
                          const isHome = um.homeClubId === cg.clubId;
                          const opp = isHome ? um.awayNameZh : um.homeNameZh;
                          return (
                            <div
                              key={um.id}
                              className="flex items-center justify-between text-[11px] px-2.5 py-1 rounded bg-slate-950 border border-slate-800/80"
                            >
                              <span className="font-mono text-slate-400">{um.dateBj}</span>
                              <span className="text-slate-200">
                                {isHome ? '主场' : '客场'} vs <strong>{opp}</strong>
                              </span>
                              <span
                                className={`font-bold ${
                                  gapDays <= 4 ? 'text-amber-300' : 'text-slate-400'
                                }`}
                              >
                                相隔 {gapDays} 天
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: Euro / Asian / O-U Opening vs Closing Odds & AI Exact Score Matrix */}
          {activeTab === 'odds' && (
            <div className="space-y-5">
              {/* Opening -> Closing Market Movement & Consensus Anchor Banner */}
              {match.odds.marketSignals && (
                <div
                  className={`rounded-xl border p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 text-xs ${
                    match.odds.marketSignals.movementLevel === 'sharp'
                      ? 'bg-rose-950/35 border-rose-500/45'
                      : match.odds.marketSignals.movementLevel === 'moderate'
                      ? 'bg-amber-950/30 border-amber-400/40'
                      : 'bg-slate-900/85 border-slate-800'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                          match.odds.marketSignals.movementLevel === 'sharp'
                            ? 'bg-rose-500/25 text-rose-200'
                            : match.odds.marketSignals.movementLevel === 'moderate'
                            ? 'bg-amber-400/20 text-amber-300'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {match.odds.marketSignals.movementLevel === 'sharp'
                          ? '🔥 临场剧烈变盘信号'
                          : match.odds.marketSignals.movementLevel === 'moderate'
                          ? '⚡ 临场温和变盘'
                          : '盘口走势平稳'}
                      </span>
                      <span className="font-bold text-white">
                        {match.odds.marketSignals.summaryZh}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-3">
                      <span>
                        初→即隐含概率变动:{' '}
                        <strong className="font-mono text-slate-200">
                          主 {match.odds.marketSignals.probShift[0] >= 0 ? '+' : ''}
                          {match.odds.marketSignals.probShift[0]}% / 平{' '}
                          {match.odds.marketSignals.probShift[1] >= 0 ? '+' : ''}
                          {match.odds.marketSignals.probShift[1]}% / 客{' '}
                          {match.odds.marketSignals.probShift[2] >= 0 ? '+' : ''}
                          {match.odds.marketSignals.probShift[2]}%
                        </strong>
                      </span>
                      {match.prediction.marketWeightUsed ? (
                        <span className="text-emerald-300 font-semibold">
                          · 已融合市场共识权重 {Math.round(match.prediction.marketWeightUsed * 100)}%
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              )}

              {/* Opening vs Closing Odds Comparison Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Euro 1X2 */}
                <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-extrabold text-amber-300">欧洲胜平负指数 (1X2)</h4>
                    <span className="text-[10px] text-slate-400">
                      返还率 {match.odds.euro.returnRate}%
                    </span>
                  </div>
                  <table className="w-full text-xs text-center">
                    <thead>
                      <tr className="text-[10px] text-slate-500 border-b border-slate-800">
                        <th className="py-1 text-left">阶段</th>
                        <th className="py-1">主胜(3)</th>
                        <th className="py-1">平局(1)</th>
                        <th className="py-1">客胜(0)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      <tr>
                        <td className="py-2 text-left text-slate-400">初盘</td>
                        <td className="py-2 font-mono">{match.odds.euro.open[0].toFixed(2)}</td>
                        <td className="py-2 font-mono">{match.odds.euro.open[1].toFixed(2)}</td>
                        <td className="py-2 font-mono">{match.odds.euro.open[2].toFixed(2)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 text-left text-white font-bold">即盘</td>
                        <td className="py-2">
                          <OddsTrendValue
                            openVal={match.odds.euro.open[0]}
                            closeVal={match.odds.euro.close[0]}
                          />
                        </td>
                        <td className="py-2">
                          <OddsTrendValue
                            openVal={match.odds.euro.open[1]}
                            closeVal={match.odds.euro.close[1]}
                          />
                        </td>
                        <td className="py-2">
                          <OddsTrendValue
                            openVal={match.odds.euro.open[2]}
                            closeVal={match.odds.euro.close[2]}
                          />
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 text-left text-slate-400">市场概率</td>
                        <td className="py-2 font-mono text-slate-300">
                          {match.odds.euro.impliedProb[0]}%
                        </td>
                        <td className="py-2 font-mono text-slate-300">
                          {match.odds.euro.impliedProb[1]}%
                        </td>
                        <td className="py-2 font-mono text-slate-300">
                          {match.odds.euro.impliedProb[2]}%
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 text-left text-amber-300 font-bold">纸面 AI</td>
                        <td className="py-2 font-mono font-bold text-amber-300">
                          {match.prediction.homeWinProb}%
                        </td>
                        <td className="py-2 font-mono font-bold text-slate-200">
                          {match.prediction.drawProb}%
                        </td>
                        <td className="py-2 font-mono font-bold text-sky-300">
                          {match.prediction.awayWinProb}%
                        </td>
                      </tr>
                      {recalibrated && anyOfficialConfirmed && (
                        <tr className="bg-emerald-950/30">
                          <td className="py-2 text-left text-emerald-300 font-extrabold">
                            ⚡首发重算
                          </td>
                          <td className="py-2 font-mono font-extrabold text-emerald-300">
                            {recalibrated.homeWinProb}%
                          </td>
                          <td className="py-2 font-mono font-bold text-slate-100">
                            {recalibrated.drawProb}%
                          </td>
                          <td className="py-2 font-mono font-extrabold text-emerald-300">
                            {recalibrated.awayWinProb}%
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Asian Handicap */}
                <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-extrabold text-emerald-300">亚洲让球盘口对比</h4>
                    <span className="text-[10px] text-slate-400">{match.odds.provider}</span>
                  </div>
                  <table className="w-full text-xs text-center">
                    <thead>
                      <tr className="text-[10px] text-slate-500 border-b border-slate-800">
                        <th className="py-1 text-left">阶段</th>
                        <th className="py-1">主队贴水</th>
                        <th className="py-1">盘口</th>
                        <th className="py-1">客队贴水</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      <tr>
                        <td className="py-2.5 text-left text-slate-400">初盘</td>
                        <td className="py-2.5 font-mono">{match.odds.asian.openOdds[0].toFixed(2)}</td>
                        <td className="py-2.5 font-semibold text-slate-300">
                          {match.odds.asian.openLineZh}
                        </td>
                        <td className="py-2.5 font-mono">{match.odds.asian.openOdds[1].toFixed(2)}</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 text-left text-white font-bold">即盘</td>
                        <td className="py-2.5">
                          <OddsTrendValue
                            openVal={match.odds.asian.openOdds[0]}
                            closeVal={match.odds.asian.closeOdds[0]}
                          />
                        </td>
                        <td className="py-2.5 font-bold text-amber-300">
                          {match.odds.asian.closeLineZh}
                        </td>
                        <td className="py-2.5">
                          <OddsTrendValue
                            openVal={match.odds.asian.openOdds[1]}
                            closeVal={match.odds.asian.closeOdds[1]}
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  <p className="text-[11px] text-slate-400 pt-1">
                    泊松预期净胜球差:{' '}
                    <strong className="text-white">
                      {(match.prediction.homeXg - match.prediction.awayXg >= 0 ? '+' : '') +
                        (match.prediction.homeXg - match.prediction.awayXg).toFixed(2)}
                    </strong>{' '}
                    球
                  </p>
                </div>

                {/* Over / Under */}
                <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-extrabold text-sky-300">大小球指数 & 进球预期</h4>
                    <span className="text-[10px] text-slate-400">
                      总预期 {(match.prediction.homeXg + match.prediction.awayXg).toFixed(2)} 球
                    </span>
                  </div>
                  <table className="w-full text-xs text-center">
                    <thead>
                      <tr className="text-[10px] text-slate-500 border-b border-slate-800">
                        <th className="py-1 text-left">阶段</th>
                        <th className="py-1">大球贴水</th>
                        <th className="py-1">盘口</th>
                        <th className="py-1">小球贴水</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      <tr>
                        <td className="py-2.5 text-left text-slate-400">初盘</td>
                        <td className="py-2.5 font-mono">
                          {match.odds.overUnder.openOdds[0].toFixed(2)}
                        </td>
                        <td className="py-2.5 text-slate-300">{match.odds.overUnder.lineZh}</td>
                        <td className="py-2.5 font-mono">
                          {match.odds.overUnder.openOdds[1].toFixed(2)}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2.5 text-left text-white font-bold">即盘</td>
                        <td className="py-2.5">
                          <OddsTrendValue
                            openVal={match.odds.overUnder.openOdds[0]}
                            closeVal={match.odds.overUnder.closeOdds[0]}
                          />
                        </td>
                        <td className="py-2.5 font-bold text-sky-300">
                          {match.odds.overUnder.lineZh}
                        </td>
                        <td className="py-2.5">
                          <OddsTrendValue
                            openVal={match.odds.overUnder.openOdds[1]}
                            closeVal={match.odds.overUnder.closeOdds[1]}
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  <div className="flex items-center justify-between text-[11px] text-slate-300 pt-1">
                    <span>
                      大于2.5球概率: <strong className="text-amber-300">{match.prediction.over25Prob}%</strong>
                    </span>
                    <span>
                      双方进球(BTTS): <strong className="text-emerald-300">{match.prediction.bttsProb}%</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Exact Scoreline (波胆) Top 6 Matrix */}
              <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                    <BarChart3 className="w-3.5 h-3.5 text-amber-400" />
                    Dixon-Coles 泊松模型波胆比分概率 Top 6（主队预期{' '}
                    {recalibrated && anyOfficialConfirmed
                      ? recalibrated.homeXg
                      : match.prediction.homeXg}{' '}
                    :{' '}
                    {recalibrated && anyOfficialConfirmed
                      ? recalibrated.awayXg
                      : match.prediction.awayXg}{' '}
                    客队预期）
                  </h4>
                  {recalibrated && anyOfficialConfirmed && (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-[10px] font-bold text-emerald-300">
                      ⚡ 已按官方真实首发 11 人校准预期进球
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                  {(recalibrated && anyOfficialConfirmed
                    ? recalibrated.topScores
                    : match.prediction.topScores
                  ).map((sc, i) => (
                    <div
                      key={sc.score}
                      className={`rounded-xl p-3 text-center border ${
                        i === 0
                          ? 'bg-amber-400/15 border-amber-400/50'
                          : 'bg-slate-950 border-slate-800'
                      }`}
                    >
                      <div className="text-[10px] text-slate-400 mb-0.5">
                        #{i + 1}{' '}
                        {sc.home > sc.away ? '主胜波胆' : sc.home === sc.away ? '平局波胆' : '客胜波胆'}
                      </div>
                      <div className="font-fut text-xl font-bold text-white">{sc.score}</div>
                      <div className="text-xs font-extrabold text-amber-300 mt-0.5">{sc.prob}%</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: Match Timeline Events & Technical Statistics */}
          {activeTab === 'events' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Key Events Timeline */}
              <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
                <h4 className="text-xs font-extrabold text-white">关键事件时间轴（点击球员可查看角色卡）</h4>
                {match.events.length === 0 ? (
                  <p className="text-xs text-slate-400 py-6 text-center">
                    {match.status === 'pre'
                      ? '比赛尚未开球，开赛后此处将记录进球、助攻与红黄牌关键节点。'
                      : '本场暂无已记录的进球或红黄牌明细。'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {match.events.map((ev, idx) => {
                      const pCard = ev.playerId ? cardById.get(ev.playerId) : null;
                      const aCard = ev.assistId ? cardById.get(ev.assistId) : null;
                      const badge =
                        ev.type === 'goal'
                          ? '⚽ 进球'
                          : ev.type === 'penalty'
                          ? '⚽ 点球'
                          : ev.type === 'own_goal'
                          ? '⚽ 乌龙'
                          : ev.type === 'red'
                          ? '🟥 红牌'
                          : '🟨 黄牌';
                      return (
                        <div
                          key={`${ev.minute}_${idx}`}
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs ${
                            ev.side === 'home' ? 'border-l-2 border-l-amber-400' : 'border-r-2 border-r-sky-400'
                          }`}
                        >
                          <span className="font-mono font-bold text-amber-300 w-12">{ev.minute}</span>
                          <span className="text-[11px] text-slate-400">
                            {ev.side === 'home' ? match.homeNameZh : match.awayNameZh}
                          </span>
                          <div className="flex-1 text-right">
                            <span className="mr-1.5">{badge}</span>
                            {pCard ? (
                              <button
                                type="button"
                                onClick={() => onSelectCard(pCard)}
                                className="font-bold text-white hover:text-amber-300 underline cursor-pointer"
                              >
                                {ev.playerName}
                              </button>
                            ) : (
                              <span className="font-bold text-white">{ev.playerName}</span>
                            )}
                            {ev.assistName && (
                              <span className="text-[11px] text-slate-400 ml-1.5">
                                (助攻:{' '}
                                {aCard ? (
                                  <button
                                    type="button"
                                    onClick={() => onSelectCard(aCard)}
                                    className="hover:text-amber-300 underline cursor-pointer"
                                  >
                                    {ev.assistName}
                                  </button>
                                ) : (
                                  ev.assistName
                                )}
                                )
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Technical Stats Symmetrical Comparison */}
              <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-4 space-y-4">
                <h4 className="text-xs font-extrabold text-white">全场技术统计对比</h4>
                {!match.stats ? (
                  <p className="text-xs text-slate-400 py-6 text-center">
                    比赛开赛/完场后展示双方控球率、射门、射正、角球与犯规数据对比。
                  </p>
                ) : (
                  <div className="space-y-3.5">
                    {[
                      { label: '控球率 (%)', vals: match.stats.possession },
                      { label: '射门次数', vals: match.stats.shots },
                      { label: '射正球门', vals: match.stats.shotsOnTarget },
                      { label: '角球次数', vals: match.stats.corners },
                      { label: '犯规次数', vals: match.stats.fouls },
                    ].map((st) => {
                      const [hv, av] = st.vals;
                      const sum = Math.max(1, hv + av);
                      const hPct = Math.round((hv / sum) * 100);
                      return (
                        <div key={st.label} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-fut text-sm font-bold text-amber-300">{hv}</span>
                            <span className="text-slate-400 font-semibold">{st.label}</span>
                            <span className="font-fut text-sm font-bold text-sky-300">{av}</span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-800 overflow-hidden flex gap-0.5">
                            <div style={{ width: `${hPct}%` }} className="bg-amber-400" />
                            <div style={{ width: `${100 - hPct}%` }} className="bg-sky-400" />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: Post-Match AI vs Actual Comparison, Error Root-Cause & Experience Extraction */}
          {activeTab === 'review' && reviewRecord && (
            <div className="space-y-5">
              {/* Top Verdict Banner */}
              <div
                className={`rounded-2xl border p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                  reviewRecord.comparison.primaryHit
                    ? 'bg-emerald-950/35 border-emerald-500/40'
                    : 'bg-rose-950/35 border-rose-500/40'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`px-2.5 py-0.5 rounded-lg font-extrabold ${
                        reviewRecord.comparison.primaryHit
                          ? 'bg-emerald-500/25 text-emerald-300'
                          : 'bg-rose-500/25 text-rose-300'
                      }`}
                    >
                      {reviewRecord.comparison.discrepancyLevel === 'exact'
                        ? '✓ AI 分析与当日实况完全吻合'
                        : reviewRecord.comparison.discrepancyLevel === 'minor'
                        ? '△ 胜平负命中 · 进球节奏局部出入'
                        : reviewRecord.comparison.discrepancyLevel === 'upset'
                        ? '✗ 重大冷门 / 稳胆预测出入'
                        : '✗ 胜平负方向出现出入'}
                    </span>
                    <span className="text-slate-300">
                      综合契合度:{' '}
                      <strong className="font-fut text-base text-amber-300">
                        {reviewRecord.comparison.alignmentScore}
                      </strong>{' '}
                      / 100
                    </span>
                    {reviewRecord.comparison.fixedBaselineError && (
                      <span className="px-2 py-0.5 rounded bg-amber-400/20 text-amber-300 font-bold">
                        ★ 历史经验校准成功挽救原基线({reviewRecord.predicted.baselinePickLabel})失误
                      </span>
                    )}
                    {(() => {
                      const isRealFrozen = reviewRecord.snapshotSource !== 'walk_forward';
                      const parsed = formatTimestampBj(reviewRecord.predicted.predictedAt);
                      const koMs = Date.parse(match.kickoffUtc);
                      const validPre = parsed && (!Number.isFinite(koMs) || parsed.epochMs < koMs);
                      const lead =
                        validPre && Number.isFinite(koMs)
                          ? formatLeadBeforeKickoff(parsed.epochMs, koMs)
                          : '';
                      return isRealFrozen && validPre ? (
                        <span
                          title={`真实赛前冻结时间：${parsed.fullBj}${lead ? ` (${lead})` : ''}`}
                          className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 font-mono font-bold"
                        >
                          🔒 实盘赛前冻结 {parsed.shortBj}
                          {lead ? ` · ${lead}` : ''}
                        </span>
                      ) : (
                        <span
                          title="该场开赛前未捕获实盘冻结快照，以下比对基于当月前底盘 OVR 的无泄露滚动回测"
                          className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-bold"
                        >
                          ↺ 历史滚动回测（无赛前实盘快照）
                        </span>
                      );
                    })()}
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    {reviewRecord.rootCauseSummary}
                  </p>
                </div>

                {onJumpToReviewCenter && (
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToReviewCenter(reviewRecord.dateBj);
                      onClose();
                    }}
                    className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-amber-300 shrink-0 cursor-pointer"
                  >
                    查看 {reviewRecord.dateBj} 当日全量比对档案 →
                  </button>
                )}
              </div>

              {/* 6-Dimension AI vs Actual Side-by-Side Table */}
              <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
                <h4 className="text-xs font-extrabold text-white">
                  {reviewRecord.snapshotSource !== 'walk_forward'
                    ? 'AI 赛前实盘冻结快照 vs 当天比赛实际情况逐项比对表'
                    : 'AI 历史无泄露回测推演 vs 当天比赛实际情况逐项比对表（无赛前实盘快照）'}
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                        <th className="py-2 pr-3">比对维度</th>
                        <th className="py-2 px-3">
                          {reviewRecord.snapshotSource !== 'walk_forward'
                            ? 'AI 赛前实盘冻结预测'
                            : '历史回测推演（参考）'}
                        </th>
                        <th className="py-2 px-3">当天比赛实际情况</th>
                        <th className="py-2 pl-3 text-right">是否有出入</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      <tr>
                        <td className="py-2.5 pr-3 font-bold text-slate-300">胜平负主推方向</td>
                        <td className="py-2.5 px-3 text-amber-300 font-bold">
                          {reviewRecord.predicted.pickLabel} ({reviewRecord.predicted.pickCode}) · 置信{' '}
                          {reviewRecord.predicted.confidence}%
                          {reviewRecord.predicted.isBanker ? ' [稳胆]' : ''}
                        </td>
                        <td className="py-2.5 px-3 text-white font-bold">
                          {reviewRecord.actual.scoreText} ({reviewRecord.actual.resultLabel} · 半场{' '}
                          {reviewRecord.actual.htHomeScore}:{reviewRecord.actual.htAwayScore})
                        </td>
                        <td className="py-2.5 pl-3 text-right font-extrabold">
                          {reviewRecord.comparison.primaryHit ? (
                            <span className="text-emerald-400">✓ 无出入 (命中)</span>
                          ) : (
                            <span className="text-rose-400">✗ 有出入 (未命中)</span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2.5 pr-3 font-bold text-slate-300">三项胜率与概率校准</td>
                        <td className="py-2.5 px-3 font-mono text-slate-200">
                          主{reviewRecord.predicted.homeWinProb}% / 平{reviewRecord.predicted.drawProb}% / 客
                          {reviewRecord.predicted.awayWinProb}%
                        </td>
                        <td className="py-2.5 px-3 text-slate-200">
                          AI 给实际【{reviewRecord.actual.resultLabel}】分配概率{' '}
                          <strong className="font-mono">{reviewRecord.comparison.assignedProbPct}%</strong>{' '}
                          (Brier {reviewRecord.comparison.brierScore})
                        </td>
                        <td className="py-2.5 pl-3 text-right font-bold">
                          {reviewRecord.comparison.assignedProbPct >= 35 ? (
                            <span className="text-emerald-400">✓ 高概率区间兑现</span>
                          ) : reviewRecord.comparison.assignedProbPct >= 23 ? (
                            <span className="text-amber-300">△ 次选概率打出</span>
                          ) : (
                            <span className="text-rose-400">✗ 低概率冷门爆出</span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2.5 pr-3 font-bold text-slate-300">泊松预期进球 & 大小2.5球</td>
                        <td className="py-2.5 px-3 font-mono text-slate-200">
                          {reviewRecord.predicted.homeXg.toFixed(2)} :{' '}
                          {reviewRecord.predicted.awayXg.toFixed(2)} (总 {reviewRecord.predicted.totalXg}球 ·
                          大球率 {reviewRecord.predicted.over25Prob}%)
                        </td>
                        <td className="py-2.5 px-3 text-slate-200">
                          总进球 <strong>{reviewRecord.actual.totalGoals}</strong> 球 · 射门{' '}
                          {reviewRecord.actual.shots[0]}({reviewRecord.actual.shotsOnTarget[0]}):
                          {reviewRecord.actual.shots[1]}({reviewRecord.actual.shotsOnTarget[1]})
                        </td>
                        <td className="py-2.5 pl-3 text-right font-bold">
                          {reviewRecord.comparison.ouHit ? (
                            <span className="text-emerald-400">✓ 大小球节奏一致</span>
                          ) : (
                            <span className="text-amber-300">
                              ✗ 大小球相反 (差{' '}
                              {reviewRecord.comparison.xgDiff >= 0
                                ? `+${reviewRecord.comparison.xgDiff}`
                                : reviewRecord.comparison.xgDiff}{' '}
                              球)
                            </span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2.5 pr-3 font-bold text-slate-300">亚盘让球倾向</td>
                        <td className="py-2.5 px-3 text-slate-200">
                          盘口 {reviewRecord.predicted.asianLineZh} · 预期净胜{' '}
                          {(reviewRecord.predicted.homeXg - reviewRecord.predicted.awayXg >= 0
                            ? '+'
                            : '') +
                            (reviewRecord.predicted.homeXg - reviewRecord.predicted.awayXg).toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-200">
                          主队视角盘果：
                          <strong>
                            {reviewRecord.actual.asianResult === 'win'
                              ? '赢盘'
                              : reviewRecord.actual.asianResult === 'loss'
                              ? '输盘'
                              : '走水'}
                          </strong>
                        </td>
                        <td className="py-2.5 pl-3 text-right font-bold">
                          {reviewRecord.comparison.ahHit === null ? (
                            <span className="text-slate-400">- 整数盘走水</span>
                          ) : reviewRecord.comparison.ahHit ? (
                            <span className="text-emerald-400">✓ 盘路倾向吻合</span>
                          ) : (
                            <span className="text-rose-400">✗ 盘路倾向相反</span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2.5 pr-3 font-bold text-slate-300">Dixon-Coles 波胆比分</td>
                        <td className="py-2.5 px-3 font-mono text-slate-200">
                          首选 {reviewRecord.predicted.topScore} (Top6 矩阵覆盖)
                        </td>
                        <td className="py-2.5 px-3 font-mono text-white font-bold">
                          实际比分 {reviewRecord.actual.scoreText}
                        </td>
                        <td className="py-2.5 pl-3 text-right font-bold">
                          {reviewRecord.comparison.exactScoreRank === 1 ? (
                            <span className="text-emerald-400">★ 首选波胆精准命中</span>
                          ) : reviewRecord.comparison.exactScoreRank ? (
                            <span className="text-emerald-300">
                              ✓ Top{reviewRecord.comparison.exactScoreRank} 波胆覆盖
                            </span>
                          ) : (
                            <span className="text-amber-300">△ 超出常规Top6比分</span>
                          )}
                        </td>
                      </tr>
                      {reviewRecord.predicted.valuePick && (
                        <tr>
                          <td className="py-2.5 pr-3 font-bold text-slate-300">指数价值偏差博弈</td>
                          <td className="py-2.5 px-3 text-sky-300 font-bold">
                            搏{reviewRecord.predicted.valueLabel} (+
                            {reviewRecord.predicted.valueEdgePct}%)
                          </td>
                          <td className="py-2.5 px-3 text-slate-200">
                            实际打出 {reviewRecord.actual.resultLabel}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-bold">
                            {reviewRecord.comparison.valueVerdict === 'value_hit' ? (
                              <span className="text-emerald-400">★ 价值冷门成功兑现</span>
                            ) : (
                              <span className="text-rose-400">✗ 伪价值陷阱 (市场正确)</span>
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Error Causes & Extracted Lesson + Manual Review Persistence Form */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
                  <h4 className="text-xs font-extrabold text-amber-300">
                    系统自动诊断错因与后续经验总结
                  </h4>
                  {reviewRecord.errorCauses.length === 0 ? (
                    <p className="text-xs text-emerald-300">
                      本场 AI 各核心维度与比赛实况完全一致，无预测失误项，已作为正向样本强化参数权重。
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {reviewRecord.errorCauses.map((c) => (
                        <div
                          key={c.code}
                          className="rounded-lg bg-slate-950 border border-rose-500/30 p-2.5 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-extrabold text-rose-300">{c.label}</span>
                            <span className="px-1.5 py-0.2 rounded bg-slate-800 text-[10px] text-slate-300">
                              {c.category}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-300 leading-relaxed">{c.evidence}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="rounded-xl bg-amber-400/10 border border-amber-400/30 p-3 text-xs text-amber-200 leading-relaxed">
                    <strong>已沉淀后续经验：</strong>
                    {reviewRecord.extractedLesson}
                  </div>
                </div>

                {onSaveReviewNote && (
                  <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
                    <h4 className="text-xs font-extrabold text-sky-300">
                      保存本场比对复盘笔记 & 沉淀自定义球队经验
                    </h4>
                    <div className="space-y-2 text-xs">
                      <input
                        type="text"
                        value={causeTagInput}
                        onChange={(e) => setCauseTagInput(e.target.value)}
                        placeholder="复盘标签（如：主队破密防乏力 / 轮换留力）"
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                      />
                      <textarea
                        rows={2}
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        placeholder="补充本场 AI 分析与实际场面出入的具体原因..."
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                      />
                      <textarea
                        rows={2}
                        value={lessonInput}
                        onChange={(e) => setLessonInput(e.target.value)}
                        placeholder="总结为后续该球队比赛的分析避坑经验..."
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-amber-400/35 text-white"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            const nowStr = new Date().toLocaleString('zh-CN', { hour12: false });
                            onSaveReviewNote({
                              matchId: match.id,
                              updatedAt: nowStr,
                              customCauseTag: causeTagInput.trim() || undefined,
                              note: noteInput.trim(),
                              lessonForNextTime: lessonInput.trim() || undefined,
                            });
                            setSavedNotice('已保存本场比对复盘记录！');
                          }}
                          className="px-3.5 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 font-bold cursor-pointer"
                        >
                          仅保存复盘记录
                        </button>
                        {onAddCustomRule && (
                          <button
                            type="button"
                            onClick={() => {
                              const nowStr = new Date().toLocaleString('zh-CN', { hour12: false });
                              onSaveReviewNote({
                                matchId: match.id,
                                updatedAt: nowStr,
                                customCauseTag: causeTagInput.trim() || undefined,
                                note: noteInput.trim(),
                                lessonForNextTime: lessonInput.trim() || undefined,
                              });
                              if (lessonInput.trim()) {
                                onAddCustomRule({
                                  id: `modal_rule_${match.id}_${Date.now()}`,
                                  createdAt: nowStr,
                                  scopeType: 'club',
                                  scopeId: match.homeClubId,
                                  scopeName: match.homeNameZh,
                                  sourceMatchId: match.id,
                                  causeLabel: causeTagInput.trim() || '赛后复盘提炼',
                                  ruleText: lessonInput.trim(),
                                  enabled: true,
                                });
                              }
                              setSavedNotice(
                                `已保存复盘并同步写入【${match.homeNameZh}】后续比赛避坑经验库！`
                              );
                            }}
                            className="px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold cursor-pointer"
                          >
                            保存并加入后续比赛经验库
                          </button>
                        )}
                      </div>
                      {savedNotice && (
                        <div className="flex items-center gap-1.5 text-[11px] text-emerald-300 pt-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {savedNotice}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 1B: Isolated In-Play Dynamic Inference & What-If Tactical Sandbox */}
          {activeTab === 'inplay_sandbox' && (
            <InPlaySandboxPanel
              match={match}
              homeClub={homeClub}
              awayClub={awayClub}
              homeSquad={homeSquad}
              awaySquad={awaySquad}
              onAskAgent={onAskAgent}
            />
          )}
        </div>
      </div>
    </div>
  );
};
