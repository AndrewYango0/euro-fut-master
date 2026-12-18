import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CustomExperienceRule,
  DiscrepancyLevel,
  LeagueId,
  MatchReviewRecord,
  SavedSimSlip,
  SimMatchSelection,
  SimOutcomeCode,
  SystemLogCategory,
  SystemLogLevel,
  SystemLogOrigin,
  UserMatchReviewNote,
} from '../types/football';

export const STORAGE_KEY = 'euro_fut_master_prefs_v2';
export const BACKUP_SCHEMA = 'euro-fut-master-backup';
export const BACKUP_VERSION = 3;

export type ThemeMode = 'light' | 'dark';

export type ActiveTab =
  | 'matches'
  | 'euro'
  | 'leagues'
  | 'simulator'
  | 'review'
  | 'weekly'
  | 'explorer'
  | 'trends'
  | 'formations'
  | 'tactics'
  | 'pk'
  | 'logs';

export type MatchCenterStatusScope = 'focus' | 'pre' | 'in' | 'post' | 'pinned';
export type OddsViewMode = 'euro' | 'asian' | 'ou';
export type TickerScope = 'featured' | 'pinned' | LeagueId;
export type SimSubTab = 'ai' | 'slip' | 'backtest' | 'calendar';
export type LeagueDbSubTab = 'standings' | 'monteCarlo' | 'fixtures' | 'players' | 'deepStats';
export type StandingsScope = 'total' | 'home' | 'away';
export type PlayerBoardType = 'scorers' | 'assisters' | 'contributors' | 'discipline';
export type ReviewSubTab = 'daily' | 'causes' | 'experience' | 'clubs';
export type ReviewDiscrepancyFilter = 'all' | 'discrepancy_only' | 'miss_only' | DiscrepancyLevel;
export type ReviewSnapshotScope = 'all' | 'frozen_only';
export type TeamFormationsViewMode = 'cards' | 'table' | 'grouped';
export type TeamFormationsSortBy = 'rank' | 'stability' | 'ovr' | 'winRate' | 'rotation';
export type TeamFormationsBacklineFilter = 'all' | '4后卫体系' | '3中卫体系' | '5后卫体系';
export type LogCenterSubTab = 'all' | SystemLogCategory;
export type LogCenterLevelFilter = 'all' | SystemLogLevel;
export type LogCenterOriginFilter = 'all' | SystemLogOrigin;
export type LogCenterTimeRange = 'all' | '1h' | '24h' | '7d';
export type ImportMode = 'merge' | 'replace';

export interface MatchCenterPrefs {
  statusScope: MatchCenterStatusScope;
  selectedDate: string;
  activeLeagues: LeagueId[];
  oddsMode: OddsViewMode;
  showRank: boolean;
  showCards: boolean;
  hiddenMatchIds: string[];
  miniLeague: LeagueId;
}

export interface SimSettingsPrefs {
  subTab: SimSubTab;
  slipPoolScope: 'pre' | 'recent_post';
  leagueFilter: 'all' | LeagueId;
  passTypes: number[];
  multiplier: number;
}

export interface TacticalBoardPrefs {
  selectedLeague: LeagueId;
  selectedClubId: string | null;
  overrideFormation: string | null;
  excludeUnavailable: boolean;
}

export interface LeagueDbPrefs {
  selectedLeague: LeagueId;
  subTab: LeagueDbSubTab;
  standingsScope: StandingsScope;
  playerBoard: PlayerBoardType;
}

export interface ReviewCenterPrefs {
  subTab: ReviewSubTab;
  selectedDate: string; // 'latest' | 'all' | 'YYYY-MM-DD'
  leagueFilter: 'all' | LeagueId;
  discrepancyFilter: ReviewDiscrepancyFilter;
  causeFilter: string; // 'all' or error cause code
  snapshotScope?: ReviewSnapshotScope; // 'all' | 'frozen_only'
}

export interface TeamFormationsPrefs {
  leagueFilter: 'all' | LeagueId;
  formationFilter: string; // 'all' or specific formation e.g. '4-2-3-1'
  backlineFilter: TeamFormationsBacklineFilter;
  viewMode: TeamFormationsViewMode;
  sortBy: TeamFormationsSortBy;
  selectedClubId: string | null;
  onlyFavorites: boolean;
}

export interface LogCenterPrefs {
  subTab: LogCenterSubTab;
  levelFilter: LogCenterLevelFilter;
  originFilter: LogCenterOriginFilter;
  leagueFilter: 'all' | LeagueId;
  timeRange: LogCenterTimeRange;
}

export interface UserPreferencesState {
  themeMode: ThemeMode;
  pinnedMatchIds: string[];
  favoriteClubIds: string[];
  favoriteCardIds: string[];
  savedSlips: SavedSimSlip[];
  // Persistent Post-Match AI Comparison Snapshots, Notes & Custom Experience Rules
  savedLiveReviews: Record<string, MatchReviewRecord>;
  userReviewNotes: Record<string, UserMatchReviewNote>;
  customExperienceRules: CustomExperienceRule[];
  // Extended persistent workspace states
  activeTab: ActiveTab;
  selectedMonth: string;
  autoRefreshLive: boolean;
  comparedCardIds: string[];
  simSelections: Record<string, SimMatchSelection>;
  simSettings: SimSettingsPrefs;
  matchCenter: MatchCenterPrefs;
  tickerScope: TickerScope;
  tacticalBoard: TacticalBoardPrefs;
  teamFormations: TeamFormationsPrefs;
  leagueDb: LeagueDbPrefs;
  reviewCenter: ReviewCenterPrefs;
  logCenter: LogCenterPrefs;
  updatedAt: number;
}

