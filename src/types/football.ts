export type LeagueId = 'eng.1' | 'esp.1' | 'ita.1' | 'ger.1' | 'fra.1';

export type CardRole = 'player' | 'coach';

export type PositionGroup = 'FWD' | 'MID' | 'DEF' | 'GK' | 'COACH';

export type CardRarity =
  | 'potm'        // 月度最佳紫金特卡
  | 'totw'        // 月度黑金状态卡 (In-Form)
  | 'gold_rare'   // 闪金卡 (OVR >= 82)
  | 'gold_common' // 普通金卡 (OVR 75-81)
  | 'silver_rare' // 闪银卡 (OVR 65-74)
  | 'bronze_rare' // 铜卡 (OVR < 65)
  | 'coach_elite' // 传奇名帅卡
  | 'coach_pro';  // 职业主帅卡

export interface SixAttributes {
  s1: number; // Outfield: PAC 速度 | GK: DIV 扑救 | Coach: TAC 战术
  s2: number; // Outfield: SHO 射门 | GK: HAN 手型 | Coach: ATT 进攻
  s3: number; // Outfield: PAS 传球 | GK: KIC 开球 | Coach: ORG 防线
  s4: number; // Outfield: DRI 盘带 | GK: REF 反应 | Coach: MGT 管理
  s5: number; // Outfield: DEF 防守 | GK: SPD 速度 | Coach: ADP 临场
  s6: number; // Outfield: PHY 身体 | GK: POS 站位 | Coach: DEV 培养
}

export interface MonthHistoryPoint {
  month: string;
  ovr: number;
  delta: number;
  rarity: CardRarity;
  formScore: number;
}

export interface PlayerMonthlyStats {
  appearances: number;
  minutes: number;
  goals: number;
  assists: number;
  cleanSheets: number;
  saves: number;
  yellowCards: number;
  redCards: number;
  matchRating: number;
}

export interface CoachMonthlyRecord {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
  leagueRank: number;
}

export type AvailabilityStatus = 'available' | 'injured' | 'doubtful' | 'suspended';

export type ConflictSeverity = 'none' | 'rumor' | 'tension' | 'conflict';

export interface ConflictNewsItem {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  severity: Exclude<ConflictSeverity, 'none'>;
  source: string;
  date: string;
  url?: string;
  involvedNames?: string[];
}

export interface CardWeeklyIntel {
  updatedAt: string;
  availability: AvailabilityStatus;
  statusBadge?: string;
  injuryType?: string | null;
  injuryTypeEn?: string | null;
  injurySince?: string | null;
  expectedReturn?: string | null;
  playChance?: number | null;
  isSuspended: boolean;
  suspensionReason?: string | null;
  seasonYellows: number;
  seasonReds: number;
  yellowWarning: boolean;
  cardsToBan: number;
  nextBanThreshold: number;
  lastCardDate?: string | null;
  lastCardType?: string | null;
  conflictSeverity: ConflictSeverity;
  conflictTag?: string | null;
  conflictSummary?: string | null;
  conflictNews: ConflictNewsItem[];
  squadInjuredCount?: number;
  squadSuspendedCount?: number;
  squadYellowRiskCount?: number;
}

export interface ClubWeeklyIntel {
  injuredCount: number;
  doubtfulCount: number;
  suspendedCount: number;
  yellowWarningCount: number;
  seasonYellowsTotal: number;
  seasonRedsTotal: number;
  conflictSeverity: ConflictSeverity;
  harmonyLabel: string;
  conflictSummary?: string;
  conflictNews: ConflictNewsItem[];
}

export interface WeeklyIntelMeta {
  syncedAt: string;
  weekLabel: string;
  totalInjured: number;
  totalDoubtful: number;
  totalSuspended: number;
  totalYellowWarning: number;
  conflictClubsCount: number;
  conflictItemsCount: number;
  sources: string[];
}

export interface FutCard {
  id: string;
  role: CardRole;
  name: string;
  nameZh?: string;
  shortName: string;
  leagueId: LeagueId;
  leagueName: string;
  clubId: string;
  clubName: string;
  clubNameZh: string;
  clubLogo: string;
  clubColor: string;
  nationality: string;
  nationalityCode: string;
  flagUrl?: string;
  avatarUrl?: string;
  age: number;
  jersey?: string;
  position: string;        // ST, RW, CM, CB, GK, MGR
  positionGroup: PositionGroup;
  isGK: boolean;

  // Ratings
  baseOvr: number;         // EA FC 底盘能力值
  ovr: number;             // 当月动态能力值
  ovrDelta: number;        // 环比上月涨跌
  baseDelta: number;       // 相比赛季初底盘涨跌
  rarity: CardRarity;
  attributes: SixAttributes;
  attributeDeltas: SixAttributes;

  // Traits & Tactical
  playStyles: string[];
  weakFoot?: number;       // 1-5 星逆足
  skillMoves?: number;     // 1-5 星花式
  preferredFoot?: 'Left' | 'Right';
  formation?: string;      // 主帅偏好阵型 e.g. "4-3-3"
  tacticalStyle?: string;  // 主帅战术标签 e.g. "高位逼抢 · 控球渗透"

