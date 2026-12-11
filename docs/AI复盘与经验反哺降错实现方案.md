# AI 赛前分析 vs 当天实况比对 · 错因自动归因 · 历史经验库反哺降错实现方案

> **文档定位**：本文档完整记录 `EURO FUT MASTER` 项目中「赛前预测快照冻结 → 赛后六维实况比对 → 12 类证据链错因自动归因 → 历史经验库量化反哺降错」闭环系统的架构设计、核心数据结构、数学校准公式、前后端双通道实现细节与后续调优指南，供日常查询与迭代维护使用。

---

## 一、方案背景与核心设计目标

在足球赛事 AI 分析场景中，单纯依赖静态球队能力值（FIFA OVR）与基础泊松分布会产生三大典型问题：

1. **赛前现场易丢失（事后重算失真）**：ESPN 等公开赛事接口在比赛完场（`post`）后会自动移除赛前国际盘口（`odds`）；若每次重跑管线都用最新月份角色卡重算历史比赛预测，会造成「事后诸葛亮（未来数据泄露）」，无法真实还原比赛当天的 AI 预测水平。
2. **只看红黑不问根因**：传统回测仅统计胜平负命中率，无法区分「AI 场面推演完全正确，但前锋 18 次射门吐饼或早段红牌意外」与「模型过度迷信豪门纸面总评、忽视联赛高平局粘性的结构性偏差」。
3. **复盘经验无法闭环降错**：如果总结出的错因只停留在文字记录，不转化为动态概率校准倍率、单选防平阈值和稳胆过滤规则，AI 在后续比赛中仍会重复犯同类错误。

### 核心闭环架构图

```mermaid
flowchart TD
    subgraph PreMatch["阶段 1：赛前推演与快照冻结 (status = pre)"]
        A["FIFA 动态角色卡 + 近期战绩 + 休整天数"] --> B["基础 Dixon-Coles 泊松模型"]
        K["历史经验知识库 (联赛倍率 / 96队避坑画像 / 全局护栏)"] --> C["经验反哺校准引擎"]
        W["实时周报伤停 / 更衣室风波 + 国际体育即盘赔率"] --> C
        B --> C
        C --> D["输出校准后 AI 赛前分析 + 精选 2串1 / 稳胆榜"]
        D --> E["冻结赛前快照 prematchSnapshots (锁死赛前预测与盘口)"]
    end

    subgraph PostMatch["阶段 2：当天完场实况采集与六维比对 (status = post)"]
        F["当天比赛完场实况 (比分 / 半全场 / 红黄牌点球 / 控球射门射正)"] --> G["还原赛前冻结快照 + 逐项六维实况核对"]
        E --> G
        G --> H["计算 AI 契合度 (0-100分) 与四级出入评级"]
    end

    subgraph Attribution["阶段 3：证据链错因归因与经验反哺"]
        H -->|"存在出入 (minor / major / upset)"| I["12 类证据链错因诊断器 + 生成中文错因总结"]
        H -->|"完全吻合 (exact)"| J["正向验证样本"]
        I --> L["按比赛日推进更新经验库 (红牌异常场次自动降权防过拟合)"]
        J --> L
        U["用户人工复盘笔记 & 自定义避坑规则"] --> L
        L --> K
    end
```

---

## 二、代码与数据文件索引地图（速查表）

后续如需修改比对维度、调整校准参数或定制前端展示，可直接查阅下表对应文件：