export interface EuroFutBackupPayload {
  schema: typeof BACKUP_SCHEMA;
  version: typeof BACKUP_VERSION;
  appName: 'EURO FUT MASTER';
  exportedAt: string;
  updatedAt: number;
  data: UserPreferencesState;
}

export interface PrefsSummary {
  pinnedMatches: number;
  favoriteClubs: number;
  favoriteCards: number;
  savedSlips: number;
  simDrafts: number;
  hiddenMatches: number;
  comparedCards: number;
  reviewNotesCount: number;
  customRulesCount: number;
  themeMode: ThemeMode;
}

const VALID_LEAGUES: LeagueId[] = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'];
const VALID_LEAGUE_SET = new Set<string>(VALID_LEAGUES);
const VALID_TABS = new Set<string>([
  'matches',
  'euro',
  'leagues',
  'simulator',
  'review',
  'weekly',
  'explorer',
  'trends',
  'formations',
  'tactics',
  'pk',
  'logs',
]);
const VALID_LOG_SUBTABS = new Set<string>(['all', 'ai_prediction', 'api_fetch', 'prematch_lineup']);
const VALID_LOG_LEVELS = new Set<string>(['all', 'info', 'success', 'warn', 'error']);
const VALID_LOG_ORIGINS = new Set<string>(['all', 'runtime', 'pipeline']);
const VALID_LOG_TIME_RANGES = new Set<string>(['all', '1h', '24h', '7d']);
const VALID_FORMATION_VIEWS = new Set<string>(['cards', 'table', 'grouped']);
const VALID_FORMATION_SORTS = new Set<string>(['rank', 'stability', 'ovr', 'winRate', 'rotation']);
const VALID_BACKLINES = new Set<string>(['all', '4后卫体系', '3中卫体系', '5后卫体系']);
const VALID_REVIEW_SUBTABS = new Set<string>(['daily', 'causes', 'experience', 'clubs']);
const VALID_REVIEW_DISC_FILTERS = new Set<string>([
  'all',
  'discrepancy_only',
  'miss_only',
  'exact',
  'minor',
  'major',
  'upset',
]);
const VALID_STATUS_SCOPES = new Set<string>(['focus', 'pre', 'in', 'post', 'pinned']);
const VALID_ODDS_MODES = new Set<string>(['euro', 'asian', 'ou']);
const VALID_SIM_TABS = new Set<string>(['ai', 'slip', 'backtest', 'calendar']);
const VALID_LEAGUE_SUBTABS = new Set<string>(['standings', 'monteCarlo', 'fixtures', 'players', 'deepStats']);
const VALID_STANDINGS_SCOPES = new Set<string>(['total', 'home', 'away']);
const VALID_PLAYER_BOARDS = new Set<string>(['scorers', 'assisters', 'contributors', 'discipline']);

export const DEFAULT_PREFS: UserPreferencesState = {
  themeMode: 'light',
  pinnedMatchIds: [],
  favoriteClubIds: [],
  favoriteCardIds: [],
  savedSlips: [],
  savedLiveReviews: {},
  userReviewNotes: {},
  customExperienceRules: [],
  activeTab: 'matches',
  selectedMonth: '',
  autoRefreshLive: true,
  comparedCardIds: [],
  simSelections: {},
  simSettings: {
    subTab: 'ai',
    slipPoolScope: 'pre',
    leagueFilter: 'all',
    passTypes: [2],
    multiplier: 1,
  },
  matchCenter: {
    statusScope: 'focus',
    selectedDate: 'window',
    activeLeagues: [...VALID_LEAGUES],
    oddsMode: 'euro',
    showRank: true,
    showCards: true,
    hiddenMatchIds: [],
    miniLeague: 'eng.1',
  },
  tickerScope: 'featured',
  tacticalBoard: {
    selectedLeague: 'eng.1',
    selectedClubId: null,
    overrideFormation: null,
    excludeUnavailable: true,
  },
  teamFormations: {
    leagueFilter: 'all',
    formationFilter: 'all',
    backlineFilter: 'all',
    viewMode: 'cards',
    sortBy: 'rank',
    selectedClubId: null,
    onlyFavorites: false,
  },
  leagueDb: {
    selectedLeague: 'eng.1',
    subTab: 'standings',
    standingsScope: 'total',
    playerBoard: 'scorers',
  },
  reviewCenter: {
    subTab: 'daily',
    selectedDate: 'latest',
    leagueFilter: 'all',
    discrepancyFilter: 'all',
    causeFilter: 'all',
    snapshotScope: 'all',
  },
  logCenter: {
    subTab: 'all',
    levelFilter: 'all',
    originFilter: 'all',
    leagueFilter: 'all',
    timeRange: 'all',
  },
  updatedAt: 0,
};

function dedupeStrings(arr: unknown, maxLen?: number): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item === 'string' && item.trim() && !seen.has(item)) {
      seen.add(item);
      out.push(item);
      if (maxLen && out.length >= maxLen) break;
    }
  }
  return out;
}

function isLeagueId(val: unknown): val is LeagueId {
  return typeof val === 'string' && VALID_LEAGUE_SET.has(val);
}

