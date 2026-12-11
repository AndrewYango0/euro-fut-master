const cloudConfig = require('../config/cloudConfig');

const STORAGE_KEY = 'green_pitch_user_profile_v1';

let state = {
  favoriteCardIds: [],
  pkCardIds: [],
  favoriteClubId: 'eng.1_359',
  updatedAt: '',
  cloudSynced: false,
};

function initLocalProfile() {
  try {
    const cached = wx.getStorageSync(STORAGE_KEY);
    if (cached && typeof cached === 'object') {
      state = {
        favoriteCardIds: Array.isArray(cached.favoriteCardIds) ? cached.favoriteCardIds : [],
        pkCardIds: Array.isArray(cached.pkCardIds) ? cached.pkCardIds.slice(0, 3) : [],
        favoriteClubId: cached.favoriteClubId || 'eng.1_359',
        updatedAt: cached.updatedAt || '',
        cloudSynced: Boolean(cached.cloudSynced),
      };
    }
  } catch (_) {
    // ignore storage read error
  }
  return getProfile();
}

function persistLocal() {
  state.updatedAt = new Date().toISOString();
  try {
    wx.setStorageSync(STORAGE_KEY, state);
  } catch (_) {
    // ignore storage quota error
  }
}

function getProfile() {
  return {
    favoriteCardIds: [...state.favoriteCardIds],
    pkCardIds: [...state.pkCardIds],
    favoriteClubId: state.favoriteClubId,
    updatedAt: state.updatedAt,
    cloudSynced: state.cloudSynced,
  };
}

function isFavoriteCard(cardId) {
  return state.favoriteCardIds.includes(cardId);
}

function isInPk(cardId) {
  return state.pkCardIds.includes(cardId);
}

function toggleFavoriteCard(cardId) {
  if (!cardId) return false;
  const idx = state.favoriteCardIds.indexOf(cardId);
  let added = false;
  if (idx >= 0) {
    state.favoriteCardIds.splice(idx, 1);
  } else {
    state.favoriteCardIds.unshift(cardId);
    added = true;
  }
  persistLocal();
  void pushProfileToCloud();
  return added;
}

function togglePkCard(cardId) {
  if (!cardId) return { ok: false, inPk: false, reason: '无效卡片' };
  const idx = state.pkCardIds.indexOf(cardId);
  if (idx >= 0) {
    state.pkCardIds.splice(idx, 1);
    persistLocal();
    void pushProfileToCloud();
    return { ok: true, inPk: false };
  }
  if (state.pkCardIds.length >= 3) {
    return { ok: false, inPk: false, reason: '同屏最多对比 3 张角色卡' };
  }
  state.pkCardIds.push(cardId);
  persistLocal();
  void pushProfileToCloud();
  return { ok: true, inPk: true };
}

function clearPkCards() {
  state.pkCardIds = [];
  persistLocal();
  void pushProfileToCloud();
}

function setFavoriteClub(clubId) {
  if (!clubId) return;
  state.favoriteClubId = clubId;
  persistLocal();
  void pushProfileToCloud();
}

async function pullProfileFromCloud() {
  if (!wx.cloud || !(cloudConfig.CLOUD_ENV_ID || '').trim()) {
    return { ok: false, reason: '未启用云环境' };
  }
  try {
    const res = await wx.cloud.callFunction({
      name: cloudConfig.GATEWAY_FUNCTION_NAME || 'footballGateway',
      data: { action: 'getProfile' },
    });
    const remote = res && res.result && res.result.profile;
    if (remote) {
      const mergedFavs = Array.from(
        new Set([...(remote.favoriteCardIds || []), ...state.favoriteCardIds])
      ).slice(0, 200);
      const mergedPk =
        state.pkCardIds.length > 0
          ? state.pkCardIds
          : Array.isArray(remote.pkCardIds)
          ? remote.pkCardIds.slice(0, 3)
          : [];
      state.favoriteCardIds = mergedFavs;
      state.pkCardIds = mergedPk;
      if (remote.favoriteClubId && state.favoriteClubId === 'eng.1_359') {
        state.favoriteClubId = remote.favoriteClubId;
      }
      state.cloudSynced = true;
      persistLocal();
    }
    return { ok: true, profile: getProfile() };
  } catch (err) {
    return { ok: false, reason: String((err && err.message) || err) };
  }
}

async function pushProfileToCloud() {
  if (!wx.cloud || !(cloudConfig.CLOUD_ENV_ID || '').trim()) {
    return { ok: false, reason: '未启用云环境' };
  }
  try {
    await wx.cloud.callFunction({
      name: cloudConfig.GATEWAY_FUNCTION_NAME || 'footballGateway',
      data: {
        action: 'saveProfile',
        profile: {
          favoriteCardIds: state.favoriteCardIds,
          pkCardIds: state.pkCardIds,
          favoriteClubId: state.favoriteClubId,
        },
      },
    });
    state.cloudSynced = true;
    try {
      wx.setStorageSync(STORAGE_KEY, state);
    } catch (_) {}
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: String((err && err.message) || err) };
  }
}

module.exports = {
  initLocalProfile,
  getProfile,
  isFavoriteCard,
  isInPk,
  toggleFavoriteCard,
  togglePkCard,
  clearPkCards,
  setFavoriteClub,
  pullProfileFromCloud,
  pushProfileToCloud,
};
