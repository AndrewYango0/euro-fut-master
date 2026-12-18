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
  aiReviewGeneratedAt?: string | null;
  teamFormationsGeneratedAt?: string | null;
  historicalLineupsGeneratedAt?: string | null;
  systemLogsGeneratedAt?: string | null;
  euroCupsGeneratedAt?: string | null;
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

export interface MarketOddsSignals {
  openImpliedProb: [number, number, number];   // 初盘去水隐含概率 [主%, 平%, 客%]
  probShift: [number, number, number];         // 即盘 - 初盘 隐含概率变动 [Δ主%, Δ平%, Δ客%]
  asianLineShift: number;                      // 亚盘盘口变动 (closeLine - openLine, 负=主升盘, 正=主退盘)
  steamSide: 'home' | 'draw' | 'away' | null;  // 临场降赔/升盘资金热捧方向
  fadeSide: 'home' | 'draw' | 'away' | null;   // 临场逆势升赔/退盘预警方向
  movementLevel: 'sharp' | 'moderate' | 'stable';
  summaryZh: string;                           // 中文盘口异动总结
}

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
  marketSignals?: MarketOddsSignals;
}

export interface ExactScoreProb {
  score: string;
  prob: number;
  home: number;
  away: number;
}

export type PredictionStage =
  | 'pipeline'
  | 'official_lineup'
  | 'frozen_prematch'
  | 'walk_forward'
  | 'live_recalibrated';

export interface MatchWeatherInfo {
  tempC: number;
  precipMm: number;
  windKmh: number;
  conditionZh: string;
  impactZh?: string | null;
}