function sanitizeSimOutcomes(raw: unknown): SimOutcomeCode[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set<SimOutcomeCode>();
  for (const item of raw) {
    if (item === '3' || item === '1' || item === '0') {
      set.add(item);
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

function sanitizeSimSelections(raw: unknown): Record<string, SimMatchSelection> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, SimMatchSelection> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue;
    const obj = val as Record<string, unknown>;
    const matchId = typeof obj.matchId === 'string' && obj.matchId ? obj.matchId : key;
    const outcomes = sanitizeSimOutcomes(obj.outcomes);
    if (!matchId || outcomes.length === 0) continue;
    out[matchId] = {
      matchId,
      outcomes,
      isBanker: Boolean(obj.isBanker),
    };
  }
  return out;
}

function sanitizeSavedSlips(raw: unknown): SavedSimSlip[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SavedSimSlip[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const sl = item as Record<string, unknown>;
    if (typeof sl.id !== 'string' || !sl.id || seen.has(sl.id)) continue;
    if (!Array.isArray(sl.selections) || sl.selections.length === 0) continue;

    const cleanSels = sl.selections
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s) => {
        const outcomes = sanitizeSimOutcomes(s.outcomes);
        const rawOdds = (s.oddsMap && typeof s.oddsMap === 'object'
          ? s.oddsMap
          : {}) as Record<string, unknown>;
        return {
          matchId: String(s.matchId || ''),
          issueCode: String(s.issueCode || ''),
          leagueName: String(s.leagueName || ''),
          homeNameZh: String(s.homeNameZh || ''),
          awayNameZh: String(s.awayNameZh || ''),
          dateBj: String(s.dateBj || ''),
          outcomes,
          oddsMap: {
            '3': Number(rawOdds['3']) || 2.1,
            '1': Number(rawOdds['1']) || 3.3,
            '0': Number(rawOdds['0']) || 3.1,
          },
          isBanker: Boolean(s.isBanker),
        };
      })
      .filter((s) => s.matchId && s.outcomes.length > 0);

    if (cleanSels.length === 0) continue;
    seen.add(sl.id);

    const passTypes = Array.isArray(sl.passTypes)
      ? sl.passTypes
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= 8)
      : [Math.min(2, cleanSels.length)];

    out.push({
      id: sl.id,
      createdAt: typeof sl.createdAt === 'string' ? sl.createdAt : '',
      passTypes: passTypes.length > 0 ? passTypes : [1],
      multiplier: Math.max(1, Math.min(999, Math.round(Number(sl.multiplier) || 1))),
      totalNotes: Math.max(0, Math.round(Number(sl.totalNotes) || 0)),
      totalPoints: Math.max(0, Number(sl.totalPoints) || 0),
      minReturn: Math.max(0, Number(sl.minReturn) || 0),
      maxReturn: Math.max(0, Number(sl.maxReturn) || 0),
      selections: cleanSels,
    });
    if (out.length >= 50) break;
  }
  return out;
}

function sanitizeUserReviewNotes(raw: unknown): Record<string, UserMatchReviewNote> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, UserMatchReviewNote> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const obj = v as Record<string, unknown>;
    const matchId = typeof obj.matchId === 'string' && obj.matchId ? obj.matchId : k;
    const note = typeof obj.note === 'string' ? obj.note.trim() : '';
    const lesson = typeof obj.lessonForNextTime === 'string' ? obj.lessonForNextTime.trim() : '';
    const customTag = typeof obj.customCauseTag === 'string' ? obj.customCauseTag.trim() : '';
    if (!matchId || (!note && !lesson && !customTag)) continue;
    out[matchId] = {
      matchId,
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
      note,
      ...(customTag ? { customCauseTag: customTag } : {}),
      ...(lesson ? { lessonForNextTime: lesson } : {}),
    };
  }
  return out;
}

function sanitizeCustomRules(raw: unknown): CustomExperienceRule[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CustomExperienceRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id : '';
    const ruleText = typeof r.ruleText === 'string' ? r.ruleText.trim() : '';
    if (!id || !ruleText || seen.has(id)) continue;
    seen.add(id);
    const scopeType =
      r.scopeType === 'league' || r.scopeType === 'club' || r.scopeType === 'global'
        ? r.scopeType
        : 'global';
    out.push({
      id,
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
      scopeType,
      scopeId: typeof r.scopeId === 'string' && r.scopeId ? r.scopeId : 'all',
      scopeName: typeof r.scopeName === 'string' && r.scopeName ? r.scopeName : '全局经验',
      ...(typeof r.sourceMatchId === 'string' && r.sourceMatchId
        ? { sourceMatchId: r.sourceMatchId }
        : {}),
      causeLabel: typeof r.causeLabel === 'string' && r.causeLabel ? r.causeLabel : '人工复盘总结',
      ruleText,
      enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
    });
    if (out.length >= 100) break;
  }
  return out;
}

function sanitizeSavedLiveReviews(raw: unknown): Record<string, MatchReviewRecord> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, MatchReviewRecord> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const obj = v as MatchReviewRecord;
    if (typeof obj.matchId === 'string' && obj.matchId && obj.actual && obj.predicted && obj.comparison) {
      out[k] = obj;
      count++;
      if (count >= 120) break;
    }
  }
  return out;
}

