const cloudConfig = require('../config/cloudConfig');
const cloudData = require('./cloudDataService');
const { FORMATIONS, buildBestLineupForClub } = require('../utils/lineupBuilder');
const { formatPrimaryName } = require('../utils/cardTheme');

const PRE_KICKOFF_PROBE_MINUTES = 85;
const FINAL_LINEUP_CUTOFF_MINUTES = 15;
const STORAGE_KEY = 'gp_official_lineup_locks_v1';

const memRawCache = {};

function parseKickoffMs(match) {
  if (!match) return NaN;
  if (match.kickoffUtc) {
    const t = Date.parse(match.kickoffUtc);
    if (Number.isFinite(t)) return t;
  }
  if (match.dateBj && match.timeBj) {
    const isoBj = `${match.dateBj}T${match.timeBj}:00+08:00`;
    const t = Date.parse(isoBj);
    if (Number.isFinite(t)) return t;
  }
  return NaN;
}

function getMinutesToKickoff(match) {
  const ts = parseKickoffMs(match);
  if (!Number.isFinite(ts)) return 9999;
  return Math.round((ts - Date.now()) / 60000);
}

function readStoredMap() {
  try {
    const raw = wx.getStorageSync(STORAGE_KEY);
    if (raw && typeof raw === 'object') return raw;
  } catch (_) {}
  return {};
}

function readCachedRaw(matchId) {
  if (memRawCache[matchId]) return memRawCache[matchId];
  const disk = readStoredMap()[matchId];
  if (disk && typeof disk.fetchedAtMs === 'number') {
    memRawCache[matchId] = disk;
    return disk;
  }
  return null;
}

function saveCachedRaw(matchId, record) {
  memRawCache[matchId] = record;
  if (!record || (!record.finalPreKickoffLocked && !(record.home && record.home.isOfficial))) {
    return;
  }
  try {
    const map = readStoredMap();
    map[matchId] = record;
    const keys = Object.keys(map);
    if (keys.length > 24) {
      keys
        .sort((a, b) => (map[a].fetchedAtMs || 0) - (map[b].fetchedAtMs || 0))
        .slice(0, keys.length - 24)
        .forEach((k) => delete map[k]);
    }
    wx.setStorageSync(STORAGE_KEY, map);
  } catch (_) {}
}

function isCloudGatewayReady() {
  return Boolean(wx.cloud && (cloudConfig.CLOUD_ENV_ID || '').trim());
}

function canReuseClientCache(match, minutesToKickoff, existing, forceRefresh) {
  if (!existing || forceRefresh) return false;
  if (match.status === 'post') {
    return Boolean(
      existing.postMatchArchived &&
        existing.home &&
        existing.home.isOfficial &&
        existing.away &&
        existing.away.isOfficial
    );
  }
  if (match.status === 'in') {
    return Boolean(existing.finalPreKickoffLocked && Date.now() - (existing.fetchedAtMs || 0) < 300000);
  }
  if (minutesToKickoff <= FINAL_LINEUP_CUTOFF_MINUTES) {
    return Boolean(existing.finalPreKickoffLocked);
  }
  const bothConfirmed = Boolean(
    existing.home && existing.home.isOfficial && existing.away && existing.away.isOfficial
  );
  if (bothConfirmed) return true;
  return Date.now() - (existing.fetchedAtMs || 0) < 60000;
}

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .trim();
}

function inferPos(posAbbr, fp) {
  if (posAbbr === 'G' || posAbbr === 'GK' || fp === 1) {
    return { pos: 'GK', group: 'GK', isGK: true };
  }
  if (posAbbr === 'LB' || posAbbr === 'LWB' || fp === 3) {
    return { pos: 'LB', group: 'DEF', isGK: false };
  }
  if (posAbbr === 'RB' || posAbbr === 'RWB' || fp === 2) {
    return { pos: 'RB', group: 'DEF', isGK: false };
  }
  if (posAbbr.indexOf('CD') === 0 || posAbbr === 'D' || posAbbr === 'CB') {
    return { pos: 'CB', group: 'DEF', isGK: false };
  }
  if (posAbbr === 'DM' || posAbbr === 'CDM' || fp === 4) {
    return { pos: 'CDM', group: 'MID', isGK: false };
  }
  if (posAbbr === 'AM' || posAbbr === 'CAM' || fp === 10) {
    return { pos: 'CAM', group: 'MID', isGK: false };
  }
  if (posAbbr === 'LW' || posAbbr === 'LF') return { pos: 'LW', group: 'FWD', isGK: false };
  if (posAbbr === 'RW' || posAbbr === 'RF') return { pos: 'RW', group: 'FWD', isGK: false };
  if (posAbbr === 'F' || posAbbr === 'CF' || posAbbr === 'ST' || fp === 9) {
    return { pos: 'ST', group: 'FWD', isGK: false };
  }
  return { pos: 'CM', group: 'MID', isGK: false };
}

