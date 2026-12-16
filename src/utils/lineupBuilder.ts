import { ClubFormationProfile, FutCard } from '../types/football';

export interface PitchSlot {
  role: string;
  preferPos: string[];
  preferGroup: 'GK' | 'DEF' | 'MID' | 'FWD';
  x: number; // 0..100 left%
  y: number; // 0..100 top% (top = attacking goal, bottom = own GK)
}

export const FORMATIONS: Record<string, PitchSlot[]> = {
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
  '5-4-1': [
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 13 },
    { role: 'LM', preferPos: ['LM', 'LW', 'CAM'], preferGroup: 'MID', x: 14, y: 40 },
    { role: 'LCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 38, y: 44 },
    { role: 'RCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 62, y: 44 },
    { role: 'RM', preferPos: ['RM', 'RW', 'CAM'], preferGroup: 'MID', x: 86, y: 40 },
    { role: 'LWB', preferPos: ['LWB', 'LB', 'LM'], preferGroup: 'DEF', x: 11, y: 66 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 31, y: 72 },
    { role: 'CCB', preferPos: ['CB'], preferGroup: 'DEF', x: 50, y: 74 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 69, y: 72 },
    { role: 'RWB', preferPos: ['RWB', 'RB', 'RM'], preferGroup: 'DEF', x: 89, y: 66 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-4-1-1': [
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 11 },
    { role: 'SS', preferPos: ['CAM', 'CF', 'ST'], preferGroup: 'MID', x: 50, y: 26 },
    { role: 'LM', preferPos: ['LM', 'LW'], preferGroup: 'MID', x: 14, y: 43 },
    { role: 'LCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 38, y: 47 },
    { role: 'RCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 62, y: 47 },
    { role: 'RM', preferPos: ['RM', 'RW'], preferGroup: 'MID', x: 86, y: 43 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 13, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 87, y: 70 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
};

export function buildBestLineupForClub(
  clubPlayers: FutCard[],
  formationKey?: string | null,
  formationProfile?: ClubFormationProfile | null
): {
  formation: string;
  starters: { slot: PitchSlot; player: FutCard }[];
  bench: FutCard[];
  unavailable: FutCard[];
  avgStarterOvr: number;
} {
  const preferredKey =
    (formationProfile?.primaryFormation && FORMATIONS[formationProfile.primaryFormation]
      ? formationProfile.primaryFormation
      : null) ||
    (formationKey && FORMATIONS[formationKey] ? formationKey : null);
  const formation = preferredKey || '4-2-3-1';
  const slots = FORMATIONS[formation] || FORMATIONS['4-2-3-1'];
  const startRateByCardId = new Map<string, number>();
  if (formationProfile?.squadUsage) {
    for (const u of formationProfile.squadUsage) {
      if (u.cardId) startRateByCardId.set(u.cardId, u.startRatePct);
    }
  }
  const allSorted = [...clubPlayers].sort(
    (a, b) => b.ovr - a.ovr || b.formScore - a.formScore
  );

  // Exclude players known to be injured or suspended from projected Starting XI (if enough fit players exist)
  const unavailable = allSorted.filter(
    (p) => p.weeklyIntel?.availability === 'injured' || p.weeklyIntel?.isSuspended
  );
  const fitPool = allSorted.filter(
    (p) => !(p.weeklyIntel?.availability === 'injured' || p.weeklyIntel?.isSuspended)
  );
  const sorted = fitPool.length >= 11 ? fitPool : allSorted;

  const used = new Set<string>();
  const gkSlotIdx = slots.findIndex((s) => s.preferGroup === 'GK');
  const orderedIndices = [
    ...(gkSlotIdx >= 0 ? [gkSlotIdx] : []),
    ...slots.map((_, i) => i).filter((i) => i !== gkSlotIdx),
  ];

  const tempMap = new Map<number, FutCard>();
  for (const idx of orderedIndices) {
    const slot = slots[idx];
    let best: FutCard | null = null;
    let bestScore = -9999;

    for (const p of sorted) {
      if (used.has(p.id)) continue;
      if (slot.preferGroup === 'GK' && !p.isGK) continue;
      if (slot.preferGroup !== 'GK' && p.isGK) continue;

      const exactIdx = slot.preferPos.indexOf(p.position);
      const posBonus =
        exactIdx === 0
          ? 18
          : exactIdx > 0
          ? 12
          : p.positionGroup === slot.preferGroup
          ? 6
          : -14;
      const unavailPenalty =
        p.weeklyIntel?.availability === 'injured' || p.weeklyIntel?.isSuspended
          ? -35
          : p.weeklyIntel?.availability === 'doubtful'
          ? -5
          : 0;
      const realStartRate = startRateByCardId.get(p.id) ?? 0;
      const realStarterBonus = realStartRate * 0.14;
      const score = p.ovr + posBonus + p.formScore * 0.05 + realStarterBonus + unavailPenalty;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }

    if (best) {
      used.add(best.id);
      tempMap.set(idx, best);
    }
  }

  const starters: { slot: PitchSlot; player: FutCard }[] = [];
  slots.forEach((slot, idx) => {
    const player = tempMap.get(idx);
    if (player) starters.push({ slot, player });
  });

  const unavailableIds = new Set(unavailable.map((u) => u.id));
  const bench = sorted.filter((p) => !used.has(p.id) && !unavailableIds.has(p.id));
  const avgStarterOvr = starters.length
    ? Number(
        (
          starters.reduce((sum, item) => sum + item.player.ovr, 0) /
          starters.length
        ).toFixed(1)
      )
    : 78.0;

  return { formation, starters, bench, unavailable, avgStarterOvr };
}