export function sanitizePrefs(raw: unknown): UserPreferencesState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_PREFS };
  }
  const p = raw as Record<string, unknown>;
  const rawSim = (p.simSettings && typeof p.simSettings === 'object'
    ? p.simSettings
    : {}) as Record<string, unknown>;
  const rawMc = (p.matchCenter && typeof p.matchCenter === 'object'
    ? p.matchCenter
    : {}) as Record<string, unknown>;
  const rawTb = (p.tacticalBoard && typeof p.tacticalBoard === 'object'
    ? p.tacticalBoard
    : {}) as Record<string, unknown>;
  const rawTf = (p.teamFormations && typeof p.teamFormations === 'object'
    ? p.teamFormations
    : {}) as Record<string, unknown>;
  const rawLdb = (p.leagueDb && typeof p.leagueDb === 'object'
    ? p.leagueDb
    : {}) as Record<string, unknown>;
  const rawRev = (p.reviewCenter && typeof p.reviewCenter === 'object'
    ? p.reviewCenter
    : {}) as Record<string, unknown>;
  const rawLog = (p.logCenter && typeof p.logCenter === 'object'
    ? p.logCenter
    : {}) as Record<string, unknown>;

  const rawActiveLeagues = Array.isArray(rawMc.activeLeagues)
    ? rawMc.activeLeagues.filter(isLeagueId)
    : [];

  const rawPassTypes = Array.isArray(rawSim.passTypes)
    ? Array.from(
        new Set(
          rawSim.passTypes
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= 8)
        )
      ).sort((a, b) => a - b)
    : [2];

  const tickerScope: TickerScope =
    p.tickerScope === 'featured' || p.tickerScope === 'pinned' || isLeagueId(p.tickerScope)
      ? p.tickerScope
      : 'featured';

  return {
    themeMode: p.themeMode === 'dark' || p.themeMode === 'light' ? p.themeMode : 'light',
    pinnedMatchIds: dedupeStrings(p.pinnedMatchIds),
    favoriteClubIds: dedupeStrings(p.favoriteClubIds),
    favoriteCardIds: dedupeStrings(p.favoriteCardIds),
    savedSlips: sanitizeSavedSlips(p.savedSlips),
    savedLiveReviews: sanitizeSavedLiveReviews(p.savedLiveReviews),
    userReviewNotes: sanitizeUserReviewNotes(p.userReviewNotes),
    customExperienceRules: sanitizeCustomRules(p.customExperienceRules),
    activeTab:
      typeof p.activeTab === 'string' && VALID_TABS.has(p.activeTab)
        ? (p.activeTab as ActiveTab)
        : 'matches',
    selectedMonth:
      typeof p.selectedMonth === 'string' && /^\d{4}-\d{2}$/.test(p.selectedMonth)
        ? p.selectedMonth
        : '',
    autoRefreshLive:
      typeof p.autoRefreshLive === 'boolean' ? p.autoRefreshLive : true,
    comparedCardIds: dedupeStrings(p.comparedCardIds, 3),
    simSelections: sanitizeSimSelections(p.simSelections),
    simSettings: {
      subTab:
        typeof rawSim.subTab === 'string' && VALID_SIM_TABS.has(rawSim.subTab)
          ? (rawSim.subTab as SimSubTab)
          : 'ai',
      slipPoolScope:
        rawSim.slipPoolScope === 'recent_post' || rawSim.slipPoolScope === 'pre'
          ? rawSim.slipPoolScope
          : 'pre',
      leagueFilter:
        rawSim.leagueFilter === 'all' || isLeagueId(rawSim.leagueFilter)
          ? rawSim.leagueFilter
          : 'all',
      passTypes: rawPassTypes.length > 0 ? rawPassTypes : [2],
      multiplier: Math.max(1, Math.min(999, Math.round(Number(rawSim.multiplier) || 1))),
    },
    matchCenter: {
      statusScope:
        typeof rawMc.statusScope === 'string' && VALID_STATUS_SCOPES.has(rawMc.statusScope)
          ? (rawMc.statusScope as MatchCenterStatusScope)
          : 'focus',
      selectedDate:
        typeof rawMc.selectedDate === 'string' && rawMc.selectedDate
          ? rawMc.selectedDate
          : 'window',
      activeLeagues:
        rawActiveLeagues.length > 0 ? Array.from(new Set(rawActiveLeagues)) : [...VALID_LEAGUES],
      oddsMode:
        typeof rawMc.oddsMode === 'string' && VALID_ODDS_MODES.has(rawMc.oddsMode)
          ? (rawMc.oddsMode as OddsViewMode)
          : 'euro',
      showRank: typeof rawMc.showRank === 'boolean' ? rawMc.showRank : true,
      showCards: typeof rawMc.showCards === 'boolean' ? rawMc.showCards : true,
      hiddenMatchIds: dedupeStrings(rawMc.hiddenMatchIds),
      miniLeague: isLeagueId(rawMc.miniLeague) ? rawMc.miniLeague : 'eng.1',
    },
    tickerScope,
    tacticalBoard: {
      selectedLeague: isLeagueId(rawTb.selectedLeague) ? rawTb.selectedLeague : 'eng.1',
      selectedClubId:
        typeof rawTb.selectedClubId === 'string' && rawTb.selectedClubId
          ? rawTb.selectedClubId
          : null,
      overrideFormation:
        typeof rawTb.overrideFormation === 'string' && rawTb.overrideFormation
          ? rawTb.overrideFormation
          : null,
      excludeUnavailable:
        typeof rawTb.excludeUnavailable === 'boolean' ? rawTb.excludeUnavailable : true,
    },
    teamFormations: {
      leagueFilter:
        rawTf.leagueFilter === 'all' || isLeagueId(rawTf.leagueFilter)
          ? rawTf.leagueFilter
          : 'all',
      formationFilter:
        typeof rawTf.formationFilter === 'string' && rawTf.formationFilter
          ? rawTf.formationFilter
          : 'all',
      backlineFilter:
        typeof rawTf.backlineFilter === 'string' && VALID_BACKLINES.has(rawTf.backlineFilter)
          ? (rawTf.backlineFilter as TeamFormationsBacklineFilter)
          : 'all',
      viewMode:
        typeof rawTf.viewMode === 'string' && VALID_FORMATION_VIEWS.has(rawTf.viewMode)
          ? (rawTf.viewMode as TeamFormationsViewMode)
          : 'cards',
      sortBy:
        typeof rawTf.sortBy === 'string' && VALID_FORMATION_SORTS.has(rawTf.sortBy)
          ? (rawTf.sortBy as TeamFormationsSortBy)
          : 'rank',
      selectedClubId:
        typeof rawTf.selectedClubId === 'string' && rawTf.selectedClubId
          ? rawTf.selectedClubId
          : null,
      onlyFavorites: Boolean(rawTf.onlyFavorites),
    },
    leagueDb: {
      selectedLeague: isLeagueId(rawLdb.selectedLeague) ? rawLdb.selectedLeague : 'eng.1',
      subTab:
        typeof rawLdb.subTab === 'string' && VALID_LEAGUE_SUBTABS.has(rawLdb.subTab)
          ? (rawLdb.subTab as LeagueDbSubTab)
          : 'standings',
      standingsScope:
        typeof rawLdb.standingsScope === 'string' && VALID_STANDINGS_SCOPES.has(rawLdb.standingsScope)
          ? (rawLdb.standingsScope as StandingsScope)
          : 'total',
      playerBoard:
        typeof rawLdb.playerBoard === 'string' && VALID_PLAYER_BOARDS.has(rawLdb.playerBoard)
          ? (rawLdb.playerBoard as PlayerBoardType)
          : 'scorers',
    },
    reviewCenter: {
      subTab:
        typeof rawRev.subTab === 'string' && VALID_REVIEW_SUBTABS.has(rawRev.subTab)
          ? (rawRev.subTab as ReviewSubTab)
          : 'daily',
      selectedDate:
        typeof rawRev.selectedDate === 'string' && rawRev.selectedDate
          ? rawRev.selectedDate
          : 'latest',
      leagueFilter:
        rawRev.leagueFilter === 'all' || isLeagueId(rawRev.leagueFilter)
          ? rawRev.leagueFilter
          : 'all',
      discrepancyFilter:
        typeof rawRev.discrepancyFilter === 'string' &&
        VALID_REVIEW_DISC_FILTERS.has(rawRev.discrepancyFilter)
          ? (rawRev.discrepancyFilter as ReviewDiscrepancyFilter)
          : 'all',
      causeFilter:
        typeof rawRev.causeFilter === 'string' && rawRev.causeFilter
          ? rawRev.causeFilter
          : 'all',
      snapshotScope: rawRev.snapshotScope === 'frozen_only' ? 'frozen_only' : 'all',
    },
    logCenter: {
      subTab:
        typeof rawLog.subTab === 'string' && VALID_LOG_SUBTABS.has(rawLog.subTab)
          ? (rawLog.subTab as LogCenterSubTab)
          : 'all',
      levelFilter:
        typeof rawLog.levelFilter === 'string' && VALID_LOG_LEVELS.has(rawLog.levelFilter)
          ? (rawLog.levelFilter as LogCenterLevelFilter)
          : 'all',
      originFilter:
        typeof rawLog.originFilter === 'string' && VALID_LOG_ORIGINS.has(rawLog.originFilter)
          ? (rawLog.originFilter as LogCenterOriginFilter)
          : 'all',
      leagueFilter:
        rawLog.leagueFilter === 'all' || isLeagueId(rawLog.leagueFilter)
          ? rawLog.leagueFilter
          : 'all',
      timeRange:
        typeof rawLog.timeRange === 'string' && VALID_LOG_TIME_RANGES.has(rawLog.timeRange)
          ? (rawLog.timeRange as LogCenterTimeRange)
          : 'all',
    },
    updatedAt: typeof p.updatedAt === 'number' && Number.isFinite(p.updatedAt) ? p.updatedAt : 0,
  };
}