function resolvePlayerToCard(entry, leagueId, clubInfo, clubSquad, allLeagueCards) {
  if (entry.athleteId) {
    const exactId = `p_${leagueId}_${entry.athleteId}`;
    const hit =
      clubSquad.find((c) => c.id === exactId) || allLeagueCards.find((c) => c.id === exactId);
    if (hit) return hit;
  }
  if (entry.jersey) {
    const jHit = clubSquad.find((c) => c.jersey && String(c.jersey) === String(entry.jersey));
    if (jHit) return jHit;
  }
  const target = normName(entry.displayName);
  if (target) {
    const parts = target.split(' ').filter(Boolean);
    const last = parts[parts.length - 1] || '';
    for (const c of clubSquad) {
      const cf = normName(c.name);
      const cs = normName(c.shortName);
      if (cf === target || cs === target || (last.length >= 4 && cf.endsWith(` ${last}`))) {
        return c;
      }
    }
  }

  const inf = inferPos(entry.posAbbr || '', entry.formationPlace);
  const ovr = Math.max(66, Math.min(76, Math.round(((clubInfo && clubInfo.avgSquadOvr) || 78) - 7)));
  return {
    id: '',
    role: 'player',
    name: entry.displayName || '梯队球员',
    nameZh: '',
    shortName: entry.displayName || '梯队球员',
    leagueId,
    clubId: (clubInfo && clubInfo.id) || '',
    clubNameZh: (clubInfo && clubInfo.nameZh) || '',
    clubBadge: (clubInfo && clubInfo.badgeText) || 'FC',
    clubColor: (clubInfo && clubInfo.primaryColor) || '#334155',
    jersey: entry.jersey || '',
    position: inf.pos,
    positionGroup: inf.group,
    isGK: inf.isGK,
    ovr,
    rarity: ovr >= 75 ? 'gold_common' : 'silver_rare',
    formScore: 70,
  };
}

function resolveSlotsForFormation(rawFmt, fallbackFmt) {
  const clean = String(rawFmt || '')
    .trim()
    .replace(/[^0-9-]/g, '');
  if (clean && FORMATIONS[clean]) {
    return { formation: clean, slots: FORMATIONS[clean] };
  }
  const parts = clean
    .split('-')
    .map((n) => parseInt(n, 10))
    .filter((n) => Number.isFinite(n) && n >= 1 && n <= 6);
  const sum = parts.reduce((a, b) => a + b, 0);
  if (parts.length >= 2 && parts.length <= 5 && sum === 10) {
    const slots = [];
    const lc = parts.length;
    for (let li = lc - 1; li >= 0; li--) {
      const cnt = parts[li];
      const prog = lc === 1 ? 0.5 : li / (lc - 1);
      const y = Math.round(73 - prog * 60);
      const group = li === 0 ? 'DEF' : li === lc - 1 ? 'FWD' : 'MID';
      for (let ci = 0; ci < cnt; ci++) {
        const x =
          cnt === 1 ? 50 : cnt === 2 ? (ci === 0 ? 36 : 64) : Math.round(13 + (ci * 74) / (cnt - 1));
        const role =
          group === 'DEF'
            ? x < 34
              ? 'LB'
              : x > 66
              ? 'RB'
              : 'CB'
            : group === 'FWD'
            ? x < 34 && cnt >= 3
              ? 'LW'
              : x > 66 && cnt >= 3
              ? 'RW'
              : 'ST'
            : 'CM';
        slots.push({ role, preferPos: [role], preferGroup: group, x, y });
      }
    }
    slots.push({ role: 'GK', preferPos: ['GK'], preferGroup: 'GK', x: 50, y: 90 });
    return { formation: clean, slots };
  }
  const fb = fallbackFmt && FORMATIONS[fallbackFmt] ? fallbackFmt : '4-2-3-1';
  return { formation: fb, slots: FORMATIONS[fb] };
}

