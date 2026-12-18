import React from 'react';
import { ShieldAlert, Trophy } from 'lucide-react';

interface ComplianceFooterProps {
  onNavigateTab: (tab: string) => void;
}

export const ComplianceFooter: React.FC<ComplianceFooterProps> = ({ onNavigateTab }) => {
  return (
    <footer className="mt-12 border-t border-slate-800/80 bg-[#050810] text-slate-400">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Portal Quick Directory */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 text-xs">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-white font-fut font-bold text-base">
              <Trophy className="w-4 h-4 text-amber-400" />
              EURO FUT <span className="text-amber-400">MASTER</span>
            </div>
            <p className="text-slate-500 leading-relaxed">
              融合 EA Sports FC 官方能力底盘与欧洲五大联赛实时赛果、盘路统计及泊松 xG 模型的综合足球数据门户。
            </p>
          </div>

          <div className="space-y-2">
            <h4 className="font-extrabold text-slate-200">赛事比分与指数</h4>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-slate-400">
              <button type="button" onClick={() => onNavigateTab('matches')} className="hover:text-amber-300 cursor-pointer">
                即时比分门户
              </button>
              <button type="button" onClick={() => onNavigateTab('euro')} className="hover:text-amber-300 cursor-pointer">
                欧冠/欧战跨联赛专区
              </button>
              <button type="button" onClick={() => onNavigateTab('review')} className="hover:text-amber-300 cursor-pointer">
                AI 赛后比对与经验库
              </button>
              <button type="button" onClick={() => onNavigateTab('simulator')} className="hover:text-amber-300 cursor-pointer">
                量化回测与 3/1/0 计算器
              </button>
              <button type="button" onClick={() => onNavigateTab('logs')} className="hover:text-amber-300 cursor-pointer">
                系统运行日志中心
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="font-extrabold text-slate-200">五大联赛资料库</h4>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-slate-400">
              <button type="button" onClick={() => onNavigateTab('leagues')} className="hover:text-amber-300 cursor-pointer">
                总/主/客积分榜
              </button>
              <button type="button" onClick={() => onNavigateTab('leagues')} className="hover:text-amber-300 cursor-pointer">
                万次蒙特卡洛结局仿真
              </button>
              <button type="button" onClick={() => onNavigateTab('leagues')} className="hover:text-amber-300 cursor-pointer">
                让球盘路与大小球榜
              </button>
              <button type="button" onClick={() => onNavigateTab('leagues')} className="hover:text-amber-300 cursor-pointer">
                赛季射手与助攻榜
              </button>
              <button type="button" onClick={() => onNavigateTab('formations')} className="hover:text-amber-300 cursor-pointer">
                五大联赛球队常用阵型
              </button>
              <button type="button" onClick={() => onNavigateTab('tactics')} className="hover:text-amber-300 cursor-pointer">
                96 队阵容战术板
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="font-extrabold text-slate-200">FIFA 动态角色卡</h4>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-slate-400">
              <button type="button" onClick={() => onNavigateTab('explorer')} className="hover:text-amber-300 cursor-pointer">
                3100+ 球员与主帅卡库
              </button>
              <button type="button" onClick={() => onNavigateTab('weekly')} className="hover:text-amber-300 cursor-pointer">
                每周伤停与更衣室情报
              </button>
              <button type="button" onClick={() => onNavigateTab('trends')} className="hover:text-amber-300 cursor-pointer">
                月度最佳 POTM / TOTW
              </button>
              <button type="button" onClick={() => onNavigateTab('pk')} className="hover:text-amber-300 cursor-pointer">
                多卡六维雷达 PK 台
              </button>
            </div>
          </div>
        </div>

        {/* Compliance Notice (对标 500.com 合规声明) */}
        <div className="rounded-xl bg-slate-900/60 border border-slate-800/80 p-3.5 flex items-start gap-2.5 text-[11px] text-slate-400 leading-relaxed">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <strong className="text-slate-200">数据服务与合规声明：</strong>
            本平台所有赛事比分、联赛统计、历史指数参考、FIFA 动态能力值推演及「3/1/0 模拟选号计算器」仅作为纯体育数据分析与球迷免费策略模拟工具，
            <strong className="text-amber-300/90">不提供任何形式的互联网彩票销售、充值、投注或真实资金结算功能</strong>。请理性看球，享受纯粹足球战术与数据乐趣。
          </div>
        </div>
      </div>
    </footer>
  );
};
