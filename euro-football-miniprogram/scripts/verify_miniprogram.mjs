import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const mpDir = path.join(rootDir, 'miniprogram');

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`[验证失败] ${msg}`);
  }
}

// 1. 校验 project.config.json 与 app.json 页面、组件、图标完整性
const projCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'project.config.json'), 'utf8'));
assert(projCfg.miniprogramRoot === 'miniprogram/', 'miniprogramRoot 配置异常');
assert(projCfg.cloudfunctionRoot === 'cloudfunctions/', 'cloudfunctionRoot 配置异常');

const appJson = JSON.parse(fs.readFileSync(path.join(mpDir, 'app.json'), 'utf8'));
assert(Array.isArray(appJson.pages) && appJson.pages.length === 6, 'app.json 页面数量应为 6');

for (const pagePath of appJson.pages) {
  for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
    const full = path.join(mpDir, `${pagePath}${ext}`);
    assert(fs.existsSync(full), `缺失页面文件: ${pagePath}${ext}`);
  }
  const pJson = JSON.parse(fs.readFileSync(path.join(mpDir, `${pagePath}.json`), 'utf8'));
  const comps = pJson.usingComponents || {};
  for (const [compName, compRef] of Object.entries(comps)) {
    const cleanRef = compRef.startsWith('/') ? compRef.slice(1) : compRef;
    for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
      const cFull = path.join(mpDir, `${cleanRef}${ext}`);
      assert(fs.existsSync(cFull), `页面 ${pagePath} 引用的组件 ${compName} 缺失文件: ${cleanRef}${ext}`);
    }
  }
}

for (const tab of appJson.tabBar.list) {
  for (const key of ['iconPath', 'selectedIconPath']) {
    const iconFile = path.join(mpDir, tab[key]);
    assert(fs.existsSync(iconFile), `缺失底部导航图标: ${tab[key]}`);
    const head = fs.readFileSync(iconFile).subarray(0, 4);
    assert(head[0] === 0x89 && head[1] === 0x50, `图标不是合法 PNG: ${tab[key]}`);
  }
}

// 2. 校验云函数语法合法性
const cfIndex = path.join(rootDir, 'cloudfunctions', 'footballGateway', 'index.js');
assert(fs.existsSync(cfIndex), '缺失云函数 footballGateway/index.js');
new vm.Script(fs.readFileSync(cfIndex, 'utf8'), { filename: cfIndex });

// 3. 在模拟微信沙箱环境下加载全部小程序模块并执行功能冒烟测试
const storage = new Map();
let appInstance = null;
const registeredPages = [];
const registeredComponents = [];

globalThis.wx = {
  getStorageSync: (k) => storage.get(k),
  setStorageSync: (k, v) => storage.set(k, v),
  showToast: () => {},
  showModal: () => {},
  showLoading: () => {},
  hideLoading: () => {},
  setNavigationBarTitle: () => {},
  stopPullDownRefresh: () => {},
  navigateTo: () => {},
  switchTab: () => {},
  createSelectorQuery: () => ({
    in: () => ({
      select: () => ({
        fields: () => ({ exec: () => {} }),
      }),
    }),
  }),
};

globalThis.App = (spec) => {
  appInstance = spec;
  spec.onLaunch();
};
globalThis.getApp = () => appInstance;
globalThis.Page = (spec) => registeredPages.push(spec);
globalThis.Component = (spec) => registeredComponents.push(spec);

const requireCjs = createRequire(import.meta.url);
requireCjs(path.join(mpDir, 'app.js'));
assert(appInstance && appInstance.globalData, 'App 实例启动失败');

requireCjs(path.join(mpDir, 'components', 'ability-card', 'index.js'));
assert(registeredComponents.length === 1, 'ability-card 组件注册失败');

for (const pagePath of appJson.pages) {
  requireCjs(path.join(mpDir, `${pagePath}.js`));
}
assert(registeredPages.length === 6, '6 个业务页面未能全部成功注册');

// 4. 冒烟验证数据服务与战术排阵引擎
const cloudData = requireCjs(path.join(mpDir, 'services', 'cloudDataService.js'));
const lineupBuilder = requireCjs(path.join(mpDir, 'utils', 'lineupBuilder.js'));

const mf = await cloudData.loadManifest(false);
assert(mf.data.clubs.length === 96, `俱乐部数量异常: ${mf.data.clubs.length}`);

const engShard = await cloudData.loadLeagueCardsShard(mf.data.latestMonth, 'eng.1', false);
assert(engShard.data.cards.length >= 20, '内置英超球探卡预览包数量异常');

const topEngClub = engShard.data.clubs[0];
const clubPlayers = engShard.data.cards.filter((c) => c.clubId === topEngClub.id && c.role === 'player');
const lineup = lineupBuilder.buildBestLineupForClub(clubPlayers, '4-3-3');
assert(lineup.starters.length === 11, `榜首俱乐部 11 人首发排阵异常: ${lineup.starters.length}`);

const hub = await cloudData.loadLeagueHub(false);
assert(Object.keys(hub.data.leagueHubs).length === 5, '五大联赛积分中心加载异常');
const sampleMatch = hub.data.recentAndUpcomingMatches[0];
assert(sampleMatch && !('odds' in sampleMatch) && !('issueCode' in sampleMatch), '赛程记录存在敏感字段残留');
assert('kickoffUtc' in sampleMatch, '赛程记录缺少 kickoffUtc 字段');

const matchLineupService = requireCjs(path.join(mpDir, 'services', 'matchLineupService.js'));
assert(matchLineupService.FINAL_LINEUP_CUTOFF_MINUTES === 15, '开赛前15分钟终检阈值常量异常');
const sampleXi = await matchLineupService.loadMatchOfficialLineup(sampleMatch, mf.data.latestMonth, false);
assert(sampleXi && sampleXi.home && sampleXi.away, '赛程首发服务加载异常');

console.log('[SMOKE PASS] 小程序 6 大页面、组件、云函数语法、官方首发 T-15m 服务与 11 人战术排阵引擎全部验证通过！');
