const cloudConfig = require('../config/cloudConfig');
const bootstrapMock = require('../mock/bootstrap');

const memoryCache = {};
const cardIndex = {};

function indexCards(cards) {
  if (!Array.isArray(cards)) return;
  for (const c of cards) {
    if (!c || !c.id) continue;
    const prev = cardIndex[c.id];
    // 完整卡片（带 scoutReport 或 history）优先覆盖轻量摘要
    if (!prev || c.scoutReport || (c.history && c.history.length)) {
      cardIndex[c.id] = c;
    }
  }
}

// 预热内置精选数据包索引，保证任意页面冷启动或分享直达详情页时立刻可读
(function warmBootstrapIndex() {
  const ov = bootstrapMock.overview || {};
  indexCards(ov.starPlayers);
  indexCards(ov.starCoaches);
  indexCards(ov.inFormCards);
  indexCards(ov.topRisers);
  indexCards(ov.topContributors);
  indexCards(ov.topCoaches);
  indexCards(ov.injuryList);
  indexCards(ov.suspensionList);
  const byLg = bootstrapMock.previewCardsByLeague || {};
  Object.keys(byLg).forEach((lid) => indexCards(byLg[lid]));
})();

function isCloudStorageConfigured() {
  const envId = (cloudConfig.CLOUD_ENV_ID || '').trim();
  const bucketBase = (cloudConfig.CLOUD_BUCKET_BASE || '').trim();
  return Boolean(wx.cloud && envId && bucketBase);
}

function getDataSourceMode() {
  return isCloudStorageConfigured() ? 'cloud' : 'preview';
}

function readLocalCache(cacheKey) {
  if (memoryCache[cacheKey]) {
    const entry = memoryCache[cacheKey];
    if (Date.now() - entry.ts < (cloudConfig.CACHE_TTL_MS || 1800000)) {
      return entry.data;
    }
  }
  try {
    const stored = wx.getStorageSync(`gp_cache_${cacheKey}`);
    if (stored && stored.ts && Date.now() - stored.ts < (cloudConfig.CACHE_TTL_MS || 1800000)) {
      memoryCache[cacheKey] = stored;
      return stored.data;
    }
  } catch (_) {}
  return null;
}

function writeLocalCache(cacheKey, data) {
  const entry = { ts: Date.now(), data };
  memoryCache[cacheKey] = entry;
  try {
    // 仅缓存中小分片，避免占用超过微信 10MB 本地 Storage 上限
    const approxSize = JSON.stringify(data).length;
    if (approxSize < 650 * 1024) {
      wx.setStorageSync(`gp_cache_${cacheKey}`, entry);
    }
  } catch (_) {}
}

/**
 * 通过微信云开发 wx.cloud.downloadFile 直接拉取云存储 JSON 分片
 * 优势：走微信私有云通道，完全免配置 request 合法域名、免买服务器、免 ICP 域名备案
 */
function downloadCloudJson(relPath, forceRefresh) {
  const cleanRel = relPath.replace(/^\/+/, '');
  const cacheKey = cleanRel.replace(/[^a-zA-Z0-9_.-]/g, '_');
  if (!forceRefresh) {
    const hit = readLocalCache(cacheKey);
    if (hit) return Promise.resolve(hit);
  }

  const bucketBase = (cloudConfig.CLOUD_BUCKET_BASE || '').trim().replace(/\/+$/, '');
  const prefix = (cloudConfig.CLOUD_STORAGE_PREFIX || 'football-data/v1').replace(/^\/+|\/+$/g, '');
  const fileID = `${bucketBase}/${prefix}/${cleanRel}`;

  return new Promise((resolve, reject) => {
    wx.cloud.downloadFile({
      fileID,
      success(res) {
        try {
          const fs = wx.getFileSystemManager();
          const rawText = fs.readFileSync(res.tempFilePath, 'utf8');
          const parsed = JSON.parse(rawText);
          writeLocalCache(cacheKey, parsed);
          resolve(parsed);
        } catch (parseErr) {
          reject(parseErr);
        }
      },
      fail(err) {
        reject(err);
      },
    });
  });
}

async function loadManifest(forceRefresh = false) {
  if (isCloudStorageConfigured()) {
    try {
      const data = await downloadCloudJson('manifest.json', forceRefresh);
      return { data, mode: 'cloud' };
    } catch (err) {
      console.warn('[CloudData] 云存储 manifest 拉取失败，自动回退内置数据包:', err);
    }
  }
  return { data: bootstrapMock.manifest, mode: 'preview' };
}