function buildSideView(rawSide, leagueId, clubInfo, clubSquad, allLeagueCards, initialTokens) {
  const projected = buildBestLineupForClub(clubSquad, clubInfo && clubInfo.formation);
  const projIds = new Set(projected.starters.map((s) => s.player.id));

  if (!rawSide || !rawSide.isOfficial) {
    return {
      isOfficial: false,
      formation: projected.formation,
      avgOvr: projected.avgStarterOvr || (clubInfo && clubInfo.avgSquadOvr) || 76,
      ovrDelta: 0,
      severity: 'projected',
      summaryText: '当前展示剔除伤停后的主力框架推演',
      starters: projected.starters.map((s) => ({
        role: s.slot.role,
        player: s.player,
        shortLabel: formatPrimaryName(s.player),
        isSurprise: false,
        subOutMinute: null,
        goals: 0,
      })),
      bench: projected.bench.slice(0, 7).map((p) => ({
        player: p,
        shortLabel: formatPrimaryName(p),
        subInMinute: null,
        subbedIn: false,
      })),
      rotatedBenchNames: [],
      warmupSwaps: [],
    };
  }

  const fmtInfo = resolveSlotsForFormation(rawSide.formation, projected.formation);
  const resolvedStarters = rawSide.starters.map((meta) => {
    const card = resolvePlayerToCard(meta, leagueId, clubInfo, clubSquad, allLeagueCards);
    return {
      role: meta.posAbbr || card.position,
      player: card,
      meta,
      shortLabel: formatPrimaryName(card),
      isSurprise: Boolean(card.id && !projIds.has(card.id)),
      subOutMinute: meta.subbedOut ? meta.subOutMinute || '换下' : null,
      goals: meta.goals || 0,
    };
  });

  const resolvedBench = (rawSide.bench || []).map((meta) => {
    const card = resolvePlayerToCard(meta, leagueId, clubInfo, clubSquad, allLeagueCards);
    return {
      player: card,
      meta,
      shortLabel: formatPrimaryName(card),
      subbedIn: Boolean(meta.subbedIn),
      subInMinute: meta.subbedIn ? meta.subInMinute || '登场' : null,
    };
  });

  const avgOvr = Number(
    (
      resolvedStarters.reduce((sum, item) => sum + (item.player.ovr || 75), 0) /
      Math.max(1, resolvedStarters.length)
    ).toFixed(1)
  );
  const projAvg = projected.avgStarterOvr || avgOvr;
  const ovrDelta = Number((avgOvr - projAvg).toFixed(1));

  const starterIdSet = new Set(resolvedStarters.map((s) => s.player.id).filter(Boolean));
  const benchIdSet = new Set(resolvedBench.map((b) => b.player.id).filter(Boolean));

  const rotatedBench = projected.starters
    .map((s) => s.player)
    .filter((p) => p.id && !starterIdSet.has(p.id) && benchIdSet.has(p.id))
    .sort((a, b) => b.ovr - a.ovr);

  const severity =
    ovrDelta <= -1.3 || rotatedBench.length >= 3
      ? 'heavy_rotation'
      : ovrDelta <= -0.5 || rotatedBench.length >= 2
      ? 'minor_rotation'
      : 'full_strength';

  let summaryText = `全主力首发（真实首发均评 ${avgOvr}）`;
  if (rotatedBench.length > 0) {
    const names = rotatedBench
      .slice(0, 3)
      .map((p) => `${formatPrimaryName(p)}(${p.ovr})`)
      .join('、');
    summaryText = `${severity === 'heavy_rotation' ? '主力大幅轮换' : '局部轮换'}（均评 ${
      ovrDelta >= 0 ? '+' + ovrDelta : ovrDelta
    }）：${names} 替补待命`;
  }

  // 检测 T-60m 初版首发到 T-15m 终版首发的赛前热身换人
  const warmupSwaps = [];
  if (Array.isArray(initialTokens) && initialTokens.length === 11) {
    const initSet = new Set(initialTokens);
    resolvedStarters.forEach((st) => {
      const tk = st.meta.athleteId || (st.meta.displayName || '').toLowerCase();
      if (tk && !initSet.has(tk)) {
        warmupSwaps.push(`${st.shortLabel} 赛前热身临场顶替首发`);
      }
    });
  }

  return {
    isOfficial: true,
    formation: fmtInfo.formation,
    avgOvr,
    ovrDelta,
    severity,
    summaryText,
    starters: resolvedStarters,
    bench: resolvedBench.slice(0, 9),
    rotatedBenchNames: rotatedBench.map((p) => formatPrimaryName(p)),
    warmupSwaps,
  };
}