export interface MatchDeepFactors {
  homeFormation: string;
  awayFormation: string;
  homePostureZh: string;
  awayPostureZh: string;
  tacticalSummaryZh: string;
  tacticalTag?: string | null;
  homeVenueWinPct?: number | null;
  awayVenueUnbeatenPct?: number | null;
  homeSotDominance?: number;
  awaySotDominance?: number;
  homeStakeZh?: string;
  awayStakeZh?: string;
  stakesSummaryZh?: string | null;
  weather?: MatchWeatherInfo | null;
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
  baselinePickCode?: string;
  baselinePickLabel?: string;
  baselineProbs?: [number, number, number];
  correctionReason?: string;
  appliedExperiences?: string[];
  riskTags?: string[];
  marketWeightUsed?: number;
  lineupAdjusted?: boolean;
  predictedAt?: string;                     // ISO-8601 UTC timestamp of the last AI win-rate inference
  predictionStage?: PredictionStage;
  deepFactors?: MatchDeepFactors;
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

export interface CrossCompFixtureItem {
  competition: string;                      // e.g. '欧冠' | '欧联' | '英联杯' | '国王杯'
  isEuropean: boolean;
  dateBj: string;
  opponent: string;
  isHome: boolean;
  gapDays: number;                          // 距本场间隔天数 (正数)
  direction: 'prev' | 'next';
  scoreText?: string | null;
}

export interface MatchScheduleContext {
  homeRestDays: number | null;
  awayRestDays: number | null;
  homeNextGapDays: number | null;
  awayNextGapDays: number | null;
  homeNextOpponent: string | null;
  awayNextOpponent: string | null;
  homePrevCompetition?: string | null;      // 上战若为欧战/杯赛则标注赛事名
  awayPrevCompetition?: string | null;
  homePrevOpponent?: string | null;
  awayPrevOpponent?: string | null;
  homeNextCompetition?: string | null;      // 下战若为欧战/杯赛则标注赛事名
  awayNextCompetition?: string | null;
  homeCrossCompAlert?: string | null;       // 跨赛事双赛疲劳/留力预警文案
  awayCrossCompAlert?: string | null;
  homeCrossCompMatches?: CrossCompFixtureItem[];
  awayCrossCompMatches?: CrossCompFixtureItem[];
}

export interface ConfirmedStarterEntry {
  espnId: string;
  cardId: string | null;
  name: string;
  position: string;
  jersey: string;
  ovr: number | null;
  isRegularCore: boolean;
}

export interface TeamOfficialLineup {
  confirmed: boolean;
  formation: string | null;
  starters: ConfirmedStarterEntry[];
  confirmedAvgOvr: number | null;
  bestAvgOvr: number | null;
  ovrDrop: number;                          // 负数表示比理论最强首发均评低
  rotatedCoreCount: number;                 // 轮休/缺阵的主力核心人数
  rotatedCoreNames: string[];               // 缺席/轮休的大牌名单
  missingKeyRoles: string[];                // 如 ['主力门将缺阵', '锋线头牌轮休']
  rotationLevel: 'full_strength' | 'minor' | 'heavy';
  summaryZh: string;
}

export interface MatchOfficialLineups {
  fetchedAt: string;
  fetchedAtIso?: string;
  minutesToKickoff?: number;
  source: 'espn_summary';
  home: TeamOfficialLineup;
  away: TeamOfficialLineup;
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
  officialLineups?: MatchOfficialLineups | null;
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

export interface AiReviewSummaryMeta {
  totalReviewed: number;
  frozenReviewed?: number;
  frozenErrorRatePct?: number;
  frozenHitRatePct?: number;
  backtestReviewed?: number;
  backtestErrorRatePct?: number;
  baselineErrorRatePct: number;
  calibratedErrorRatePct: number;
  errorRateReductionPct: number;
  upcomingCalibratedCount: number;
  upcomingModifiedPicksCount: number;
  topLessonSummary: string;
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
  aiReviewSummary?: AiReviewSummaryMeta;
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

/* ============================================================================
 * Post-Match AI Comparison, Root-Cause Attribution & Experience Evolution Types
 * ========================================================================== */

export type DiscrepancyLevel = 'exact' | 'minor' | 'major' | 'upset';

export type PrimaryPickVerdict = 'hit' | 'hedged_hit' | 'miss' | 'banker_upset';

export interface AiErrorCauseItem {
  code: string;
  label: string;
  category: string;
  evidence: string;
  weight: number;
}

export interface MatchReviewRecord {
  matchId: string;
  issueCode: string;
  dateBj: string;
  timeBj: string;
  leagueId: LeagueId;
  leagueName: string;
  roundLabel: string;
  homeClubId: string;
  homeNameZh: string;
  awayClubId: string;
  awayNameZh: string;
  snapshotSource: 'frozen_prematch' | 'walk_forward' | 'live_auto';
  actual: {
    homeScore: number;
    awayScore: number;
    htHomeScore: number;
    htAwayScore: number;
    scoreText: string;
    resultCode: SimOutcomeCode;
    resultLabel: string;
    totalGoals: number;
    over25: boolean;
    btts: boolean;
    asianResult: 'win' | 'push' | 'loss';
    ouResult: 'over' | 'push' | 'under';
    homeRedCards: number;
    awayRedCards: number;
    shots: [number, number];
    shotsOnTarget: [number, number];
    possession: [number, number];
  };
  predicted: {
    pickCode: string;
    pickLabel: string;
    confidence: number;
    isBanker: boolean;
    homeXg: number;
    awayXg: number;
    totalXg: number;
    homeWinProb: number;
    drawProb: number;
    awayWinProb: number;
    over25Prob: number;
    bttsProb: number;
    asianLine: number;
    asianLineZh: string;
    valuePick: SimOutcomeCode | null;
    valueLabel: string | null;
    valueEdgePct: number;
    topScore: string;
    baselinePickCode?: string;
    baselinePickLabel?: string;
    predictedAt?: string;
    correctionReason?: string;
  };
  comparison: {
    primaryHit: boolean;
    baselinePrimaryHit: boolean;
    fixedBaselineError: boolean;
    primaryVerdict: PrimaryPickVerdict;
    assignedProbPct: number;
    brierScore: number;
    baselineBrierScore: number;
    xgDiff: number;
    ouHit: boolean;
    bttsHit: boolean;
    ahHit: boolean | null;
    exactScoreRank: number | null;
    valueVerdict: 'value_hit' | 'value_trap' | 'none';
    alignmentScore: number;
    discrepancyLevel: DiscrepancyLevel;
  };
  errorCauses: AiErrorCauseItem[];
  rootCauseSummary: string;
  extractedLesson: string;
}

export interface DailyReviewSummary {
  dateBj: string;
  totalMatches: number;
  frozenCount?: number;
  walkForwardCount?: number;
  hitCount: number;
  missCount: number;
  errorRatePct: number;
  baselineErrorRatePct: number;
  ouHitRatePct: number;
  exactScoreTop6Pct: number;
  exactCount: number;
  minorCount: number;
  majorCount: number;
  upsetCount: number;
  topErrorCauses: { code: string; label: string; count: number }[];
  dayTakeaway: string;
}

export interface AiErrorTaxonomyItem {
  code: string;
  label: string;
  category: string;
  totalOccurrences: number;
  primaryMissCount: number;
  shareOfMissesPct: number;
  countermeasureRule: string;
  recentExamples: {
    matchId: string;
    dateBj: string;
    leagueName: string;
    title: string;
    pickLabel: string;
    evidence: string;
  }[];
}

export interface AiGlobalExperienceRule {
  id: string;
  title: string;
  triggerCondition: string;
  action: string;
  impactSummary: string;
}

export interface AiLeagueExperienceProfile {
  leagueId: LeagueId;
  leagueName: string;
  matchesReviewed: number;
  actualAvgGoals: number;
  baselineAvgXg: number;
  actualDrawPct: number;
  goalPaceMultiplier: number;
  drawScaleMultiplier: number;
  baselineErrorPct: number;
  calibratedErrorPct: number;
  errorDeltaPct: number;
  keyLesson: string;
}

export interface AiClubExperienceProfile {
  clubId: string;
  clubNameZh: string;
  leagueId: LeagueId;
  leagueName: string;
  logo: string;
  matchesReviewed: number;
  aiHitCount: number;
  aiMissCount: number;
  aiErrorPct: number;
  drawRatePct: number;
  wastefulCount: number;
  bankerFailCount: number;
  redCardCount: number;
  perfResidual: number;
  goalTempoResidual: number;
  topErrorCause: string;
  tags: string[];
  clubLesson: string;
}

export interface AiWalkForwardValidation {
  totalMatches: number;
  baselineErrorRatePct: number;
  calibratedErrorRatePct: number;
  errorRateReductionPct: number;
  relativeErrorReductionPct: number;
  fixedMatchesCount: number;
  baselineSinglePrecisionPct: number;
  calibratedSinglePrecisionPct: number;
  baselineBrierScore: number;
  calibratedBrierScore: number;
  baselineOuAccuracyPct: number;
  calibratedOuAccuracyPct: number;
  baselineBankerErrorPct: number;
  calibratedBankerErrorPct: number;
  exactScoreTop6CoveragePct: number;
  rollingTrend: {
    periodLabel: string;
    matches: number;
    baselineErrorPct: number;
    calibratedErrorPct: number;
  }[];
}

export interface PrematchSnapshotEntry {
  capturedAt?: string;
  dateBj?: string;
  prediction?: MatchPrediction;
  [key: string]: unknown;
}

export interface AiFrozenLiveValidation {
  totalMatches: number;
  hitCount: number;
  missCount: number;
  hitRatePct: number;
  errorRatePct: number;
  singlePickCount: number;
  singlePrecisionPct: number;
  brierScore: number;
  ouAccuracyPct: number;
  bankerCount: number;
  bankerErrorPct: number;
  exactScoreTop6CoveragePct: number;
  firstDateBj: string | null;
  lastDateBj: string | null;
}

export interface AiReviewLedgerDataset {
  generatedAt: string;
  totalReviewed: number;
  frozenPrematchCount?: number;
  walkForwardCount?: number;
  matchdaysReviewed: number;
  upcomingCalibratedCount: number;
  upcomingModifiedPicksCount: number;
  frozenLiveValidation?: AiFrozenLiveValidation;
  walkForwardValidation: AiWalkForwardValidation;
  errorTaxonomy: AiErrorTaxonomyItem[];
  experienceStore: {
    globalRules: AiGlobalExperienceRule[];
    leagueProfiles: AiLeagueExperienceProfile[];
    clubProfiles: AiClubExperienceProfile[];
  };
  dailySummaries: DailyReviewSummary[];
  reviews: MatchReviewRecord[];
  prematchSnapshots?: Record<string, PrematchSnapshotEntry>;
}

export interface UserMatchReviewNote {
  matchId: string;
  updatedAt: string;
  customCauseTag?: string;
  note: string;
  lessonForNextTime?: string;
}

export interface CustomExperienceRule {
  id: string;
  createdAt: string;
  scopeType: 'global' | 'league' | 'club';
  scopeId: string; // 'all' | LeagueId | clubId
  scopeName: string;
  sourceMatchId?: string;
  causeLabel: string;
  ruleText: string;
  enabled: boolean;
}

/* ============================================================================
 * Real Pre-Kickoff (~60m) / Live / Post-Match Official Matchday Lineup Types
 * ========================================================================== */

export type OfficialLineupPhase =
  | 'far_pre'         // > 90m before kickoff: official team sheet not yet due
  | 'awaiting_sheet'  // <= 90m before kickoff: probed ESPN/Opta, awaiting club submission
  | 'partial'         // One side has submitted official 11, awaiting opponent
  | 'confirmed'       // Both sides' 11 official starters confirmed by Opta/ESPN
  | 'unavailable';    // Network offline or historical summary roster unavailable

export interface OfficialPlayerMatchMeta {
  espnAthleteId: string;
  displayName: string;
  jersey: string;
  espnPosition: string;
  formationPlace: number | null;
  isStarter: boolean;
  subbedIn: boolean;
  subInMinute: string | null;
  subbedOut: boolean;
  subOutMinute: string | null;
  yellowCard: boolean;
  redCard: boolean;
  goals: number;
  isSynthesizedCard?: boolean;
  isSurpriseStarter?: boolean;
}

export interface OfficialBenchEntry {
  player: FutCard;
  meta: OfficialPlayerMatchMeta;
}

export interface OfficialRotationDiff {
  projectedAvgOvr: number;
  officialAvgOvr: number;
  ovrDelta: number;                // officialAvgOvr - projectedAvgOvr
  attRating: number;
  midRating: number;
  defRating: number;
  projectedAttRating: number;
  projectedMidRating: number;
  projectedDefRating: number;
  rotatedToBench: FutCard[];       // Fit expected starters sitting on official bench
  rotatedOutOfSquad: FutCard[];    // Fit expected starters left out of matchday squad
  surpriseStarters: FutCard[];     // Actual starters who were not in paper best XI
  severity: 'full_strength' | 'minor_rotation' | 'heavy_rotation';
  summaryText: string;
}

export interface OfficialTeamLineup {
  isOfficial: boolean;
  formation: string;
  starters: {
    slot: {
      role: string;
      preferPos: string[];
      preferGroup: 'GK' | 'DEF' | 'MID' | 'FWD';
      x: number;
      y: number;
    };
    player: FutCard;
    meta?: OfficialPlayerMatchMeta;
  }[];
  bench: OfficialBenchEntry[];
  avgStarterOvr: number;
  rotation: OfficialRotationDiff;
}

export interface RecalibratedPredictionResult {
  homeXg: number;
  awayXg: number;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  over25Prob: number;
  bttsProb: number;
  pickCode: string;
  pickLabel: string;
  topScores: ExactScoreProb[];
  netHomeOvrEdgeShift: number;     // (homeOvrDelta - awayOvrDelta)
  pickChanged: boolean;
  adjustmentNote: string;
}

export interface LateWarmupSwap {
  side: 'home' | 'away';
  clubNameZh: string;
  inPlayer: FutCard;
  outPlayer: FutCard;
}

export interface OfficialMatchLineupSnapshot {
  matchId: string;
  leagueId: LeagueId;
  phase: OfficialLineupPhase;
  minutesToKickoff: number;
  fetchedAt: string;
  fetchedAtIso?: string;
  /** ISO-8601 UTC timestamp when pre-match official XI last recalibrated AI win-rate */
  recalibratedAtIso?: string | null;
  /** True once the T-15m final pre-kickoff pull has executed and locked the starting XI */
  finalPreKickoffLocked: boolean;
  finalLockedAt: string | null;
  lateWarmupSwaps: LateWarmupSwap[];
  home: OfficialTeamLineup;
  away: OfficialTeamLineup;
  recalibratedPrediction: RecalibratedPredictionResult | null;
}

export interface MatchLineupBadgeInfo {
  matchId: string;
  confirmed: boolean;
  partial: boolean;
  finalLocked: boolean;
  hasWarmupSwap: boolean;
  heavyRotationSide: 'home' | 'away' | 'both' | null;
  homeOvrDelta: number;
  awayOvrDelta: number;
  fetchedAt: string;
  fetchedAtIso?: string;
  recalibratedAtIso?: string;
}

/* ============================================================================
 * Top-5 Leagues Team Common Formations & Real Season Playing Squad Types
 * ========================================================================== */

export type FormationStabilityLevel = 'locked' | 'dual' | 'flexible';

export type PlayerUsageTier =
  | 'iron_core'
  | 'regular'
  | 'rotation'
  | 'impact_sub'
  | 'fringe'
  | 'unused';

export interface FormationSlotPlayerSummary {
  cardId: string | null;
  espnId: string;
  name: string;
  nameZh: string;
  jersey: string;
  ovr: number | null;
  position: string;
  avatarUrl?: string | null;
  startsInSlot: number;
  totalStarts?: number;
}

export interface FormationPitchSlotData {
  slotIndex: number;
  role: string;
  group: 'GK' | 'DEF' | 'MID' | 'FWD';
  x: number;
  y: number;
  primaryPlayer: FormationSlotPlayerSummary;
  backups: FormationSlotPlayerSummary[];
}

export interface ClubFormationStatItem {
  formation: string;
  backlineGroup: string;
  count: number;
  pct: number;
  wins: number;
  draws: number;
  losses: number;
  winRatePct: number;
  ppg: number;
  goalsFor: number;
  goalsAgainst: number;
  avgGoalsFor: number;
  avgGoalsAgainst: number;
  lastUsedDate: string;
  lineupSlots: FormationPitchSlotData[];
}

export interface PlayerRecentMatchTrail {
  matchId: string;
  dateBj?: string;
  opponentZh?: string;
  formation?: string;
  status: 'start' | 'sub' | 'bench' | 'absent';
  minutes: number;
}

export interface ClubPlayerUsageItem {
  playerKey: string;
  cardId: string | null;
  espnId: string;
  name: string;
  nameZh: string;
  jersey: string;
  position: string;
  positionGroup: PositionGroup;
  ovr: number | null;
  avatarUrl?: string | null;
  playedPositions: string[];
  appearances: number;
  starts: number;
  subIns: number;
  unusedBench: number;
  minutes: number;
  avgMinutes: number;
  startRatePct: number;
  appearanceRatePct: number;
  usageTier: PlayerUsageTier;
  goals: number;
  assists: number;
  yellowCards: number;
  redCards: number;
  recent5: PlayerRecentMatchTrail[];
}

export interface ClubBriefStarterItem {
  cardId: string | null;
  nameZh: string;
  jersey: string;
  role: string;
  group: string;
  ovr: number | null;
  starts: number;
}

export interface ClubBriefSubItem {
  cardId: string | null;
  nameZh: string;
  jersey: string;
  position: string;
  ovr: number | null;
  starts: number;
  subIns: number;
  appearances: number;
  minutes: number;
}

export interface ClubFormationMatchLog {
  matchId: string;
  dateBj: string;
  roundLabel: string;
  isHome: boolean;
  opponentClubId: string;
  opponentNameZh: string;
  opponentLogo?: string;
  scoreText: string;
  result: 'W' | 'D' | 'L';
  formation: string;
  starters: {
    cardId: string | null;
    nameZh: string;
    jersey: string;
    role: string;
    subOutMin: number | null;
    goals: number;
  }[];
  subsIn: {
    cardId: string | null;
    nameZh: string;
    jersey: string;
    position: string;
    subInMin: number | null;
    goals: number;
  }[];
}

export interface ClubFormationProfile {
  clubId: string;
  leagueId: LeagueId;
  leagueName: string;
  clubName: string;
  clubNameZh: string;
  logo: string;
  rank: number;
  points: number;
  played: number;
  avgSquadOvr: number;
  coachId: string;
  coachName: string;
  registeredFormation: string;
  tacticalStyle: string;
  matchesAnalyzed: number;
  primaryFormation: string;
  primaryFormationPct: number;
  primaryFormationWinRatePct: number;
  formationStability: FormationStabilityLevel;
  backlineGroup: string;
  distinctFormationsCount: number;
  formations: ClubFormationStatItem[];
  squadSummary: {
    totalRosterPlayers: number;
    totalUsedPlayers: number;
    ironCoreCount: number;
    regularCount: number;
    rotationCount: number;
    impactSubCount: number;
    fringeCount: number;
    unusedCount: number;
    avgLineupChangesPerMatch: number;
    mostUsedStartingXI: ClubBriefStarterItem[];
    topSubs: ClubBriefSubItem[];
  };
  squadUsage: ClubPlayerUsageItem[];
  recentMatches: ClubFormationMatchLog[];
}

export interface FormationRankingRow {
  formation: string;
  backlineGroup: string;
  primaryClubCount: number;
  matchDeployments: number;
  deploymentPct: number;
  winRatePct: number;
  avgGoalsFor: number;
}

export interface LeagueFormationSummary {
  leagueId: LeagueId;
  leagueName: string;
  clubCount: number;
  matchesAnalyzed: number;
  topFormation: string;
  backlineBreakdown: {
    fourBack: number;
    threeBack: number;
    fiveBack: number;
  };
  avgUsedPlayersPerClub: number;
  formationRanking: FormationRankingRow[];
}

export interface TeamFormationsDataset {
  generatedAt: string;
  season: string;
  basedOnCardMonth: string;
  totalClubs: number;
  totalMatchesAnalyzed: number;
  totalTeamMatchSamples: number;
  totalUniqueUsedPlayers: number;
  globalSummary: {
    topFormation: string;
    backlineBreakdown: {
      fourBack: number;
      threeBack: number;
      fiveBack: number;
    };
    avgUsedPlayersPerClub: number;
    formationRanking: FormationRankingRow[];
  };
  leagueSummaries: LeagueFormationSummary[];
  clubs: ClubFormationProfile[];
}

/* ============================================================================
 * System Log Center Types (AI Predictions, API Data Fetches, Pre-Match Lineups)
 * ========================================================================== */

export type SystemLogCategory = 'ai_prediction' | 'api_fetch' | 'prematch_lineup';

export type SystemLogLevel = 'info' | 'success' | 'warn' | 'error';

export type SystemLogOrigin = 'runtime' | 'pipeline';

export interface SystemLogEntry {
  id: string;
  timestamp: string; // ISO-8601 UTC timestamp
  category: SystemLogCategory;
  level: SystemLogLevel;
  origin: SystemLogOrigin;
  source: string;
  action: string;
  title: string;
  summary: string;
  leagueId?: LeagueId | 'all';
  leagueName?: string;
  matchId?: string;
  matchLabel?: string;
  // API fetch telemetry
  endpoint?: string;
  httpStatus?: number | null;
  durationMs?: number | null;
  recordCount?: number | null;
  cacheHit?: boolean;
  // AI prediction update telemetry
  predictionStage?: PredictionStage;
  pickBefore?: string;
  pickAfter?: string;
  probSummary?: string;
  deltaSummary?: string;
  // Pre-match lineup confirmation telemetry
  lineupPhase?: OfficialLineupPhase;
  minutesToKickoff?: number | null;
  finalLocked?: boolean;
  homeFormation?: string | null;
  awayFormation?: string | null;
  rotationAlert?: string | null;
  warmupSwapCount?: number;
  // Expandable structured metadata
  details?: Record<string, unknown>;
}

export interface PipelineRunSummary {
  id: string;
  pipeline: 'match_hub' | 'monthly_cards' | 'weekly_intel' | 'team_formations';
  pipelineLabel: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: 'success' | 'partial' | 'error';
  summary: string;
  counts?: Record<string, number>;
}

export interface SystemLogsDataset {
  generatedAt: string;
  version: number;
  maxEntries: number;
  pipelineRuns: PipelineRunSummary[];
  entries: SystemLogEntry[];
}

/* ============================================================================
 * UEFA European Competitions (UCL / UEL / UECL) Dataset Types
 * ========================================================================== */

export type EuroCompetitionId = 'uefa.champions' | 'uefa.europa' | 'uefa.europa.conf';

export interface EuroTeamProfile {
  espnTeamId: string;
  top5ClubId: string | null;
  isTop5: boolean;
  nameEn: string;
  nameZh: string;
  leagueTag: string;
  logo: string;
  ovr: number;
  att: number;
  mid: number;
  def: number;
  formation: string;
  coachName: string;
}

export interface EuroMatchPrediction {
  homeXg: number;
  awayXg: number;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  over25Prob: number;
  bttsProb: number;
  pickCode: string;
  pickLabel: string;
  confidence: number;
  isBanker: boolean;
  tieAdvanceProb: [number, number];
  topScores: ExactScoreProb[];
  insight: string;
  predictedAt?: string | null;
  locked?: boolean;
}

export interface EuroCupMatch {
  id: string;
  espnEventId: string;
  competitionId: EuroCompetitionId;
  competitionName: string;
  competitionShort: string;
  kickoffUtc: string;
  dateBj: string;
  timeBj: string;
  venue: string;
  status: MatchStatus;
  statusLabel: string;
  hasTop5Club: boolean;
  bothTop5Clubs: boolean;
  home: EuroTeamProfile;
  away: EuroTeamProfile;
  homeScore: number | null;
  awayScore: number | null;
  euroOdds: [number, number, number];
  oddsSource: string;
  prediction: EuroMatchPrediction;
}

export interface EuroStandingRow {
  rank: number;
  teamKey: string;
  top5ClubId: string | null;
  isTop5: boolean;
  nameZh: string;
  leagueTag: string;
  logo: string;
  ovr: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  gf: number;
  ga: number;
  gd: number;
  points: number;
  recent: string[];
  zone: string;
  zoneTone: 'emerald' | 'sky' | 'rose';
}

export interface EuroCompetitionSummary {
  id: EuroCompetitionId;
  name: string;
  fullName: string;
  nameEn: string;
  short: string;
  totalMatches: number;
  completedCount: number;
  upcomingCount: number;
  top5InvolvedCount: number;
  standings: EuroStandingRow[];
}

export interface EuroCupsDataset {
  generatedAt: string;
  basedOnCardMonth: string;
  totalMatches: number;
  completedCount: number;
  upcomingCount: number;
  competitions: Record<EuroCompetitionId, EuroCompetitionSummary>;
  matches: EuroCupMatch[];
  prematchSnapshots?: Record<string, unknown>;
}
