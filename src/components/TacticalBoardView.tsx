import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Compass,
  ExternalLink,
  Heart,
  HeartPulse,
  Layers,
  MessageSquareWarning,
  Radio,
  Search,
  Shield,
  Sparkles,
  Users,
} from 'lucide-react';
import { ClubSummary, FutCard, LeagueId, LeagueSummary, MatchItem } from '../types/football';
import { TacticalBoardPrefs } from '../utils/userPreferences';
import { FutCardView } from './FutCardView';

interface TacticalBoardViewProps {
  cards: FutCard[];
  clubs: ClubSummary[];
  leagues: LeagueSummary[];
  boardPrefs: TacticalBoardPrefs;
  onUpdateBoardPrefs: (patch: Partial<TacticalBoardPrefs>) => void;
  onSelectCard: (card: FutCard) => void;
  onCompareToggle: (card: FutCard, e: React.MouseEvent) => void;
  comparedIds: Set<string>;
  favoriteClubIds?: Set<string>;
  onToggleFavoriteClub?: (clubId: string) => void;
  matches?: MatchItem[];
  onSelectMatch?: (match: MatchItem) => void;
  onJumpToFormation?: (clubId: string) => void;
}

interface PitchSlot {
  role: string;
  preferPos: string[];
  preferGroup: 'GK' | 'DEF' | 'MID' | 'FWD';
  x: number; // 0..100 left%
  y: number; // 0..100 top% (top = attacking goal, bottom = own GK)
}

