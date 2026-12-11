const https = require('https');
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
});

const db = cloud.database();
const PROFILE_COLLECTION = 'user_profiles';
const LINEUP_COLLECTION = 'match_lineups';

const PRE_KICKOFF_PROBE_MINUTES = 85;
const FINAL_LINEUP_CUTOFF_MINUTES = 15;
const VALID_LEAGUES = new Set(['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1']);

// 云端数据源地址（运行在微信云函数服务端 Node 环境，不经过小程序前端域名白名单，亦可通过云函数环境变量 LINEUP_SUMMARY_ORIGIN 自定义覆盖）
const DEFAULT_UPSTREAM_ORIGIN =
  process.env.LINEUP_SUMMARY_ORIGIN ||
  ['https://site.api', 'espn', 'com'].join('.');

async function ensureCollection(collName) {
  try {
    await db.collection(collName).limit(1).get();
  } catch (err) {
    const msg = String((err && err.message) || err || '');
    if (msg.includes('collection') || msg.includes('not exist') || err.errCode === -502005) {
      try {
        await db.createCollection(collName);
      } catch (_) {
        // 并发创建或已存在时忽略
      }
    }
  }
}

function sanitizeIdList(raw, maxLen) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 64);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxLen) break;
  }
  return out;
}

function fetchJsonHttps(url, timeoutMs = 7500) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (CloudBase MatchLineupSync/1.0)',
        },
      },
      (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          try {
            const text = Buffer.concat(chunks).toString('utf8');
            resolve(JSON.parse(text));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Request timeout'));
    });
  });
}

function extractSubInfo(rawFlag, plays, kind) {
  let flag = false;
  let minute = null;

  if (typeof rawFlag === 'boolean') {
    flag = rawFlag;
  } else if (rawFlag && typeof rawFlag === 'object') {
    flag = Boolean(rawFlag.didSub !== undefined ? rawFlag.didSub : true);
    if (rawFlag.clock && rawFlag.clock.displayValue) {
      minute = String(rawFlag.clock.displayValue);
    }
  }

  if (Array.isArray(plays)) {
    for (const p of plays) {
      if (!p || !p.substitution) continue;
      if (kind === 'in' && p.subbedIn) {
        flag = true;
        minute = String((p.clock && p.clock.displayValue) || minute || '');
      }
      if (kind === 'out' && p.subbedOut) {
        flag = true;
        minute = String((p.clock && p.clock.displayValue) || minute || '');
      }
    }
  }

  return { flag, minute: minute || null };
}

function parseSideRoster(node) {
  if (!node || !Array.isArray(node.roster) || node.roster.length === 0) {
    return null;
  }
  const formation = node.formation ? String(node.formation).trim() : null;
  const starters = [];
  const bench = [];

  for (const item of node.roster) {
    const ath = (item && item.athlete) || {};
    const athleteId = String(ath.id || '').trim();
    const displayName = String(
      ath.displayName || ath.fullName || ath.shortName || (item && item.displayName) || ''
    ).trim();
    if (!athleteId && !displayName) continue;

    const isStarter = Boolean(item && item.starter);
    const fpRaw = parseInt(String((item && item.formationPlace) || ''), 10);
    const formationPlace = Number.isFinite(fpRaw) && fpRaw >= 1 && fpRaw <= 11 ? fpRaw : null;
    const jersey = String((item && item.jersey) || ath.jersey || '').trim();
    const posAbbr = String(
      (item && item.position && item.position.abbreviation) ||
        (ath.position && ath.position.abbreviation) ||
        ''
    )
      .trim()
      .toUpperCase();

    const plays = Array.isArray(item && item.plays) ? item.plays : undefined;
    const subIn = extractSubInfo(item && item.subbedIn, plays, 'in');
    const subOut = extractSubInfo(item && item.subbedOut, plays, 'out');

    let yellowCard = false;
    let redCard = false;
    let goals = 0;
    if (Array.isArray(plays)) {
      for (const p of plays) {
        if (p && p.yellowCard) yellowCard = true;
        if (p && p.redCard) redCard = true;
        if (p && p.scoringPlay && !p.shootout && !p.ownGoal) goals++;
      }
    }

    const entry = {
      athleteId,
      displayName,
      jersey,
      posAbbr,
      formationPlace,
      isStarter,
      subbedIn: subIn.flag,
      subInMinute: subIn.minute,
      subbedOut: subOut.flag,
      subOutMinute: subOut.minute,
      yellowCard,
      redCard,
      goals,
    };

    if (isStarter) starters.push(entry);
    else bench.push(entry);
  }

  starters.sort((a, b) => (a.formationPlace || 99) - (b.formationPlace || 99));
  bench.sort((a, b) => Number(b.subbedIn) - Number(a.subbedIn));

  return {
    isOfficial: starters.length === 11,
    formation,
    starters,
    bench,
  };
}