export function createBackupPayload(prefs: UserPreferencesState): EuroFutBackupPayload {
  const nowIso = new Date().toISOString();
  return {
    schema: BACKUP_SCHEMA,
    version: BACKUP_VERSION,
    appName: 'EURO FUT MASTER',
    exportedAt: nowIso,
    updatedAt: prefs.updatedAt || Date.now(),
    data: prefs,
  };
}

export function parseBackupText(
  rawText: string
):
  | { ok: true; data: UserPreferencesState; exportedAt?: string; version?: number }
  | { ok: false; error: string } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: '备份内容为空，请选择 JSON 文件或粘贴备份文本。' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: 'JSON 格式解析失败，请确认备份文件完整无损。' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '备份数据结构无效（应为 JSON 对象）。' };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schema === BACKUP_SCHEMA && obj.data && typeof obj.data === 'object') {
    const clean = sanitizePrefs(obj.data);
    if (!clean.updatedAt && typeof obj.updatedAt === 'number') {
      clean.updatedAt = obj.updatedAt;
    }
    return {
      ok: true,
      data: clean,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined,
      version: typeof obj.version === 'number' ? obj.version : undefined,
    };
  }

  // Fallback: direct UserPreferencesState JSON (including legacy v2 backups)
  const hasKnownKey =
    'pinnedMatchIds' in obj ||
    'favoriteClubIds' in obj ||
    'favoriteCardIds' in obj ||
    'savedSlips' in obj ||
    'themeMode' in obj ||
    'simSelections' in obj ||
    'matchCenter' in obj;

  if (!hasKnownKey) {
    return {
      ok: false,
      error: '未识别到 EURO FUT MASTER 备份字段，请检查是否选错文件。',
    };
  }

  return {
    ok: true,
    data: sanitizePrefs(obj),
  };
}