async function loadMatchOfficialLineup(match, activeMonth, forceRefresh = false) {
  const minutesToKickoff = getMinutesToKickoff(match);
  const shardRes = await cloudData.loadLeagueCardsShard(activeMonth, match.leagueId, false);
  const allLeagueCards = (shardRes.data && shardRes.data.cards) || [];
  const clubs = (shardRes.data && shardRes.data.clubs) || [];

  const homeClub = clubs.find((c) => c.id === match.homeClubId) || {
    id: match.homeClubId,
    nameZh: match.homeNameZh,
    badgeText: match.homeBadge,
    primaryColor: match.homeColor,
  };
  const awayClub = clubs.find((c) => c.id === match.awayClubId) || {
    id: match.awayClubId,
    nameZh: match.awayNameZh,
    badgeText: match.awayBadge,
    primaryColor: match.awayColor,
  };
  const homeSquad = allLeagueCards.filter((c) => c.clubId === match.homeClubId && c.role === 'player');
  const awaySquad = allLeagueCards.filter((c) => c.clubId === match.awayClubId && c.role === 'player');

  const shouldCallCloud =
    isCloudGatewayReady() &&
    (forceRefresh ||
      match.status !== 'pre' ||
      minutesToKickoff <= PRE_KICKOFF_PROBE_MINUTES);

  let rawRecord = readCachedRaw(match.id);

  if (shouldCallCloud && !canReuseClientCache(match, minutesToKickoff, rawRecord, forceRefresh)) {
    try {
      const res = await wx.cloud.callFunction({
        name: cloudConfig.GATEWAY_FUNCTION_NAME || 'footballGateway',
        data: {
          action: 'getMatchLineup',
          matchId: match.id,
          leagueId: match.leagueId,
          kickoffUtc:
            match.kickoffUtc ||
            (match.dateBj && match.timeBj ? `${match.dateBj}T${match.timeBj}:00+08:00` : ''),
          status: match.status,
          homeClubId: match.homeClubId,
          awayClubId: match.awayClubId,
          forceRefresh,
        },
      });
      if (res && res.result && res.result.ok) {
        rawRecord = {
          ...res.result,
          fetchedAtMs: Date.now(),
        };
        saveCachedRaw(match.id, rawRecord);
      }
    } catch (err) {
      console.warn('[MatchLineup] 云函数获取官方首发失败，回退主力框架推演:', err);
    }
  }

  const homeView = buildSideView(
    rawRecord && rawRecord.home,
    match.leagueId,
    homeClub,
    homeSquad,
    allLeagueCards,
    rawRecord && rawRecord.initialHomeStarterIds
  );
  const awayView = buildSideView(
    rawRecord && rawRecord.away,
    match.leagueId,
    awayClub,
    awaySquad,
    allLeagueCards,
    rawRecord && rawRecord.initialAwayStarterIds
  );

  const bothConfirmed = homeView.isOfficial && awayView.isOfficial;
  const anyConfirmed = homeView.isOfficial || awayView.isOfficial;
  const finalLocked = Boolean(rawRecord && rawRecord.finalPreKickoffLocked);
  const warmupSwaps = [...homeView.warmupSwaps, ...awayView.warmupSwaps];

  let statusHeadline = '主力框架推演（非官方临场首发）';
  let statusHint = '';
  if (bothConfirmed && finalLocked) {
    statusHeadline = `终版官方首发已锁定（已完成开赛前 ${FINAL_LINEUP_CUTOFF_MINUTES} 分钟最后核验）`;
    statusHint = `锁定时间 ${rawRecord.finalLockedAt || rawRecord.fetchedAt || ''} · 已停止赛前自动轮询`;
  } else if (bothConfirmed) {
    statusHeadline = `官方初版首发已同步（将于开赛前 ${FINAL_LINEUP_CUTOFF_MINUTES} 分钟最后一次拉取终检）`;
    statusHint = `同步时间 ${rawRecord.fetchedAt || ''}`;
  } else if (anyConfirmed) {
    statusHeadline = '单方官方首发已公布 · 等待另一方提交';
    statusHint = finalLocked ? '已达开赛前 15 分钟封盘节点' : '90 秒自动检测更新';
  } else if (!isCloudGatewayReady()) {
    statusHeadline = '主力框架推演（配置云函数后自动拉取赛前官方首发）';
    statusHint = '开赛前 85 分钟自动探测，开赛前 15 分钟执行最后一次终检锁定';
  } else if (match.status === 'pre' && minutesToKickoff > PRE_KICKOFF_PROBE_MINUTES) {
    const hrs = Math.floor(minutesToKickoff / 60);
    const mins = minutesToKickoff % 60;
    statusHeadline = '主力框架推演（待官方公布首发）';
    statusHint = `距开赛约 ${hrs}小时${mins}分 · 官方名单通常在开赛前 60~75 分钟公布，T-15m 终检锁定`;
  } else {
    statusHeadline = '等待俱乐部提报官方首发';
    statusHint = finalLocked
      ? '已完成开赛前 15 分钟最后核验，暂以剔除伤停后的主力框架参考'
      : `已进入赛前名单窗口，并将在开赛前 ${FINAL_LINEUP_CUTOFF_MINUTES} 分钟执行最后一次核验`;
  }

  return {
    matchId: match.id,
    cloudGatewayReady: isCloudGatewayReady(),
    bothConfirmed,
    anyConfirmed,
    finalLocked,
    minutesToKickoff,
    statusHeadline,
    statusHint,
    warmupSwaps,
    home: homeView,
    away: awayView,
  };
}

