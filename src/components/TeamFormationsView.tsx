import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Ban,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Filter,
  Heart,
  HeartPulse,
  Layers,
  LayoutGrid,
  List,
  Radio,
  Search,
  Shield,
  Sparkles,
  Table2,
  Users,
} from 'lucide-react';
import {
  ClubFormationProfile,
  ClubFormationStatItem,
  ClubPlayerUsageItem,
  ClubSummary,
  FutCard,
  LeagueId,
  LeagueSummary,
  MatchItem,
  PlayerUsageTier,
  PositionGroup,
  TeamFormationsDataset,
} from '../types/football';
import { buildBestLineupForClub } from '../utils/lineupBuilder';
import {
  TeamFormationsBacklineFilter,
  TeamFormationsPrefs,
  TeamFormationsSortBy,
  TeamFormationsViewMode,
} from '../utils/userPreferences';

interface TeamFormationsViewProps {
  dataset: TeamFormationsDataset | null;
  cards: FutCard[];
  clubs: ClubSummary[];
  leagues: LeagueSummary[];
  matches: MatchItem[];
  prefs: TeamFormationsPrefs;
  onUpdatePrefs: (patch: Partial<TeamFormationsPrefs>) => void;
  onSelectCard: (card: FutCard) => void;
  onJumpToTactics: (clubId: string) => void;
  onSelectMatch: (match: MatchItem) => void;
  favoriteClubIds: Set<string>;
  onToggleFavoriteClub: (clubId: string) => void;
}

const TIER_META: Record<
  PlayerUsageTier,
  { label: string; short: string; badgeCls: string; desc: string }
> = {
  iron_core: {
    label: '铁打主力',
    short: '铁打主力',
    badgeCls: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300',
    desc: '首发率 ≥ 72%',
  },
  regular: {
    label: '常规主力',
    short: '常规主力',
    badgeCls: 'bg-sky-500/20 border-sky-400/50 text-sky-300',
    desc: '首发率 48% ~ 71%',
  },
  rotation: {
    label: '重要轮换',
    short: '重要轮换',
    badgeCls: 'bg-amber-500/20 border-amber-400/50 text-amber-300',
    desc: '首发率 22% ~ 47% 或高频出场',
  },
  impact_sub: {
    label: '替补奇兵',
    short: '替补奇兵',
    badgeCls: 'bg-fuchsia-500/20 border-fuchsia-400/50 text-fuchsia-300',
    desc: '替补登场 ≥ 3 次且以替补为主',
  },
  fringe: {
    label: '边缘出场',
    short: '边缘出场',
    badgeCls: 'bg-slate-700/50 border-slate-600 text-slate-300',
    desc: '少量出场记录',
  },
  unused: {
    label: '尚未出场',
    short: '未出场',
    badgeCls: 'bg-slate-900 border-slate-700 text-slate-500',
    desc: '本季联赛暂未登场',
  },
};

const STABILITY_META = {
  locked: {
    label: '阵型极稳',
    cls: 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300',
  },
  dual: {
    label: '主辅双阵',
    cls: 'bg-sky-500/15 border-sky-400/40 text-sky-300',
  },
  flexible: {
    label: '灵活变阵',
    cls: 'bg-amber-500/15 border-amber-400/40 text-amber-300',
  },
};

const FORMATION_BAR_COLORS = [
  'bg-amber-400',
  'bg-sky-400',
  'bg-emerald-400',
  'bg-fuchsia-400',
  'bg-rose-400',
  'bg-slate-500',
];

const GROUP_LABEL_ZH: Record<'GK' | 'DEF' | 'MID' | 'FWD', string> = {
  GK: '门将',
  DEF: '后卫',
  MID: '中场',
  FWD: '前锋',
};

