import React, { useEffect, useState } from 'react';
import { Shield, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import { FutCard } from '../types/football';
import { getAttributeLabels, RARITY_THEMES } from '../utils/cardTheme';
import { getCardNameParts } from '../utils/nameFormat';

/** Ensures white/very-light club kit colors (e.g. Tottenham/Real Madrid #ffffff) never render white-on-white */
function getSafeKitColor(hex?: string): string {
  const clean = (hex || '').replace('#', '').trim();
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (lum > 0.72) {
      return '#13223b';
    }
  }
  return hex || '#1e293b';
}

interface FutCardViewProps {
  card: FutCard;
  size?: 'sm' | 'md' | 'lg';
  onClick?: (card: FutCard) => void;
  selected?: boolean;
  onCompareToggle?: (card: FutCard, e: React.MouseEvent) => void;
  isCompared?: boolean;
  cardRef?: React.Ref<HTMLDivElement>;
}

export const FutCardView: React.FC<FutCardViewProps> = ({
  card,
  size = 'md',
  onClick,
  selected = false,
  onCompareToggle,
  isCompared = false,
  cardRef,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [clubFailed, setClubFailed] = useState(false);
  const [flagFailed, setFlagFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    setClubFailed(false);
    setFlagFailed(false);
  }, [card.id, card.avatarUrl]);

  const safeKitBg = getSafeKitColor(card.clubColor);
  const isPngCutout = Boolean(card.avatarUrl && /\.png(\?|$)/i.test(card.avatarUrl));

  const theme = RARITY_THEMES[card.rarity] || RARITY_THEMES.gold_common;
  const attrLabels = getAttributeLabels(card);
  const wi = card.weeklyIntel;

  const initials = card.shortName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase())
    .join('');

  // Resolve compact weekly status pill for card faces
  const weeklyPill = (() => {
    if (!wi) return null;
    if (card.role === 'player') {
      if (wi.availability === 'injured') {
        return {
          short: '伤缺',
          full: wi.injuryType ? `伤缺·${wi.injuryType.slice(0, 4)}` : '伤病缺阵',
          cls: 'bg-rose-600 text-white border-rose-300',
        };
      }
      if (wi.isSuspended) {
        return {
          short: '停赛',
          full: wi.suspensionReason?.includes('红') ? '红牌停赛' : `${wi.seasonYellows}黄停赛`,
          cls: 'bg-red-600 text-white border-red-300',
        };
      }
      if (wi.availability === 'doubtful') {
        return {
          short: '存疑',
          full: wi.playChance ? `存疑 ${wi.playChance}%` : '出战存疑',
          cls: 'bg-amber-500 text-slate-950 border-amber-200',
        };
      }
      if (wi.yellowWarning) {
        return {
          short: `${wi.seasonYellows}黄!`,
          full: `${wi.seasonYellows}黄·差1停赛`,
          cls: 'bg-yellow-400 text-slate-950 border-yellow-100',
        };
      }
      if (wi.conflictSeverity === 'conflict' || wi.conflictSeverity === 'tension') {
        return {
          short: '风波',
          full: wi.conflictTag || '队内风波',
          cls: 'bg-orange-600 text-white border-orange-300',
        };
      }
      return null;
    }
    // Coach card
    if (wi.conflictSeverity === 'conflict') {
      return {
        short: '矛盾',
        full: wi.conflictTag || '队内矛盾',
        cls: 'bg-rose-600 text-white border-rose-300',
      };
    }
    if (wi.conflictSeverity === 'tension') {
      return {
        short: '暗流',
        full: wi.conflictTag || '更衣室暗流',
        cls: 'bg-orange-500 text-slate-950 border-orange-200',
      };
    }
    if (wi.conflictSeverity === 'rumor') {
      return {
        short: '传闻',
        full: '更衣室传闻',
        cls: 'bg-amber-400/90 text-slate-950 border-amber-200',
      };
    }
    return null;
  })();

  // Compact tactical pitch card
  if (size === 'sm') {
    return (
      <div
        ref={cardRef}
        onClick={() => onClick?.(card)}
        className={`theme-preserve-dark group relative w-[104px] h-[146px] select-none cursor-pointer transition-transform duration-200 hover:-translate-y-1.5 ${
          selected ? 'scale-105 ring-2 ring-amber-400 rounded-xl' : ''
        }`}
      >
        <div
          className={`relative w-full h-full fut-shield-clip ${theme.bgClass} ${theme.glowClass} p-2 flex flex-col justify-between overflow-hidden`}
        >
          <div className="fut-holo-sheen pointer-events-none absolute inset-0 opacity-60" />
          <svg
            viewBox="0 0 100 140"
            className="pointer-events-none absolute inset-0 w-full h-full"
            preserveAspectRatio="none"
          >
            <polygon
              points="10,4.2 28,4.2 36,0 64,0 72,4.2 90,4.2 100,15.4 100,110.6 93,123.2 50,140 7,123.2 0,110.6 0,15.4"
              fill="none"
              stroke={theme.borderStroke}
              strokeOpacity="0.65"
              strokeWidth="2.2"
            />
          </svg>

          <div className="relative z-10 flex items-start justify-between">
            <div className={`leading-none ${theme.textPrimary}`}>
              <div className="font-fut text-[22px] font-bold tracking-tight leading-none">
                {card.ovr}
              </div>
              <div className="font-fut-cond text-[10px] font-bold uppercase tracking-wider opacity-90">
                {card.position}
              </div>
              {!clubFailed && card.clubLogo && (
                <img
                  src={card.clubLogo}
                  alt={card.clubNameZh}
                  onError={() => setClubFailed(true)}
                  className="w-4 h-4 object-contain mt-1 drop-shadow"
                />
              )}
            </div>

            <div className="w-14 h-14 flex items-end justify-center overflow-hidden -mr-1 mt-0.5">
              {!imgFailed && card.avatarUrl ? (
                <img
                  src={card.avatarUrl}
                  alt={card.name}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  onError={() => setImgFailed(true)}
                  className={
                    isPngCutout
                      ? 'w-14 h-14 object-cover object-top drop-shadow-[0_4px_6px_rgba(0,0,0,0.45)]'
                      : 'w-12 h-13 rounded-t-full rounded-b-lg object-cover object-top border border-white/40 shadow-md'
                  }
                />
              ) : (
                <div
                  className="w-11 h-12 rounded-t-full rounded-b-lg flex flex-col items-center justify-end pb-1 font-fut text-xs font-bold shadow-inner border border-white/30 relative overflow-hidden"
                  style={{ backgroundColor: safeKitBg, color: '#fff' }}
                >
                  <svg
                    viewBox="0 0 64 64"
                    className="absolute inset-0 w-full h-full opacity-35"
                  >
                    <circle cx="32" cy="21" r="11" fill="#ffffff" />
                    <path d="M10 62 C12 42, 52 42, 54 62 Z" fill="#ffffff" />
                  </svg>
                  <span className="relative z-10 drop-shadow">
                    {card.jersey ? `#${card.jersey}` : initials || 'FC'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {weeklyPill ? (
            <span
              className={`absolute top-1.5 right-1.5 z-20 px-1 py-0.2 rounded text-[8.5px] font-extrabold leading-tight border shadow ${weeklyPill.cls}`}
            >
              {weeklyPill.short}
            </span>
          ) : card.ovrDelta !== 0 ? (
            <span
              className={`absolute top-1.5 right-1.5 z-20 px-1 py-0.2 rounded text-[9px] font-bold leading-tight ${
                card.ovrDelta > 0
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-rose-500 text-white'
              }`}
            >
              {card.ovrDelta > 0 ? `+${card.ovrDelta}` : card.ovrDelta}
            </span>
          ) : null}

          <div className={`relative z-10 text-center pb-2 ${theme.textPrimary}`}>
            {(() => {
              const smParts = getCardNameParts(card, true);
              return (
                <div
                  className={`border-t ${theme.dividerColor} pt-0.5 flex items-baseline justify-center gap-1 px-0.5 leading-tight`}
                  title={smParts.zh ? `${card.name} (${smParts.zh})` : card.name}
                >
                  <span className="font-fut-cond text-[10px] font-extrabold uppercase truncate min-w-0">
                    {smParts.en}
                  </span>
                  {smParts.zh && (
                    <span className="font-sans text-[9.5px] font-extrabold shrink-0">
                      {smParts.zh}
                    </span>
                  )}
                </div>
              );
            })()}
            <div className="flex justify-center gap-1.5 text-[9px] font-fut-cond font-semibold opacity-90 leading-none mt-0.5">
              <span>{attrLabels[0].code[0]}{card.attributes.s1}</span>
              <span>{attrLabels[1].code[0]}{card.attributes.s2}</span>
              <span>{attrLabels[3].code[0]}{card.attributes.s4}</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isLg = size === 'lg';
  const dimClass = isLg ? 'w-[296px] h-[438px]' : 'w-[214px] h-[318px]';

  return (
    <div
      className={`theme-preserve-dark group relative ${dimClass} select-none ${
        onClick ? 'cursor-pointer' : ''
      } transition-all duration-250 hover:-translate-y-1.5`}
      onClick={() => onClick?.(card)}
    >
      {/* Compare Quick Action Button (outside export ref so exported PNG stays clean) */}
      {onCompareToggle && (
        <button
          type="button"
          onClick={(e) => onCompareToggle(card, e)}
          title={isCompared ? '移出PK对比' : '加入PK对比'}
          className={`absolute -top-2 -right-2 z-30 px-2 py-0.5 rounded-full text-[10px] font-bold border shadow-md transition-all ${
            isCompared
              ? 'bg-amber-400 text-slate-950 border-amber-200 scale-100'
              : 'bg-slate-900/90 text-slate-200 border-slate-700 opacity-0 group-hover:opacity-100 hover:border-amber-400 hover:text-amber-300'
          }`}
        >
          {isCompared ? 'PK中 ✓' : '+ PK'}
        </button>
      )}

      {/* Monthly Delta Floating Pill */}
      {card.ovrDelta !== 0 && (
        <div
          className={`absolute -top-2 left-3 z-30 flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold shadow-md border ${
            card.ovrDelta > 0
              ? 'bg-emerald-500 text-slate-950 border-emerald-300'
              : 'bg-rose-600 text-white border-rose-400'
          }`}
        >
          {card.ovrDelta > 0 ? (
            <TrendingUp className="w-3 h-3" />
          ) : (
            <TrendingDown className="w-3 h-3" />
          )}
          <span>{card.ovrDelta > 0 ? `+${card.ovrDelta}` : card.ovrDelta}</span>
        </div>
      )}

      {/* Exportable Card Body */}
      <div
        ref={cardRef}
        className={`relative w-full h-full fut-shield-clip ${theme.bgClass} ${theme.glowClass} ${
          selected ? 'ring-2 ring-amber-400' : ''
        } flex flex-col justify-between overflow-hidden ${
          isLg ? 'px-5 pt-6 pb-8' : 'px-3.5 pt-4 pb-6'
        }`}
      >
        {/* Holographic Foil Sheen */}
        <div className="fut-holo-sheen pointer-events-none absolute inset-0 opacity-75" />

        {/* Decorative Top Month / Rarity Tag */}
        <div className="pointer-events-none absolute top-1.5 left-1/2 -translate-x-1/2 z-20">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-fut-cond font-bold tracking-widest uppercase shadow-sm ${
              isLg ? 'text-[10px]' : 'text-[8.5px]'
            } ${theme.badgeBg}`}
          >
            {(card.rarity === 'potm' || card.rarity === 'totw') && (
              <Sparkles className="w-2.5 h-2.5" />
            )}
            {theme.shortTag} · {card.month.slice(2)}
          </span>
        </div>

        {/* SVG Metallic Shield Frame */}
        <svg
          viewBox="0 0 200 296"
          className="pointer-events-none absolute inset-0 w-full h-full z-20"
          preserveAspectRatio="none"
        >
          <polygon
            points="20,8.8 56,8.8 72,0 128,0 144,8.8 180,8.8 200,32.5 200,233.8 186,260.5 100,296 14,260.5 0,233.8 0,32.5"
            fill="none"
            stroke={theme.borderStroke}
            strokeOpacity="0.72"
            strokeWidth="3.2"
          />
          <polygon
            points="23,13 57,13 73,5 127,5 143,13 177,13 195,35 195,231 182,256 100,289 18,256 5,231 5,35"
            fill="none"
            stroke={theme.borderStroke}
            strokeOpacity="0.24"
            strokeWidth="1"
          />
        </svg>

        {/* Upper Section: OVR/Pos/Flag/Club + Portrait */}
        <div className="relative z-10 flex items-stretch justify-between mt-2">
          {/* Left Meta Rail */}
          <div
            className={`flex flex-col items-center ${theme.textPrimary} ${
              isLg ? 'w-14' : 'w-11'
            }`}
          >
            <div
              className={`font-fut font-bold leading-none tracking-tight ${
                isLg ? 'text-[48px]' : 'text-[34px]'
              }`}
            >
              {card.ovr}
            </div>
            <div
              className={`font-fut-cond font-extrabold uppercase tracking-wider ${
                isLg ? 'text-base mt-0.5' : 'text-xs'
              }`}
            >
              {card.role === 'coach' ? 'MGR' : card.position}
            </div>

            <div className={`w-7 border-t ${theme.dividerColor} my-1`} />

            {/* Flag */}
            <div className={isLg ? 'w-8 h-5' : 'w-6 h-4'}>
              {!flagFailed && card.flagUrl ? (
                <img
                  src={card.flagUrl}
                  alt={card.nationality}
                  onError={() => setFlagFailed(true)}
                  className="w-full h-full object-cover rounded-[2px] shadow-sm"
                />
              ) : (
                <div className="w-full h-full rounded-[2px] bg-black/25 flex items-center justify-center text-[8px] font-bold">
                  {card.nationalityCode || 'EU'}
                </div>
              )}
            </div>

            <div className={`w-7 border-t ${theme.dividerColor} my-1`} />

            {/* Club Crest */}
            <div className={isLg ? 'w-9 h-9' : 'w-7 h-7'}>
              {!clubFailed && card.clubLogo ? (
                <img
                  src={card.clubLogo}
                  alt={card.clubNameZh}
                  onError={() => setClubFailed(true)}
                  className="w-full h-full object-contain drop-shadow"
                />
              ) : (
                <Shield className="w-full h-full opacity-75" />
              )}
            </div>
          </div>

          {/* Right Portrait Area */}
          <div
            className={`relative flex-1 flex items-end justify-center overflow-hidden ${
              isLg ? 'h-[172px] -mr-2' : 'h-[122px] -mr-1'
            }`}
          >
            {/* Weekly Injury / Suspension / Conflict Status Badge on Card Face */}
            {weeklyPill && (
              <div
                className={`absolute top-1.5 right-1.5 z-20 px-1.5 py-0.5 rounded-md border font-sans font-extrabold shadow-md leading-none ${
                  isLg ? 'text-[10.5px]' : 'text-[8.5px]'
                } ${weeklyPill.cls}`}
              >
                {weeklyPill.full}
              </div>
            )}

            {/* Player Season Red / Yellow Card Tally Mini Badges */}
            {card.role === 'player' && wi && (wi.seasonYellows > 0 || wi.seasonReds > 0) && (
              <div className="absolute bottom-1 right-1.5 z-20 flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/80 backdrop-blur-xs border border-white/15 shadow">
                {wi.seasonYellows > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-[9px] font-fut font-bold text-yellow-300 leading-none">
                    <span className="inline-block w-2 h-2.5 rounded-[1.5px] bg-yellow-400 border border-yellow-200/70" />
                    {wi.seasonYellows}
                  </span>
                )}
                {wi.seasonReds > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-[9px] font-fut font-bold text-rose-300 leading-none">
                    <span className="inline-block w-2 h-2.5 rounded-[1.5px] bg-red-600 border border-red-300/70" />
                    {wi.seasonReds}
                  </span>
                )}
              </div>
            )}

            {/* Coach Squad Injury/Ban Mini Counter */}
            {card.role === 'coach' &&
              wi &&
              ((wi.squadInjuredCount || 0) + (wi.squadSuspendedCount || 0) > 0) && (
                <div className="absolute bottom-1 right-1.5 z-20 px-1.5 py-0.5 rounded bg-slate-950/80 border border-white/15 text-[8.5px] font-bold text-slate-200 leading-none shadow">
                  伤停 {(wi.squadInjuredCount || 0) + (wi.squadSuspendedCount || 0)}人
                </div>
              )}

            {!imgFailed && card.avatarUrl ? (
              isPngCutout ? (
                <img
                  src={card.avatarUrl}
                  alt={card.name}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  onError={() => setImgFailed(true)}
                  className={`${
                    isLg ? 'w-[168px] h-[168px]' : 'w-[120px] h-[120px]'
                  } object-contain object-bottom drop-shadow-[0_10px_12px_rgba(0,0,0,0.48)] transition-transform duration-300 group-hover:scale-105`}
                />
              ) : (
                <div
                  className={`${
                    isLg ? 'w-[126px] h-[150px] mb-1' : 'w-[92px] h-[110px] mb-0.5'
                  } rounded-t-full rounded-b-2xl overflow-hidden border-2 border-white/45 shadow-[0_10px_18px_rgba(0,0,0,0.45)] bg-slate-900/40 shrink-0`}
                >
                  <img
                    src={card.avatarUrl}
                    alt={card.name}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    onError={() => setImgFailed(true)}
                    className="w-full h-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                  />
                </div>
              )
            ) : (
              /* High-Contrast FIFA Bust Silhouette when no official photo exists (e.g. U18 debutant) */
              <div className="relative flex flex-col items-center justify-end pb-1">
                <div
                  className={`${
                    isLg ? 'w-[122px] h-[144px]' : 'w-[90px] h-[106px]'
                  } rounded-t-full rounded-b-2xl flex flex-col items-center justify-end pb-2 border-2 border-white/35 shadow-xl relative overflow-hidden`}
                  style={{
                    background: `radial-gradient(circle at 32% 22%, rgba(255,255,255,0.22), transparent 60%), ${safeKitBg}`,
                  }}
                >
                  <svg
                    viewBox="0 0 100 115"
                    className="absolute inset-0 w-full h-full opacity-30"
                  >
                    <circle cx="50" cy="36" r="18" fill="#ffffff" />
                    <path d="M14 115 C18 76, 82 76, 86 115 Z" fill="#ffffff" />
                  </svg>
                  <span
                    className={`relative z-10 font-fut font-bold text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.7)] ${
                      isLg ? 'text-2xl' : 'text-lg'
                    }`}
                  >
                    {card.role === 'coach' ? 'MGR' : card.jersey ? `#${card.jersey}` : initials}
                  </span>
                  <span className="relative z-10 text-[9px] font-fut-cond uppercase tracking-widest text-white/90 drop-shadow">
                    {card.role === 'coach' ? card.formation || 'COACH' : initials}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Nameplate & 6-Stat Readout */}
        <div className={`relative z-10 ${theme.textPrimary}`}>
          {/* Name Banner: English Name followed by Chinese Name */}
          {(() => {
            const parts = getCardNameParts(card, false);
            const isCompactText = parts.weightedLen > 17.5;
            const isUltraCompact = parts.weightedLen > 21.5;
            const enSize = isLg
              ? isUltraCompact
                ? 'text-[15px]'
                : isCompactText
                ? 'text-[17px]'
                : 'text-[19.5px]'
              : isUltraCompact
              ? 'text-[11.5px]'
              : isCompactText
              ? 'text-[12.5px]'
              : 'text-[14.5px]';
            const zhSize = isLg
              ? isUltraCompact
                ? 'text-[13px]'
                : isCompactText
                ? 'text-[14.5px]'
                : 'text-[16px]'
              : isUltraCompact
              ? 'text-[10.5px]'
              : isCompactText
              ? 'text-[11.5px]'
              : 'text-[12.5px]';

            return (
              <div
                className={`border-y ${theme.dividerColor} py-1.5 px-1 flex items-baseline justify-center gap-1.5 leading-tight`}
                title={parts.zh ? `${card.name} (${parts.zh})` : card.name}
              >
                <span
                  className={`font-fut-cond font-extrabold uppercase tracking-wide truncate min-w-0 ${enSize}`}
                >
                  {parts.en}
                </span>
                {parts.zh && (
                  <span className={`font-sans font-extrabold shrink-0 opacity-95 ${zhSize}`}>
                    {parts.zh}
                  </span>
                )}
              </div>
            );
          })()}

          {/* 2-Column x 3-Row FIFA Six-Attribute Grid */}
          <div
            className={`grid grid-cols-2 gap-x-2.5 ${
              isLg ? 'gap-y-1 py-2 px-2 text-[15px]' : 'gap-y-0.5 py-1.5 px-1 text-[12px]'
            } font-fut-cond`}
          >
            {[0, 3, 1, 4, 2, 5].map((idx) => {
              const meta = attrLabels[idx];
              const val = card.attributes[meta.key];
              const delta = card.attributeDeltas[meta.key];
              return (
                <div
                  key={meta.key}
                  className="flex items-center justify-between leading-tight"
                >
                  <span className="flex items-center gap-1">
                    <span className="font-fut font-bold">{val}</span>
                    <span className={`font-bold tracking-wider ${theme.textSecondary}`}>
                      {meta.code}
                    </span>
                    {isLg && (
                      <span className="text-[10px] opacity-75 font-sans">{meta.zh}</span>
                    )}
                  </span>
                  {delta !== 0 && (
                    <span
                      className={`text-[9px] font-extrabold ${
                        delta > 0
                          ? card.rarity === 'gold_rare' ||
                            card.rarity === 'gold_common' ||
                            card.rarity === 'silver_rare'
                            ? 'text-emerald-900'
                            : 'text-emerald-400'
                          : 'text-rose-500'
                      }`}
                    >
                      {delta > 0 ? `+${delta}` : delta}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Bottom Trait / Coach Tactical Strip */}
          <div
            className={`border-t ${theme.dividerColor} pt-1 flex items-center justify-center gap-2 ${
              isLg ? 'text-[11px]' : 'text-[9.5px]'
            } font-fut-cond font-bold opacity-90 truncate`}
          >
            {card.role === 'coach' ? (
              <>
                <span>阵型 {card.formation || '4-3-3'}</span>
                <span>·</span>
                <span className="truncate">{card.tacticalStyle || '均衡体系'}</span>
              </>
            ) : (
              <>
                {card.playStyles?.[0] ? (
                  <span className="truncate">◆ {card.playStyles[0]}</span>
                ) : (
                  <span>基础 {card.baseOvr}</span>
                )}
                {card.skillMoves && card.weakFoot ? (
                  <>
                    <span>·</span>
                    <span>
                      {card.skillMoves}★花式 {card.weakFoot}★逆足
                    </span>
                  </>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