/**
 * 计算距离下一个赛前名单关键节点（T-85m 开启窗口 / 90秒重试 / T-15m 最后一次拉取封盘）的精确毫秒数
 */
function getNextPreKickoffScheduleDelayMs(matches) {
  if (!isCloudGatewayReady() || !Array.isArray(matches)) return null;
  let minDelay = Infinity;

  for (const m of matches) {
    if (!m || m.status !== 'pre') continue;
    const cached = readCachedRaw(m.id);
    if (cached && cached.finalPreKickoffLocked) {
      continue;
    }
    const kickoffMs = parseKickoffMs(m);
    if (!Number.isFinite(kickoffMs)) continue;

    const msToT85 = kickoffMs - PRE_KICKOFF_PROBE_MINUTES * 60000 - Date.now();
    const msToT15 = kickoffMs - FINAL_LINEUP_CUTOFF_MINUTES * 60000 - Date.now();
    const msToKick = kickoffMs - Date.now();

    if (msToKick < -15 * 60000) continue;

    if (msToT85 > 0 && msToT85 <= 6 * 3600000) {
      minDelay = Math.min(minDelay, msToT85 + 500);
    }
    if (msToT15 > 0 && msToT15 <= 6 * 3600000) {
      minDelay = Math.min(minDelay, msToT15 + 500);
    }
    if (msToT85 <= 0 && msToT15 > 0) {
      const bothOk = Boolean(cached && cached.home && cached.home.isOfficial && cached.away && cached.away.isOfficial);
      if (!bothOk) {
        minDelay = Math.min(minDelay, Math.min(90000, msToT15 + 500));
      }
    }
  }

  return Number.isFinite(minDelay) ? Math.max(1500, Math.round(minDelay)) : null;
}

module.exports = {
  PRE_KICKOFF_PROBE_MINUTES,
  FINAL_LINEUP_CUTOFF_MINUTES,
  getMinutesToKickoff,
  loadMatchOfficialLineup,
  getNextPreKickoffScheduleDelayMs,
};