export function mergePreferences(
  local: UserPreferencesState,
  incoming: UserPreferencesState
): UserPreferencesState {
  const incomingIsNewer = incoming.updatedAt > local.updatedAt;
  const primary = incomingIsNewer ? incoming : local;
  const secondary = incomingIsNewer ? local : incoming;

  const unionStrings = (a: string[], b: string[], maxLen?: number): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of [...a, ...b]) {
      if (!seen.has(item)) {
        seen.add(item);
        out.push(item);
        if (maxLen && out.length >= maxLen) break;
      }
    }
    return out;
  };

  // Merge saved slips by unique ID (newer/primary order first, cap at 50)
  const slipMap = new Map<string, SavedSimSlip>();
  for (const sl of [...primary.savedSlips, ...secondary.savedSlips]) {
    if (!slipMap.has(sl.id)) {
      slipMap.set(sl.id, sl);
    }
  }
  const mergedSlips = Array.from(slipMap.values())
    .sort((a, b) => b.id.localeCompare(a.id))
    .slice(0, 50);

  // Merge simulation draft selections (primary wins on same matchId)
  const mergedSimSelections: Record<string, SimMatchSelection> = {
    ...secondary.simSelections,
    ...primary.simSelections,
  };

  const mergedLiveReviews: Record<string, MatchReviewRecord> = {
    ...secondary.savedLiveReviews,
    ...primary.savedLiveReviews,
  };

  const mergedNotes: Record<string, UserMatchReviewNote> = {
    ...secondary.userReviewNotes,
    ...primary.userReviewNotes,
  };

  const ruleMap = new Map<string, CustomExperienceRule>();
  for (const r of [...primary.customExperienceRules, ...secondary.customExperienceRules]) {
    if (!ruleMap.has(r.id)) ruleMap.set(r.id, r);
  }
  const mergedRules = Array.from(ruleMap.values()).slice(0, 100);

  return {
    themeMode: primary.themeMode,
    pinnedMatchIds: unionStrings(primary.pinnedMatchIds, secondary.pinnedMatchIds),
    favoriteClubIds: unionStrings(primary.favoriteClubIds, secondary.favoriteClubIds),
    favoriteCardIds: unionStrings(primary.favoriteCardIds, secondary.favoriteCardIds),
    savedSlips: mergedSlips,
    savedLiveReviews: mergedLiveReviews,
    userReviewNotes: mergedNotes,
    customExperienceRules: mergedRules,
    activeTab: primary.activeTab,
    selectedMonth: primary.selectedMonth || secondary.selectedMonth,
    autoRefreshLive: primary.autoRefreshLive,
    comparedCardIds: unionStrings(primary.comparedCardIds, secondary.comparedCardIds, 3),
    simSelections: mergedSimSelections,
    simSettings: primary.simSettings,
    matchCenter: {
      ...primary.matchCenter,
      hiddenMatchIds: unionStrings(
        primary.matchCenter.hiddenMatchIds,
        secondary.matchCenter.hiddenMatchIds
      ),
    },
    tickerScope: primary.tickerScope,
    tacticalBoard: primary.tacticalBoard,
    teamFormations: primary.teamFormations,
    leagueDb: primary.leagueDb,
    reviewCenter: primary.reviewCenter,
    logCenter: primary.logCenter,
    updatedAt: Math.max(local.updatedAt, incoming.updatedAt, Date.now()),
  };
}

export function arePrefsContentEqual(
  a: UserPreferencesState,
  b: UserPreferencesState
): boolean {
  const strip = (s: UserPreferencesState) => {
    const { updatedAt: _u, ...rest } = s;
    return JSON.stringify(rest);
  };
  return strip(a) === strip(b);
}

export function summarizePrefs(prefs: UserPreferencesState): PrefsSummary {
  return {
    pinnedMatches: prefs.pinnedMatchIds.length,
    favoriteClubs: prefs.favoriteClubIds.length,
    favoriteCards: prefs.favoriteCardIds.length,
    savedSlips: prefs.savedSlips.length,
    simDrafts: Object.values(prefs.simSelections).filter((s) => s.outcomes.length > 0).length,
    hiddenMatches: prefs.matchCenter.hiddenMatchIds.length,
    comparedCards: prefs.comparedCardIds.length,
    reviewNotesCount: Object.keys(prefs.userReviewNotes).length,
    customRulesCount: prefs.customExperienceRules.length,
    themeMode: prefs.themeMode,
  };
}