const FORMATIONS: Record<string, PitchSlot[]> = {
  '4-3-3': [
    { role: 'LW', preferPos: ['LW', 'LM', 'ST'], preferGroup: 'FWD', x: 18, y: 16 },
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 12 },
    { role: 'RW', preferPos: ['RW', 'RM', 'ST'], preferGroup: 'FWD', x: 82, y: 16 },
    { role: 'LCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 27, y: 42 },
    { role: 'CDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 50, y: 48 },
    { role: 'RCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 73, y: 42 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 13, y: 69 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 72 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 72 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 87, y: 69 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-2-3-1': [
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 11 },
    { role: 'LAM', preferPos: ['LW', 'LM', 'CAM'], preferGroup: 'FWD', x: 18, y: 28 },
    { role: 'CAM', preferPos: ['CAM', 'CM', 'CF'], preferGroup: 'MID', x: 50, y: 27 },
    { role: 'RAM', preferPos: ['RW', 'RM', 'CAM'], preferGroup: 'FWD', x: 82, y: 28 },
    { role: 'LCDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 36, y: 49 },
    { role: 'RCDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 64, y: 49 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 13, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 87, y: 70 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '3-4-2-1': [
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 11 },
    { role: 'LF', preferPos: ['CAM', 'LW', 'CF'], preferGroup: 'FWD', x: 31, y: 26 },
    { role: 'RF', preferPos: ['CAM', 'RW', 'CF'], preferGroup: 'FWD', x: 69, y: 26 },
    { role: 'LWB', preferPos: ['LM', 'LWB', 'LB', 'LW'], preferGroup: 'MID', x: 12, y: 45 },
    { role: 'LCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 38, y: 48 },
    { role: 'RCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 62, y: 48 },
    { role: 'RWB', preferPos: ['RM', 'RWB', 'RB', 'RW'], preferGroup: 'MID', x: 88, y: 45 },
    { role: 'LCB', preferPos: ['CB', 'LB'], preferGroup: 'DEF', x: 24, y: 72 },
    { role: 'CCB', preferPos: ['CB'], preferGroup: 'DEF', x: 50, y: 74 },
    { role: 'RCB', preferPos: ['CB', 'RB'], preferGroup: 'DEF', x: 76, y: 72 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '3-5-2': [
    { role: 'LST', preferPos: ['ST', 'CF', 'LW'], preferGroup: 'FWD', x: 36, y: 13 },
    { role: 'RST', preferPos: ['ST', 'CF', 'RW'], preferGroup: 'FWD', x: 64, y: 13 },
    { role: 'LWB', preferPos: ['LM', 'LWB', 'LB'], preferGroup: 'MID', x: 12, y: 41 },
    { role: 'LCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 34, y: 42 },
    { role: 'CDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 50, y: 50 },
    { role: 'RCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 66, y: 42 },
    { role: 'RWB', preferPos: ['RM', 'RWB', 'RB'], preferGroup: 'MID', x: 88, y: 41 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 24, y: 72 },
    { role: 'CCB', preferPos: ['CB'], preferGroup: 'DEF', x: 50, y: 74 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 76, y: 72 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-4-2': [
    { role: 'LST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 37, y: 13 },
    { role: 'RST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 63, y: 13 },
    { role: 'LM', preferPos: ['LM', 'LW'], preferGroup: 'MID', x: 14, y: 42 },
    { role: 'LCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 38, y: 45 },
    { role: 'RCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 62, y: 45 },
    { role: 'RM', preferPos: ['RM', 'RW'], preferGroup: 'MID', x: 86, y: 42 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 13, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 87, y: 70 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '5-3-2': [
    { role: 'LST', preferPos: ['ST', 'CF', 'LW'], preferGroup: 'FWD', x: 37, y: 14 },
    { role: 'RST', preferPos: ['ST', 'CF', 'RW'], preferGroup: 'FWD', x: 63, y: 14 },
    { role: 'LCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 28, y: 43 },
    { role: 'CCM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 50, y: 47 },
    { role: 'RCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 72, y: 43 },
    { role: 'LWB', preferPos: ['LWB', 'LB', 'LM'], preferGroup: 'DEF', x: 11, y: 66 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 31, y: 72 },
    { role: 'CCB', preferPos: ['CB'], preferGroup: 'DEF', x: 50, y: 74 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 69, y: 72 },
    { role: 'RWB', preferPos: ['RWB', 'RB', 'RM'], preferGroup: 'DEF', x: 89, y: 66 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-1-4-1': [
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 12 },
    { role: 'LM', preferPos: ['LW', 'LM'], preferGroup: 'FWD', x: 14, y: 34 },
    { role: 'LCM', preferPos: ['CAM', 'CM'], preferGroup: 'MID', x: 38, y: 36 },
    { role: 'RCM', preferPos: ['CAM', 'CM'], preferGroup: 'MID', x: 62, y: 36 },
    { role: 'RM', preferPos: ['RW', 'RM'], preferGroup: 'FWD', x: 86, y: 34 },
    { role: 'CDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 50, y: 52 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 13, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 87, y: 70 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '3-4-3': [
    { role: 'LW', preferPos: ['LW', 'LM'], preferGroup: 'FWD', x: 20, y: 15 },
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 12 },
    { role: 'RW', preferPos: ['RW', 'RM'], preferGroup: 'FWD', x: 80, y: 15 },
    { role: 'LM', preferPos: ['LM', 'LWB', 'LB'], preferGroup: 'MID', x: 13, y: 45 },
    { role: 'LCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 38, y: 47 },
    { role: 'RCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 62, y: 47 },
    { role: 'RM', preferPos: ['RM', 'RWB', 'RB'], preferGroup: 'MID', x: 87, y: 45 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 24, y: 72 },
    { role: 'CCB', preferPos: ['CB'], preferGroup: 'DEF', x: 50, y: 74 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 76, y: 72 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-2-2-2': [
    { role: 'LST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 36, y: 13 },
    { role: 'RST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 64, y: 13 },
    { role: 'LAM', preferPos: ['CAM', 'LW', 'LM'], preferGroup: 'MID', x: 22, y: 33 },
    { role: 'RAM', preferPos: ['CAM', 'RW', 'RM'], preferGroup: 'MID', x: 78, y: 33 },
    { role: 'LCDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 38, y: 50 },
    { role: 'RCDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 62, y: 50 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 13, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 87, y: 70 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-3-1-2': [
    { role: 'LST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 37, y: 12 },
    { role: 'RST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 63, y: 12 },
    { role: 'CAM', preferPos: ['CAM', 'CF'], preferGroup: 'MID', x: 50, y: 28 },
    { role: 'LCM', preferPos: ['CM', 'LM'], preferGroup: 'MID', x: 26, y: 46 },
    { role: 'CDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 50, y: 51 },
    { role: 'RCM', preferPos: ['CM', 'RM'], preferGroup: 'MID', x: 74, y: 46 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 13, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 87, y: 70 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
};

export const TacticalBoardView: React.FC<TacticalBoardViewProps> = ({
  cards,
  clubs,
  leagues,
  boardPrefs,
  onUpdateBoardPrefs,
  onSelectCard,
  onCompareToggle,
  comparedIds,
  favoriteClubIds,
  onToggleFavoriteClub,
  matches,
  onSelectMatch,
  onJumpToFormation,
}) => {
  const defaultClub = useMemo(() => {
    if (boardPrefs.selectedClubId) {
      const found = clubs.find((c) => c.id === boardPrefs.selectedClubId);
      if (found) return found;
    }
    return [...clubs].sort((a, b) => b.avgSquadOvr - a.avgSquadOvr)[0] || clubs[0];
  }, [clubs, boardPrefs.selectedClubId]);

  const selectedLeague: LeagueId = boardPrefs.selectedClubId
    ? defaultClub?.leagueId || boardPrefs.selectedLeague
    : boardPrefs.selectedLeague;
  const selectedClubId = boardPrefs.selectedClubId || defaultClub?.id || '';
  const overrideFormation = boardPrefs.overrideFormation;
  const excludeUnavailable = boardPrefs.excludeUnavailable;

  const [clubSearch, setClubSearch] = useState('');

  const leagueClubs = useMemo(() => {
    const q = clubSearch.trim().toLowerCase();
    return clubs
      .filter((c) => (q ? true : c.leagueId === selectedLeague))
      .filter((c) =>
        q
          ? c.name.toLowerCase().includes(q) ||
            c.nameZh.toLowerCase().includes(q) ||
            c.coachName.toLowerCase().includes(q)
          : true
      )
      .sort((a, b) => a.rank - b.rank);
  }, [clubs, selectedLeague, clubSearch]);

  const activeClub = useMemo(
    () => clubs.find((c) => c.id === selectedClubId) || leagueClubs[0] || clubs[0],
    [clubs, selectedClubId, leagueClubs]
  );

  const clubPlayers = useMemo(
    () =>
      cards
        .filter((c) => c.clubId === activeClub?.id && c.role === 'player')
        .sort((a, b) => b.ovr - a.ovr || b.formScore - a.formScore),
    [cards, activeClub]
  );

  const clubCoach = useMemo(
    () => cards.find((c) => c.clubId === activeClub?.id && c.role === 'coach') || null,
    [cards, activeClub]
  );

  const activeFormation =
    overrideFormation ||
    (clubCoach?.formation && FORMATIONS[clubCoach.formation]
      ? clubCoach.formation
      : '4-2-3-1');

  const { starters, bench, unavailableList } = useMemo(() => {
    const slots = FORMATIONS[activeFormation] || FORMATIONS['4-2-3-1'];
    const isHardOut = (p: FutCard) =>
      p.weeklyIntel?.availability === 'injured' || Boolean(p.weeklyIntel?.isSuspended);

    const eligiblePool = excludeUnavailable
      ? clubPlayers.filter((p) => !isHardOut(p))
      : clubPlayers;
    // Fallback to full squad for GK if all GKs are injured
    const hasEligibleGk = eligiblePool.some((p) => p.isGK);

    const used = new Set<string>();
    const assigned: { slot: PitchSlot; player: FutCard }[] = [];

    // Assign GK first so outfield slots never take a GK
    const gkSlotIdx = slots.findIndex((s) => s.preferGroup === 'GK');
    const orderedSlotIndices = [
      ...(gkSlotIdx >= 0 ? [gkSlotIdx] : []),
      ...slots.map((_, i) => i).filter((i) => i !== gkSlotIdx),
    ];

    const tempMap = new Map<number, FutCard>();
    for (const idx of orderedSlotIndices) {
      const slot = slots[idx];
      let best: FutCard | null = null;
      let bestScore = -9999;
      const candidateList =
        slot.preferGroup === 'GK' && !hasEligibleGk ? clubPlayers : eligiblePool;

      for (const p of candidateList) {
        if (used.has(p.id)) continue;
        if (slot.preferGroup === 'GK' && !p.isGK) continue;
        if (slot.preferGroup !== 'GK' && p.isGK) continue;

        const exactBonus = slot.preferPos.includes(p.position)
          ? 18 - slot.preferPos.indexOf(p.position) * 3
          : p.positionGroup === slot.preferGroup
          ? 7
          : -8;
        const doubtfulPenalty =
          excludeUnavailable && p.weeklyIntel?.availability === 'doubtful' ? -4 : 0;
        const score = p.ovr * 2 + p.formScore * 0.15 + exactBonus + doubtfulPenalty;
        if (score > bestScore) {
          bestScore = score;
          best = p;
        }
      }

      if (!best) {
        best =
          eligiblePool.find((p) => !used.has(p.id)) ||
          clubPlayers.find((p) => !used.has(p.id)) ||
          null;
      }
      if (best) {
        used.add(best.id);
        tempMap.set(idx, best);
      }
    }

    slots.forEach((slot, i) => {
      const pl = tempMap.get(i);
      if (pl) assigned.push({ slot, player: pl });
    });

    const unavail = clubPlayers.filter((p) => !used.has(p.id) && isHardOut(p));
    const reserves = clubPlayers.filter((p) => !used.has(p.id) && !isHardOut(p));
    return { starters: assigned, bench: reserves, unavailableList: unavail };
  }, [clubPlayers, activeFormation, excludeUnavailable]);

  if (!activeClub) return null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left Sidebar: 96-Club Navigator */}
      <aside className="lg:col-span-3 rounded-2xl bg-slate-900/80 border border-slate-800 p-4 flex flex-col gap-3 max-h-[820px]">
        <div className="flex flex-wrap gap-1">
          {leagues.map((lg) => (
            <button
              key={lg.id}
              type="button"
              onClick={() => {
                setClubSearch('');
                const firstInLg = clubs
                  .filter((c) => c.leagueId === lg.id)
                  .sort((a, b) => a.rank - b.rank)[0];
                onUpdateBoardPrefs({
                  selectedLeague: lg.id,
                  selectedClubId: firstInLg ? firstInLg.id : null,
                  overrideFormation: null,
                });
              }}
              className={`flex-1 px-2 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                selectedLeague === lg.id && !clubSearch
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-slate-950 text-slate-400 hover:text-white'
              }`}
            >
              {lg.name}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={clubSearch}
            onChange={(e) => setClubSearch(e.target.value)}
            placeholder="跨五大联赛搜索96支球队或主帅..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
        </div>

        <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
          {leagueClubs.map((club) => {
            const isSel = club.id === activeClub.id;
            return (
              <button
                key={club.id}
                type="button"
                onClick={() => {
                  onUpdateBoardPrefs({
                    selectedClubId: club.id,
                    selectedLeague: club.leagueId,
                    overrideFormation: null,
                  });
                }}
                className={`w-full flex items-center justify-between p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                  isSel
                    ? 'bg-amber-400/15 border-amber-400/60 text-white shadow'
                    : 'bg-slate-950/70 border-slate-800/80 text-slate-300 hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-5 text-[11px] font-fut text-slate-400">#{club.rank}</span>
                  {club.logo ? (
                    <img src={club.logo} alt="" className="w-6 h-6 object-contain shrink-0" />
                  ) : (
                    <Shield className="w-5 h-5 text-slate-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 text-xs font-bold truncate">
                      <span className="truncate">{club.nameZh}</span>
                      {club.weeklyIntel &&
                        club.weeklyIntel.conflictSeverity !== 'none' && (
                          <span
                            title={club.weeklyIntel.harmonyLabel}
                            className="shrink-0 px-1 py-0.1 rounded bg-orange-500/25 text-[9px] text-orange-300 font-extrabold"
                          >
                            风波
                          </span>
                        )}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {club.coachName} · {club.points}分
                      {club.weeklyIntel &&
                      club.weeklyIntel.injuredCount + club.weeklyIntel.suspendedCount > 0
                        ? ` · 伤停${club.weeklyIntel.injuredCount + club.weeklyIntel.suspendedCount}`
                        : ''}
                    </div>
                  </div>
                </div>
                <span className="font-fut text-base font-bold text-amber-300 ml-2">
                  {club.avgSquadOvr}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Center + Right: Club Tactical Header, Pitch Formation & Coach Card */}
      <div className="lg:col-span-9 space-y-6">
        {/* Club Overview Banner */}
        <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            {activeClub.logo && (
              <img
                src={activeClub.logo}
                alt={activeClub.nameZh}
                className="w-14 h-14 object-contain drop-shadow-lg"
              />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-extrabold text-white">{activeClub.nameZh}</h2>
                <span className="text-sm text-slate-400 font-medium">{activeClub.name}</span>
                <span className="px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/35 text-xs font-bold text-amber-300">
                  {activeClub.leagueName} 第 {activeClub.rank} 名
                </span>
                {onToggleFavoriteClub && (
                  <button
                    type="button"
                    onClick={() => onToggleFavoriteClub(activeClub.id)}
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-xs font-bold cursor-pointer transition-colors ${
                      favoriteClubIds?.has(activeClub.id)
                        ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
                        : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-rose-400'
                    }`}
                  >
                    <Heart
                      className={`w-3 h-3 ${
                        favoriteClubIds?.has(activeClub.id) ? 'fill-rose-400 text-rose-400' : ''
                      }`}
                    />
                    {favoriteClubIds?.has(activeClub.id) ? '已关注主队' : '关注主队'}
                  </button>
                )}
                {onJumpToFormation && (
                  <button
                    type="button"
                    onClick={() => onJumpToFormation(activeClub.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-xs font-bold cursor-pointer hover:bg-emerald-500/25"
                  >
                    <Layers className="w-3 h-3" />
                    实战常用阵型与上场统计 →
                  </button>
                )}
                {matches && onSelectMatch && (() => {
                  const nxt = matches.find(
                    (m) =>
                      (m.status === 'pre' || m.status === 'in') &&
                      (m.homeClubId === activeClub.id || m.awayClubId === activeClub.id)
                  );
                  if (!nxt) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => onSelectMatch(nxt)}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/40 text-sky-300 text-xs font-bold cursor-pointer hover:bg-sky-500/25"
                    >
                      <Radio className="w-3 h-3" />
                      下轮对阵: {nxt.homeNameZh} vs {nxt.awayNameZh} →
                    </button>
                  );
                })()}
              </div>
              <p className="text-xs text-slate-400 mt-1">
                赛季总战绩：{activeClub.played}战 {activeClub.wins}胜 {activeClub.draws}平{' '}
                {activeClub.losses}负 · 进{activeClub.goalsFor}球 / 失{activeClub.goalsAgainst}球 ·
                积分 <strong className="text-white">{activeClub.points}</strong> · 在册球员{' '}
                <strong className="text-white">{clubPlayers.length}</strong> 人
              </p>
            </div>
          </div>

          {/* ATT / MID / DEF / OVR Unit Ratings */}
          <div className="flex items-center gap-3 self-stretch md:self-auto justify-around bg-slate-950/80 border border-slate-800 rounded-xl px-4 py-2.5">
            {[
              { label: '锋线 ATT', val: activeClub.attRating, color: 'text-rose-400' },
              { label: '中场 MID', val: activeClub.midRating, color: 'text-emerald-400' },
              { label: '后防 DEF', val: activeClub.defRating, color: 'text-sky-400' },
              { label: '阵容均评', val: activeClub.avgSquadOvr, color: 'text-amber-300' },
            ].map((u) => (
              <div key={u.label} className="text-center px-2">
                <div className="text-[10px] text-slate-400 font-semibold">{u.label}</div>
                <div className={`font-fut text-2xl font-bold ${u.color}`}>{u.val}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Club Weekly Injury, Suspension/Yellow-Card & Dressing-Room Conflict Intel Strip */}
        {activeClub.weeklyIntel && (
          <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-extrabold text-white flex items-center gap-1.5">
                  <HeartPulse className="w-4 h-4 text-rose-400" />
                  本周伤停 · 红黄牌 · 队内更衣室情报
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                    activeClub.weeklyIntel.conflictSeverity === 'conflict'
                      ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                      : activeClub.weeklyIntel.conflictSeverity === 'tension'
                      ? 'bg-orange-500/20 border-orange-400/45 text-orange-300'
                      : activeClub.weeklyIntel.conflictSeverity === 'rumor'
                      ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                      : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                  }`}
                >
                  {activeClub.weeklyIntel.conflictSeverity === 'none' ? (
                    <CheckCircle2 className="w-3 h-3" />
                  ) : (
                    <MessageSquareWarning className="w-3 h-3" />
                  )}
                  {activeClub.weeklyIntel.harmonyLabel}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <span>
                  全队赛季累计:{' '}
                  <strong className="text-yellow-300">
                    {activeClub.weeklyIntel.seasonYellowsTotal}黄
                  </strong>{' '}
                  /{' '}
                  <strong className="text-rose-400">
                    {activeClub.weeklyIntel.seasonRedsTotal}红
                  </strong>
                </span>
              </div>
            </div>

            {/* Quick Clickable Player Chips for Injured / Suspended / Yellow Warning */}
            <div className="flex flex-wrap items-center gap-1.5">
              {clubPlayers
                .filter(
                  (p) =>
                    p.weeklyIntel &&
                    (p.weeklyIntel.availability !== 'available' ||
                      p.weeklyIntel.isSuspended ||
                      p.weeklyIntel.yellowWarning)
                )
                .map((p) => {
                  const wi = p.weeklyIntel!;
                  const isSusp = wi.isSuspended;
                  const isInj = wi.availability === 'injured';
                  const isDbt = wi.availability === 'doubtful';
                  const cls = isSusp
                    ? 'bg-red-500/20 border-red-500/45 text-red-200'
                    : isInj
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                    : isDbt
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                    : 'bg-yellow-400/15 border-yellow-400/40 text-yellow-200';
                  const tag = isSusp
                    ? wi.suspensionReason?.includes('红')
                      ? '红牌停赛'
                      : `${wi.seasonYellows}黄停赛`
                    : isInj
                    ? `伤缺·${wi.injuryType || '伤病'}`
                    : isDbt
                    ? `存疑·${wi.injuryType || '待评估'}`
                    : `${wi.seasonYellows}黄·差1停赛`;

                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onSelectCard(p)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-transform hover:-translate-y-0.5 cursor-pointer ${cls}`}
                    >
                      {isSusp ? (
                        <Ban className="w-3 h-3 shrink-0" />
                      ) : isInj ? (
                        <HeartPulse className="w-3 h-3 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                      )}
                      <span>{p.nameZh || p.shortName}</span>
                      <span className="opacity-80 font-normal">({tag})</span>
                    </button>
                  );
                })}
              {clubPlayers.every(
                (p) =>
                  !p.weeklyIntel ||
                  (p.weeklyIntel.availability === 'available' &&
                    !p.weeklyIntel.isSuspended &&
                    !p.weeklyIntel.yellowWarning)
              ) && (
                <span className="text-xs text-emerald-300/90">
                  本周全员健康且无停赛/黄牌临界预警球员。
                </span>
              )}
            </div>

            {/* Club Internal Conflict Headlines if present */}
            {activeClub.weeklyIntel.conflictNews.length > 0 && (
              <div className="rounded-xl bg-orange-950/20 border border-orange-500/30 p-3 space-y-1.5">
                {activeClub.weeklyIntel.conflictNews.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 text-xs text-slate-200"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="px-1.5 py-0.2 rounded bg-orange-500/25 text-[10px] font-bold text-orange-300">
                        {item.categoryLabel}
                      </span>
                      <span className="font-medium truncate">{item.title}</span>
                      <span className="text-[10.5px] text-slate-400">
                        ({item.source} · {item.date})
                      </span>
                    </div>
                    {item.url && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 text-slate-400 hover:text-amber-300"
                        title="查看报道"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Pitch + Coach Command Split */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Coach Tactical Panel */}
          <div className="xl:col-span-4 rounded-2xl bg-slate-900/80 border border-slate-800 p-5 flex flex-col items-center gap-4">
            <div className="w-full flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-sky-400">
                <Compass className="w-4 h-4" />
                主教练战术指挥卡
              </span>
              {clubCoach && (
                <span className="text-[11px] text-slate-400">
                  状态指数 <strong className="text-amber-300">{clubCoach.formScore}</strong>
                </span>
              )}
            </div>

            {clubCoach && (
              <FutCardView
                card={clubCoach}
                size="md"
                onClick={onSelectCard}
                onCompareToggle={onCompareToggle}
                isCompared={comparedIds.has(clubCoach.id)}
              />
            )}

            {clubCoach && (
              <div className="w-full rounded-xl bg-slate-950/80 border border-slate-800 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">战术体系风格</span>
                  <span className="font-bold text-amber-300">{clubCoach.tacticalStyle}</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{clubCoach.scoutReport}</p>
              </div>
            )}

            {/* Interactive Formation Switcher */}
            <div className="w-full">
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold text-slate-400">
                  战术板阵型排布（可切换演练）
                </label>
                {overrideFormation && (
                  <button
                    type="button"
                    onClick={() => onUpdateBoardPrefs({ overrideFormation: null })}
                    className="text-[11px] text-amber-400 hover:underline cursor-pointer"
                  >
                    恢复主帅默认 ({clubCoach?.formation})
                  </button>
                )}
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {Object.keys(FORMATIONS).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => onUpdateBoardPrefs({ overrideFormation: fmt })}
                    className={`py-1.5 rounded-lg text-[11px] font-fut-cond font-bold border transition-all cursor-pointer ${
                      activeFormation === fmt
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Interactive 11v0 Green Football Pitch */}
          <div className="theme-preserve-dark xl:col-span-8 rounded-2xl pitch-turf border-2 border-emerald-500/30 shadow-2xl relative h-[650px] sm:h-[690px] overflow-hidden select-none">
            {/* SVG Pitch Lines */}
            <svg
              viewBox="0 0 600 760"
              className="pointer-events-none absolute inset-0 w-full h-full opacity-30"
              preserveAspectRatio="none"
            >
              <rect
                x="20"
                y="20"
                width="560"
                height="720"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.5"
              />
              {/* Halfway Line & Center Circle */}
              <line x1="20" y1="380" x2="580" y2="380" stroke="#ffffff" strokeWidth="2" />
              <circle cx="300" cy="380" r="68" fill="none" stroke="#ffffff" strokeWidth="2" />
              <circle cx="300" cy="380" r="3" fill="#ffffff" />
              {/* Top Attacking Penalty Box */}
              <rect
                x="145"
                y="20"
                width="310"
                height="115"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
              />
              <rect
                x="215"
                y="20"
                width="170"
                height="44"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
              />
              {/* Bottom Own GK Penalty Box */}
              <rect
                x="145"
                y="625"
                width="310"
                height="115"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
              />
              <rect
                x="215"
                y="696"
                width="170"
                height="44"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
              />
            </svg>

            {/* Top Watermark & Healthy Lineup Switcher */}
            <div className="absolute top-3 left-4 right-4 flex flex-wrap items-center justify-between gap-2 z-30">
              <span className="px-3 py-1 rounded-full bg-black/55 backdrop-blur text-xs font-bold text-emerald-300 border border-emerald-400/30 pointer-events-none">
                {excludeUnavailable ? '本周实战可用首发' : '纸面最高总评首发'} · {activeFormation}
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdateBoardPrefs({ excludeUnavailable: !excludeUnavailable })
                }
                className={`px-3 py-1 rounded-full backdrop-blur text-[11px] font-bold border transition-colors cursor-pointer ${
                  excludeUnavailable
                    ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/35'
                    : 'bg-rose-500/25 border-rose-400/50 text-rose-200 hover:bg-rose-500/35'
                }`}
              >
                {excludeUnavailable ? '✓ 已自动排除伤缺与停赛' : '当前含伤停球员 (点击排除)'}
              </button>
            </div>

            {/* 11 Positioned Starter Cards */}
            {starters.map(({ slot, player }) => (
              <div
                key={`${slot.role}_${player.id}`}
                style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 z-20 flex flex-col items-center"
              >
                <FutCardView card={player} size="sm" onClick={onSelectCard} />
                <span className="mt-0.5 px-1.5 py-0.2 rounded bg-black/70 text-[9px] font-fut-cond font-bold text-emerald-300 tracking-wider border border-emerald-500/30">
                  {slot.role}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Bench & Full Squad Reserves */}
        <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-white uppercase tracking-wider">
              <Users className="w-4 h-4 text-amber-400" />
              替补席与轮换梯队 ({bench.length} 名球员)
            </h3>
            <span className="text-xs text-slate-400">点击卡片可查看月度趋势或加入 PK 对比</span>
          </div>

          <div className="grid grid-cols-1 min-[460px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-y-6 gap-x-4 justify-items-center">
            {bench.map((p) => (
              <FutCardView
                key={p.id}
                card={p}
                size="md"
                onClick={onSelectCard}
                onCompareToggle={onCompareToggle}
                isCompared={comparedIds.has(p.id)}
              />
            ))}
          </div>
        </div>

        {/* Injured & Suspended Reserve Ward */}
        {unavailableList.length > 0 && (
          <div className="rounded-2xl bg-rose-950/15 border border-rose-500/30 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-rose-300 uppercase tracking-wider">
                <HeartPulse className="w-4 h-4 text-rose-400" />
                伤病室与本轮禁赛名单 ({unavailableList.length} 名球员)
              </h3>
              <span className="text-xs text-slate-400">
                点击角色卡可查看具体伤病原因、预计复出日期与赛季红黄牌记录
              </span>
            </div>

            <div className="grid grid-cols-1 min-[460px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-y-6 gap-x-4 justify-items-center">
              {unavailableList.map((p) => (
                <FutCardView
                  key={p.id}
                  card={p}
                  size="md"
                  onClick={onSelectCard}
                  onCompareToggle={onCompareToggle}
                  isCompared={comparedIds.has(p.id)}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
