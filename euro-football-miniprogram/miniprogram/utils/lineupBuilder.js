const FORMATIONS = {
  '4-3-3': [
    { role: 'LW', preferPos: ['LW', 'LM', 'ST'], preferGroup: 'FWD', x: 18, y: 16 },
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 12 },
    { role: 'RW', preferPos: ['RW', 'RM', 'ST'], preferGroup: 'FWD', x: 82, y: 16 },
    { role: 'LCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 26, y: 42 },
    { role: 'CDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 50, y: 48 },
    { role: 'RCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 74, y: 42 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 14, y: 69 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 86, y: 69 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-2-3-1': [
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 11 },
    { role: 'LAM', preferPos: ['LW', 'LM', 'CAM'], preferGroup: 'FWD', x: 18, y: 28 },
    { role: 'CAM', preferPos: ['CAM', 'CM', 'CF'], preferGroup: 'MID', x: 50, y: 27 },
    { role: 'RAM', preferPos: ['RW', 'RM', 'CAM'], preferGroup: 'FWD', x: 82, y: 28 },
    { role: 'LCDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 35, y: 49 },
    { role: 'RCDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 65, y: 49 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 14, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 86, y: 70 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '3-4-2-1': [
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 11 },
    { role: 'LF', preferPos: ['CAM', 'LW', 'CF'], preferGroup: 'FWD', x: 30, y: 26 },
    { role: 'RF', preferPos: ['CAM', 'RW', 'CF'], preferGroup: 'FWD', x: 70, y: 26 },
    { role: 'LWB', preferPos: ['LM', 'LWB', 'LB', 'LW'], preferGroup: 'MID', x: 13, y: 45 },
    { role: 'LCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 38, y: 48 },
    { role: 'RCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 62, y: 48 },
    { role: 'RWB', preferPos: ['RM', 'RWB', 'RB', 'RW'], preferGroup: 'MID', x: 87, y: 45 },
    { role: 'LCB', preferPos: ['CB', 'LB'], preferGroup: 'DEF', x: 23, y: 72 },
    { role: 'CCB', preferPos: ['CB'], preferGroup: 'DEF', x: 50, y: 74 },
    { role: 'RCB', preferPos: ['CB', 'RB'], preferGroup: 'DEF', x: 77, y: 72 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '3-5-2': [
    { role: 'LST', preferPos: ['ST', 'CF', 'LW'], preferGroup: 'FWD', x: 36, y: 13 },
    { role: 'RST', preferPos: ['ST', 'CF', 'RW'], preferGroup: 'FWD', x: 64, y: 13 },
    { role: 'LWB', preferPos: ['LM', 'LWB', 'LB'], preferGroup: 'MID', x: 13, y: 41 },
    { role: 'LCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 34, y: 42 },
    { role: 'CDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 50, y: 50 },
    { role: 'RCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 66, y: 42 },
    { role: 'RWB', preferPos: ['RM', 'RWB', 'RB'], preferGroup: 'MID', x: 87, y: 41 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 23, y: 72 },
    { role: 'CCB', preferPos: ['CB'], preferGroup: 'DEF', x: 50, y: 74 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 77, y: 72 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-4-2': [
    { role: 'LST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 36, y: 13 },
    { role: 'RST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 64, y: 13 },
    { role: 'LM', preferPos: ['LM', 'LW'], preferGroup: 'MID', x: 14, y: 42 },
    { role: 'LCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 38, y: 45 },
    { role: 'RCM', preferPos: ['CM', 'CDM'], preferGroup: 'MID', x: 62, y: 45 },
    { role: 'RM', preferPos: ['RM', 'RW'], preferGroup: 'MID', x: 86, y: 42 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 14, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 86, y: 70 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '5-3-2': [
    { role: 'LST', preferPos: ['ST', 'CF', 'LW'], preferGroup: 'FWD', x: 36, y: 14 },
    { role: 'RST', preferPos: ['ST', 'CF', 'RW'], preferGroup: 'FWD', x: 64, y: 14 },
    { role: 'LCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 27, y: 43 },
    { role: 'CCM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 50, y: 47 },
    { role: 'RCM', preferPos: ['CM', 'CAM'], preferGroup: 'MID', x: 73, y: 43 },
    { role: 'LWB', preferPos: ['LWB', 'LB', 'LM'], preferGroup: 'DEF', x: 12, y: 66 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 31, y: 72 },
    { role: 'CCB', preferPos: ['CB'], preferGroup: 'DEF', x: 50, y: 74 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 69, y: 72 },
    { role: 'RWB', preferPos: ['RWB', 'RB', 'RM'], preferGroup: 'DEF', x: 88, y: 66 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-1-4-1': [
    { role: 'ST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 50, y: 12 },
    { role: 'LM', preferPos: ['LW', 'LM'], preferGroup: 'FWD', x: 14, y: 34 },
    { role: 'LCM', preferPos: ['CAM', 'CM'], preferGroup: 'MID', x: 38, y: 36 },
    { role: 'RCM', preferPos: ['CAM', 'CM'], preferGroup: 'MID', x: 62, y: 36 },
    { role: 'RM', preferPos: ['RW', 'RM'], preferGroup: 'FWD', x: 86, y: 34 },
    { role: 'CDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 50, y: 52 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 14, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 86, y: 70 },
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
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 23, y: 72 },
    { role: 'CCB', preferPos: ['CB'], preferGroup: 'DEF', x: 50, y: 74 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 77, y: 72 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-2-2-2': [
    { role: 'LST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 36, y: 13 },
    { role: 'RST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 64, y: 13 },
    { role: 'LAM', preferPos: ['CAM', 'LW', 'LM'], preferGroup: 'MID', x: 22, y: 33 },
    { role: 'RAM', preferPos: ['CAM', 'RW', 'RM'], preferGroup: 'MID', x: 78, y: 33 },
    { role: 'LCDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 38, y: 50 },
    { role: 'RCDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 62, y: 50 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 14, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 86, y: 70 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
  '4-3-1-2': [
    { role: 'LST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 36, y: 12 },
    { role: 'RST', preferPos: ['ST', 'CF'], preferGroup: 'FWD', x: 64, y: 12 },
    { role: 'CAM', preferPos: ['CAM', 'CF'], preferGroup: 'MID', x: 50, y: 28 },
    { role: 'LCM', preferPos: ['CM', 'LM'], preferGroup: 'MID', x: 25, y: 46 },
    { role: 'CDM', preferPos: ['CDM', 'CM'], preferGroup: 'MID', x: 50, y: 51 },
    { role: 'RCM', preferPos: ['CM', 'RM'], preferGroup: 'MID', x: 75, y: 46 },
    { role: 'LB', preferPos: ['LB', 'LWB'], preferGroup: 'DEF', x: 14, y: 70 },
    { role: 'LCB', preferPos: ['CB'], preferGroup: 'DEF', x: 38, y: 73 },
    { role: 'RCB', preferPos: ['CB'], preferGroup: 'DEF', x: 62, y: 73 },
    { role: 'RB', preferPos: ['RB', 'RWB'], preferGroup: 'DEF', x: 86, y: 70 },
    { role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 },
  ],
};

const FORMATION_KEYS = Object.keys(FORMATIONS);

function isUnavailable(player) {
  const rs = (player && player.rosterStatus) || {};
  return rs.availability === 'injured' || Boolean(rs.isSuspended);
}

function buildBestLineupForClub(clubPlayers, formationKey) {
  const formation = formationKey && FORMATIONS[formationKey] ? formationKey : '4-2-3-1';
  const slots = FORMATIONS[formation];
  const onlyPlayers = (clubPlayers || []).filter((p) => p.role === 'player');
  const allSorted = [...onlyPlayers].sort(
    (a, b) => b.ovr - a.ovr || (b.formScore || 0) - (a.formScore || 0)
  );

  const unavailable = allSorted.filter((p) => isUnavailable(p));
  const fitPool = allSorted.filter((p) => !isUnavailable(p));
  const sorted = fitPool.length >= 11 ? fitPool : allSorted;

  const used = new Set();
  const gkSlotIdx = slots.findIndex((s) => s.preferGroup === 'GK');
  const orderedIndices = [
    ...(gkSlotIdx >= 0 ? [gkSlotIdx] : []),
    ...slots.map((_, i) => i).filter((i) => i !== gkSlotIdx),
  ];

  const tempMap = {};
  for (const idx of orderedIndices) {
    const slot = slots[idx];
    let best = null;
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
      const rs = p.rosterStatus || {};
      const unavailPenalty =
        isUnavailable(p) ? -35 : rs.availability === 'doubtful' ? -5 : 0;
      const score = p.ovr + posBonus + (p.formScore || 70) * 0.05 + unavailPenalty;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }

    if (best) {
      used.add(best.id);
      tempMap[idx] = best;
    }
  }

  const starters = [];
  slots.forEach((slot, idx) => {
    const player = tempMap[idx];
    if (player) {
      starters.push({ slot, player, slotIndex: idx });
    }
  });

  const unavailableIds = new Set(unavailable.map((u) => u.id));
  const bench = sorted.filter((p) => !used.has(p.id) && !unavailableIds.has(p.id));
  const avgStarterOvr = starters.length
    ? Number(
        (
          starters.reduce((sum, item) => sum + item.player.ovr, 0) / starters.length
        ).toFixed(1)
      )
    : 0;

  return {
    formation,
    starters,
    bench,
    unavailable,
    avgStarterOvr,
  };
}

module.exports = {
  FORMATIONS,
  FORMATION_KEYS,
  buildBestLineupForClub,
};