function readPrefs(): UserPreferencesState {
  if (typeof window === 'undefined') return { ...DEFAULT_PREFS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return sanitizePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function useUserPreferences() {
  const [state, setState] = useState<{
    prefs: UserPreferencesState;
    localVersion: number;
  }>(() => {
    const initial = readPrefs();
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = initial.themeMode;
    }
    return { prefs: initial, localVersion: 0 };
  });

  const { prefs, localVersion: localMutationVersion } = state;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = prefs.themeMode;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore quota errors in restricted webviews
    }
  }, [prefs]);

  // Cross-tab synchronization within the same browser
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== STORAGE_KEY || !ev.newValue) return;
      try {
        const next = sanitizePrefs(JSON.parse(ev.newValue));
        setState((prev) =>
          arePrefsContentEqual(prev.prefs, next)
            ? prev
            : { prefs: next, localVersion: prev.localVersion }
        );
      } catch {
        // ignore malformed storage event
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const mutateLocal = useCallback(
    (updater: (prev: UserPreferencesState) => UserPreferencesState) => {
      setState((prev) => {
        const candidate = updater(prev.prefs);
        if (candidate === prev.prefs || arePrefsContentEqual(prev.prefs, candidate)) {
          return prev;
        }
        return {
          prefs: { ...candidate, updatedAt: Date.now() },
          localVersion: prev.localVersion + 1,
        };
      });
    },
    []
  );

  const toggleThemeMode = useCallback(() => {
    mutateLocal((prev) => ({
      ...prev,
      themeMode: prev.themeMode === 'light' ? 'dark' : 'light',
    }));
  }, [mutateLocal]);

  const setThemeMode = useCallback(
    (mode: ThemeMode) => {
      mutateLocal((prev) => ({ ...prev, themeMode: mode }));
    },
    [mutateLocal]
  );

  const togglePinnedMatch = useCallback(
    (matchId: string) => {
      mutateLocal((prev) => ({
        ...prev,
        pinnedMatchIds: prev.pinnedMatchIds.includes(matchId)
          ? prev.pinnedMatchIds.filter((id) => id !== matchId)
          : [matchId, ...prev.pinnedMatchIds],
      }));
    },
    [mutateLocal]
  );

  const toggleFavoriteClub = useCallback(
    (clubId: string) => {
      mutateLocal((prev) => ({
        ...prev,
        favoriteClubIds: prev.favoriteClubIds.includes(clubId)
          ? prev.favoriteClubIds.filter((id) => id !== clubId)
          : [clubId, ...prev.favoriteClubIds],
      }));
    },
    [mutateLocal]
  );

  const toggleFavoriteCard = useCallback(
    (cardId: string) => {
      mutateLocal((prev) => ({
        ...prev,
        favoriteCardIds: prev.favoriteCardIds.includes(cardId)
          ? prev.favoriteCardIds.filter((id) => id !== cardId)
          : [cardId, ...prev.favoriteCardIds],
      }));
    },
    [mutateLocal]
  );

  const saveSimSlip = useCallback(
    (slip: SavedSimSlip) => {
      mutateLocal((prev) => ({
        ...prev,
        savedSlips: [slip, ...prev.savedSlips.filter((s) => s.id !== slip.id)].slice(0, 50),
      }));
    },
    [mutateLocal]
  );

  const deleteSimSlip = useCallback(
    (slipId: string) => {
      mutateLocal((prev) => ({
        ...prev,
        savedSlips: prev.savedSlips.filter((s) => s.id !== slipId),
      }));
    },
    [mutateLocal]
  );

  const clearSavedSlips = useCallback(() => {
    mutateLocal((prev) => ({ ...prev, savedSlips: [] }));
  }, [mutateLocal]);

  const setActiveTab = useCallback(
    (tab: ActiveTab) => {
      mutateLocal((prev) => ({ ...prev, activeTab: tab }));
    },
    [mutateLocal]
  );

  const setSelectedMonth = useCallback(
    (month: string) => {
      mutateLocal((prev) => ({ ...prev, selectedMonth: month }));
    },
    [mutateLocal]
  );

  const toggleAutoRefreshLive = useCallback(() => {
    mutateLocal((prev) => ({ ...prev, autoRefreshLive: !prev.autoRefreshLive }));
  }, [mutateLocal]);

  const toggleCompareCard = useCallback(
    (cardId: string) => {
      mutateLocal((prev) => {
        const cur = prev.comparedCardIds;
        let next: string[];
        if (cur.includes(cardId)) {
          next = cur.filter((id) => id !== cardId);
        } else if (cur.length >= 3) {
          next = [...cur.slice(1), cardId];
        } else {
          next = [...cur, cardId];
        }
        return { ...prev, comparedCardIds: next };
      });
    },
    [mutateLocal]
  );

  const removeComparedCard = useCallback(
    (cardId: string) => {
      mutateLocal((prev) => ({
        ...prev,
        comparedCardIds: prev.comparedCardIds.filter((id) => id !== cardId),
      }));
    },
    [mutateLocal]
  );

  const setComparedCardIds = useCallback(
    (ids: string[]) => {
      mutateLocal((prev) => ({
        ...prev,
        comparedCardIds: dedupeStrings(ids, 3),
      }));
    },
    [mutateLocal]
  );

  const clearComparedCards = useCallback(() => {
    mutateLocal((prev) => ({ ...prev, comparedCardIds: [] }));
  }, [mutateLocal]);

  const toggleSimOutcome = useCallback(
    (matchId: string, code: SimOutcomeCode) => {
      mutateLocal((prev) => {
        const cur = prev.simSelections[matchId] || { matchId, outcomes: [], isBanker: false };
        const exists = cur.outcomes.includes(code);
        const nextOutcomes = exists
          ? cur.outcomes.filter((c) => c !== code)
          : [...cur.outcomes, code].sort((a, b) => b.localeCompare(a));
        const nextMap = { ...prev.simSelections };
        if (nextOutcomes.length === 0) {
          delete nextMap[matchId];
        } else {
          nextMap[matchId] = { ...cur, outcomes: nextOutcomes };
        }
        return { ...prev, simSelections: nextMap };
      });
    },
    [mutateLocal]
  );

  const toggleSimBanker = useCallback(
    (matchId: string) => {
      mutateLocal((prev) => {
        const cur = prev.simSelections[matchId];
        if (!cur) return prev;
        return {
          ...prev,
          simSelections: {
            ...prev.simSelections,
            [matchId]: { ...cur, isBanker: !cur.isBanker },
          },
        };
      });
    },
    [mutateLocal]
  );

  const importSimSelections = useCallback(
    (items: SimMatchSelection[]) => {
      mutateLocal((prev) => {
        const next: Record<string, SimMatchSelection> = {};
        for (const item of items) {
          if (item.outcomes.length > 0) {
            next[item.matchId] = item;
          }
        }
        return { ...prev, simSelections: next };
      });
    },
    [mutateLocal]
  );

  const clearSimSelections = useCallback(() => {
    mutateLocal((prev) => ({ ...prev, simSelections: {} }));
  }, [mutateLocal]);

  const updateSimSettings = useCallback(
    (patch: Partial<SimSettingsPrefs>) => {
      mutateLocal((prev) => ({
        ...prev,
        simSettings: { ...prev.simSettings, ...patch },
      }));
    },
    [mutateLocal]
  );

  const updateMatchCenterPrefs = useCallback(
    (patch: Partial<MatchCenterPrefs>) => {
      mutateLocal((prev) => ({
        ...prev,
        matchCenter: { ...prev.matchCenter, ...patch },
      }));
    },
    [mutateLocal]
  );

  const setTickerScope = useCallback(
    (scope: TickerScope) => {
      mutateLocal((prev) => ({ ...prev, tickerScope: scope }));
    },
    [mutateLocal]
  );

  const updateTacticalBoardPrefs = useCallback(
    (patch: Partial<TacticalBoardPrefs>) => {
      mutateLocal((prev) => ({
        ...prev,
        tacticalBoard: { ...prev.tacticalBoard, ...patch },
      }));
    },
    [mutateLocal]
  );

  const updateTeamFormationsPrefs = useCallback(
    (patch: Partial<TeamFormationsPrefs>) => {
      mutateLocal((prev) => ({
        ...prev,
        teamFormations: { ...prev.teamFormations, ...patch },
      }));
    },
    [mutateLocal]
  );

  const updateLeagueDbPrefs = useCallback(
    (patch: Partial<LeagueDbPrefs>) => {
      mutateLocal((prev) => ({
        ...prev,
        leagueDb: { ...prev.leagueDb, ...patch },
      }));
    },
    [mutateLocal]
  );

  const updateReviewCenterPrefs = useCallback(
    (patch: Partial<ReviewCenterPrefs>) => {
      mutateLocal((prev) => ({
        ...prev,
        reviewCenter: { ...prev.reviewCenter, ...patch },
      }));
    },
    [mutateLocal]
  );

  const updateLogCenterPrefs = useCallback(
    (patch: Partial<LogCenterPrefs>) => {
      mutateLocal((prev) => ({
        ...prev,
        logCenter: { ...prev.logCenter, ...patch },
      }));
    },
    [mutateLocal]
  );

  const upsertLiveReviews = useCallback(
    (records: MatchReviewRecord[]) => {
      if (records.length === 0) return;
      mutateLocal((prev) => {
        const nextMap = { ...prev.savedLiveReviews };
        let changed = false;
        for (const r of records) {
          if (!nextMap[r.matchId]) {
            nextMap[r.matchId] = r;
            changed = true;
          }
        }
        return changed ? { ...prev, savedLiveReviews: nextMap } : prev;
      });
    },
    [mutateLocal]
  );

  const saveMatchReviewNote = useCallback(
    (noteItem: UserMatchReviewNote) => {
      mutateLocal((prev) => ({
        ...prev,
        userReviewNotes: {
          ...prev.userReviewNotes,
          [noteItem.matchId]: noteItem,
        },
      }));
    },
    [mutateLocal]
  );

  const deleteMatchReviewNote = useCallback(
    (matchId: string) => {
      mutateLocal((prev) => {
        if (!prev.userReviewNotes[matchId]) return prev;
        const next = { ...prev.userReviewNotes };
        delete next[matchId];
        return { ...prev, userReviewNotes: next };
      });
    },
    [mutateLocal]
  );

  const addCustomExperienceRule = useCallback(
    (rule: CustomExperienceRule) => {
      mutateLocal((prev) => ({
        ...prev,
        customExperienceRules: [
          rule,
          ...prev.customExperienceRules.filter((r) => r.id !== rule.id),
        ].slice(0, 100),
      }));
    },
    [mutateLocal]
  );

  const toggleCustomExperienceRule = useCallback(
    (ruleId: string) => {
      mutateLocal((prev) => ({
        ...prev,
        customExperienceRules: prev.customExperienceRules.map((r) =>
          r.id === ruleId ? { ...r, enabled: !r.enabled } : r
        ),
      }));
    },
    [mutateLocal]
  );

  const deleteCustomExperienceRule = useCallback(
    (ruleId: string) => {
      mutateLocal((prev) => ({
        ...prev,
        customExperienceRules: prev.customExperienceRules.filter((r) => r.id !== ruleId),
      }));
    },
    [mutateLocal]
  );

  const applyExternalPrefs = useCallback(
    (
      incoming: UserPreferencesState,
      mode: ImportMode,
      source: 'local_import' | 'cloud_sync' = 'local_import'
    ): UserPreferencesState => {
      const cleanIncoming = sanitizePrefs(incoming);
      const next =
        mode === 'merge'
          ? mergePreferences(prefsRef.current, cleanIncoming)
          : {
              ...cleanIncoming,
              updatedAt:
                source === 'local_import'
                  ? Date.now()
                  : cleanIncoming.updatedAt || Date.now(),
            };
      setState((prev) => ({
        prefs: next,
        localVersion:
          source === 'local_import' ? prev.localVersion + 1 : prev.localVersion,
      }));
      return next;
    },
    []
  );

  const resetAllPrefs = useCallback(() => {
    setState((prev) => ({
      prefs: {
        ...DEFAULT_PREFS,
        themeMode: prev.prefs.themeMode,
        updatedAt: Date.now(),
      },
      localVersion: prev.localVersion + 1,
    }));
  }, []);

  return {
    prefs,
    localMutationVersion,
    toggleThemeMode,
    setThemeMode,
    togglePinnedMatch,
    toggleFavoriteClub,
    toggleFavoriteCard,
    saveSimSlip,
    deleteSimSlip,
    clearSavedSlips,
    setActiveTab,
    setSelectedMonth,
    toggleAutoRefreshLive,
    toggleCompareCard,
    removeComparedCard,
    setComparedCardIds,
    clearComparedCards,
    toggleSimOutcome,
    toggleSimBanker,
    importSimSelections,
    clearSimSelections,
    updateSimSettings,
    updateMatchCenterPrefs,
    setTickerScope,
    updateTacticalBoardPrefs,
    updateTeamFormationsPrefs,
    updateLeagueDbPrefs,
    updateReviewCenterPrefs,
    updateLogCenterPrefs,
    upsertLiveReviews,
    saveMatchReviewNote,
    deleteMatchReviewNote,
    addCustomExperienceRule,
    toggleCustomExperienceRule,
    deleteCustomExperienceRule,
    applyExternalPrefs,
    resetAllPrefs,
  };
}
