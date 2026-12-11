const cloudData = require('../../services/cloudDataService');
const userStore = require('../../services/userStore');
const { LEAGUES, formatPrimaryName } = require('../../utils/cardTheme');
const { FORMATION_KEYS, buildBestLineupForClub } = require('../../utils/lineupBuilder');

const FIVE_LEAGUES = LEAGUES.filter((l) => l.id !== 'all');

Page({
  data: {
    loading: true,
    dataMode: 'preview',
    leagues: FIVE_LEAGUES,
    activeLeague: 'eng.1',
    clubs: [],
    selectedClubId: '',
    currentClub: null,
    coachCard: null,
    formations: FORMATION_KEYS,
    activeFormation: '4-3-3',
    starters: [],
    bench: [],
    unavailable: [],
    avgStarterOvr: 0,
    selectedSlotIdx: -1,
    isHomeFavorite: false,
    partialSquadNotice: false,
  },

  leagueCards: [],
  activeMonth: '',

  onLoad() {
    this.initPage(false);
  },

  onShow() {
    const jumpClubId = getApp().globalData.selectedTacticsClubId;
    if (jumpClubId && jumpClubId !== this.data.selectedClubId) {
      getApp().globalData.selectedTacticsClubId = '';
      const lid = this.extractLeagueId(jumpClubId);
      if (lid && lid !== this.data.activeLeague) {
        this.setData({ activeLeague: lid });
        this.loadLeagueData(lid, jumpClubId, false);
        return;
      }
      this.selectClub(jumpClubId);
    }
  },

  async onPullDownRefresh() {
    await this.loadLeagueData(this.data.activeLeague, this.data.selectedClubId, true);
    wx.stopPullDownRefresh();
  },

  extractLeagueId(clubId) {
    const m = String(clubId || '').match(/^(eng\.1|esp\.1|ita\.1|ger\.1|fra\.1)_/);
    return m ? m[1] : '';
  },

  async initPage(forceRefresh) {
    const manifestRes = await cloudData.loadManifest(forceRefresh);
    this.activeMonth =
      getApp().globalData.activeMonth ||
      (manifestRes.data && manifestRes.data.latestMonth) ||
      '';
    const profile = userStore.getProfile();
    const jumpClubId = getApp().globalData.selectedTacticsClubId || profile.favoriteClubId || '';
    getApp().globalData.selectedTacticsClubId = '';
    const initialLeague = this.extractLeagueId(jumpClubId) || 'eng.1';
    this.setData({ activeLeague: initialLeague });
    await this.loadLeagueData(initialLeague, jumpClubId, forceRefresh);
  },

  async loadLeagueData(leagueId, preferredClubId, forceRefresh) {
    this.setData({ loading: true });
    const shardRes = await cloudData.loadLeagueCardsShard(
      this.activeMonth,
      leagueId,
      forceRefresh
    );
    const clubs = ((shardRes.data && shardRes.data.clubs) || []).slice().sort(
      (a, b) => (a.rank || 99) - (b.rank || 99) || b.avgSquadOvr - a.avgSquadOvr
    );
    this.leagueCards = (shardRes.data && shardRes.data.cards) || [];

    const targetClub =
      clubs.find((c) => c.id === preferredClubId) || clubs[0] || null;

    this.setData({
      loading: false,
      dataMode: shardRes.mode,
      clubs,
    });

    if (targetClub) {
      this.selectClub(targetClub.id);
    }
  },

  selectClub(clubId) {
    const club = this.data.clubs.find((c) => c.id === clubId);
    if (!club) return;
    const clubCards = this.leagueCards.filter((c) => c.clubId === clubId);
    const coachCard = clubCards.find((c) => c.role === 'coach') || null;
    const formation =
      (coachCard && coachCard.formation) || club.formation || '4-2-3-1';
    const profile = userStore.getProfile();

    this.setData({
      selectedClubId: clubId,
      currentClub: club,
      coachCard,
      activeFormation: FORMATION_KEYS.includes(formation) ? formation : '4-2-3-1',
      selectedSlotIdx: -1,
      isHomeFavorite: profile.favoriteClubId === clubId,
    });

    this.rebuildLineup(clubId, this.data.activeFormation);
  },

  rebuildLineup(clubId, formationKey) {
    const clubPlayers = this.leagueCards.filter(
      (c) => c.clubId === clubId && c.role === 'player'
    );
    const res = buildBestLineupForClub(clubPlayers, formationKey);
    const starters = res.starters.map((item, idx) => ({
      ...item,
      idx,
      shortLabel: formatPrimaryName(item.player),
    }));
    const bench = res.bench.map((p) => ({
      ...p,
      shortLabel: formatPrimaryName(p),
    }));
    const unavailable = res.unavailable.map((p) => ({
      ...p,
      shortLabel: formatPrimaryName(p),
    }));

    this.setData({
      activeFormation: res.formation,
      starters,
      bench,
      unavailable,
      avgStarterOvr: res.avgStarterOvr || (this.data.currentClub && this.data.currentClub.avgSquadOvr) || 0,
      selectedSlotIdx: -1,
      partialSquadNotice: this.data.dataMode === 'preview' && starters.length < 11,
    });
  },

  onSelectLeague(e) {
    const lid = e.currentTarget.dataset.id;
    if (!lid || lid === this.data.activeLeague) return;
    this.setData({ activeLeague: lid });
    this.loadLeagueData(lid, '', false);
  },

  onSelectClub(e) {
    const cid = e.currentTarget.dataset.id;
    if (!cid || cid === this.data.selectedClubId) return;
    this.selectClub(cid);
  },

  onSelectFormation(e) {
    const fmt = e.currentTarget.dataset.fmt;
    if (!fmt || fmt === this.data.activeFormation) return;
    this.rebuildLineup(this.data.selectedClubId, fmt);
  },

  onResetBestLineup() {
    this.rebuildLineup(this.data.selectedClubId, this.data.activeFormation);
    wx.showToast({ title: '已恢复最佳健康首发', icon: 'none' });
  },

  onTapStarter(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    if (this.data.selectedSlotIdx === idx) {
      const target = this.data.starters[idx];
      if (target && target.player) {
        this.openCardDetail(target.player.id);
      }
      return;
    }
    this.setData({ selectedSlotIdx: idx });
  },

  onInspectSelectedStarter() {
    const target = this.data.starters[this.data.selectedSlotIdx];
    if (target && target.player) {
      this.openCardDetail(target.player.id);
    }
  },

  onTapBenchPlayer(e) {
    const benchIdx = Number(e.currentTarget.dataset.idx);
    const benchPlayer = this.data.bench[benchIdx];
    if (!benchPlayer) return;

    // 若当前在球场上选中了某个位置，点击替补直接完成换人演练
    if (this.data.selectedSlotIdx >= 0) {
      const starters = this.data.starters.slice();
      const bench = this.data.bench.slice();
      const oldStarter = starters[this.data.selectedSlotIdx];
      if (oldStarter) {
        starters[this.data.selectedSlotIdx] = {
          ...oldStarter,
          player: benchPlayer,
          shortLabel: benchPlayer.shortLabel,
        };
        bench[benchIdx] = {
          ...oldStarter.player,
          shortLabel: oldStarter.shortLabel,
        };
        const avgStarterOvr = Number(
          (
            starters.reduce((s, it) => s + it.player.ovr, 0) / starters.length
          ).toFixed(1)
        );
        this.setData({
          starters,
          bench,
          avgStarterOvr,
          selectedSlotIdx: -1,
        });
        wx.showToast({ title: `已换上 ${benchPlayer.shortLabel}`, icon: 'none' });
        return;
      }
    }

    this.openCardDetail(benchPlayer.id);
  },

  onTapCoach() {
    if (this.data.coachCard) {
      this.openCardDetail(this.data.coachCard.id);
    }
  },

  onTapUnavailable(e) {
    const id = e.currentTarget.dataset.id;
    if (id) this.openCardDetail(id);
  },

  onSetHomeClub() {
    if (!this.data.selectedClubId) return;
    userStore.setFavoriteClub(this.data.selectedClubId);
    this.setData({ isHomeFavorite: true });
    wx.showToast({ title: '已设为默认战术主队', icon: 'none' });
  },

  openCardDetail(cardId) {
    wx.navigateTo({
      url: `/pages/card-detail/index?id=${encodeURIComponent(cardId)}&month=${encodeURIComponent(
        this.activeMonth
      )}`,
    });
  },

  onShareAppMessage() {
    const club = this.data.currentClub;
    return {
      title: club
        ? `${club.nameZh} (${this.data.activeFormation}) 首发阵容战术沙盘`
        : '96队绿茵阵容战术沙盘',
      path: '/pages/tactics/index',
    };
  },
});
