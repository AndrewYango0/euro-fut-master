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
  totalClubs: number;
  totalPlayers: number;
  totalCoaches: number;
  leagues: LeagueSummary[];
  clubs: ClubSummary[];
  cards: FutCard[];
}

export interface DatasetIndex {
  latestMonth: string;
  availableMonths: {
    month: string;
    label: string;
    totalCards: number;
    potmCount: number;
    totwCount: number;
    generatedAt: string;
  }[];
}