  // Monthly Performance & Analysis
  month: string;
  playerStats?: PlayerMonthlyStats;
  coachRecord?: CoachMonthlyRecord;
  formScore: number;       // 0-100 当月状态指数
  scoutReport: string;     // 月度表现简评
  weeklyIntel?: CardWeeklyIntel;
  history: MonthHistoryPoint[];
}

export interface ClubSummary {
  id: string;
  name: string;
  nameZh: string;
  abbreviation: string;
  leagueId: LeagueId;
  leagueName: string;
  logo: string;
  primaryColor: string;
  rank: number;
  points: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  avgSquadOvr: number;
  attRating: number;
  midRating: number;
  defRating: number;
  coachId: string;
  coachName: string;
  formation: string;
  topPlayerId: string;
  playerCount: number;
  weeklyIntel?: ClubWeeklyIntel;
}

export interface LeagueSummary {
  id: LeagueId;
  name: string;
  nameEn: string;
  country: string;
  countryCode: string;
  clubCount: number;
  playerCount: number;
  potmPlayerId?: string;
  potmCoachId?: string;
}

export interface MonthlyDataset {
  month: string;
  generatedAt: string;
  season: string;
  dataSourceNote: string;
  weeklyIntel?: WeeklyIntelMeta | null;
  totalClubs: number;
  totalPlayers: number;
  totalCoaches: number;
  leagues: LeagueSummary[];
  clubs: ClubSummary[];
  cards: FutCard[];
}

export interface DatasetIndex {
  latestMonth: string;
  matchHubGeneratedAt?: string | null;
  availableMonths: {
    month: string;
    label: string;
    totalCards: number;
    potmCount: number;
    totwCount: number;
    generatedAt: string;
    weeklyIntel?: WeeklyIntelMeta | null;
  }[];
}

/* ============================================================================
 * Match Portal, Odds, AI Predictions, League Database & 3/1/0 Simulator Types
 * ========================================================================== */

export type MatchStatus = 'pre' | 'in' | 'post';

export type SimOutcomeCode = '3' | '1' | '0';

export interface MatchOdds {
  source: 'espn_sportsbook' | 'model_calibrated';
  provider: string;
  euro: {
    open: [number, number, number];         // [Home, Draw, Away]
    close: [number, number, number];        // [Home, Draw, Away]
    impliedProb: [number, number, number];  // [Home%, Draw%, Away%]
    returnRate: number;                     // e.g. 94.6
  };
  asian: {
    openLine: number;
    openLineZh: string;
    openOdds: [number, number];             // [Home, Away]
    closeLine: number;
    closeLineZh: string;
    closeOdds: [number, number];            // [Home, Away]
  };
  overUnder: {
    line: number;
    lineZh: string;
    openOdds: [number, number];             // [Over, Under]
    closeOdds: [number, number];            // [Over, Under]
  };
}

export interface ExactScoreProb {
  score: string;
  prob: number;
  home: number;
  away: number;
}

export interface MatchPrediction {
  homeXg: number;
  awayXg: number;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  over25Prob: number;
  bttsProb: number;
  pickCode: string;                         // '3' | '1' | '0' | '3/1' | '1/0'
  pickLabel: string;
  confidence: number;
  isBanker: boolean;
  valuePick: SimOutcomeCode | null;
  valueLabel: string | null;
  valueEdgePct: number;
  topScores: ExactScoreProb[];
  insight: string;
}

export interface MatchSettlement {
  resultCode: SimOutcomeCode;               // '3' | '1' | '0'
  asianResult: 'win' | 'push' | 'loss';     // from Home perspective
  ouResult: 'over' | 'push' | 'under';
  htFt: string;                             // e.g. '胜胜', '平负'
}

export interface MatchTimelineEvent {
  minute: string;
  side: 'home' | 'away';
  type: 'goal' | 'penalty' | 'own_goal' | 'yellow' | 'red';
  playerName: string;
  playerId: string | null;
  assistName?: string | null;
  assistId?: string | null;
}

export interface MatchTechStats {
  possession: [number, number];
  shots: [number, number];
  shotsOnTarget: [number, number];
  corners: [number, number];
  fouls: [number, number];
}

export interface MatchScheduleContext {
  homeRestDays: number | null;
  awayRestDays: number | null;
  homeNextGapDays: number | null;
  awayNextGapDays: number | null;
  homeNextOpponent: string | null;
  awayNextOpponent: string | null;
}