async function loadMonthOverview(month, forceRefresh = false) {
  const targetMonth = month || bootstrapMock.manifest.latestMonth;
  if (isCloudStorageConfigured()) {
    try {
      const data = await downloadCloudJson(`months/${targetMonth}/overview.json`, forceRefresh);
      indexCards(data.starPlayers);
      indexCards(data.starCoaches);
      indexCards(data.inFormCards);
      indexCards(data.topRisers);
      indexCards(data.topContributors);
      indexCards(data.topCoaches);
      indexCards(data.injuryList);
      indexCards(data.suspensionList);
      return { data, mode: 'cloud' };
    } catch (err) {
      console.warn('[CloudData] overview 拉取失败，回退内置数据包:', err);
    }
  }
  return { data: bootstrapMock.overview, mode: 'preview' };
}

async function loadLeagueCardsShard(month, leagueId, forceRefresh = false) {
  const targetMonth = month || bootstrapMock.manifest.latestMonth;
  if (leagueId === 'all') {
    const lids = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'];
    const shards = await Promise.all(
      lids.map((lid) => loadLeagueCardsShard(targetMonth, lid, forceRefresh))
    );
    const mergedCards = [];
    const mergedClubs = [];
    let anyCloud = false;
    shards.forEach((s) => {
      if (s.mode === 'cloud') anyCloud = true;
      if (s.data && Array.isArray(s.data.cards)) mergedCards.push(...s.data.cards);
      if (s.data && Array.isArray(s.data.clubs)) mergedClubs.push(...s.data.clubs);
    });
    mergedCards.sort((a, b) => b.ovr - a.ovr || (b.formScore || 0) - (a.formScore || 0));
    return {
      data: { month: targetMonth, leagueId: 'all', clubs: mergedClubs, cards: mergedCards },
      mode: anyCloud ? 'cloud' : 'preview',
    };
  }

  if (isCloudStorageConfigured()) {
    try {
      const data = await downloadCloudJson(
        `months/${targetMonth}/league_${leagueId}.json`,
        forceRefresh
      );
      indexCards(data.cards);
      return { data, mode: 'cloud' };
    } catch (err) {
      console.warn(`[CloudData] league_${leagueId} 拉取失败，回退内置数据包:`, err);
    }
  }

  const fallbackCards = (bootstrapMock.previewCardsByLeague || {})[leagueId] || [];
  const fallbackClubs = (bootstrapMock.manifest.clubs || []).filter(
    (c) => c.leagueId === leagueId
  );
  indexCards(fallbackCards);
  return {
    data: {
      month: bootstrapMock.manifest.latestMonth,
      leagueId,
      clubs: fallbackClubs,
      cards: fallbackCards,
    },
    mode: 'preview',
  };
}

async function loadLeagueHub(forceRefresh = false) {
  if (isCloudStorageConfigured()) {
    try {
      const data = await downloadCloudJson('leagues/hub.json', forceRefresh);
      return { data, mode: 'cloud' };
    } catch (err) {
      console.warn('[CloudData] leagues/hub.json 拉取失败，回退内置数据包:', err);
    }
  }
  return { data: bootstrapMock.hub, mode: 'preview' };
}

async function loadLeagueMatches(leagueId, forceRefresh = false) {
  if (isCloudStorageConfigured() && leagueId && leagueId !== 'all') {
    try {
      const data = await downloadCloudJson(`leagues/matches_${leagueId}.json`, forceRefresh);
      return { matches: data.matches || [], mode: 'cloud' };
    } catch (_) {}
  }
  const all = (bootstrapMock.hub && bootstrapMock.hub.recentAndUpcomingMatches) || [];
  const filtered =
    !leagueId || leagueId === 'all' ? all : all.filter((m) => m.leagueId === leagueId);
  return { matches: filtered, mode: 'preview' };
}

function inferLeagueFromCardId(cardId) {
  if (!cardId) return null;
  const m = String(cardId).match(/_(eng\.1|esp\.1|ita\.1|ger\.1|fra\.1)_/);
  return m ? m[1] : null;
}

async function getCardById(cardId, month) {
  if (!cardId) return null;
  const hit = cardIndex[cardId];
  if (hit && hit.scoutReport) {
    return hit;
  }
  const lid = (hit && hit.leagueId) || inferLeagueFromCardId(cardId);
  if (lid) {
    await loadLeagueCardsShard(month, lid, false);
  }
  return cardIndex[cardId] || hit || null;
}

async function getCardsByIds(cardIds, month) {
  if (!Array.isArray(cardIds) || !cardIds.length) return [];
  const results = [];
  for (const id of cardIds) {
    const c = await getCardById(id, month);
    if (c) results.push(c);
  }
  return results;
}

module.exports = {
  getDataSourceMode,
  isCloudStorageConfigured,
  loadManifest,
  loadMonthOverview,
  loadLeagueCardsShard,
  loadLeagueHub,
  loadLeagueMatches,
  getCardById,
  getCardsByIds,
};