function starterTokenList(side) {
  if (!side || !side.isOfficial) return null;
  return side.starters.map((s) => s.athleteId || s.displayName.toLowerCase());
}

function formatBjTime() {
  const bj = new Date(Date.now() + 8 * 3600 * 1000);
  return bj.toISOString().slice(11, 19);
}

/**
 * 判断云数据库中的缓存记录是否可直接复用：
 * 1. T > 15m (赛前名单窗口)：若双方初版官方 11 人已齐备，直接复用直至 T <= 15m；若尚未公布则 60 秒节流重探。
 * 2. T <= 15m (开赛前 15 分钟最后一次拉取封盘时刻)：
 *    - 若 !finalPreKickoffLocked：必须强制拉取最后一次官方名单，对比初版名单捕获热身换人，随后永久锁定赛前名单！
 *    - 一旦 finalPreKickoffLocked === true：停止后续一切赛前自动拉取！
 */
function canReuseCachedDoc(doc, status, minutesToKickoff, forceRefresh) {
  if (!doc || forceRefresh) return false;

  if (status === 'post') {
    return Boolean(doc.postMatchArchived && doc.home && doc.home.isOfficial && doc.away && doc.away.isOfficial);
  }

  if (status === 'in') {
    return Boolean(doc.finalPreKickoffLocked && Date.now() - (doc.fetchedAtMs || 0) < 5 * 60 * 1000);
  }

  if (minutesToKickoff <= FINAL_LINEUP_CUTOFF_MINUTES) {
    return Boolean(doc.finalPreKickoffLocked);
  }

  const bothConfirmed = Boolean(doc.home && doc.home.isOfficial && doc.away && doc.away.isOfficial);
  if (bothConfirmed) return true;
  return Date.now() - (doc.fetchedAtMs || 0) < 60 * 1000;
}

