const cloudData = require('../../services/cloudDataService');
const matchLineupService = require('../../services/matchLineupService');
const { LEAGUES } = require('../../utils/cardTheme');

const FIVE_LEAGUES = LEAGUES.filter((l) => l.id !== 'all');

Page({
  data: {
    loading: true,
    leagues: FIVE_LEAGUES,
    activeLeague: 'eng.1',
    activeTab: 'standings', // 'standings' | 'leaders' | 'matches'
    standingScope: 'total', // 'total' | 'home' | 'away'
    leaderType: 'scorers', // 'scorers' | 'assisters' | 'contributors' | 'discipline'
    matchFilter: 'post', // 'post' | 'pre'
    pureStats: null,
    standingRows: [],
    leaderRows: [],
    matchRows: [],
    expandedMatchId: '',
    matchDetailSubTab: 'lineup', // 'lineup' | 'stats'
    activeMatchLineup: null,
    lineupLoading: false,
    lineupBadgesById: {},
  },

  hubData: null,
  leagueMatchesCache: {},
  scheduleTimer: null,

  onLoad() {
    this.fetchHub(false);
  },

  onShow() {
    this.scheduleNextLineupMilestone();
  },

  onHide() {
    this.clearLineupTimer();
  },

  onUnload() {
    this.clearLineupTimer();
  },

  clearLineupTimer() {
    if (this.scheduleTimer) {
      clearTimeout(this.scheduleTimer);
      this.scheduleTimer = null;
    }
  },

  async onPullDownRefresh() {
    this.leagueMatchesCache = {};
    await this.fetchHub(true);
    wx.stopPullDownRefresh();
  },

  getActiveMonth() {
    return (
      getApp().globalData.activeMonth ||
      (this.hubData && this.hubData.basedOnCardMonth) ||
      ''
    );
  },

  async fetchHub(forceRefresh) {
    this.setData({ loading: true });
    const res = await cloudData.loadLeagueHub(forceRefresh);
    this.hubData = res.data || {};
    this.setData({ loading: false });
    await this.refreshCurrentLeagueView(forceRefresh);
  },

  async refreshCurrentLeagueView(forceRefresh) {
    const lid = this.data.activeLeague;
    const hubs = (this.hubData && this.hubData.leagueHubs) || {};
    const lh = hubs[lid] || {};
    const st = lh.standings || {};
    const sl = lh.seasonLeaders || {};

    const standingRows = st[this.data.standingScope] || [];
    const leaderRows = (sl[this.data.leaderType] || []).map((r, idx) => {
      let mainVal = `${r.goals} 球`;
      let subVal = r.penalties ? `含点球 ${r.penalties}` : `总评 ${r.ovr}`;
      if (this.data.leaderType === 'assisters') {
        mainVal = `${r.assists} 助`;
        subVal = `${r.goals} 进球`;
      } else if (this.data.leaderType === 'contributors') {
        mainVal = `${(r.goals || 0) + (r.assists || 0)} 球`;
        subVal = `${r.goals}球 ${r.assists}助`;
      } else if (this.data.leaderType === 'discipline') {
        mainVal = `${r.yellowCards}黄 ${r.redCards}红`;
        subVal = r.position;
      }
      return {
        ...r,
        rankNum: idx + 1,
        mainVal,
        subVal,
      };
    });

    if (!this.leagueMatchesCache[lid] || forceRefresh) {
      const mRes = await cloudData.loadLeagueMatches(lid, forceRefresh);
      this.leagueMatchesCache[lid] = mRes.matches || [];
    }

    const allMatches = this.leagueMatchesCache[lid] || [];
    const matchRows = allMatches
      .filter((m) => (this.data.matchFilter === 'post' ? m.status === 'post' : m.status !== 'post'))
      .sort((a, b) => {
        const ka = `${a.dateBj} ${a.timeBj}`;
        const kb = `${b.dateBj} ${b.timeBj}`;
        return this.data.matchFilter === 'post' ? kb.localeCompare(ka) : ka.localeCompare(kb);
      })
      .slice(0, 40)
      .map((m) => {
        const stObj = m.stats;
        const statBars = stObj
          ? [
              {
                label: '控球率%',
                home: stObj.possession[0],
                away: stObj.possession[1],
                homePct: stObj.possession[0],
              },
              {
                label: '射门次数',
                home: stObj.shots[0],
                away: stObj.shots[1],
                homePct:
                  stObj.shots[0] + stObj.shots[1] > 0
                    ? Math.round((stObj.shots[0] / (stObj.shots[0] + stObj.shots[1])) * 100)
                    : 50,
              },
              {
                label: '射正球门',
                home: stObj.shotsOnTarget[0],
                away: stObj.shotsOnTarget[1],
                homePct:
                  stObj.shotsOnTarget[0] + stObj.shotsOnTarget[1] > 0
                    ? Math.round(
                        (stObj.shotsOnTarget[0] /
                          (stObj.shotsOnTarget[0] + stObj.shotsOnTarget[1])) *
                          100
                      )
                    : 50,
              },
              {
                label: '角球统计',
                home: stObj.corners[0],
                away: stObj.corners[1],
                homePct:
                  stObj.corners[0] + stObj.corners[1] > 0
                    ? Math.round((stObj.corners[0] / (stObj.corners[0] + stObj.corners[1])) * 100)
                    : 50,
              },
            ]
          : [];
        return {
          ...m,
          statBars,
        };
      });

    this.setData({
      pureStats: lh.pureStats || null,
      standingRows,
      leaderRows,
      matchRows,
    });

    await this.probeImminentMatchesAndSchedule();
  },

  /**
   * 自动探测进入 [T-85m .. 开赛] 窗口的临场赛事，并在精确的 T-15m (开赛前 15 分钟) 执行最后一次拉取与封盘锁定
   */
  async probeImminentMatchesAndSchedule() {
    const lid = this.data.activeLeague;
    const allMatches = this.leagueMatchesCache[lid] || [];
    const imminent = allMatches
      .filter((m) => {
        if (m.status === 'in') return true;
        if (m.status !== 'pre') return false;
        const mins = matchLineupService.getMinutesToKickoff(m);
        return mins >= -30 && mins <= matchLineupService.PRE_KICKOFF_PROBE_MINUTES;
      })
      .slice(0, 6);

    if (imminent.length > 0) {
      const month = this.getActiveMonth();
      const nextBadges = { ...this.data.lineupBadgesById };
      for (const m of imminent) {
        const snap = await matchLineupService.loadMatchOfficialLineup(m, month, false);
        if (snap.anyConfirmed) {
          const heavyRot =
            snap.home.severity === 'heavy_rotation' || snap.away.severity === 'heavy_rotation';
          nextBadges[m.id] = {
            text: snap.warmupSwaps.length
              ? '热身换人'
              : heavyRot
              ? '主力轮换'
              : snap.bothConfirmed && snap.finalLocked
              ? '终版首发'
              : snap.bothConfirmed
              ? '官方首发'
              : '单方首发',
            tone: snap.warmupSwaps.length ? 'danger' : heavyRot ? 'warn' : 'ok',
          };
        }
        if (this.data.expandedMatchId === m.id) {
          this.setData({ activeMatchLineup: snap });
        }
      }
      this.setData({ lineupBadgesById: nextBadges });
    }

    this.scheduleNextLineupMilestone();
  },

  scheduleNextLineupMilestone() {
    this.clearLineupTimer();
    const lid = this.data.activeLeague;
    const allMatches = this.leagueMatchesCache[lid] || [];
    const delayMs = matchLineupService.getNextPreKickoffScheduleDelayMs(allMatches);
    if (delayMs !== null) {
      this.scheduleTimer = setTimeout(() => {
        this.probeImminentMatchesAndSchedule();
      }, delayMs);
    }
  },

  onSelectLeague(e) {
    const lid = e.currentTarget.dataset.id;
    if (!lid || lid === this.data.activeLeague) return;
    this.setData({ activeLeague: lid, expandedMatchId: '', activeMatchLineup: null });
    this.refreshCurrentLeagueView(false);
  },

  onSwitchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (!tab || tab === this.data.activeTab) return;
    this.setData({ activeTab: tab });
  },

  onSwitchStandingScope(e) {
    const scope = e.currentTarget.dataset.scope;
    if (!scope || scope === this.data.standingScope) return;
    this.setData({ standingScope: scope });
    this.refreshCurrentLeagueView(false);
  },

  onSwitchLeaderType(e) {
    const type = e.currentTarget.dataset.type;
    if (!type || type === this.data.leaderType) return;
    this.setData({ leaderType: type });
    this.refreshCurrentLeagueView(false);
  },

  onSwitchMatchFilter(e) {
    const filter = e.currentTarget.dataset.filter;
    if (!filter || filter === this.data.matchFilter) return;
    this.setData({ matchFilter: filter, expandedMatchId: '', activeMatchLineup: null });
    this.refreshCurrentLeagueView(false);
  },

  async onToggleMatchExpand(e) {
    const mid = e.currentTarget.dataset.id;
    if (this.data.expandedMatchId === mid) {
      this.setData({ expandedMatchId: '', activeMatchLineup: null });
      return;
    }
    const targetMatch = this.data.matchRows.find((m) => m.id === mid);
    this.setData({
      expandedMatchId: mid,
      matchDetailSubTab: 'lineup',
      lineupLoading: true,
      activeMatchLineup: null,
    });
    if (targetMatch) {
      const snap = await matchLineupService.loadMatchOfficialLineup(
        targetMatch,
        this.getActiveMonth(),
        false
      );
      if (this.data.expandedMatchId === mid) {
        this.setData({ activeMatchLineup: snap, lineupLoading: false });
      }
    } else {
      this.setData({ lineupLoading: false });
    }
  },

  onSwitchMatchSubTab(e) {
    const sub = e.currentTarget.dataset.sub;
    if (!sub || sub === this.data.matchDetailSubTab) return;
    this.setData({ matchDetailSubTab: sub });
  },

  async onForceProbeLineup() {
    const mid = this.data.expandedMatchId;
    const targetMatch = this.data.matchRows.find((m) => m.id === mid);
    if (!targetMatch || this.data.lineupLoading) return;
    this.setData({ lineupLoading: true });
    const snap = await matchLineupService.loadMatchOfficialLineup(
      targetMatch,
      this.getActiveMonth(),
      true
    );
    if (this.data.expandedMatchId === mid) {
      this.setData({ activeMatchLineup: snap, lineupLoading: false });
      wx.showToast({
        title: snap.bothConfirmed
          ? '已同步官方首发'
          : snap.cloudGatewayReady
          ? '官方名单暂未提报'
          : '请先配置云函数环境',
        icon: 'none',
      });
    }
  },

  onTapClubTactics(e) {
    const clubId = e.currentTarget.dataset.clubid;
    if (!clubId) return;
    getApp().globalData.selectedTacticsClubId = clubId;
    wx.switchTab({ url: '/pages/tactics/index' });
  },

  onTapLeaderCard(e) {
    const cardId = e.currentTarget.dataset.cardid;
    if (!cardId) return;
    const month = this.getActiveMonth();
    wx.navigateTo({
      url: `/pages/card-detail/index?id=${encodeURIComponent(cardId)}&month=${encodeURIComponent(month)}`,
    });
  },

  onShareAppMessage() {
    return {
      title: '五大联赛实时积分榜、官方首发与赛程统计',
      path: '/pages/leagues/index',
    };
  },
});