export interface MatchItem {
  id: string;
  issueCode: string;                        // e.g. '周六001'
  leagueId: LeagueId;
  leagueName: string;
  round: number;
  roundLabel: string;
  kickoffUtc: string;
  dateBj: string;                           // 'YYYY-MM-DD'
  timeBj: string;                           // 'HH:MM'
  month: string;                            // 'YYYY-MM'
  venue: string;
  status: MatchStatus;
  statusLabel: string;                      // '未' | '完' | "67'" | '中场'
  homeClubId: string;
  homeNameZh: string;
  homeLogo: string;
  homeRank: number;
  homeForm: string;
  awayClubId: string;
  awayNameZh: string;
  awayLogo: string;
  awayRank: number;
  awayForm: string;
  homeScore: number | null;
  awayScore: number | null;
  htHomeScore: number | null;
  htAwayScore: number | null;
  homeYellowCards: number;
  awayYellowCards: number;
  homeRedCards: number;
  awayRedCards: number;
  homeCorners: number | null;
  awayCorners: number | null;
  scheduleContext: MatchScheduleContext;
  odds: MatchOdds;
  prediction: MatchPrediction;
  settlement: MatchSettlement | null;
  events: MatchTimelineEvent[];
  stats: MatchTechStats | null;
}

export interface StandingRow {
  rank: number;
  clubId: string;
  nameZh: string;
  logo: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  gf: number;
  ga: number;
  gd: number;
  points: number;
  winPct: number;
  avgSquadOvr?: number;
  coachName?: string;
  formation?: string;
  recent5?: string[];
  ahWinPct?: number;
  zone?: string;
  zoneColor?: string;
}

export interface SeasonLeaderRow {
  cardId: string | null;
  name: string;
  clubId: string;
  clubNameZh: string;
  clubLogo: string;
  position: string;
  ovr: number;
  rarity: CardRarity;
  goals: number;
  penalties: number;
  assists: number;
  yellowCards: number;
  redCards: number;
}

export interface HandicapTableRow {
  rank: number;
  clubId: string;
  nameZh: string;
  logo: string;
  played: number;
  upper: number;
  level: number;
  lower: number;
  win: number;
  push: number;
  loss: number;
  net: number;
  winPct: number;
}

export interface OverUnderTableRow {
  rank: number;
  clubId: string;
  nameZh: string;
  logo: string;
  played: number;
  over: number;
  push: number;
  under: number;
  overPct: number;
  avgTotalGoals: number;
}

export interface LeagueDeepStats {
  totalCompleted: number;
  totalUpcoming: number;
  homeWins: number;
  draws: number;
  awayWins: number;
  homeWinPct: number;
  drawPct: number;
  awayWinPct: number;
  avgGoals: number;
  avgHomeGoals: number;
  avgAwayGoals: number;
  over25Pct: number;
  bttsPct: number;
  goalBuckets: { label: string; count: number; pct: number }[];
  htFtStats: { code: string; count: number; pct: number }[];
  topScores: { score: string; count: number; pct: number }[];
  handicapTable: HandicapTableRow[];
  overUnderTable: OverUnderTableRow[];
  extremes: {
    bestAttack: { nameZh: string; value: string } | null;
    bestDefense: { nameZh: string; value: string } | null;
    worstDefense: { nameZh: string; value: string } | null;
    handicapKing: { nameZh: string; value: string } | null;
    overGoalsKing: { nameZh: string; value: string } | null;
  };
}

export interface LeagueHubData {
  leagueId: LeagueId;
  leagueName: string;
  leagueNameEn: string;
  country: string;
  standings: {
    total: StandingRow[];
    home: StandingRow[];
    away: StandingRow[];
  };
  seasonLeaders: {
    scorers: SeasonLeaderRow[];
    assisters: SeasonLeaderRow[];
    contributors: SeasonLeaderRow[];
    discipline: SeasonLeaderRow[];
  };
  deepStats: LeagueDeepStats;
}

export interface SmartParlayLeg {
  matchId: string;
  issueCode: string;
  leagueName: string;
  matchTitle: string;
  pickCode: string;
  pickLabel: string;
  odds: number;
}

export interface SmartParlay {
  id: string;
  title: string;
  combinedOdds: number;
  hitProbPct: number;
  legs: SmartParlayLeg[];
}

export interface MatchHubDataset {
  generatedAt: string;
  basedOnCardMonth: string;
  totalMatches: number;
  completedCount: number;
  upcomingCount: number;
  aiHighlights: {
    bankerMatchIds: string[];
    valueMatchIds: string[];
    smartParlays: SmartParlay[];
  };
  leagueHubs: Record<LeagueId, LeagueHubData>;
  matches: MatchItem[];
}

export interface SimMatchSelection {
  matchId: string;
  outcomes: SimOutcomeCode[];               // e.g. ['3', '1'] for double-chance
  isBanker: boolean;                        // 设胆
}

export interface SavedSimSlip {
  id: string;
  createdAt: string;
  passTypes: number[];                      // e.g. [1, 2, 3] -> 单关, 2串1, 3串1
  multiplier: number;                       // 倍数
  totalNotes: number;                       // 注数
  totalPoints: number;                      // 模拟积分消耗 (每注 2 积分 * 倍数)
  minReturn: number;
  maxReturn: number;
  selections: {
    matchId: string;
    issueCode: string;
    leagueName: string;
    homeNameZh: string;
    awayNameZh: string;
    dateBj: string;
    outcomes: SimOutcomeCode[];
    oddsMap: Record<SimOutcomeCode, number>;
    isBanker: boolean;
  }[];
}