async function handleGetMatchLineup(event) {
  const matchId = String((event && event.matchId) || '').replace(/[^0-9a-zA-Z_-]/g, '');
  const leagueId = String((event && event.leagueId) || '').trim();
  const kickoffUtc = String((event && event.kickoffUtc) || '').trim();
  const status = String((event && event.status) || 'pre').trim();
  const homeClubId = String((event && event.homeClubId) || '').trim();
  const awayClubId = String((event && event.awayClubId) || '').trim();
  const forceRefresh = Boolean(event && event.forceRefresh);

  if (!matchId || !VALID_LEAGUES.has(leagueId)) {
    return { ok: false, error: '比赛参数不合法' };
  }

  const kickoffTs = Date.parse(kickoffUtc);
  const minutesToKickoff = Number.isFinite(kickoffTs)
    ? Math.round((kickoffTs - Date.now()) / 60000)
    : 9999;

  if (status === 'pre' && minutesToKickoff > PRE_KICKOFF_PROBE_MINUTES && !forceRefresh) {
    return {
      ok: true,
      phase: 'far_pre',
      minutesToKickoff,
      finalPreKickoffLocked: false,
      finalLockedAt: null,
      fetchedAt: formatBjTime(),
      home: null,
      away: null,
      initialHomeStarterIds: null,
      initialAwayStarterIds: null,
    };
  }

  await ensureCollection(LINEUP_COLLECTION);
  const docId = `m_${matchId}`;
  let existing = null;
  try {
    const got = await db.collection(LINEUP_COLLECTION).doc(docId).get();
    existing = got.data || null;
  } catch (_) {
    existing = null;
  }

  if (canReuseCachedDoc(existing, status, minutesToKickoff, forceRefresh)) {
    return {
      ok: true,
      fromCache: true,
      ...existing,
      minutesToKickoff,
    };
  }

  const isAtOrPastFinalCutoff =
    status !== 'pre' || minutesToKickoff <= FINAL_LINEUP_CUTOFF_MINUTES;
  const homeTeamNum = homeClubId.split('_')[1] || '';
  const awayTeamNum = awayClubId.split('_')[1] || '';

  try {
    const url = `${DEFAULT_UPSTREAM_ORIGIN}/apis/site/v2/sports/soccer/${leagueId}/summary?event=${matchId}`;
    const raw = await fetchJsonHttps(url, 7500);
    const rosters = Array.isArray(raw && raw.rosters) ? raw.rosters : [];

    const homeNode =
      rosters.find((r) => r && r.homeAway === 'home') ||
      rosters.find((r) => String((r && r.team && r.team.id) || '') === homeTeamNum);
    const awayNode =
      rosters.find((r) => r && r.homeAway === 'away') ||
      rosters.find((r) => String((r && r.team && r.team.id) || '') === awayTeamNum);

    const homeParsed = parseSideRoster(homeNode);
    const awayParsed = parseSideRoster(awayNode);
    const nowBj = formatBjTime();

    const initialHomeStarterIds =
      (existing && existing.initialHomeStarterIds) ||
      (!isAtOrPastFinalCutoff ? starterTokenList(homeParsed) : null);
    const initialAwayStarterIds =
      (existing && existing.initialAwayStarterIds) ||
      (!isAtOrPastFinalCutoff ? starterTokenList(awayParsed) : null);

    let phase = 'awaiting_sheet';
    if (homeParsed && homeParsed.isOfficial && awayParsed && awayParsed.isOfficial) {
      phase = 'confirmed';
    } else if ((homeParsed && homeParsed.isOfficial) || (awayParsed && awayParsed.isOfficial)) {
      phase = 'partial';
    } else if (status === 'post') {
      phase = 'unavailable';
    }

    const record = {
      matchId,
      leagueId,
      phase,
      fetchedAtMs: Date.now(),
      fetchedAt: nowBj,
      finalPreKickoffLocked: isAtOrPastFinalCutoff,
      finalLockedAt: isAtOrPastFinalCutoff
        ? (existing && existing.finalLockedAt) || nowBj
        : null,
      postMatchArchived: status === 'post',
      initialHomeStarterIds,
      initialAwayStarterIds,
      home: homeParsed,
      away: awayParsed,
    };

    await db.collection(LINEUP_COLLECTION).doc(docId).set({ data: record });

    return {
      ok: true,
      fromCache: false,
      ...record,
      minutesToKickoff,
    };
  } catch (err) {
    if (existing) {
      return {
        ok: true,
        fromCache: true,
        ...existing,
        minutesToKickoff,
      };
    }
    return {
      ok: false,
      phase: 'unavailable',
      minutesToKickoff,
      finalPreKickoffLocked: false,
      finalLockedAt: null,
      fetchedAt: formatBjTime(),
      error: String((err && err.message) || err),
    };
  }
}

exports.main = async (event) => {
  // 兼容可选的云函数定时触发器
  if (event && event.Type === 'Timer') {
    return { ok: true, trigger: 'timer', serverTime: new Date().toISOString() };
  }

  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID || '';
  const action = (event && event.action) || 'ping';

  if (action === 'ping') {
    return {
      ok: true,
      openidMasked: openid ? `${openid.slice(0, 4)}***${openid.slice(-4)}` : '',
      serverTime: new Date().toISOString(),
    };
  }

  if (action === 'getMatchLineup') {
    return handleGetMatchLineup(event);
  }

  if (!openid) {
    return { ok: false, error: '无法获取微信用户身份标识' };
  }

  const docId = `u_${openid}`;

  if (action === 'getProfile') {
    await ensureCollection(PROFILE_COLLECTION);
    try {
      const res = await db.collection(PROFILE_COLLECTION).doc(docId).get();
      return {
        ok: true,
        profile: res.data || null,
      };
    } catch (_) {
      return {
        ok: true,
        profile: null,
      };
    }
  }

  if (action === 'saveProfile') {
    await ensureCollection(PROFILE_COLLECTION);
    const payload = (event && event.profile) || {};
    const record = {
      favoriteCardIds: sanitizeIdList(payload.favoriteCardIds, 200),
      pkCardIds: sanitizeIdList(payload.pkCardIds, 3),
      favoriteClubId:
        typeof payload.favoriteClubId === 'string'
          ? payload.favoriteClubId.trim().slice(0, 48)
          : '',
      updatedAt: new Date().toISOString(),
    };

    await db.collection(PROFILE_COLLECTION).doc(docId).set({
      data: record,
    });

    return {
      ok: true,
      profile: record,
    };
  }

  return {
    ok: false,
    error: `未知的操作类型: ${action}`,
  };
};