const GROUP_SHORT_ZH: Record<string, { tag: string; cls: string }> = {
  GK: { tag: '门', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/40' },
  DEF: { tag: '卫', cls: 'bg-sky-500/20 text-sky-300 border-sky-400/40' },
  MID: { tag: '中', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40' },
  FWD: { tag: '锋', cls: 'bg-rose-500/20 text-rose-300 border-rose-400/40' },
};

function getBacklineGroup(formation: string): string {
  const lead = (formation || '4').split('-')[0];
  if (lead === '3') return '3中卫体系';
  if (lead === '5') return '5后卫体系';
  return '4后卫体系';
}

/** Graceful fallback builder if `team_formations.json` is not available yet */
function synthesizeFallbackProfiles(
  clubs: ClubSummary[],
  cards: FutCard[]
): ClubFormationProfile[] {
  const playersByClub = new Map<string, FutCard[]>();
  const coachByClub = new Map<string, FutCard>();
  for (const c of cards) {
    if (c.role === 'coach') {
      coachByClub.set(c.clubId, c);
    } else {
      const arr = playersByClub.get(c.clubId) || [];
      arr.push(c);
      playersByClub.set(c.clubId, arr);
    }
  }

  return [...clubs]
    .sort((a, b) => a.leagueId.localeCompare(b.leagueId) || a.rank - b.rank)
    .map((club) => {
      const squad = playersByClub.get(club.id) || [];
      const coach = coachByClub.get(club.id);
      const primaryFmt = club.formation || coach?.formation || '4-2-3-1';
      const built = buildBestLineupForClub(squad, primaryFmt);
      const backlineGroup = getBacklineGroup(primaryFmt);

      const lineupSlots = built.starters.map((item, idx) => ({
        slotIndex: idx + 1,
        role: item.slot.role,
        group: item.slot.preferGroup,
        x: item.slot.x,
        y: item.slot.y,
        primaryPlayer: {
          cardId: item.player.id,
          espnId: item.player.id.split('_').pop() || '',
          name: item.player.name,
          nameZh: item.player.nameZh || item.player.shortName,
          jersey: item.player.jersey || '',
          ovr: item.player.ovr,
          position: item.player.position,
          avatarUrl: item.player.avatarUrl || null,
          startsInSlot: item.player.playerStats?.appearances || 0,
          totalStarts: item.player.playerStats?.appearances || 0,
        },
        backups: [],
      }));

      const starterIds = new Set(built.starters.map((s) => s.player.id));
      const squadUsage: ClubPlayerUsageItem[] = squad
        .sort((a, b) => b.ovr - a.ovr)
        .map((p) => {
          const isSt = starterIds.has(p.id);
          const apps = p.playerStats?.appearances || 0;
          const mins = p.playerStats?.minutes || 0;
          return {
            playerKey: p.id,
            cardId: p.id,
            espnId: p.id.split('_').pop() || '',
            name: p.name,
            nameZh: p.nameZh || p.shortName,
            jersey: p.jersey || '',
            position: p.position,
            positionGroup: p.positionGroup,
            ovr: p.ovr,
            avatarUrl: p.avatarUrl || null,
            playedPositions: [p.position],
            appearances: apps,
            starts: isSt ? apps : Math.floor(apps / 2),
            subIns: isSt ? 0 : Math.ceil(apps / 2),
            unusedBench: 0,
            minutes: mins,
            avgMinutes: apps > 0 ? Number((mins / apps).toFixed(1)) : 0,
            startRatePct: isSt ? 85 : apps > 0 ? 30 : 0,
            appearanceRatePct: isSt ? 90 : apps > 0 ? 50 : 0,
            usageTier: isSt ? 'iron_core' : apps > 0 ? 'rotation' : 'unused',
            goals: p.playerStats?.goals || 0,
            assists: p.playerStats?.assists || 0,
            yellowCards: p.playerStats?.yellowCards || 0,
            redCards: p.playerStats?.redCards || 0,
            recent5: [],
          };
        });

      const winRate = club.played > 0 ? Number(((club.wins / club.played) * 100).toFixed(1)) : 0;
      return {
        clubId: club.id,
        leagueId: club.leagueId,
        leagueName: club.leagueName,
        clubName: club.name,
        clubNameZh: club.nameZh,
        logo: club.logo,
        rank: club.rank,
        points: club.points,
        played: club.played,
        avgSquadOvr: club.avgSquadOvr,
        coachId: club.coachId,
        coachName: club.coachName,
        registeredFormation: primaryFmt,
        tacticalStyle: coach?.tacticalStyle || '均衡攻守体系',
        matchesAnalyzed: club.played,
        primaryFormation: primaryFmt,
        primaryFormationPct: 100,
        primaryFormationWinRatePct: winRate,
        formationStability: 'locked',
        backlineGroup,
        distinctFormationsCount: 1,
        formations: [
          {
            formation: primaryFmt,
            backlineGroup,
            count: club.played,
            pct: 100,
            wins: club.wins,
            draws: club.draws,
            losses: club.losses,
            winRatePct: winRate,
            ppg: club.played > 0 ? Number((club.points / club.played).toFixed(2)) : 0,
            goalsFor: club.goalsFor,
            goalsAgainst: club.goalsAgainst,
            avgGoalsFor: club.played > 0 ? Number((club.goalsFor / club.played).toFixed(2)) : 0,
            avgGoalsAgainst:
              club.played > 0 ? Number((club.goalsAgainst / club.played).toFixed(2)) : 0,
            lastUsedDate: '',
            lineupSlots,
          },
        ],
        squadSummary: {
          totalRosterPlayers: squadUsage.length,
          totalUsedPlayers: squadUsage.filter((p) => p.appearances > 0).length,
          ironCoreCount: squadUsage.filter((p) => p.usageTier === 'iron_core').length,
          regularCount: 0,
          rotationCount: squadUsage.filter((p) => p.usageTier === 'rotation').length,
          impactSubCount: 0,
          fringeCount: 0,
          unusedCount: squadUsage.filter((p) => p.usageTier === 'unused').length,
          avgLineupChangesPerMatch: 0,
          mostUsedStartingXI: built.starters.map((s) => ({
            cardId: s.player.id,
            nameZh: s.player.nameZh || s.player.shortName,
            jersey: s.player.jersey || '',
            role: s.slot.role,
            group: s.slot.preferGroup,
            ovr: s.player.ovr,
            starts: s.player.playerStats?.appearances || 0,
          })),
          topSubs: built.bench.slice(0, 4).map((b) => ({
            cardId: b.id,
            nameZh: b.nameZh || b.shortName,
            jersey: b.jersey || '',
            position: b.position,
            ovr: b.ovr,
            starts: 0,
            subIns: b.playerStats?.appearances || 0,
            appearances: b.playerStats?.appearances || 0,
            minutes: b.playerStats?.minutes || 0,
          })),
        },
        squadUsage,
        recentMatches: [],
      };
    });
}

export const TeamFormationsView: React.FC<TeamFormationsViewProps> = ({
  dataset,
  cards,
  clubs,
  leagues,
  matches,
  prefs,
  onUpdatePrefs,
  onSelectCard,
  onJumpToTactics,
  onSelectMatch,
  favoriteClubIds,
  onToggleFavoriteClub,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [includeSecondaryMatch, setIncludeSecondaryMatch] = useState(false);

  // Detail-mode local UI controls
  const [selectedFormationKey, setSelectedFormationKey] = useState<string | null>(null);
  const [playerTierFilter, setPlayerTierFilter] = useState<'used' | 'all' | PlayerUsageTier>('used');
  const [playerPosFilter, setPlayerPosFilter] = useState<'ALL' | 'GK' | 'DEF' | 'MID' | 'FWD'>('ALL');
  const [playerSortBy, setPlayerSortBy] = useState<
    'starts' | 'appearances' | 'minutes' | 'goals' | 'assists' | 'ovr'
  >('starts');
  const [playerSearch, setPlayerSearch] = useState('');
  const [expandedMatchIds, setExpandedMatchIds] = useState<Set<string>>(() => new Set());
  const [showAllClubMatches, setShowAllClubMatches] = useState(false);

  const cardById = useMemo(() => {
    const map = new Map<string, FutCard>();
    for (const c of cards) map.set(c.id, c);
    return map;
  }, [cards]);

  const matchById = useMemo(() => {
    const map = new Map<string, MatchItem>();
    for (const m of matches) map.set(m.id, m);
    return map;
  }, [matches]);

  const clubLogoById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clubs) {
      if (c.logo) map.set(c.id, c.logo);
    }
    return map;
  }, [clubs]);

  const allProfiles = useMemo<ClubFormationProfile[]>(() => {
    if (dataset && dataset.clubs.length > 0) return dataset.clubs;
    return synthesizeFallbackProfiles(clubs, cards);
  }, [dataset, clubs, cards]);

  // Scoped profiles by league & favorites (used to compute live formation popularity chips)
  const leagueScopedProfiles = useMemo(() => {
    return allProfiles.filter((c) => {
      if (prefs.leagueFilter !== 'all' && c.leagueId !== prefs.leagueFilter) return false;
      if (prefs.onlyFavorites && !favoriteClubIds.has(c.clubId)) return false;
      return true;
    });
  }, [allProfiles, prefs.leagueFilter, prefs.onlyFavorites, favoriteClubIds]);

  // Dynamic formation distribution stats for currently active league scope
  const scopeStats = useMemo(() => {
    const primaryCountMap = new Map<string, number>();
    const deployMap = new Map<
      string,
      { count: number; wins: number; gf: number; backlineGroup: string }
    >();
    let fourBack = 0;
    let threeBack = 0;
    let fiveBack = 0;
    let totalUsedPlayers = 0;
    let totalMatchesSum = 0;
    let lockedCount = 0;

    for (const club of leagueScopedProfiles) {
      primaryCountMap.set(
        club.primaryFormation,
        (primaryCountMap.get(club.primaryFormation) || 0) + 1
      );
      if (club.backlineGroup === '3中卫体系') threeBack++;
      else if (club.backlineGroup === '5后卫体系') fiveBack++;
      else fourBack++;

      if (club.formationStability === 'locked') lockedCount++;
      totalUsedPlayers += club.squadSummary.totalUsedPlayers;
      totalMatchesSum += club.matchesAnalyzed;

      for (const f of club.formations) {
        const cur = deployMap.get(f.formation) || {
          count: 0,
          wins: 0,
          gf: 0,
          backlineGroup: f.backlineGroup,
        };
        cur.count += f.count;
        cur.wins += f.wins;
        cur.gf += f.goalsFor;
        deployMap.set(f.formation, cur);
      }
    }

    const totalDeploys = Array.from(deployMap.values()).reduce((s, x) => s + x.count, 0);
    const ranking = Array.from(deployMap.entries())
      .map(([formation, v]) => ({
        formation,
        backlineGroup: v.backlineGroup,
        primaryClubCount: primaryCountMap.get(formation) || 0,
        matchDeployments: v.count,
        deploymentPct: totalDeploys > 0 ? Number(((v.count / totalDeploys) * 100).toFixed(1)) : 0,
        winRatePct: v.count > 0 ? Number(((v.wins / v.count) * 100).toFixed(1)) : 0,
        avgGoalsFor: v.count > 0 ? Number((v.gf / v.count).toFixed(2)) : 0,
      }))
      .sort(
        (a, b) =>
          b.primaryClubCount - a.primaryClubCount ||
          b.matchDeployments - a.matchDeployments ||
          a.formation.localeCompare(b.formation)
      );

    return {
      clubCount: leagueScopedProfiles.length,
      matchesApprox:
        prefs.leagueFilter === 'all' && !prefs.onlyFavorites && dataset
          ? dataset.totalMatchesAnalyzed
          : Math.round(totalMatchesSum / 2),
      topFormation: ranking[0]?.formation || '4-2-3-1',
      topFormationClubs: ranking[0]?.primaryClubCount || 0,
      fourBack,
      threeBack,
      fiveBack,
      lockedCount,
      avgUsedPlayers:
        leagueScopedProfiles.length > 0
          ? Number((totalUsedPlayers / leagueScopedProfiles.length).toFixed(1))
          : 0,
      ranking,
    };
  }, [leagueScopedProfiles, prefs.leagueFilter, prefs.onlyFavorites, dataset]);

  // Filtered & sorted 96-club directory list (including player-name omnibox match tracking!)
  const { filteredProfiles, matchedPlayersByClub } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchPlayerMap = new Map<string, ClubPlayerUsageItem[]>();

    const filtered = leagueScopedProfiles.filter((club) => {
      if (prefs.backlineFilter !== 'all' && club.backlineGroup !== prefs.backlineFilter) {
        return false;
      }
      if (prefs.formationFilter !== 'all') {
        if (includeSecondaryMatch) {
          if (!club.formations.some((f) => f.formation === prefs.formationFilter)) return false;
        } else if (club.primaryFormation !== prefs.formationFilter) {
          return false;
        }
      }

      if (q) {
        const clubHit =
          club.clubNameZh.toLowerCase().includes(q) ||
          club.clubName.toLowerCase().includes(q) ||
          club.coachName.toLowerCase().includes(q) ||
          club.leagueName.toLowerCase().includes(q) ||
          club.primaryFormation.includes(q) ||
          club.formations.some((f) => f.formation.includes(q));

        const matchedPlayers = club.squadUsage.filter(
          (p) =>
            p.nameZh.toLowerCase().includes(q) ||
            p.name.toLowerCase().includes(q) ||
            (p.jersey && p.jersey === q)
        );
        if (matchedPlayers.length > 0) {
          matchPlayerMap.set(club.clubId, matchedPlayers.slice(0, 4));
        }
        if (!clubHit && matchedPlayers.length === 0) return false;
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      switch (prefs.sortBy) {
        case 'stability':
          return b.primaryFormationPct - a.primaryFormationPct || a.rank - b.rank;
        case 'ovr':
          return b.avgSquadOvr - a.avgSquadOvr || a.rank - b.rank;
        case 'winRate':
          return b.primaryFormationWinRatePct - a.primaryFormationWinRatePct || a.rank - b.rank;
        case 'rotation':
          return (
            b.squadSummary.totalUsedPlayers - a.squadSummary.totalUsedPlayers ||
            b.squadSummary.avgLineupChangesPerMatch - a.squadSummary.avgLineupChangesPerMatch
          );
        case 'rank':
        default:
          return a.rank - b.rank || b.points - a.points || b.avgSquadOvr - a.avgSquadOvr;
      }
    });

    return { filteredProfiles: sorted, matchedPlayersByClub: matchPlayerMap };
  }, [
    leagueScopedProfiles,
    prefs.backlineFilter,
    prefs.formationFilter,
    prefs.sortBy,
    searchQuery,
    includeSecondaryMatch,
  ]);

  // Grouped view buckets by Primary Formation
  const groupedByFormation = useMemo(() => {
    const map = new Map<string, ClubFormationProfile[]>();
    for (const club of filteredProfiles) {
      const list = map.get(club.primaryFormation) || [];
      list.push(club);
      map.set(club.primaryFormation, list);
    }
    return Array.from(map.entries())
      .map(([formation, list]) => {
        const stats = scopeStats.ranking.find((r) => r.formation === formation);
        return {
          formation,
          backlineGroup: getBacklineGroup(formation),
          clubs: list,
          matchDeployments: stats?.matchDeployments || 0,
          winRatePct: stats?.winRatePct || 0,
          avgGoalsFor: stats?.avgGoalsFor || 0,
        };
      })
      .sort((a, b) => b.clubs.length - a.clubs.length || b.matchDeployments - a.matchDeployments);
  }, [filteredProfiles, scopeStats.ranking]);

  // Selected club in Detail Mode
  const activeClub = useMemo(() => {
    if (!prefs.selectedClubId) return null;
    return allProfiles.find((c) => c.clubId === prefs.selectedClubId) || null;
  }, [allProfiles, prefs.selectedClubId]);

  const activeFormationStat: ClubFormationStatItem | null = useMemo(() => {
    if (!activeClub || activeClub.formations.length === 0) return null;
    if (selectedFormationKey) {
      const hit = activeClub.formations.find((f) => f.formation === selectedFormationKey);
      if (hit) return hit;
    }
    return activeClub.formations[0];
  }, [activeClub, selectedFormationKey]);

  const openClubDetail = (clubId: string, formationKey?: string) => {
    setSelectedFormationKey(formationKey || null);
    setPlayerTierFilter('used');
    setPlayerPosFilter('ALL');
    setPlayerSearch('');
    setExpandedMatchIds(new Set());
    setShowAllClubMatches(false);
    onUpdatePrefs({ selectedClubId: clubId });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const closeClubDetail = () => {
    setSelectedFormationKey(null);
    onUpdatePrefs({ selectedClubId: null });
  };

  const handleOpenPlayerCard = (cardId: string | null) => {
    if (!cardId) return;
    const found = cardById.get(cardId);
    if (found) onSelectCard(found);
  };

  const renderAvailabilityBadge = (cardId: string | null, compact = false) => {
    if (!cardId) return null;
    const card = cardById.get(cardId);
    const wi = card?.weeklyIntel;
    if (!wi) return null;

    if (wi.isSuspended) {
      return (
        <span
          title={wi.suspensionReason || '停赛'}
          className={`inline-flex items-center gap-0.5 rounded font-bold bg-red-500/20 border border-red-500/45 text-red-300 ${
            compact ? 'px-1 py-0 text-[9px]' : 'px-1.5 py-0.5 text-[10px]'
          }`}
        >
          <Ban className="w-2.5 h-2.5 shrink-0" />
          {compact ? '停' : '停赛'}
        </span>
      );
    }
    if (wi.availability === 'injured') {
      return (
        <span
          title={`伤缺: ${wi.injuryType || '伤病'}${wi.expectedReturn ? ` · 预计复出 ${wi.expectedReturn}` : ''}`}
          className={`inline-flex items-center gap-0.5 rounded font-bold bg-rose-500/20 border border-rose-500/45 text-rose-300 ${
            compact ? 'px-1 py-0 text-[9px]' : 'px-1.5 py-0.5 text-[10px]'
          }`}
        >
          <HeartPulse className="w-2.5 h-2.5 shrink-0" />
          {compact ? '伤' : `伤缺${wi.injuryType ? `·${wi.injuryType}` : ''}`}
        </span>
      );
    }
    if (wi.availability === 'doubtful') {
      return (
        <span
          title={`出战存疑: ${wi.injuryType || '待评估'}`}
          className={`inline-flex items-center gap-0.5 rounded font-bold bg-amber-500/20 border border-amber-400/45 text-amber-300 ${
            compact ? 'px-1 py-0 text-[9px]' : 'px-1.5 py-0.5 text-[10px]'
          }`}
        >
          <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
          {compact ? '疑' : '存疑'}
        </span>
      );
    }
    if (wi.yellowWarning && !compact) {
      return (
        <span
          title={`已累计 ${wi.seasonYellows} 黄，差1黄停赛`}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-yellow-400/15 border border-yellow-400/40 text-yellow-300"
        >
          {wi.seasonYellows}黄预警
        </span>
      );
    }
    return null;
  };

  /* ============================================================================
   * DETAIL VIEW: Single Club Common Formations + Positional Depth + Full Playing Roster
   * ========================================================================== */
  if (activeClub) {
    const navList = filteredProfiles.length > 0 ? filteredProfiles : allProfiles;
    const curNavIdx = navList.findIndex((c) => c.clubId === activeClub.clubId);
    const prevClub = curNavIdx > 0 ? navList[curNavIdx - 1] : null;
    const nextClub = curNavIdx >= 0 && curNavIdx < navList.length - 1 ? navList[curNavIdx + 1] : null;

    const filteredSquad = activeClub.squadUsage
      .filter((p) => {
        if (playerTierFilter === 'used' && p.appearances <= 0) return false;
        if (
          playerTierFilter !== 'used' &&
          playerTierFilter !== 'all' &&
          p.usageTier !== playerTierFilter
        ) {
          return false;
        }
        if (playerPosFilter !== 'ALL' && p.positionGroup !== (playerPosFilter as PositionGroup)) {
          return false;
        }
        const pq = playerSearch.trim().toLowerCase();
        if (
          pq &&
          !p.nameZh.toLowerCase().includes(pq) &&
          !p.name.toLowerCase().includes(pq) &&
          !p.position.toLowerCase().includes(pq) &&
          !(p.jersey && p.jersey === pq)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        switch (playerSortBy) {
          case 'appearances':
            return b.appearances - a.appearances || b.starts - a.starts || b.minutes - a.minutes;
          case 'minutes':
            return b.minutes - a.minutes || b.starts - a.starts;
          case 'goals':
            return b.goals - a.goals || b.assists - a.assists || b.minutes - a.minutes;
          case 'assists':
            return b.assists - a.assists || b.goals - a.goals || b.minutes - a.minutes;
          case 'ovr':
            return (b.ovr || 0) - (a.ovr || 0) || b.starts - a.starts;
          case 'starts':
          default:
            return b.starts - a.starts || b.minutes - a.minutes || b.appearances - a.appearances;
        }
      });

    const toggleExpandMatch = (mid: string) => {
      setExpandedMatchIds((prev) => {
        const next = new Set(prev);
        if (next.has(mid)) next.delete(mid);
        else next.add(mid);
        return next;
      });
    };

    const stab = STABILITY_META[activeClub.formationStability];

    return (
      <div className="space-y-5">
        {/* Top Breadcrumb & Quick 96-Club Switcher */}
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={closeClubDetail}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              返回五大联赛 96 队阵型全景
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!prevClub}
                onClick={() => prevClub && openClubDetail(prevClub.clubId)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-300 hover:text-white disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                title={prevClub ? `上一队: ${prevClub.clubNameZh}` : '已是第一队'}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{prevClub?.clubNameZh || '上一队'}</span>
              </button>
              <button
                type="button"
                disabled={!nextClub}
                onClick={() => nextClub && openClubDetail(nextClub.clubId)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-300 hover:text-white disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                title={nextClub ? `下一队: ${nextClub.clubNameZh}` : '已是最后一队'}
              >
                <span className="hidden sm:inline">{nextClub?.clubNameZh || '下一队'}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeClub.clubId}
              onChange={(e) => openClubDetail(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs font-bold text-slate-200 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              {leagues.map((lg) => (
                <optgroup key={lg.id} label={`${lg.name} (${lg.clubCount}队)`}>
                  {allProfiles
                    .filter((c) => c.leagueId === lg.id)
                    .sort((a, b) => a.rank - b.rank)
                    .map((c) => (
                      <option key={c.clubId} value={c.clubId}>
                        #{c.rank} {c.clubNameZh} ({c.primaryFormation})
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>

            <button
              type="button"
              onClick={() => onJumpToTactics(activeClub.clubId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-300 text-xs font-bold cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5" />
              去战术板演练
            </button>
          </div>
        </div>

        {/* Club Tactical Overview Header */}
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-5 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            {activeClub.logo ? (
              <img
                src={activeClub.logo}
                alt={activeClub.clubNameZh}
                className="w-14 h-14 object-contain drop-shadow"
              />
            ) : (
              <Shield className="w-12 h-12 text-slate-500" />
            )}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-extrabold text-white">{activeClub.clubNameZh}</h2>
                <span className="text-xs text-slate-400 font-medium">{activeClub.clubName}</span>
                <span className="px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/35 text-[11px] font-bold text-amber-300">
                  {activeClub.leagueName} 第 {activeClub.rank} 名 · {activeClub.points}分
                </span>
                <span className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${stab.cls}`}>
                  {stab.label}
                </span>
                <button
                  type="button"
                  onClick={() => onToggleFavoriteClub(activeClub.clubId)}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-bold cursor-pointer ${
                    favoriteClubIds.has(activeClub.clubId)
                      ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
                      : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-rose-400'
                  }`}
                >
                  <Heart
                    className={`w-3 h-3 ${
                      favoriteClubIds.has(activeClub.clubId) ? 'fill-rose-400 text-rose-400' : ''
                    }`}
                  />
                  {favoriteClubIds.has(activeClub.clubId) ? '已关注' : '关注'}
                </button>
              </div>
              <p className="text-xs text-slate-400">
                主教练：<strong className="text-slate-200">{activeClub.coachName}</strong> · 风格：
                <strong className="text-sky-300">{activeClub.tacticalStyle}</strong> · 阵容均评：
                <strong className="text-amber-300 font-fut">{activeClub.avgSquadOvr}</strong>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 w-full lg:w-auto">
            <div className="rounded-xl bg-slate-950/85 border border-slate-800 px-3.5 py-2 text-center">
              <div className="text-[10px] text-slate-400">实战主打阵型</div>
              <div className="font-fut text-xl font-bold text-amber-300">
                {activeClub.primaryFormation}
              </div>
              <div className="text-[10px] text-slate-400">
                占比 {activeClub.primaryFormationPct}%
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/85 border border-slate-800 px-3.5 py-2 text-center">
              <div className="text-[10px] text-slate-400">实录联赛场次</div>
              <div className="font-fut text-xl font-bold text-white">
                {activeClub.matchesAnalyzed}
                <span className="text-xs font-normal text-slate-400 ml-0.5">场</span>
              </div>
              <div className="text-[10px] text-slate-400">
                使用过 {activeClub.distinctFormationsCount} 套阵型
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/85 border border-slate-800 px-3.5 py-2 text-center">
              <div className="text-[10px] text-slate-400">本季上场人数</div>
              <div className="font-fut text-xl font-bold text-emerald-400">
                {activeClub.squadSummary.totalUsedPlayers}
                <span className="text-xs font-normal text-slate-400">
                  /{activeClub.squadSummary.totalRosterPlayers}
                </span>
              </div>
              <div className="text-[10px] text-slate-400">
                铁打主力 {activeClub.squadSummary.ironCoreCount} 人
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/85 border border-slate-800 px-3.5 py-2 text-center">
              <div className="text-[10px] text-slate-400">场均首发变动</div>
              <div className="font-fut text-xl font-bold text-sky-400">
                {activeClub.squadSummary.avgLineupChangesPerMatch}
                <span className="text-xs font-normal text-slate-400 ml-0.5">人</span>
              </div>
              <div className="text-[10px] text-slate-400">
                {activeClub.squadSummary.avgLineupChangesPerMatch <= 1.8
                  ? '阵容极固定'
                  : activeClub.squadSummary.avgLineupChangesPerMatch <= 2.8
                  ? '适度轮换'
                  : '轮换幅度较大'}
              </div>
            </div>
          </div>
        </div>

        {/* Section 1: Formation Breakdown + Interactive Pitch + Positional Depth */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left 5 Cols: Season Formation Stats + 11-Slot Depth Chart */}
          <div className="xl:col-span-5 space-y-4">
            {/* Formation Usage Breakdown */}
            <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-white flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-amber-400" />
                  本赛季实战阵型统计（点击切换站位图）
                </h3>
                <span className="text-[11px] text-slate-400">{activeClub.backlineGroup}</span>
              </div>

              {/* Multi-segment proportion bar */}
              {activeClub.formations.length > 0 && (
                <div className="h-2.5 w-full rounded-full bg-slate-950 overflow-hidden flex border border-slate-800">
                  {activeClub.formations.map((f, idx) => (
                    <div
                      key={f.formation}
                      style={{ width: `${Math.max(4, f.pct)}%` }}
                      className={`${FORMATION_BAR_COLORS[idx % FORMATION_BAR_COLORS.length]} h-full transition-all`}
                      title={`${f.formation}: ${f.count}场 (${f.pct}%)`}
                    />
                  ))}
                </div>
              )}

              <div className="space-y-2">
                {activeClub.formations.map((f, idx) => {
                  const isActive = activeFormationStat?.formation === f.formation;
                  return (
                    <button
                      key={f.formation}
                      type="button"
                      onClick={() => setSelectedFormationKey(f.formation)}
                      className={`w-full text-left rounded-xl p-3 border transition-all cursor-pointer ${
                        isActive
                          ? 'bg-amber-400/15 border-amber-400/60 shadow-sm'
                          : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2.5 h-2.5 rounded-full ${
                              FORMATION_BAR_COLORS[idx % FORMATION_BAR_COLORS.length]
                            }`}
                          />
                          <span className="font-fut text-lg font-bold text-white">
                            {f.formation}
                          </span>
                          {idx === 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-extrabold">
                              主阵型
                            </span>
                          )}
                          <span className="text-[11px] text-slate-400">{f.backlineGroup}</span>
                        </div>
                        <div className="text-right">
                          <span className="text-xs font-extrabold text-amber-300">
                            {f.count} 场 ({f.pct}%)
                          </span>
                        </div>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span>
                          战绩：
                          <strong className="text-emerald-400">{f.wins}胜</strong>{' '}
                          <strong className="text-amber-300">{f.draws}平</strong>{' '}
                          <strong className="text-rose-400">{f.losses}负</strong> · 胜率{' '}
                          <strong className="text-white">{f.winRatePct}%</strong>
                        </span>
                        <span>
                          场均{' '}
                          <strong className="text-emerald-400">{f.avgGoalsFor}</strong> 进 /{' '}
                          <strong className="text-rose-400">{f.avgGoalsAgainst}</strong> 失 · PPG{' '}
                          <strong className="text-sky-300">{f.ppg}</strong>
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 11-Slot Positional Depth Chart */}
            {activeFormationStat && (
              <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-sky-400" />
                    {activeFormationStat.formation} 各位置主力与轮换顺位
                  </h3>
                  <span className="text-[11px] text-slate-400">点击球员查看 FIFA 卡</span>
                </div>

                <div className="space-y-2">
                  {(['GK', 'DEF', 'MID', 'FWD'] as const).map((grp) => {
                    const grpSlots = activeFormationStat.lineupSlots.filter(
                      (sl) => sl.group === grp
                    );
                    if (grpSlots.length === 0) return null;
                    const gStyle = GROUP_SHORT_ZH[grp];
                    return (
                      <div key={grp} className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-400">
                          <span
                            className={`px-1.5 py-0.2 rounded border text-[10px] font-extrabold ${gStyle.cls}`}
                          >
                            {GROUP_LABEL_ZH[grp]}
                          </span>
                        </div>
                        <div className="space-y-1">
                          {grpSlots.map((sl) => {
                            const pp = sl.primaryPlayer;
                            return (
                              <div
                                key={`${sl.slotIndex}_${sl.role}`}
                                className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-950/75 border border-slate-800/80 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="w-11 shrink-0 text-[10px] font-fut-cond font-bold text-slate-400">
                                    {sl.role}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenPlayerCard(pp.cardId)}
                                    disabled={!pp.cardId}
                                    className="font-bold text-white hover:text-amber-300 truncate cursor-pointer disabled:cursor-default flex items-center gap-1"
                                  >
                                    {pp.jersey && (
                                      <span className="text-[10px] text-slate-500 font-fut">
                                        #{pp.jersey}
                                      </span>
                                    )}
                                    <span className="truncate">{pp.nameZh}</span>
                                    {pp.ovr && (
                                      <span className="text-[10px] font-fut text-amber-300">
                                        {pp.ovr}
                                      </span>
                                    )}
                                  </button>
                                  <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold shrink-0">
                                    {pp.startsInSlot}首
                                  </span>
                                  {renderAvailabilityBadge(pp.cardId, true)}
                                </div>

                                {sl.backups.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1 text-[10.5px] text-slate-400">
                                    <span className="text-slate-500">替:</span>
                                    {sl.backups.map((bk) => (
                                      <button
                                        key={`${bk.espnId}_${bk.nameZh}`}
                                        type="button"
                                        onClick={() => handleOpenPlayerCard(bk.cardId)}
                                        disabled={!bk.cardId}
                                        className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 hover:border-amber-400/50 text-slate-300 cursor-pointer disabled:cursor-default"
                                      >
                                        {bk.nameZh} ({bk.startsInSlot})
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Right 7 Cols: Interactive Real-Match Formation Turf Pitch */}
          <div className="xl:col-span-7 space-y-3">
            <div className="theme-preserve-dark rounded-2xl bg-[#072618] border-2 border-emerald-500/35 shadow-2xl overflow-hidden select-none flex flex-col">
              {/* Dedicated Pitch Header Bar (zero overlap with ST) */}
              <div className="px-4 py-2.5 bg-black/45 border-b border-emerald-500/25 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-emerald-300 flex flex-wrap items-center gap-2">
                  <span>
                    {activeClub.clubNameZh} · {activeFormationStat?.formation || activeClub.primaryFormation} 实战常用首发
                  </span>
                  {activeFormationStat && (
                    <span className="text-[11px] font-semibold text-amber-300">
                      ({activeFormationStat.count}场 · {activeFormationStat.wins}胜
                      {activeFormationStat.draws}平{activeFormationStat.losses}负)
                    </span>
                  )}
                </div>
                <span className="text-[10.5px] text-slate-300/90">
                  按真实赛场位置高频首发排布 · 点击球员看卡面
                </span>
              </div>

              {/* Pure Unobstructed Pitch Turf Canvas */}
              <div className="pitch-turf relative h-[540px] sm:h-[580px] overflow-hidden">
                {/* Pitch SVG Markings */}
                <svg
                  viewBox="0 0 600 760"
                  className="pointer-events-none absolute inset-0 w-full h-full opacity-30"
                  preserveAspectRatio="none"
                >
                  <rect x="20" y="20" width="560" height="720" fill="none" stroke="#ffffff" strokeWidth="2.5" />
                  <line x1="20" y1="380" x2="580" y2="380" stroke="#ffffff" strokeWidth="2" />
                  <circle cx="300" cy="380" r="68" fill="none" stroke="#ffffff" strokeWidth="2" />
                  <circle cx="300" cy="380" r="3" fill="#ffffff" />
                  <rect x="145" y="20" width="310" height="115" fill="none" stroke="#ffffff" strokeWidth="2" />
                  <rect x="215" y="20" width="170" height="44" fill="none" stroke="#ffffff" strokeWidth="2" />
                  <rect x="145" y="625" width="310" height="115" fill="none" stroke="#ffffff" strokeWidth="2" />
                  <rect x="215" y="696" width="170" height="44" fill="none" stroke="#ffffff" strokeWidth="2" />
                </svg>

                {/* 11 Positioned Real Starter Nodes (mapped into safe [11%..87%] vertical range) */}
                {(activeFormationStat?.lineupSlots || []).map((sl) => {
                  const pp = sl.primaryPlayer;
                  const card = pp.cardId ? cardById.get(pp.cardId) : null;
                  const avatarSrc = pp.avatarUrl || card?.avatarUrl || null;
                  const wi = card?.weeklyIntel;
                  const isInj = wi?.availability === 'injured';
                  const isSusp = Boolean(wi?.isSuspended);
                  const isDbt = wi?.availability === 'doubtful';
                  const safeTop = Math.min(86, Math.max(11, sl.y));

                  return (
                    <button
                      key={`${sl.slotIndex}_${sl.role}`}
                      type="button"
                      onClick={() => handleOpenPlayerCard(pp.cardId)}
                      style={{ left: `${sl.x}%`, top: `${safeTop}%` }}
                      className="group absolute -translate-x-1/2 -translate-y-1/2 z-20 flex flex-col items-center cursor-pointer focus:outline-none"
                      title={`${sl.role} · ${pp.nameZh} (${pp.name}) | 该阵型此位首发 ${pp.startsInSlot} 次${
                        sl.backups.length
                          ? ` | 顺位轮换: ${sl.backups
                              .map((b) => `${b.nameZh}(${b.startsInSlot}次)`)
                              .join('、')}`
                          : ''
                      }`}
                    >
                      <div className="relative flex flex-col items-center">
                        {/* Avatar Circle */}
                        <div
                          className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full border-2 overflow-hidden bg-slate-900/95 shadow-[0_6px_16px_rgba(0,0,0,0.65)] flex items-center justify-center transition-transform group-hover:scale-110 ${
                            isSusp
                              ? 'border-red-500'
                              : isInj
                              ? 'border-rose-400'
                              : isDbt
                              ? 'border-amber-400'
                              : 'border-emerald-300/90 group-hover:border-amber-300'
                          }`}
                        >
                          {avatarSrc ? (
                            <img
                              src={avatarSrc}
                              alt={pp.nameZh}
                              className="w-full h-full object-cover object-top"
                            />
                          ) : (
                            <span className="font-fut text-lg font-bold text-amber-300">
                              {pp.jersey || sl.role}
                            </span>
                          )}
                        </div>

                        {/* Top-Left OVR badge */}
                        {pp.ovr && (
                          <span className="absolute -top-1 -left-2 px-1.5 py-0.2 rounded-md bg-slate-950/95 border border-amber-400/70 font-fut text-[11px] font-bold text-amber-300 shadow">
                            {pp.ovr}
                          </span>
                        )}

                        {/* Top-Right Starts badge */}
                        <span className="absolute -top-1 -right-2.5 px-1.5 py-0.2 rounded-md bg-emerald-600 border border-emerald-300/70 text-[10px] font-extrabold text-white shadow">
                          {pp.startsInSlot}首
                        </span>

                        {/* Bottom-Right Injury / Suspension indicator */}
                        {(isInj || isSusp || isDbt) && (
                          <span
                            className={`absolute bottom-0 -right-1 w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-extrabold text-white border border-slate-950 ${
                              isSusp ? 'bg-red-600' : isInj ? 'bg-rose-600' : 'bg-amber-500'
                            }`}
                          >
                            {isSusp ? '停' : isInj ? '伤' : '疑'}
                          </span>
                        )}
                      </div>

                      {/* Player Name & Role Plate */}
                      <div className="mt-1 px-2 py-0.5 rounded-lg bg-slate-950/90 border border-white/15 shadow-lg text-center max-w-[106px] sm:max-w-[122px]">
                        <div className="text-[11px] font-extrabold text-white truncate leading-tight">
                          {pp.nameZh}
                        </div>
                        <div className="flex items-center justify-center gap-1 text-[9.5px] leading-tight mt-0.5">
                          <span className="text-emerald-300 font-bold">{sl.role}</span>
                          {pp.jersey && <span className="text-slate-400">#{pp.jersey}</span>}
                          {sl.backups.length > 0 && (
                            <span className="text-amber-300">+{sl.backups.length}替</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Dedicated Footer Bar for High-Frequency Subs (zero overlap with GK) */}
              {activeClub.squadSummary.topSubs.length > 0 && (
                <div className="px-4 py-2.5 bg-black/50 border-t border-emerald-500/25 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-extrabold text-amber-300 shrink-0">
                    常用高频替补:
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeClub.squadSummary.topSubs.map((sub) => (
                      <button
                        key={`${sub.cardId || sub.nameZh}`}
                        type="button"
                        onClick={() => handleOpenPlayerCard(sub.cardId)}
                        disabled={!sub.cardId}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-900/90 border border-slate-700 hover:border-amber-400 text-[10.5px] text-slate-200 cursor-pointer disabled:cursor-default"
                      >
                        <span className="text-sky-300 font-bold">{sub.position}</span>
                        <span className="font-bold text-white">{sub.nameZh}</span>
                        <span className="text-slate-400">
                          ({sub.starts}首/{sub.subIns}替)
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Section 2: Complete Playing Squad Roster & Usage Classification */}
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-400" />
                {activeClub.clubNameZh} 全队上场球员完整整理（共上场{' '}
                <span className="text-emerald-400">{activeClub.squadSummary.totalUsedPlayers}</span>{' '}
                人 / 在册 {activeClub.squadSummary.totalRosterPlayers} 人）
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                基于本赛季 {activeClub.matchesAnalyzed} 场真实联赛官方名单整理 · 含首发/替补/实打分钟/首发率/近5场出场轨迹与健康状态
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={playerSearch}
                  onChange={(e) => setPlayerSearch(e.target.value)}
                  placeholder="搜本队球员/号码/位置..."
                  className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400 w-44"
                />
              </div>

              <select
                value={playerSortBy}
                onChange={(e) =>
                  setPlayerSortBy(
                    e.target.value as
                      | 'starts'
                      | 'appearances'
                      | 'minutes'
                      | 'goals'
                      | 'assists'
                      | 'ovr'
                  )
                }
                className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-200 focus:outline-none focus:border-amber-400 cursor-pointer"
              >
                <option value="starts">按首发次数排序</option>
                <option value="appearances">按总出场次数排序</option>
                <option value="minutes">按实打分钟排序</option>
                <option value="goals">按联赛进球排序</option>
                <option value="assists">按联赛助攻排序</option>
                <option value="ovr">按 FIFA 总评排序</option>
              </select>
            </div>
          </div>

          {/* Role Tier Filter Pills + Position Group Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2 border-b border-slate-800">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                {
                  id: 'used' as const,
                  label: `全部上场 (${activeClub.squadSummary.totalUsedPlayers})`,
                },
                {
                  id: 'iron_core' as const,
                  label: `铁打主力 (${activeClub.squadSummary.ironCoreCount})`,
                },
                {
                  id: 'regular' as const,
                  label: `常规主力 (${activeClub.squadSummary.regularCount})`,
                },
                {
                  id: 'rotation' as const,
                  label: `重要轮换 (${activeClub.squadSummary.rotationCount})`,
                },
                {
                  id: 'impact_sub' as const,
                  label: `替补奇兵 (${activeClub.squadSummary.impactSubCount})`,
                },
                {
                  id: 'fringe' as const,
                  label: `边缘出场 (${activeClub.squadSummary.fringeCount})`,
                },
                {
                  id: 'unused' as const,
                  label: `未出场 (${activeClub.squadSummary.unusedCount})`,
                },
                {
                  id: 'all' as const,
                  label: `全队在册 (${activeClub.squadSummary.totalRosterPlayers})`,
                },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPlayerTierFilter(t.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                    playerTierFilter === t.id
                      ? 'bg-amber-400 border-amber-400 text-slate-950'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              {(['ALL', 'GK', 'DEF', 'MID', 'FWD'] as const).map((pg) => (
                <button
                  key={pg}
                  type="button"
                  onClick={() => setPlayerPosFilter(pg)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                    playerPosFilter === pg
                      ? 'bg-sky-500/25 border-sky-400 text-sky-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {pg === 'ALL' ? '全位置' : GROUP_LABEL_ZH[pg]}
                </button>
              ))}
            </div>
          </div>

          {/* Squad Usage Table */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] text-slate-400 bg-slate-950/60">
                  <th className="py-2.5 px-2.5 font-bold">球员</th>
                  <th className="py-2.5 px-2 font-bold">出场分层</th>
                  <th className="py-2.5 px-2 font-bold">实战位置</th>
                  <th className="py-2.5 px-2 font-bold text-center">出场 (首+替)</th>
                  <th className="py-2.5 px-2 font-bold w-32">首发率</th>
                  <th className="py-2.5 px-2 font-bold text-right">实打分钟</th>
                  <th className="py-2.5 px-2 font-bold text-center">进 / 助</th>
                  <th className="py-2.5 px-2 font-bold text-center">黄 / 红</th>
                  <th className="py-2.5 px-2 font-bold text-center">近 5 场轨迹</th>
                  <th className="py-2.5 px-2.5 font-bold text-right">当前状态</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredSquad.map((p) => {
                  const tierInfo = TIER_META[p.usageTier];
                  const gStyle = GROUP_SHORT_ZH[p.positionGroup] || GROUP_SHORT_ZH.MID;
                  const pAvatar = p.avatarUrl || (p.cardId ? cardById.get(p.cardId)?.avatarUrl : null);
                  return (
                    <tr
                      key={p.playerKey}
                      className="hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2 px-2.5">
                        <button
                          type="button"
                          onClick={() => handleOpenPlayerCard(p.cardId)}
                          disabled={!p.cardId}
                          className="flex items-center gap-2.5 text-left group cursor-pointer disabled:cursor-default"
                        >
                          <div className="w-8 h-8 rounded-full bg-slate-950 border border-slate-700 overflow-hidden shrink-0 flex items-center justify-center">
                            {pAvatar ? (
                              <img
                                src={pAvatar}
                                alt={p.nameZh}
                                className="w-full h-full object-cover object-top"
                              />
                            ) : (
                              <span className="font-fut text-xs font-bold text-slate-400">
                                {p.jersey || p.position}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-white group-hover:text-amber-300 truncate max-w-[140px]">
                                {p.nameZh}
                              </span>
                              {p.jersey && (
                                <span className="text-[10px] font-fut text-slate-500">
                                  #{p.jersey}
                                </span>
                              )}
                              {p.ovr && (
                                <span className="px-1 py-0.2 rounded bg-amber-400/15 text-amber-300 font-fut text-[10px] font-bold">
                                  {p.ovr}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate max-w-[165px]">
                              {p.name}
                            </div>
                          </div>
                        </button>
                      </td>

                      <td className="py-2 px-2 whitespace-nowrap">
                        <span
                          title={tierInfo.desc}
                          className={`inline-block px-2 py-0.5 rounded-md border text-[10.5px] font-bold ${tierInfo.badgeCls}`}
                        >
                          {tierInfo.label}
                        </span>
                      </td>

                      <td className="py-2 px-2 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <span
                            className={`px-1 py-0.2 rounded border text-[9.5px] font-bold ${gStyle.cls}`}
                          >
                            {gStyle.tag}
                          </span>
                          <span className="font-fut-cond font-bold text-slate-200">
                            {p.playedPositions.slice(0, 2).join(' / ')}
                          </span>
                        </div>
                      </td>

                      <td className="py-2 px-2 text-center whitespace-nowrap">
                        <div className="font-bold text-white">
                          {p.appearances}{' '}
                          <span className="text-[10.5px] font-normal text-slate-400">
                            ({p.starts}首+{p.subIns}替)
                          </span>
                        </div>
                        {p.unusedBench > 0 && (
                          <div className="text-[10px] text-slate-500">
                            板凳未上 {p.unusedBench}次
                          </div>
                        )}
                      </td>

                      <td className="py-2 px-2">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              style={{ width: `${Math.min(100, p.startRatePct)}%` }}
                              className={`h-full rounded-full ${
                                p.startRatePct >= 72
                                  ? 'bg-emerald-400'
                                  : p.startRatePct >= 48
                                  ? 'bg-sky-400'
                                  : p.startRatePct >= 22
                                  ? 'bg-amber-400'
                                  : 'bg-slate-500'
                              }`}
                            />
                          </div>
                          <span className="font-fut text-[11px] font-bold text-slate-300 w-9 text-right">
                            {Math.round(p.startRatePct)}%
                          </span>
                        </div>
                      </td>

                      <td className="py-2 px-2 text-right whitespace-nowrap">
                        <div className="font-fut text-sm font-bold text-white">
                          {p.minutes.toLocaleString()}&apos;
                        </div>
                        {p.appearances > 0 && (
                          <div className="text-[10px] text-slate-400">
                            场均 {p.avgMinutes}&apos;
                          </div>
                        )}
                      </td>

                      <td className="py-2 px-2 text-center whitespace-nowrap">
                        <span
                          className={
                            p.goals > 0 ? 'font-bold text-emerald-400' : 'text-slate-500'
                          }
                        >
                          {p.goals}
                        </span>
                        <span className="text-slate-600 mx-1">/</span>
                        <span
                          className={p.assists > 0 ? 'font-bold text-sky-400' : 'text-slate-500'}
                        >
                          {p.assists}
                        </span>
                      </td>

                      <td className="py-2 px-2 text-center whitespace-nowrap">
                        <span
                          className={
                            p.yellowCards > 0 ? 'font-bold text-yellow-300' : 'text-slate-500'
                          }
                        >
                          {p.yellowCards}
                        </span>
                        <span className="text-slate-600 mx-1">/</span>
                        <span
                          className={p.redCards > 0 ? 'font-bold text-rose-400' : 'text-slate-500'}
                        >
                          {p.redCards}
                        </span>
                      </td>

                      <td className="py-2 px-2">
                        <div className="flex items-center justify-center gap-1">
                          {p.recent5.length > 0 ? (
                            p.recent5.map((r) => {
                              const cell =
                                r.status === 'start'
                                  ? {
                                      ch: '首',
                                      cls: 'bg-emerald-500/25 border-emerald-400/50 text-emerald-300',
                                      tip: `首发 ${r.minutes}'`,
                                    }
                                  : r.status === 'sub'
                                  ? {
                                      ch: '替',
                                      cls: 'bg-sky-500/25 border-sky-400/50 text-sky-300',
                                      tip: `替补 ${r.minutes}'`,
                                    }
                                  : r.status === 'bench'
                                  ? {
                                      ch: '板',
                                      cls: 'bg-slate-800 border-slate-700 text-slate-400',
                                      tip: '进入大名单未登场',
                                    }
                                  : {
                                      ch: '缺',
                                      cls: 'bg-slate-950 border-slate-800 text-slate-600',
                                      tip: '未进比赛名单',
                                    };
                              const rLog = activeClub.recentMatches.find(
                                (rm) => rm.matchId === r.matchId
                              );
                              const dateStr = r.dateBj || rLog?.dateBj || '';
                              const oppStr = r.opponentZh || rLog?.opponentNameZh || '';
                              const fmtStr = r.formation || rLog?.formation || '';
                              return (
                                <span
                                  key={r.matchId}
                                  title={`${dateStr}${oppStr ? ` vs ${oppStr}` : ''}${fmtStr ? ` (${fmtStr})` : ''} · ${cell.tip}`}
                                  className={`w-5 h-5 rounded flex items-center justify-center border text-[10px] font-bold ${cell.cls}`}
                                >
                                  {cell.ch}
                                </span>
                              );
                            })
                          ) : (
                            <span className="text-[10px] text-slate-500">—</span>
                          )}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        {renderAvailabilityBadge(p.cardId) || (
                          <span className="text-[10.5px] text-emerald-400/80 font-semibold">
                            可出战
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredSquad.length === 0 && (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-slate-400 text-xs">
                      当前筛选条件下暂无匹配球员，可切换分层或清空搜索词。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 3: Full-Season Match-by-Match Formation & Actual Starting XI Log */}
        {activeClub.recentMatches.length > 0 && (() => {
          const visibleMatches = showAllClubMatches
            ? activeClub.recentMatches
            : activeClub.recentMatches.slice(0, 6);
          return (
          <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <Radio className="w-4 h-4 text-sky-400" />
                本季联赛实战阵型与逐场官方首发档案（已收录全部 {activeClub.recentMatches.length} 场）
              </h3>
              <div className="flex flex-wrap items-center gap-3">
                {activeClub.recentMatches.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllClubMatches((v) => !v)}
                    className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-xs font-bold text-sky-300 cursor-pointer"
                  >
                    {showAllClubMatches
                      ? '仅看最近 6 场'
                      : `展开本季全部 ${activeClub.recentMatches.length} 场`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (expandedMatchIds.size >= visibleMatches.length) {
                      setExpandedMatchIds(new Set());
                    } else {
                      setExpandedMatchIds(new Set(visibleMatches.map((m) => m.matchId)));
                    }
                  }}
                  className="text-xs font-bold text-amber-300 hover:underline cursor-pointer"
                >
                  {expandedMatchIds.size >= visibleMatches.length
                    ? '收起全部明细'
                    : '展开全部首发名单'}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {visibleMatches.map((rec, idx) => {
                const isExp = idx === 0 || expandedMatchIds.has(rec.matchId);
                const hubMatch = matchById.get(rec.matchId);
                const resCls =
                  rec.result === 'W'
                    ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-300'
                    : rec.result === 'D'
                    ? 'bg-amber-500/20 border-amber-400/45 text-amber-300'
                    : 'bg-rose-500/20 border-rose-400/45 text-rose-300';
                const resText = rec.result === 'W' ? '胜' : rec.result === 'D' ? '平' : '负';

                return (
                  <div
                    key={rec.matchId}
                    className="rounded-xl bg-slate-950/80 border border-slate-800 overflow-hidden"
                  >
                    <div
                      onClick={() => toggleExpandMatch(rec.matchId)}
                      className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer hover:bg-slate-800/40"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className={`px-2 py-0.5 rounded-md border text-[11px] font-extrabold ${resCls}`}>
                          {resText} {rec.scoreText}
                        </span>
                        <span className="text-xs text-slate-400 font-medium">
                          {rec.dateBj} · {rec.roundLabel}
                        </span>
                        <span className="px-1.5 py-0.2 rounded bg-slate-800 text-[10px] font-bold text-slate-300">
                          {rec.isHome ? '主场' : '客场'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {(rec.opponentLogo || clubLogoById.get(rec.opponentClubId)) && (
                            <img
                              src={rec.opponentLogo || clubLogoById.get(rec.opponentClubId)}
                              alt=""
                              className="w-4 h-4 object-contain"
                            />
                          )}
                          <span className="text-xs font-bold text-white">
                            vs {rec.opponentNameZh}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-lg bg-amber-400/15 border border-amber-400/40 font-fut text-sm font-bold text-amber-300">
                          {rec.formation}
                        </span>
                        {hubMatch && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectMatch(hubMatch);
                            }}
                            className="px-2 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-[11px] font-bold text-sky-300 cursor-pointer"
                          >
                            单场复盘 →
                          </button>
                        )}
                        {isExp ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                    </div>

                    {isExp && (
                      <div className="px-3.5 pb-3 pt-2 border-t border-slate-800/80 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-extrabold text-emerald-400 shrink-0 mr-1">
                            实打首发 11 人:
                          </span>
                          {rec.starters.map((st, sIdx) => (
                            <button
                              key={`${rec.matchId}_st_${sIdx}_${st.nameZh}`}
                              type="button"
                              onClick={() => handleOpenPlayerCard(st.cardId)}
                              disabled={!st.cardId}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-amber-400/50 text-[11px] text-slate-200 cursor-pointer disabled:cursor-default"
                            >
                              <span className="text-[10px] font-fut-cond text-slate-400">
                                {st.role}
                              </span>
                              <span className="font-bold text-white">{st.nameZh}</span>
                              {st.goals > 0 && (
                                <span className="text-emerald-400 font-bold">
                                  ⚽{st.goals > 1 ? `×${st.goals}` : ''}
                                </span>
                              )}
                              {st.subOutMin && (
                                <span className="text-[10px] text-rose-400">↓{st.subOutMin}&apos;</span>
                              )}
                            </button>
                          ))}
                        </div>

                        {rec.subsIn.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-extrabold text-sky-400 shrink-0 mr-1">
                              替补登场 ({rec.subsIn.length}人):
                            </span>
                            {rec.subsIn.map((sb, sbIdx) => (
                              <button
                                key={`${rec.matchId}_sb_${sbIdx}_${sb.nameZh}`}
                                type="button"
                                onClick={() => handleOpenPlayerCard(sb.cardId)}
                                disabled={!sb.cardId}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-900/70 border border-slate-800 hover:border-sky-400/50 text-[11px] text-slate-300 cursor-pointer disabled:cursor-default"
                              >
                                {sb.subInMin && (
                                  <span className="text-[10px] text-emerald-400 font-bold">
                                    ↑{sb.subInMin}&apos;
                                  </span>
                                )}
                                <span className="font-semibold text-white">{sb.nameZh}</span>
                                {sb.goals > 0 && (
                                  <span className="text-emerald-400 font-bold">
                                    ⚽{sb.goals > 1 ? `×${sb.goals}` : ''}
                                  </span>
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          );
        })()}
      </div>
    );
  }

  /* ============================================================================
   * DIRECTORY VIEW: All-96-Teams Common Formations & Playing Players Panorama
   * ========================================================================== */
  const totalBackline = Math.max(1, scopeStats.fourBack + scopeStats.threeBack + scopeStats.fiveBack);
  const fourPct = Math.round((scopeStats.fourBack / totalBackline) * 100);
  const threePct = Math.round((scopeStats.threeBack / totalBackline) * 100);
  const fivePct = Math.max(0, 100 - fourPct - threePct);

  return (
    <div className="space-y-5">
      {/* Top Panorama Hero & League-Wide Formation Stats */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg sm:text-xl font-extrabold text-white flex items-center gap-2">
                <Layers className="w-5 h-5 text-amber-400" />
                五大联赛 96 队常用阵型与上场球员整理中心
              </h2>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-[11px] font-bold text-emerald-300">
                {dataset
                  ? `已实录 ${dataset.totalMatchesAnalyzed} 场真实官方首发 · ${dataset.season} 赛季`
                  : '基于最新注册阵容与主帅体系'}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              系统梳理英超、西甲、意甲、德甲、法甲全部 96 支球队本季真实主打阵型、变阵频率、胜平负战绩，以及每队常规首发 11 人、替补轮换与全员上场分钟分层。
            </p>
          </div>

          {/* 4 Quick KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
            <div className="rounded-xl bg-slate-950/85 border border-slate-800 px-3 py-2 text-center">
              <div className="text-[10px] text-slate-400">当前范围球队</div>
              <div className="font-fut text-xl font-bold text-white">{scopeStats.clubCount}</div>
              <div className="text-[10px] text-slate-500">实录约 {scopeStats.matchesApprox} 场</div>
            </div>
            <div className="rounded-xl bg-slate-950/85 border border-slate-800 px-3 py-2 text-center">
              <div className="text-[10px] text-slate-400">最流行主阵型</div>
              <div className="font-fut text-xl font-bold text-amber-300">
                {scopeStats.topFormation}
              </div>
              <div className="text-[10px] text-slate-500">
                {scopeStats.topFormationClubs} 支球队主打
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/85 border border-slate-800 px-3 py-2 text-center">
              <div className="text-[10px] text-slate-400">阵型极稳球队</div>
              <div className="font-fut text-xl font-bold text-emerald-400">
                {scopeStats.lockedCount}
              </div>
              <div className="text-[10px] text-slate-500">主阵型占比 ≥ 70%</div>
            </div>
            <div className="rounded-xl bg-slate-950/85 border border-slate-800 px-3 py-2 text-center">
              <div className="text-[10px] text-slate-400">队均上场人数</div>
              <div className="font-fut text-xl font-bold text-sky-400">
                {scopeStats.avgUsedPlayers}
              </div>
              <div className="text-[10px] text-slate-500">人 / 队（本季实打）</div>
            </div>
          </div>
        </div>

        {/* Backline Architecture Proportion Bar */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-bold text-slate-300">后防体系流派分布（按各队主打阵型）：</span>
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1.5 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-sky-400" />
                四后卫体系 <strong className="text-white">{scopeStats.fourBack}队</strong> ({fourPct}%)
              </span>
              <span className="flex items-center gap-1.5 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" />
                三中卫体系 <strong className="text-white">{scopeStats.threeBack}队</strong> ({threePct}%)
              </span>
              <span className="flex items-center gap-1.5 text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-400" />
                五后卫体系 <strong className="text-white">{scopeStats.fiveBack}队</strong> ({fivePct}%)
              </span>
            </div>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-950 border border-slate-800 overflow-hidden flex">
            {fourPct > 0 && <div style={{ width: `${fourPct}%` }} className="bg-sky-400 h-full" />}
            {threePct > 0 && (
              <div style={{ width: `${threePct}%` }} className="bg-emerald-400 h-full" />
            )}
            {fivePct > 0 && <div style={{ width: `${fivePct}%` }} className="bg-amber-400 h-full" />}
          </div>
        </div>

        {/* Clickable Formation Popularity Chips */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => onUpdatePrefs({ formationFilter: 'all' })}
            className={`px-2.5 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
              prefs.formationFilter === 'all'
                ? 'bg-amber-400 border-amber-400 text-slate-950 shadow-sm'
                : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
            }`}
          >
            全部阵型 ({scopeStats.clubCount}队)
          </button>

          {scopeStats.ranking
            .filter((r) => r.primaryClubCount > 0 || r.matchDeployments >= 5)
            .slice(0, 12)
            .map((r) => {
              const isAct = prefs.formationFilter === r.formation;
              return (
                <button
                  key={r.formation}
                  type="button"
                  onClick={() =>
                    onUpdatePrefs({
                      formationFilter: isAct ? 'all' : r.formation,
                    })
                  }
                  title={`${r.formation} (${r.backlineGroup}) · ${r.primaryClubCount}队主打 · 实录 ${r.matchDeployments} 场次使用 · 场均进球 ${r.avgGoalsFor} · 胜率 ${r.winRatePct}%`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    isAct
                      ? 'bg-amber-400 border-amber-400 text-slate-950 shadow-sm'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-amber-400/50'
                  }`}
                >
                  <span className="font-fut-cond text-[13px]">{r.formation}</span>
                  <span
                    className={`text-[10.5px] ${
                      isAct ? 'text-slate-900 font-extrabold' : 'text-amber-300'
                    }`}
                  >
                    {r.primaryClubCount}队
                  </span>
                </button>
              );
            })}

          {prefs.formationFilter !== 'all' && (
            <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeSecondaryMatch}
                onChange={(e) => setIncludeSecondaryMatch(e.target.checked)}
                className="accent-amber-400 rounded cursor-pointer"
              />
              包含变阵使用过 {prefs.formationFilter} 的球队
            </label>
          )}
        </div>
      </div>

      {/* Filter, Omnibox Search & View Mode Control Bar */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* League Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onUpdatePrefs({ leagueFilter: 'all' })}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                prefs.leagueFilter === 'all'
                  ? 'bg-amber-400 border-amber-400 text-slate-950'
                  : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              五大联赛 ({allProfiles.length})
            </button>
            {leagues.map((lg) => (
              <button
                key={lg.id}
                type="button"
                onClick={() => onUpdatePrefs({ leagueFilter: lg.id as LeagueId })}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  prefs.leagueFilter === lg.id
                    ? 'bg-amber-400 border-amber-400 text-slate-950'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {lg.name} ({lg.clubCount})
              </button>
            ))}

            <button
              type="button"
              onClick={() => onUpdatePrefs({ onlyFavorites: !prefs.onlyFavorites })}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                prefs.onlyFavorites
                  ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              <Heart
                className={`w-3.5 h-3.5 ${prefs.onlyFavorites ? 'fill-rose-400 text-rose-400' : ''}`}
              />
              关注主队
            </button>
          </div>

          {/* 3 View Modes */}
          <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 p-1 rounded-xl">
            {(
              [
                { id: 'cards', label: '全景卡片', icon: LayoutGrid },
                { id: 'table', label: '96队速查表', icon: Table2 },
                { id: 'grouped', label: '按阵型分组', icon: List },
              ] as const
            ).map((vm) => {
              const Icon = vm.icon;
              const isAct = prefs.viewMode === vm.id;
              return (
                <button
                  key={vm.id}
                  type="button"
                  onClick={() => onUpdatePrefs({ viewMode: vm.id as TeamFormationsViewMode })}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    isAct
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {vm.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Search + Backline Filter + Sort */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[230px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索球队、主教练、阵型（如 3-5-2）或任意上场球员（如 萨卡、姆巴佩）..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
            <select
              value={prefs.backlineFilter}
              onChange={(e) =>
                onUpdatePrefs({ backlineFilter: e.target.value as TeamFormationsBacklineFilter })
              }
              className="px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-200 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              <option value="all">全部后防体系</option>
              <option value="4后卫体系">仅四后卫体系</option>
              <option value="3中卫体系">仅三中卫体系</option>
              <option value="5后卫体系">仅五后卫体系</option>
            </select>

            <select
              value={prefs.sortBy}
              onChange={(e) => onUpdatePrefs({ sortBy: e.target.value as TeamFormationsSortBy })}
              className="px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-bold text-slate-200 focus:outline-none focus:border-amber-400 cursor-pointer"
            >
              <option value="rank">按联赛排名排序</option>
              <option value="stability">按主阵型稳固度排序</option>
              <option value="winRate">按主阵型胜率排序</option>
              <option value="ovr">按球队阵容均评排序</option>
              <option value="rotation">按已上场人数（轮换度）排序</option>
            </select>
          </div>

          <span className="text-xs text-slate-400 ml-auto">
            匹配 <strong className="text-amber-300 font-fut text-sm">{filteredProfiles.length}</strong>{' '}
            支球队
          </span>
        </div>
      </div>

      {/* Empty State */}
      {filteredProfiles.length === 0 ? (
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-12 text-center space-y-2">
          <p className="text-sm font-bold text-slate-300">未找到符合当前筛选条件的球队</p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              onUpdatePrefs({
                leagueFilter: 'all',
                formationFilter: 'all',
                backlineFilter: 'all',
                onlyFavorites: false,
              });
            }}
            className="px-4 py-1.5 rounded-xl bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
          >
            重置全部筛选条件
          </button>
        </div>
      ) : prefs.viewMode === 'cards' ? (
        /* ==================== VIEW MODE 1: RICH 96-TEAM CARDS ==================== */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredProfiles.map((club) => {
            const primStat = club.formations[0];
            const stab = STABILITY_META[club.formationStability];
            const searchHits = matchedPlayersByClub.get(club.clubId) || [];
            const xiByGroup = {
              GK: club.squadSummary.mostUsedStartingXI.filter((x) => x.group === 'GK'),
              DEF: club.squadSummary.mostUsedStartingXI.filter((x) => x.group === 'DEF'),
              MID: club.squadSummary.mostUsedStartingXI.filter((x) => x.group === 'MID'),
              FWD: club.squadSummary.mostUsedStartingXI.filter((x) => x.group === 'FWD'),
            };

            return (
              <div
                key={club.clubId}
                className="rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-amber-400/45 transition-all p-4 flex flex-col justify-between gap-3.5"
              >
                {/* Card Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => openClubDetail(club.clubId)}
                      className="shrink-0 cursor-pointer"
                    >
                      {club.logo ? (
                        <img
                          src={club.logo}
                          alt={club.clubNameZh}
                          className="w-11 h-11 object-contain"
                        />
                      ) : (
                        <Shield className="w-10 h-10 text-slate-500" />
                      )}
                    </button>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openClubDetail(club.clubId)}
                          className="text-base font-extrabold text-white hover:text-amber-300 truncate cursor-pointer"
                        >
                          {club.clubNameZh}
                        </button>
                        <span className="px-1.5 py-0.2 rounded bg-slate-950 border border-slate-800 text-[10px] font-bold text-slate-300">
                          {club.leagueName} #{club.rank}
                        </span>
                        <span
                          className={`px-1.5 py-0.2 rounded border text-[10px] font-bold ${stab.cls}`}
                        >
                          {stab.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        主帅: <strong className="text-slate-200">{club.coachName}</strong> ·{' '}
                        {club.tacticalStyle}
                      </div>
                    </div>
                  </div>

                  {/* Primary Formation Callout */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openClubDetail(club.clubId, club.primaryFormation)}
                      className="px-3 py-1 rounded-xl bg-amber-400/15 border border-amber-400/45 text-center hover:bg-amber-400/25 cursor-pointer"
                      title="点击查看该阵型实战站位与轮换顺位"
                    >
                      <div className="font-fut text-lg font-bold text-amber-300 leading-none">
                        {club.primaryFormation}
                      </div>
                      <div className="text-[9.5px] font-bold text-slate-300 mt-0.5">
                        主阵 {club.primaryFormationPct}%
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleFavoriteClub(club.clubId)}
                      className="p-1.5 rounded-lg bg-slate-950 border border-slate-800 hover:border-rose-400/50 cursor-pointer"
                      title={favoriteClubIds.has(club.clubId) ? '取消关注主队' : '关注主队'}
                    >
                      <Heart
                        className={`w-3.5 h-3.5 ${
                          favoriteClubIds.has(club.clubId)
                            ? 'fill-rose-400 text-rose-400'
                            : 'text-slate-500'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Search-matched Player Highlight Banner */}
                {searchHits.length > 0 && (
                  <div className="rounded-xl bg-amber-400/10 border border-amber-400/35 px-3 py-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-extrabold text-amber-300">命中球员:</span>
                    {searchHits.map((hp) => (
                      <button
                        key={hp.playerKey}
                        type="button"
                        onClick={() => handleOpenPlayerCard(hp.cardId)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-950 border border-amber-400/40 text-white font-bold cursor-pointer hover:border-amber-300"
                      >
                        <span>{hp.nameZh}</span>
                        <span className="text-emerald-400">
                          {hp.starts}首/{hp.subIns}替
                        </span>
                        <span className="text-slate-400">{hp.minutes}&apos;</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Formation Split Bar + Secondary Formations + W/D/L */}
                <div className="rounded-xl bg-slate-950/75 border border-slate-800/90 p-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {club.formations.slice(0, 4).map((f, idx) => (
                        <button
                          key={f.formation}
                          type="button"
                          onClick={() => openClubDetail(club.clubId, f.formation)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold cursor-pointer transition-colors ${
                            idx === 0
                              ? 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                              : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              FORMATION_BAR_COLORS[idx % FORMATION_BAR_COLORS.length]
                            }`}
                          />
                          <span className="font-fut-cond">{f.formation}</span>
                          <span className="opacity-80 text-[10px]">
                            {f.count}场({f.pct}%)
                          </span>
                        </button>
                      ))}
                    </div>

                    {primStat && (
                      <span className="text-[10.5px] text-slate-400">
                        主阵战绩:{' '}
                        <strong className="text-emerald-400">{primStat.wins}胜</strong>
                        <strong className="text-amber-300 mx-0.5">{primStat.draws}平</strong>
                        <strong className="text-rose-400">{primStat.losses}负</strong> (胜率
                        <strong className="text-white ml-0.5">{primStat.winRatePct}%</strong>)
                      </span>
                    )}
                  </div>

                  {club.formations.length > 0 && (
                    <div className="h-1.5 w-full rounded-full bg-slate-900 overflow-hidden flex">
                      {club.formations.map((f, idx) => (
                        <div
                          key={f.formation}
                          style={{ width: `${Math.max(4, f.pct)}%` }}
                          className={`${FORMATION_BAR_COLORS[idx % FORMATION_BAR_COLORS.length]} h-full`}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Usual Starting XI Organized by Positional Lines */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-300">本季常规首发 11 人整理</span>
                    <span className="text-slate-500">
                      已上场 <strong className="text-emerald-400">{club.squadSummary.totalUsedPlayers}</strong> 人 ·
                      铁打主力 <strong className="text-white">{club.squadSummary.ironCoreCount}</strong> 人
                    </span>
                  </div>

                  <div className="space-y-1">
                    {(['GK', 'DEF', 'MID', 'FWD'] as const).map((grp) => {
                      const items = xiByGroup[grp];
                      if (items.length === 0) return null;
                      const gStyle = GROUP_SHORT_ZH[grp];
                      return (
                        <div key={grp} className="flex items-start gap-1.5">
                          <span
                            className={`mt-0.5 w-5 h-5 rounded border text-[10px] font-extrabold flex items-center justify-center shrink-0 ${gStyle.cls}`}
                          >
                            {gStyle.tag}
                          </span>
                          <div className="flex flex-wrap items-center gap-1">
                            {items.map((pl, idx) => (
                              <button
                                key={`${pl.cardId || pl.nameZh}_${idx}`}
                                type="button"
                                onClick={() => handleOpenPlayerCard(pl.cardId)}
                                disabled={!pl.cardId}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-950/90 border border-slate-800 hover:border-amber-400/50 text-[11px] text-slate-200 cursor-pointer disabled:cursor-default transition-colors"
                                title={`${pl.role} · ${pl.nameZh} · 联赛首发 ${pl.starts} 次${pl.ovr ? ` · OVR ${pl.ovr}` : ''}`}
                              >
                                <span className="font-bold text-white">{pl.nameZh}</span>
                                <span className="text-[10px] text-emerald-400 font-semibold">
                                  {pl.starts}首
                                </span>
                                {renderAvailabilityBadge(pl.cardId, true)}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Top Rotation Subs & Footer Actions */}
                <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1 text-[10.5px] text-slate-400 min-w-0">
                    <span className="font-bold text-sky-300 shrink-0">高频轮换:</span>
                    {club.squadSummary.topSubs.slice(0, 3).map((sb) => (
                      <button
                        key={sb.cardId || sb.nameZh}
                        type="button"
                        onClick={() => handleOpenPlayerCard(sb.cardId)}
                        disabled={!sb.cardId}
                        className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 hover:border-sky-400/40 text-slate-300 cursor-pointer disabled:cursor-default"
                      >
                        {sb.nameZh}({sb.appearances}场)
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onJumpToTactics(club.clubId)}
                      className="px-2 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-bold text-slate-300 cursor-pointer"
                      title="打开 96 队战术板演练阵型"
                    >
                      战术板
                    </button>
                    <button
                      type="button"
                      onClick={() => openClubDetail(club.clubId)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold cursor-pointer transition-colors"
                    >
                      阵型与全员整理
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : prefs.viewMode === 'table' ? (
        /* ==================== VIEW MODE 2: COMPACT 96-TEAM COMPARISON TABLE ==================== */
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-950/90 border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="py-3 px-3 font-bold whitespace-nowrap">联赛 / 排名</th>
                  <th className="py-3 px-3 font-bold whitespace-nowrap">球队 & 主帅</th>
                  <th className="py-3 px-3 font-bold whitespace-nowrap">主打阵型 (占比/战绩)</th>
                  <th className="py-3 px-3 font-bold whitespace-nowrap">常用变阵</th>
                  <th className="py-3 px-2.5 font-bold text-center whitespace-nowrap">上场人数 / 主力</th>
                  <th className="py-3 px-3 font-bold min-w-[300px]">本季常规首发框架 (门 · 卫 · 中 · 锋)</th>
                  <th className="py-3 px-3 font-bold text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/75">
                {filteredProfiles.map((club) => {
                  const prim = club.formations[0];
                  const stab = STABILITY_META[club.formationStability];
                  return (
                    <tr
                      key={club.clubId}
                      onClick={() => openClubDetail(club.clubId)}
                      className="hover:bg-slate-800/45 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10.5px] font-bold text-slate-300">
                          {club.leagueName} #{club.rank}
                        </span>
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          {club.logo && (
                            <img src={club.logo} alt="" className="w-6 h-6 object-contain shrink-0" />
                          )}
                          <div>
                            <div className="font-extrabold text-white">{club.clubNameZh}</div>
                            <div className="text-[10.5px] text-slate-400">{club.coachName}</div>
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-fut text-base font-bold text-amber-300">
                            {club.primaryFormation}
                          </span>
                          <span className={`px-1.5 py-0.2 rounded border text-[9.5px] font-bold ${stab.cls}`}>
                            {club.primaryFormationPct}%
                          </span>
                        </div>
                        {prim && (
                          <div className="text-[10px] text-slate-400">
                            {prim.count}场 · {prim.wins}胜{prim.draws}平{prim.losses}负 (
                            {prim.winRatePct}%)
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1 max-w-[160px]">
                          {club.formations.slice(1, 4).map((sf) => (
                            <span
                              key={sf.formation}
                              className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10.5px] font-fut-cond text-slate-300"
                            >
                              {sf.formation} ({sf.count})
                            </span>
                          ))}
                          {club.formations.length <= 1 && (
                            <span className="text-[10.5px] text-slate-500">单一阵型</span>
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                        <div className="font-bold text-white">
                          <span className="text-emerald-400">
                            {club.squadSummary.totalUsedPlayers}
                          </span>{' '}
                          / {club.squadSummary.totalRosterPlayers}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          铁打 {club.squadSummary.ironCoreCount} · 均换{' '}
                          {club.squadSummary.avgLineupChangesPerMatch}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 min-w-[300px]">
                        <div className="text-[11px] text-slate-300 leading-relaxed min-w-[280px] max-w-[440px]">
                          {club.squadSummary.mostUsedStartingXI
                            .map((p) => p.nameZh)
                            .join(' · ')}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openClubDetail(club.clubId);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold cursor-pointer"
                        >
                          详情 →
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* ==================== VIEW MODE 3: GROUPED BY FORMATION CAMPS ==================== */
        <div className="space-y-4">
          {groupedByFormation.map((group) => (
            <div
              key={group.formation}
              className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="px-3 py-1 rounded-xl bg-amber-400 text-slate-950 font-fut text-lg font-bold">
                    {group.formation}
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-bold text-sky-300">
                    {group.backlineGroup}
                  </span>
                  <span className="text-sm font-extrabold text-white">
                    {group.clubs.length} 支球队主打
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                  <span>
                    全范围实录使用 <strong className="text-white">{group.matchDeployments}</strong> 场次
                  </span>
                  <span>
                    综合胜率 <strong className="text-emerald-400">{group.winRatePct}%</strong>
                  </span>
                  <span>
                    场均进球 <strong className="text-amber-300">{group.avgGoalsFor}</strong>
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {group.clubs.map((club) => {
                  const prim = club.formations[0];
                  return (
                    <button
                      key={club.clubId}
                      type="button"
                      onClick={() => openClubDetail(club.clubId, group.formation)}
                      className="text-left rounded-xl bg-slate-950/80 hover:bg-slate-800/60 border border-slate-800 hover:border-amber-400/50 p-3 space-y-2 transition-all cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {club.logo && (
                            <img src={club.logo} alt="" className="w-7 h-7 object-contain shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-white truncate">
                              {club.clubNameZh}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {club.leagueName} #{club.rank} · {club.coachName}
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-xs font-extrabold text-amber-300">
                            {club.primaryFormationPct}%
                          </div>
                          {prim && (
                            <div className="text-[10px] text-slate-400">
                              {prim.wins}胜{prim.draws}平{prim.losses}负
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="text-[10.5px] text-slate-300 line-clamp-2 leading-relaxed">
                        <span className="text-emerald-400 font-bold mr-1">主力:</span>
                        {club.squadSummary.mostUsedStartingXI
                          .map((p) => p.nameZh)
                          .join('、')}
                      </div>

                      <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1 border-t border-slate-800/70">
                        <span>
                          已上场 {club.squadSummary.totalUsedPlayers} 人 · 铁打主力{' '}
                          {club.squadSummary.ironCoreCount} 人
                        </span>
                        <span className="text-amber-300 font-bold flex items-center gap-0.5">
                          <Sparkles className="w-3 h-3" />
                          查看详情
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