| 层级 | 文件路径 | 核心职责与关键函数 / 接口 |
| :--- | :--- | :--- |
| **后端核心引擎** | [pipeline/ai_review_learning.py](file:///C:/Users/80602/Desktop/足球大师agent/pipeline/ai_review_learning.py) | `ERROR_CAUSE_CATALOG`（12 类错因字典）、`calibrate_prediction_with_experience`（经验反哺校准）、`evaluate_completed_match_vs_ai`（六维实况比对与错因诊断）、`run_closed_loop_review_and_calibration`（按日滚动推进主控与账本落盘） |
| **赛事构建管线** | [pipeline/generate_match_hub.py](file:///C:/Users/80602/Desktop/足球大师agent/pipeline/generate_match_hub.py) | 在生成单场基础预测后调用闭环引擎，先完成历史复盘与待赛经验校准，再从校准后的待赛池中遴选稳胆榜、价值偏差榜与精选 2串1，并向 `index.json` 写入 `aiReviewGeneratedAt` 版本戳 |
| **持久化总账本** | [public/data/ai_review_ledger.json](file:///C:/Users/80602/Desktop/足球大师agent/public/data/ai_review_ledger.json) | 持久化存储：滚动回测验证指标 `walkForwardValidation`、12 类错因统计 `errorTaxonomy`、经验库 `experienceStore`（全局法则 + 五大联赛参数 + 96 队画像）、按日比对摘要 `dailySummaries`、逐场比对详情 `reviews` 及赛前冻结快照 `prematchSnapshots` |
| **自动同步工作流** | [.github/workflows/monthly-cards.yml](file:///C:/Users/80602/Desktop/足球大师agent/.github/workflows/monthly-cards.yml) | 每日 08:00/18:00（周末加跑 21:00）先从 `data-live` 分支拉取上一版 `public/data/`（保留赛前冻结快照），执行比对与经验更新后再推回 `data-live`，实现零前端重部署热更新 |
| **类型契约定义** | [src/types/football.ts](file:///C:/Users/80602/Desktop/足球大师agent/src/types/football.ts) | 定义 `MatchReviewRecord`、`DailyReviewSummary`、`AiReviewLedgerDataset`、`UserMatchReviewNote`、`CustomExperienceRule` 以及 `MatchPrediction` 上的经验扩展字段 |
| **数据加载器** | [src/utils/dataLoader.ts](file:///C:/Users/80602/Desktop/足球大师agent/src/utils/dataLoader.ts) | `loadBootstrapDatasets()` 并行加载 `match_hub.json` 与 `ai_review_ledger.json`（优先远端 `data-live`，失败自动回退本地 `./data/`） |
| **即时比分结算** | [src/utils/liveScoreService.ts](file:///C:/Users/80602/Desktop/足球大师agent/src/utils/liveScoreService.ts) | 前端直连 ESPN 刷新当日比分时，同步解析半场比分、红黄牌/进球/点球/乌龙时间轴、全场控球射门技术统计及欧亚大小盘果 `settlement` |
| **前端实时比对引擎** | [src/utils/aiReviewEngine.ts](file:///C:/Users/80602/Desktop/足球大师agent/src/utils/aiReviewEngine.ts) | `buildLiveMatchReviewRecord`（前端检测到比赛刚完场时立即在浏览器内执行同款六维比对与错因总结）、`mergeLedgerWithLiveReviews`（合并静态账本与实时完场比对）、`downloadAiReviewArchive`（导出单日/全量 JSON 归档） |
| **本地与云同步状态** | [src/utils/userPreferences.ts](file:///C:/Users/80602/Desktop/足球大师agent/src/utils/userPreferences.ts) | 在 `localStorage` 与 GitHub Gist 云同步中持久化保存 `savedLiveReviews`（前端实时完场比对快照）、`userReviewNotes`（人工复盘笔记）和 `customExperienceRules`（自定义避坑经验法则） |
| **复盘进化工作台** | [src/components/AiReviewCenterView.tsx](file:///C:/Users/80602/Desktop/足球大师agent/src/components/AiReviewCenterView.tsx) | 顶部主导航「AI复盘与经验库」完整视图：降错 KPI 看板、按日比对档案库、错因归因图谱、经验进化法则与降错趋势图、96 队避坑画像及人工经验编辑器 |
| **单场弹窗与列表联动** | [src/components/MatchAnalysisModal.tsx](file:///C:/Users/80602/Desktop/足球大师agent/src/components/MatchAnalysisModal.tsx)<br>[src/components/MatchCenterView.tsx](file:///C:/Users/80602/Desktop/足球大师agent/src/components/MatchCenterView.tsx) | 赛事大厅展示完场 `✓命中 / ✓防中 / ✗出入` 与待赛 `经验纠偏` 标签；单场分析弹窗为待赛展示已注入经验与风险标签，为完场提供「AI赛后比对」专属标签页 |

---

## 三、阶段一：赛前快照冻结机制（防止数据穿越与赔率丢失）

### 1. 为什么必须冻结赛前快照？
- 待赛阶段（`status == "pre"`），ESPN 接口包含真实的国际体育公司初盘与即盘（`source: "espn_sportsbook"`），且球队周报伤停（`weeklyIntel`）反映的是**赛前当周**的真实缺阵情况。
- 一旦比赛踢完进入 `post` 状态，ESPN 接口会将 `odds` 字段清空；若下个月角色卡能力值更新后再重算历史场次，赛前真实预测就会被覆盖。

### 2. 快照存储与还原逻辑
在 [ai_review_learning.py](file:///C:/Users/80602/Desktop/足球大师agent/pipeline/ai_review_learning.py#L1172-L1200) 中：
1. **待赛冻结**：每当管线处理 `status == "pre"` 的待赛场次时，将该场次经过历史经验校准后的 `prediction`、原始基线 `baselinePrediction`、赛前盘口 `odds` 以及主客队伤停人数/更衣室冲突状态写入 `ai_review_ledger.json` 的 `prematchSnapshots[matchId]`。
2. **完场还原**：当次日定时任务检测到该场次变为 `status == "post"` 时：
   - 若 ESPN 已清空完场赔率而快照中存有 `espn_sportsbook` 真实赛前盘口，自动用快照盘口还原 `m["odds"]`，确保盘路赢输盘结算完全基于真实赛前终盘；
   - 直接提取快照中的 `snap["prediction"]`（标记 `snapshotSource: "frozen_prematch"`）与当天完场实况进行比对，做到 **100% 真实还原赛前预测**。
3. **历史存量回溯**：对于快照机制上线前已完场的历史赛事，系统采用**严格按比赛日推进的滚动在线评估（`snapshotSource: "walk_forward"`）**——即评估第 $D$ 天比赛时，模型**仅允许读取 `< D` 之前比赛日积累的经验参数**，绝不偷看当天及未来的任何赛果。

---

## 四、阶段二：AI 赛前分析 vs 当天实况「六维比对模型」

每场完场比赛在 `evaluate_completed_match_vs_ai()`（后端）与 `buildLiveMatchReviewRecord()`（前端实时）中统一从 **6 个维度**与当天实况逐项核对：

| 维度 | AI 赛前分析指标 | 当天比赛实况指标 | 比对判定规则 |
| :--- | :--- | :--- | :--- |
| **① 胜平负主推与稳胆** | `pickCode` (`3`/`1`/`0`/`3/1`/`1/0`)、`confidence`、`isBanker` | 终场比分对应 `resultCode` (`3`/`1`/`0`) | `resultCode in pickCode.split('/')` 判定是否命中；细分为 `hit`（单选直中）、`hedged_hit`（双选防冷命中）、`miss`（常规失误）、`banker_upset`（稳胆翻车） |
| **② 三项胜率与概率校准** | `[homeWinProb, drawProb, awayWinProb]` | 实际赛果 one-hot 向量 $[y_3, y_1, y_0]$ | 记录 AI 分配给实际赛果的概率 `assignedProbPct`，并计算三项 Brier 误差：$$\text{Brier} = \sum_{k \in \{3,1,0\}} \left(\frac{P_k}{100} - y_k\right)^2$$（越接近 0 代表概率校准越精准） |
| **③ 泊松预期进球与大小球** | `homeXg`、`awayXg`、`totalXg`、`over25Prob`、`bttsProb` | 实际总进球 `totalGoals`、是否 `≥3` 球、双方是否均进球、控球率与射门/射正数 | 计算总进球残差 `xgDiff = totalGoals - totalXg`；核对 `ouHit`（大小 2.5 球方向是否一致）与 `bttsHit`（双方进球预测是否一致） |
| **④ 亚盘让球倾向** | 预期净胜球相对于亚盘终盘的倾向：`homeXg - awayXg + asianCloseLine` | 实际亚盘结算 `asianResult` (`win` / `push` / `loss`) | 走水（`push`）记为 `null`；非走水时核对 AI 预期净胜倾向与实际赢输盘方向是否同向（`ahHit`） |
| **⑤ Dixon-Coles 波胆矩阵** | `topScores`（概率最高的前 6 个波胆比分） | 实际终场比分 `"homeScore-awayScore"` | 检查实际比分命中的波胆顺位 `exactScoreRank`（`1` = 首选波胆神准命中，`2..6` = Top6 矩阵覆盖，`null` = 极端大比分或冷门超出常规矩阵） |
| **⑥ 指数价值偏差博弈** | `valuePick`、`valueEdgePct`（AI 胜率超出市场隐含概率 $\ge 4.5\%$） | 实际赛果 `resultCode` | 若赛前给出价值博弈方向：命中记为 `value_hit`（冷门价值兑现），未中记为 `value_trap`（逆市场冷热伪价值陷阱） |

### 综合契合度评分（`alignmentScore: 0 ~ 100`）与四级出入评级

- **契合度计分公式**：
  $$\text{Score} = \text{clamp}\Big( \mathbb{I}_{\text{hit}} \cdot (46 \text{ 或双选 } 38) + \min(24,\; 0.42 \cdot P_{\text{actual}}) + 12 \cdot \mathbb{I}_{\text{ouHit}} + 6 \cdot \mathbb{I}_{\text{bttsHit}} + S_{\text{exact}} - \min(14,\; 3.5 \cdot |\text{xgDiff}|),\; 4,\; 99 \Big)$$
  其中波胆加分 $S_{\text{exact}}$：Top1 命中 `+14`，Top2~3 命中 `+10`，Top4~6 命中 `+6`。
- **四级出入等级 (`discrepancyLevel`)**：
  1. `exact`（**完全吻合**）：胜平负主推命中，且未出现显著大小球背离或伪价值陷阱；
  2. `minor`（**局部出入**）：胜平负主推命中，但大小 2.5 球判断相反且 $|\text{xgDiff}| \ge 1.65$ 球（如预测 1-0 小胜实际踢成 4-2 对攻大战），或附加的价值博冷方向落入陷阱；
  3. `major`（**方向失误**）：胜平负主推未命中（常规场次）；
  4. `upset`（**重大冷门 / 稳胆翻车**）：胜平负主推未命中，且该场被标记为 `isBanker` 稳胆或实际赛果赛前预测概率 $< 22\%$。

---

## 五、阶段三：12 类证据链错因自动归因字典

当比赛出现出入（`discrepancyLevel != "exact"`）时，归因引擎自动提取场上真实遥测数据（红牌时间、控球射门比、半全场比分反转、点球乌龙、主客场历史胜率、休整天数、伤停与更衣室冲突）匹配以下 **12 类标准错因**（按权重排序取 Top 3 组合生成中文错因总结与后续纠偏经验）：

| 错因代码 (`code`) | 错因名称 | 所属分类 | 自动触发的数据证据链判定条件 | 沉淀反制经验规则 |
| :--- | :--- | :--- | :--- | :--- |
| `red_card_disruption` | 红牌突发减员改写战局 | 突发事件 | AI 看好方全场红牌数 `> 0`（精确提取染红分钟与球员姓名） | 涉事球队吃牌风险偏高时降低单选稳胆权重，且在赛后更新战力残差时对该场降权防失真 |
| `finishing_wastefulness` | 场面占优但终结转化率失常 | 临场效率 | 看好方射门领先对手 `≥ 5` 次（或控球 `≥ 58%` 且射门 `≥ 14` 次），但实际进球 `≤ 1` 球 | 累加该队「得势不得分」计数，后续单选胜率门槛上浮，防破密集防守哑火闷平 |
| `clinical_counter_setpiece` | 防线抗反击脆弱或点球/乌龙突发 | 防守容错 | 对手 `≤ 8` 次射门却进 `≥ 2` 球、或看好方半场领先下半场崩盘遭逆转、或全场丢 `≥ 3` 球远超对手 `xG`、或对手获点球/乌龙大礼 | 强队防线容错率不足或易被打穿反击时，下调零封预期并适度补防冷门 |
| `draw_underestimation` | 低估平局粘性（脆弱区单博失手） | 概率校准 | 实际踢平（`1`），且 AI 赛前裸博单选 `3` 或 `0` 未做双选防平 | 首选胜率处于 `46%~54%` 脆弱区或高平局联赛时，自动加固为双选 `3/1` 或 `1/0` |
| `away_strength_underestimated` | 高估主场加成而低估强队客战 | 主客偏差 | 客胜（`0`），AI 却推主胜/主不败，且客队纸面均评高于主队 `≥ 1.2` 点 | 客队纸面均评显著领先主队（`> 2.0` 点）时削减静态主场泡沫，纠偏弱主不败误判 |
| `paper_ovr_overreliance` | 过度依赖 FIFA 纸面总评 | 战力评估 | 看好方无红牌失利，且纸面 OVR 领先对手 `≥ 2.2` 点 | 引入赛季真实抢分残差 `pts_vs_exp`，对持续跑输纸面评分的「纸面豪门」下调预期与稳胆评级 |
| `dark_horse_underestimation` | 低估黑马真实抢分与对抗韧性 | 战力评估 | 爆冷方此前已赛 `≥ 5` 场且真实抢分效率残差 `pts_vs_exp ≥ +0.18` | 对赛季持续跑赢纸面底盘的黑马球队给予正向战力补偿 |
| `venue_split_divergence` | 忽视主客场龙虫剧烈反差 | 主客偏差 | 看好客队此前客场胜率 `≤ 34%`，或看好主队此前主场胜率 `≤ 35%` | 结合主客场分项战绩反差修正跨主客场盲目高估 |
| `schedule_fatigue_lookahead` | 密集赛程体能透支或下战留力 | 赛程体能 | 看好方距上场休整 `≤ 3` 天，或距离下一场赛事间隔 `≤ 4` 天（标注下轮对手与半场领先失势） | 紧邻下一场恶战（`≤ 3` 天）时在校准模型中叠加留力轮换折损因子 |
| `injury_conflict_impact` | 主力伤停折损或更衣室风波减成不足 | 伤停内耗 | 看好方当周伤停人数 `≥ 4` 人，或存在更衣室矛盾/帅位危机（`tension` / `conflict`） | 待赛按健康可出战首发 11 人均评扣减核心缺阵战力，并对内讧球队施加稳定性折损 |
| `market_odds_trap` | 逆市场指数冷热陷阱（伪价值） | 指数背离 | 模型判定某方向具备价值偏差（`valuePick`），但最终未打出 | 融合国际体育指数先验，当临场欧指较初盘逆势大幅抬升（`> +0.22`）时自动拦截伪价值推荐 |
| `goal_tempo_mismatch` | 大小球与联赛/球队进球节奏偏差 | 进球节奏 | 大小 2.5 球预测与实际相反，且总进球误差 $|\text{xgDiff}| \ge 1.35$ 球 | 按分联赛真实场均进球倍率与双方得失球节奏动态缩放泊松总预期进球 |

---

## 六、阶段四：历史经验库反哺与量化降错算法

为了确保历史经验真正**降低后续比赛的 AI 错误率**，[calibrate_prediction_with_experience()](file:///C:/Users/80602/Desktop/足球大师agent/pipeline/ai_review_learning.py#L279-L504) 将每日复盘积累的统计记忆转化为 6 项量化校准算子：

### 1. 分联赛与球队对称进球节奏校准（提升大小球与波胆准度，不扭曲胜负比）
早期静态模型对所有联赛使用相同的进球基数，导致德甲（实战场均 `3.43` 球）大球被严重低估。现引入带贝叶斯收缩先验（$N_0 = 50$，基准均值 $\mu_0 = 2.86$）的分联赛对称倍率 $M_{\text{lg}}$ 与球队节奏残差 $M_{\text{team}}$：
$$M_{\text{lg}} = \text{clamp}\left( \frac{\sum G_{\text{lg}} + 50 \times 2.86}{\sum \text{xG}_{\text{lg}} + 50 \times 2.86},\; 0.92,\; 1.14 \right)$$
$$M_{\text{pace}} = \text{clamp}\Big( M_{\text{lg}} \cdot \big(1 + \text{clamp}(0.02 \cdot (R_{\text{home}}^{\text{goal}} + R_{\text{away}}^{\text{goal}}),\; -0.05,\; 0.06)\big),\; 0.90,\; 1.16 \Big)$$
> **关键设计**：$M_{\text{pace}}$ **对称乘在主客双方 `xG` 上**，既精准校准了总进球与大小 2.5 球概率，又不会意外放大主客胜负差距。

### 2. 强队客战去主场泡沫 + 真实抢分残差 + 红牌降权防过拟合
- **强队客战修正**：历史复盘发现原模型 `3/1`（主不败）失误的 44 场比赛中，有 **35 场（79.5%）是客队纸面 OVR 高于主队**，但因固定主场加成虚高误推了主不败。现当 $O_{\text{away}} - O_{\text{home}} > 2.0$ 时，施加去泡沫倾斜量：
  $$\Delta_{\text{giant}} = -\text{clamp}\big(0.012 \cdot (O_{\text{away}} - O_{\text{home}} - 2.0),\; 0,\; 0.05\big)$$
- **球队真实抢分效率残差（红牌异常场次自动降权）**：每场赛后计算球队实际得分（胜 `1` / 平 `0.5` / 负 `0`）与赛前预期得分之差，采用指数滑动平均（EWMA）更新 `pts_vs_exp`：
  $$R_{t} = (1 - \alpha) R_{t-1} + \alpha \cdot (S_{\text{actual}} - S_{\text{expected}}), \quad \alpha = \begin{cases} 0.04, & \text{本场出现红牌减员（突发意外降权）} \\ 0.10, & \text{正常 11v11 完场} \end{cases}$$
  通过区分**红牌黑天鹅事件**与**常态实力滑坡**，避免球队因一场早段红牌惨败被模型错误下调后续正常场次战力。

### 3. 赛前实时主力伤停、更衣室风波与国际指数先验融合（待赛专属）
对所有待赛（`pre`）场次启用实时上下文校准：
- **核心主力伤停折算**：扫描球队 OVR 前 14 名核心球员的 `weeklyIntel`，若前 5 号头牌或主力确认伤缺/停赛，按其超出全队均评的权重扣减有效进攻/防守 `xG`；若俱乐部处于更衣室冲突（`conflict`）或紧张（`tension`），额外扣减 `-0.045` / `-0.022`。
- **国际盘口贝叶斯锚定**：当待赛存在真实 `espn_sportsbook` 市场隐含概率 $P_{\text{mkt}}$ 时，以 $16\%$ 权重温和锚定：$P_{\text{final}} = 0.84 \cdot P_{\text{model}} + 0.16 \cdot P_{\text{mkt}}$，消除极端离群预测。

### 4. Dixon-Coles 分联赛平局粘性动态缩放（`draw_scale`）
针对英超等联赛高达 `30.0%` 的实战平局率，动态计算联赛平局缩放因子（先验窗口 $35$ 场）：
$$\gamma_{\text{draw}} = \text{clamp}\left( \frac{(\text{Draws}_{\text{lg}} + 35 \times 0.24) / (N_{\text{lg}} + 35)}{(\sum P_{\text{draw}} + 35 \times 0.245) / (N_{\text{lg}} + 35)},\; 0.91,\; 1.16 \right)$$
在生成 $0..6$ 泊松波胆概率矩阵时，对所有对角线平局比分（$0\text{-}0, 1\text{-}1, \dots$）乘上 $\gamma_{\text{draw}}$ 后重归一化。

### 5. 脆弱区单选防平护栏 & 稳胆翻车一票否决
历史错因统计表明，原模型 **超过一半的失误来自 `46% ~ 53%` 脆弱胜率区间强行裸博单主胜（`3`）被逼平或反杀**。现引入动态单选安全阈值：
$$\theta_{\text{home}} = \text{clamp}\big(53.0 + 2.0 \cdot \mathbb{I}_{\text{高平局联赛}} + 1.5 \cdot \mathbb{I}_{\text{得势不得分前科}} + 1.5 \cdot \mathbb{I}_{\text{球队平局率}\ge 32\%},\; 52.0,\; 58.0\big)$$
$$\theta_{\text{away}} = \text{clamp}\big(48.5 + 2.0 \cdot \mathbb{I}_{\text{高平局联赛}} + 1.5 \cdot \mathbb{I}_{\text{得势不得分前科}} + 1.5 \cdot \mathbb{I}_{\text{球队平局率}\ge 32\%},\; 47.5,\; 54.0\big)$$
- 若胜率未达到动态安全阈值 $\theta$，**自动由激进单选（`3` / `0`）降级加固为双选防冷（`3/1` 主不败 / `1/0` 客不败）**，并在前端标注 `经验纠偏`。
- **稳胆门槛收紧**：常规主胜稳胆门槛上调至 `62.5%`（客胜 `58.5%`）；若该球队本季有过无红牌稳胆翻车前科（`banker_fail_cnt >= 1`），门槛自动再上浮 `+2.5%`；若当周核心伤停严重折损，直接一票否决稳胆资格。

---

## 七、双通道运行与人工经验协同机制

系统同时支持 **后台定时全量归档** 与 **前端看球实时自动复盘** 两条互补链路：

```mermaid
sequenceDiagram
    participant Cron as GitHub Actions / 本地 Python 管线
    participant DataLive as public/data/ai_review_ledger.json
    participant Browser as 浏览器前端 (React + aiReviewEngine.ts)
    participant ESPN as ESPN 即时比分 API
    participant Sync as localStorage & GitHub Gist 云同步

    Cron->>DataLive: 1. 每日定时拉取完场赛果、比对赛前快照、更新经验库并冻结新待赛快照
    DataLive->>Browser: 2. 页面启动加载全量比对历史、错因图谱与 96 队经验画像
    ESPN->>Browser: 3. 比赛日滚球/刚完场实时刷新 (liveScoreService.ts)
    Browser->>Browser: 4. 检测到新完场且静态账本尚未收录 -> 立即触发 buildLiveMatchReviewRecord()
    Browser->>Sync: 5. 自动保存实时比对快照 + 用户人工复盘笔记 + 自定义避坑规则
    Sync->>Browser: 6. 待赛单场分析弹窗实时匹配并高亮系统经验与自定义避坑规则
```

---

## 八、滚动回测实测效果基准（657 场完场 / 70 个比赛日）

在完全隔离未来数据的严格按日推进验证（Walk-Forward Validation）下，引入经验反哺闭环前后的核心指标对比如下：

| 评估指标 | 原始静态基线模型 | 经验反哺校准模型 | 实测提升幅度 |
| :--- | :---: | :---: | :--- |
| **AI 首推方向错误率** | `34.86%` (`229/657`) | **`30.29%`** (`199/657`) | **绝对下降 `-4.57%`（相对降错 `13.1%`，成功挽救 `46` 场失误）** |
| **单选直推（`3` 或 `0`）命中率** | `62.62%` | **`68.95%`** | **大幅提升 `+6.33%`**（剔除脆弱伪单选，保留高纯度直推） |
| **稳胆锦囊翻车错误率** | `21.43%` | **`18.40%`** | **压降 `-3.03%`**（提升 `精选 2串1` 胆码安全性） |
| **大小 2.5 球预测准确率** | `52.97%` | **`56.47%`** | **提升 `+3.50%`**（修复德甲等开放联赛大球低估） |
| **三项胜平负 Brier 概率误差** | `0.5699` | **`0.5678`** | 概率校准度改善（越低越优） |
| **Dixon-Coles Top6 波胆覆盖率** | — | **`53.10%`** | 超过半数完场真实比分落入模型前 6 波胆矩阵 |

---

## 九、日常使用、查询与后续调优扩展指南

### 1. 常用运维命令
```powershell
# 每日赛后推荐：拉取 ESPN 最新完场比分、对比赛前快照、总结错因并更新经验库与待赛预测
pnpm run review:sync

# 每周伤停+赛后复盘全量同步：更新 Transfermarkt/FPL 伤病、红黄牌停赛、更衣室风波并重算经验校准预测
pnpm run sync:weekly

# 仅基于本地缓存重新运行复盘比对与经验校准（离线调试参数时使用，秒级完成）
pnpm run generate:hub
```

### 2. 前端界面查询路径
- **查看某天全部比赛 AI 比对与出入原因**：顶部导航栏点击 **「AI复盘与经验库」 → 「按日比对档案库」**，选择对应日期或切换筛选器为 `仅看有出入场次` / `仅看稳胆翻车`。
- **查看 AI 最常犯哪类错误**：切换至 **「AI 错因归因图谱」**，点击任意错因卡片底部链接可一键筛选出历史上所有触发该错因的比赛。
- **查看某支球队的 AI 预测准度与避坑标签**：切换至 **「96队 AI 避坑画像」** 搜索球队名称，或直接在任意比赛点击 **「析」** 查看弹窗顶部的历史复盘经验注入栏与完场 **「AI赛后比对」** 标签页。
- **导出存档备查**：在「AI复盘与经验库」右上角可一键点击 **「导出当日比对」** 或 **「导出全量比对与经验账本」** 下载结构化 JSON 文件。

### 3. 后续如何扩展新的错因或调优参数？
1. **新增错因类别**（例如后续想加入「雨雪极端天气影响传控球队」或「新帅上任换帅如换刀效应」）：
   - 在 [pipeline/ai_review_learning.py](file:///C:/Users/80602/Desktop/足球大师agent/pipeline/ai_review_learning.py#L46-L113) 的 `ERROR_CAUSE_CATALOG` 中注册新 `code`、`label`、`category` 与 `ruleTemplate`，并在 `evaluate_completed_match_vs_ai()` 中添加 `add_cause(...)` 判定分支；
   - 在 [src/utils/aiReviewEngine.ts](file:///C:/Users/80602/Desktop/足球大师agent/src/utils/aiReviewEngine.ts#L15-L82) 的 `ERROR_CAUSE_META` 与 `buildLiveMatchReviewRecord()` 中同步添加相同规则，即可同时在离线管线与前端实时完场比对中生效。
2. **核心超参数调优位置**（均位于 [pipeline/ai_review_learning.py](file:///C:/Users/80602/Desktop/足球大师agent/pipeline/ai_review_learning.py#L297-L458)）：
   - **联赛进球倍率收缩先验** `prior_g = 50.0`（调小则更快适应近期联赛大球/小球风向，调大则更稳健）；
   - **单选防平基础安全阈值** `53.0`（主胜）/ `48.5`（客胜）：若希望推荐风格更激进（增加单选场次）可下调 `1.5~2.0` 个百分点；若希望进一步压低综合错误率（增加双选防冷比例）可上调 `1.0~2.0` 个百分点；
   - **国际盘口先验融合权重** `mkt_w = 0.16`：当前保留 `84%` 自研 FIFA+泊松经验模型权重与 `16%` 市场盘口锚定，可在 `0.10 ~ 0.25` 之间按需微调。
