# AI 坦克大战｜八份程序的本地对战与复核

[五批成绩](#五批实测结果) · [提示词对照](#哪些赛前条件可以对照) · [排名稳定性](#名次有多稳) · [计时与硬件](#计时和硬件) · [复算与重跑](#本地复核)

我们用 [tank-battle 公开引擎](https://github.com/nightowl-builds/tank-battle/tree/d8eccc005fd3087e7c25db222a22f4d7dcae60be) 对比两份本地提交和主办方公开的六份从零重写的程序。五批共 **3,778 局**，归档的 311 个分块中有 12,180 条选手出场记录。我们既核对各家开赛时拿到的要求，也检验排名对赛程和计分权重有多敏感。

- **首轮要求确有差异。** Claude 两家的初始提示词写明争取第一和至少投入两小时。GPT、Gemini 的首轮提示词没有这两条，后续补发的内容也有区别。第二轮两家的提示词已与 Opus 对齐。公开记录可以核对差异，无法确定其对成绩的影响或主办方的动机。
- **Agent1 在三批综合赛均列第一**，五强、七强、八强分别为 **99.5、98.2、100.0** 分。八强四项场均分都排第一，但 126 局单挑总分只比 Agent2 多 5 分，在与 Agent2、Opus 的直接交手中都落后。
- **Agent2 与 Claude Opus 5.6 的相对表现随赛程变化。** 八强 Opus 以 73.7 对 72.6 领先，另做的 200 局单挑 Opus 以 328 对 258 领先。四强多车赛 Agent2 以 93.5 分居首，Agent1 为 92.7，Opus 为 72.3。Agent2 对 Opus 的综合优势约 94% 来自一打三的独狼项。

每批反复评测同一组已提交的程序。**排名衡量这些程序在给定赛程中的表现，无法据此给模型的一般编程能力排名。**

## 数据入口

| 批次 | 局数 | 混战 | 单挑 | 二打二 | 一打三 | 逐局数据 | 汇总 |
|---|---:|---:|---:|---:|---:|---|---|
| [五强](blind-eval/report.md) | 1,020 | 100 | 500 | 180 | 240 | [49 块](blind-eval/chunks/) | [JSON](blind-eval/summary.json) |
| [七强](blind-eval-7/report.md) | 1,022 | 126 | 504 | 168 | 224 | [77 块](blind-eval-7/chunks/) | [JSON](blind-eval-7/summary.json) |
| [八强](blind-eval-8/report.md) | 1,016 | 120 | 504 | 168 | 224 | [146 块](blind-eval-8/chunks/) | [JSON](blind-eval-8/summary.json) |
| [Agent2 与 Opus 单挑](duel-a2-vs-opus56-200/report.md) | 200 | — | 200 | — | — | [10 块](duel-a2-vs-opus56-200/chunks/) | [JSON](duel-a2-vs-opus56-200/summary.json) |
| [四强多车](pcore-quad-520/report.md) | 520 | 108 | — | 204 | 208 | [29 块](pcore-quad-520/chunks/) | [JSON](pcore-quad-520/summary.json) |

“五强”等名称指参赛程序数。五强为五车混战，七强、八强为六车，四强为三车。点击批次名可查看分项总分、击杀、死亡、独活、区间和交手明细。各目录的 `report.md` 保留生成时的原文。“全对称”“严格沿用”“P 核独占”和“超时”等说法需结合下文的实际赛程和计数口径理解。

## 哪些赛前条件可以对照

### 初始提示词、补发与第二轮

以主办方 [`四家重写` 公开记录](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/README.md?plain=1#L19-L49) 为准。下表区分开赛时已知的要求与续写时收到的要求。

| 程序及原始提示词 | 开赛时 | 后续记录 |
|---|---|---|
| [Claude Opus 5.6](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/提示词/Claude-Opus-5.6.md)、[Claude Fable 5.2](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/提示词/Claude-Fable-5.2.md) | 有争取第一的激励段，最少 2 小时，最多 4.5 小时 | 开赛前的待命消息也提到最低时长 |
| [GPT-6.3 Astra 第一份](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/提示词/GPT-6.3-Astra.md) | 无该激励段，只有 4.5 小时上限 | 续写时补发目标和 2 小时下限，暂停时间扣除 |
| [Gemini 4 Neon 第一份](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/提示词/Gemini-4-Neon.md) | 同上 | 额度恢复后续写，补发目标，仍只写 4.5 小时上限，暂停时间扣除 |
| [Astra 第二份](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/提示词/GPT-6.3-Astra-2.md)、[Neon 第二份](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/提示词/Gemini-4-Neon-2.md) | 有待命消息和两项要求。正文与 Opus 仅选手名、旧版登记名两行不同 | 重新从零编写，主办方称中途没有补发 |

**补发时点仍值得讨论。** 开赛时就知道至少要投入两小时，可能会改变第一版的设计和后续测试安排。第二轮减少了提示词差异，实际投入仍有明显差距。[主办方的过程表](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/过程记录/说明.md?plain=1#L29-L60) 记录了 Opus 用时 237 分 8 秒、Astra 第二份 122 分 13 秒。Astra 第二份还曾继续开发至累计 256 分 27 秒。为区分从零编写和在成品上续写，这里单独说明加时版。它没有参加本地五批对战，结论不适用于它。

**同一参赛名下，两版代码的名次也有差异。** 主办方 Astra 第二份在七强、八强分别得 46.7、44.9 分，低于第一份的 58.3、60.3。八强二打二则是第二份领先，场均 2.20 对 2.07。本地两份程序在八强总榜都高于这两份 Astra。只凭这些成品，无法分离提示词、工具、投入时间、随机生成差异和调参选择的作用。

**展示内容能否代表赛制？** [原提示词](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/提示词/GPT-6.3-Astra-2.md?plain=1#L115-L136) 将单挑列为可能性较小、仍须准备的模式。按本地每项第一名归一后，Opus 在五、七、八强的最高分项确实都是单挑，分别为 100.0、100.0、90.5。只看单挑容易漏掉组队和混战的差异。本仓库没有完整视频清单、统计时段和逐模式时长，不能量化公开视频的单挑占比，也不能由剪辑推断正式赛程权重或选材动机。

### 本地提交与训练隔离

| 程序 | 本地运行方式（作者记录） | 用时 | 提交次数 | 总行 / 非空行 | 交卷记录 |
|---|---|---:|---:|---:|---|
| Agent1 | Codex，persistent 模式 | 4 小时 13 分 31 秒 | 6 | 1,983 / 1,963 | [计时](test_a/submission/clock.json) · [结果](test_a/submission/result.json) · [报告](test_a/submission/report.md) |
| Agent2 | Codex，普通模式 | 2 小时 1 分 16 秒 | 3 | 1,509 / 1,474 | [计时](submission/clock.json) · [结果](submission/result.json) · [报告](submission/report.md) |

两个本地任务均按 2 至 4.5 小时的约束运行。作者将两次运行记作 GPT-6.3 Astra Max，提交报告自述为 Codex（基于 GPT-6）。归档未提供足以逐轮核实本地型号、思考档位和 token 用量的记录。对照上游的过程表时应使用非空行数。

两套目录中 [19 家陪练](src/entrants/) 的 19 份 JavaScript 和 19 份类型声明均与上游逐字节一致，[规则](src/rules.ts)、[引擎](src/engine.ts)、[计分](src/scoring.ts)和[模拟器](src/simulation.ts)也一致。[赛后对战目录](test_a/src/bots/) 中六份常规重写源码与[上游源码](https://github.com/nightowl-builds/tank-battle/tree/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/代码)逐字节相同。八份程序通过[同一注册入口](test_a/src/bots/index.ts#L7-L54)加载。下文的 Opus、Fable、Astra、Neon 均指主办方重写程序，区别于 19 家陪练中的旧版。

**本地“盲测”的目标是让开发者在不查阅对手源码的条件下编程。** 两次本地交卷均早于[首个仓库提交](https://github.com/ky0147-design/tank/tree/122640239945ef7cae0863f7fc64f96ed32f6736)。审计时本机文件的修改时间支持先交卷、后接入重写程序的顺序。按这条时间线，Agent2 开工时，同机的 Agent1 目录已有六份重写代码。复核未发现训练时混入重写源码的证据。文件时间可以改写，且缺少赛前只读快照、隔离挂载记录和访问日志，无法证明全程不可访问。对战阶段的登记名和部分种子也会透露身份。

<details>
<summary>两份本地提示词与上游 Astra 第二份的差异</summary>

[Agent2 提示词](START_HERE.md)保留了比赛目标、时长规则、19 家陪练名单和计分条文。与[上游原件](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/提示词/GPT-6.3-Astra-2.md)逐行比较，有 11 段差异，删除 36 行、新增 24 行，归为四类。

1. 将 16 处 Windows 调用 `.\contest.cmd` 换为 `./contest`，删除 PowerShell 专用说明，另将一处 `contest start` 改为 `./contest start`。
2. 将三处禁读路径 `src/opponents/` 改为公开版的 `src/entrants/`。
3. 原件提到 `材料/` 下有 28 局正式混战录像、复盘和习惯分析，公开版未附该目录。本地改为说明如何自行录制并使用 `habits`、`review`。
4. 将公开版缺少的 `docs/bots.md` 和 `docs/competing-bots.md` 改指现有的[接口指南](src/stream/custom-guide/guide.md)。

[Agent1 提示词](test_a/START_HERE.md)与同一基准有 17 段差异，删除 57 行、新增 39 行。它保留争取第一和最低时长，另改写了身份与激励措辞、旧版登记名提示、体检耗时、遇到重写对手的预期等。两次训练可获得的材料、提示和时间并不完全相同，无法假定改动没有影响。

本地 [`contest`](contest) 调用本项目编写的 [`scripts/contest.ts`](scripts/contest.ts)。对比[上游公开的一次体检](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/过程记录/Astra-第二份/过程_2_从30分起.md?plain=1#L369-L383)和[本地 15 组阵容](scripts/contest.ts#L538-L560)，选手池相同，但按模式和队友角色核对，完全相同的阵容为 0/15。训练体检可供调参，不能把分数当作统一基准。

</details>

## 如何计分

五批均使用 `--contest --size wide` 对应的比赛配置。引擎以 120 Hz 运行，每次决策名义预算 10 ms。常规对战上限为 120 秒，模拟计时还包括 2.4 秒倒计时和约 0.65 秒收尾，归档最长 123.05 秒。[计时规则](src/rules.ts#L14-L17)和[决策调度](src/players/decision.ts#L4-L9)来自上游。**参赛名单、模式比例、种子和百分制权重由本项目确定。** [上游提示词](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/提示词/GPT-6.3-Astra-2.md?plain=1#L121-L136)规定按总分、K/D、击杀依次排名，赛前不公布局数和分组。现有材料不足以确认本地模式比例与主办方相同。这里按批次报告实际局数，未找到可用同一口径计算扩测倍数的基准。

1. **每局得分**为击杀敌车数加独活奖励。结算时只剩一方存活，该方加 2 分。自毁和误伤不加击杀分。二打二按全队计分，给两位队员各记一次该队成绩，统计队伍总分时只算一次。
2. **模式分**为 `100 × 本人场均分 ÷ 同批该模式最高场均分`。一打三只统计单独对抗三人的一方（独狼），三人方的成绩不参与排名。K/D 按击杀除以死亡次数计算，分母至少为 1。
3. **综合分**为各模式分的算术平均值。五、七、八强四项各占 25%，四强三项各占三分之一。计算使用未舍入的场均分，展示时再取小数。对手和分母随批次变化，100 分表示各项场均都居首，并不意味着每局获胜。
4. 表中的**异常**沿用脚本原“超时”列的加总口径，即超期、忙碌跳过、无效计划三项之和。综合表统计所有出场，包括一打三的三人方。下文另列纯超期率。

## 五批实测结果

### 五强和七强

五强包括 Agent1 与首轮四份重写程序。七强加入 Astra 和 Neon 的第二份。①、② 分别代表同一参赛名下的第一份和第二份重写程序。括号前为综合分，括号内为异常数 / 请求数。横线表示未参赛。

| 程序 | 五强 | 七强 |
| --- | ---: | ---: |
| Agent1 | 99.5（1 / 511,098） | 98.2（1 / 440,793） |
| Claude Opus 5.6 | 76.8（79 / 666,629） | 77.4（90 / 568,851） |
| GPT-6.3 Astra ① | 63.3（1 / 884,062） | 58.3（1 / 732,802） |
| GPT-6.3 Astra ② | — | 46.7（0 / 643,398） |
| Claude Fable 5.2 | 36.0（11 / 878,441） | 37.3（7 / 764,148） |
| Gemini 4 Neon ① | 30.0（38 / 638,223） | 27.3（16 / 490,395） |
| Gemini 4 Neon ② | — | 23.6（159 / 558,531） |

### 八强

八强加入 Agent2。每人轮到各个出生位的次数相等，但混战中每对程序同场次数有 60 和 66 两种。各模式列显示**场均分（模式分）**，表头标注每份程序计入该项的局数。

| 名次 | 程序 | 综合分 | 六车 90 局 | 单挑 126 局 | 二打二 84 局 | 独狼 28 局 | 异常 / 请求 |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Agent1 | **100.0** | 2.17 (100.0) | 2.17 (100.0) | 3.01 (100.0) | 1.82 (100.0) | 463 / 385,912 |
| 2 | Claude Opus 5.6 | **73.7** | 1.66 (76.4) | 1.96 (90.5) | 2.50 (83.0) | 0.82 (45.1) | 2,435 / 476,854 |
| 3 | Agent2 | **72.6** | 1.47 (67.7) | 2.13 (98.2) | 2.57 (85.4) | 0.71 (39.2) | 78 / 556,374 |
| 4 | GPT-6.3 Astra ① | **60.3** | 1.36 (62.6) | 1.49 (68.9) | 2.07 (68.8) | 0.75 (41.2) | 62 / 619,820 |
| 5 | GPT-6.3 Astra ② | **44.9** | 0.79 (36.4) | 1.13 (52.4) | 2.20 (73.1) | 0.32 (17.6) | 212 / 517,646 |
| 6 | Claude Fable 5.2 | **35.0** | 0.64 (29.7) | 1.00 (46.2) | 1.35 (44.7) | 0.36 (19.6) | 655 / 613,144 |
| 7 | Gemini 4 Neon ① | **28.8** | 0.44 (20.5) | 0.75 (34.4) | 1.52 (50.6) | 0.18 (9.8) | 295 / 436,011 |
| 8 | Gemini 4 Neon ② | **25.6** | 0.20 (9.2) | 0.71 (33.0) | 1.35 (44.7) | 0.29 (15.7) | 873 / 395,416 |

**循环排名与直接交手有区别。** Agent1 单挑总分 273，Agent2 为 268，各打 126 局。只看[两两直接交手](blind-eval-8/report.md?plain=1#L46-L57)，每对各 18 局。Agent1 对 Agent2 为 22 比 30，对 Opus 为 18 比 35。Agent2 对 Opus 为 30 比 24。

**Agent2 与 Opus 的多车成绩各有高低。** Agent2 在二打二场均领先 Opus（2.57 对 2.50），在六车混战（1.47 对 1.66）和独狼项（0.71 对 0.82）落后。去掉单挑、保持其余三项等权，前三名依次为 Agent1 100.00、Opus 68.17、Agent2 64.09。

<details>
<summary>出生位、对手组合与地图轮换</summary>

[八强脚本](scripts/blind-tournament-8.ts#L46-L151)按选手和任务编号确定种子。每局按 [`slotOrder`](src/simulation.ts#L87-L92) 把实际座位映射到名单下标。逐块核对后，每人轮到各个绝对座位的次数相等。五批使用了 3,778 个不同种子，重建地图后未发现重复的墙体布局。不同出生位对应不同地图，因而无法用同图换位消除地图差异。仓库也未提供赛前锁定种子和失败重试规则的记录。所有二打二中，队友座号之差模 4 只有 1 或 3，没有 2。

- **六车混战**每人 90 局，但 28 对选手中有 8 对同场 60 局，另 20 对同场 66 局。Agent2 与 Opus 同场 66 局，得分为 94 比 107。
- **二打二**的三套 Whist(8) 轮转让每对程序同队 12 局、对立 24 局。只看 Agent2 和 Opus 分处两队的 24 局，两人所在队分别得 51 和 55 分。
- **一打三**对每名独狼用 STS(7) 选出 7 组三人队，每组 4 局。每名对手出现 12 次，每两名对手共同出现 4 次。每名独狼只覆盖 35 种可能三人组中的 7 种。Agent2 和 Opus 有 4 种共同对手组合，各打 16 局，分别得 9 和 16 分。七强用的是另一种[循环排法](scripts/blind-tournament-7.ts#L114-L133)，每人覆盖 20 种中的 4 种。
- **四强专项**让四人轮流担任独狼。每人都面对其余三人，因此不同独狼的对手集合不同。该设计能比较在这个四人池里的表现，无法回答换成同一支固定三人队时谁更强。

</details>

### 200 局单挑

Agent2 和 Opus 在两个出生位上各打 100 局，使用与八强不同的种子。每局按独活结果分类，Agent2 **85 胜、7 平、108 负**。在 1 号位是 47 胜、5 平、48 负，在 2 号位是 38 胜、2 平、60 负。

| 程序 | 局数 | 总分 | 场均 | 场均 95% 区间 | 击杀 | 死亡 | K/D | 独活（占比） | 异常 / 请求（比率） |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Claude Opus 5.6 | 200 | **328** | 1.64 | 1.44 至 1.84 | 112 | 92 | 1.22 | 108 (54.0%) | 63 / 237,563 (0.0265%) |
| Agent2 | 200 | **258** | 1.29 | 1.09 至 1.49 | 88 | 115 | 0.77 | 85 (42.5%) | 0 / 287,934 (0.0000%) |

按每局 Agent2 得分减 Opus 得分，配对场均差为 **−0.350**，近似 95% 置信区间为 **−0.753 至 +0.053**。这批 Opus 实得分高 70 分，区间仍包含零，尚不足以认定更换样本后仍会领先。这里的 7 局平局指双方都未独活，若按逐局积分相同计则为 6 局。

### 520 局四强多车

专项只选 Agent1、Agent2、Opus 和 Fable。二打二为 3 种配对各 68 局，一打三为 4 人各当独狼 52 局，三车混战为 4 种阵容各 27 局。表中仍为场均分（模式分）。

| 名次 | 程序 | 综合分 | 二打二 204 局 | 独狼 52 局 | 三车 81 局 | 异常 / 请求（比率） |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Agent2 | **93.5** | 2.26 (86.7) | 1.23 (100.0) | 1.48 (93.8) | 17 / 594,084 (0.003%) |
| 2 | Agent1 | **92.7** | 2.61 (100.0) | 0.96 (78.1) | 1.58 (100.0) | 59 / 421,789 (0.014%) |
| 3 | Claude Opus 5.6 | **72.3** | 2.22 (85.0) | 0.50 (40.6) | 1.44 (91.4) | 319 / 445,354 (0.072%) |
| 4 | Claude Fable 5.2 | **38.4** | 1.53 (58.8) | 0.25 (20.3) | 0.57 (35.9) | 70 / 598,945 (0.012%) |

Agent2 比 Agent1 高 **0.760** 个综合分。Agent1 的二打二、三车混战场均都更高。独狼项中 Agent2 得 64 分、独活 10/52，Agent1 得 50 分、独活 7/52，Opus 得 26 分、独活 2/52，Fable 得 13 分、独活 0/52。

Agent2、Agent1 分别领先 Opus **21.137、20.377 个综合分**。这两个差值衡量归一化得分，不能解读成胜率提高了多少个百分点。其中独狼项为 Agent2 相对 Opus 的领先贡献了 `(100 − 100 × 26 / 64) / 3 ≈ 19.792` 分，约占总差的 **93.6%**。二打二与三车混战的场均差分别只有 0.044 和 0.037。

#### 二打二直接比分

左右表示下表中的队伍顺序，出生位轮换。独活按左队独活、双方均未独活、右队独活列出。

| 左队 | 右队 | 总分（左 / 右） | 场均（左 / 右） | 独活（左 / 平 / 右） | 击杀（左 / 右） |
| --- | --- | ---: | ---: | ---: | ---: |
| Agent1 + Agent2 | Opus + Fable | 206 / 92 | 3.03 / 1.35 | 49 / 1 / 18 | 108 / 56 |
| Agent1 + Opus | Agent2 + Fable | 198 / 93 | 2.91 / 1.37 | 49 / 1 / 18 | 100 / 57 |
| Agent1 + Fable | Agent2 + Opus | 128 / 162 | 1.88 / 2.38 | 28 / 1 / 39 | 72 / 84 |

| 二打二个人数据（每人 204 局） | 击杀 | 死亡 | K/D |
| --- | ---: | ---: | ---: |
| Agent1 | 171 | 103 | 1.66 |
| Agent2 | 137 | 118 | 1.16 |
| Claude Opus 5.6 | 122 | 130 | 0.94 |
| Claude Fable 5.2 | 47 | 168 | 0.28 |

## 名次有多稳

### 权重变化

八强单挑占 504/1,016 局（49.61%），在综合分中占 25%。四强每人的独狼局只占计榜局数的 52/337（15.43%），在综合分中却占三分之一。下表对同一批赛果改变计算方式，保留原榜作为第一行。

| 计分方式 | 八强前三 | 四强前三 |
|---|---|---|
| 原榜，各项等权 | Agent1 100.00、Opus 73.75、Agent2 72.61 | Agent2 93.47、Agent1 92.71、Opus 72.33 |
| 按每人计榜局数加权 | Agent1 100.00、Agent2 81.50、Opus 80.83 | Agent1 96.62、Agent2 90.42、Opus 79.67 |
| 一打三两种角色的场均各占一半，再归一并按模式等权 | Agent1 100.00、Agent2 81.15、Opus 81.06 | Agent1 97.16、Agent2 93.47、Opus 84.63 |

其余项目平分剩余权重时，八强单挑权重超过约 34.64%，Agent2 会超过 Opus。四强独狼权重低于约 30.93%，Agent1 会超过 Agent2。如果保持其他成绩不变，把四强 Agent2 的独狼总分从 64 改为 62，重新归一后 Agent1 就会以 93.55 对 93.47 领先。这是敏感性分析，实际得分仍为 64。

### 样本波动

分项报告按 `均值 ± 1.96 × 样本标准差 / √局数` 估算 95% 区间，得分下限截在 0，配对差不截。下表另用整局重采样评估**综合分差**。正数表示左侧程序领先。

| 批次 | 比较（左减右） | 综合分差 | 整局重采样 95% 区间 |
| --- | --- | ---: | ---: |
| 五强 | Agent1 − Opus | +22.752 | +10.810 至 +32.066 |
| 七强 | Agent1 − Opus | +20.832 | +6.387 至 +31.635 |
| 八强 | Agent1 − Opus | +26.253 | +11.923 至 +36.167 |
| 八强 | Agent2 − Opus | −1.134 | −14.900 至 +12.309 |
| 八强 | Agent2 − Astra ① | +12.268 | −0.676 至 +25.086 |
| 八强 | Agent2 − Astra ② | +27.723 | +16.766 至 +39.749 |
| 四强 | Agent2 − Agent1 | +0.760 | −20.056 至 +18.598 |
| 四强 | Agent2 − Opus | +21.137 | +2.611 至 +34.944 |
| 四强 | Agent1 − Opus | +20.377 | +1.953 至 +36.607 |

复核时按模式和具体阵容分层，在每层内有放回抽取相同局数，同局所有程序一起抽，每次重算各模式最高场均分和综合分。使用 Mulberry32 伪随机数生成器，初始种子为 `20261228`。共抽 50,000 次，取 2.5% 和 97.5% 分位数。四强另以整轮座位轮换为单位重抽，Agent2 减 Agent1 的区间仍跨零（−17.982 至 +16.866）。

Agent1 对 Opus 在三批综合赛的分差区间都高于零，八强第二、三名和四强前两名的分差区间都跨零。这些区间只描述固定程序与已见阵容下的波动。八强独狼每种阵容仅 4 局，重复使用同一批代码和相近运行环境也可能引入相关性。区间没有校正多重比较，也没有覆盖重新训练、另选对手或更换硬件的变动。

## 计时和硬件

归档使用 Linux、Node.js `v22.22.1` 和 Intel Core Ultra 7 270K Plus。复核机器上 CPU 0–7 是 8 个 P 核，CPU 8–23 是 16 个 E 核（作者记录分别标为 Lion Cove、Skymont），系统报告的最高频率分别为 5.4–5.5 GHz 和 4.7 GHz。没有历史逐线程调度、频率和负载记录。

[八强](scripts/blind-tournament-8.ts#L612-L615)的混战、单挑、二打二、一打三并发上限依次为 3、5、4、4 个进程。[单挑补测](scripts/duel-200.ts#L137-L168)和[四强补测](scripts/pcore-quad-520.ts#L164-L188)改为两进程并发，以 [`taskset`](https://man7.org/linux/man-pages/man1/taskset.1.html) 将两组进程及其线程分别限制到 CPU 0–3 和 4–7。进程亲和性只限制进程能用哪些核心，无法保证核心独占、恒频或零调度开销。

### Opus 的决策异常

| 批次 | 请求数 | 超期 / 忙跳 / 无效 | 纯超期率 | 原报告合计异常率 | 至少一次异常的出场 |
|---|---:|---:|---:|---:|---:|
| 五强 | 666,629 | 73 / 6 / 0 | 0.010951% | 0.011851% | 60 / 636 |
| 七强 | 568,851 | 89 / 1 / 0 | 0.015646% | 0.015821% | 63 / 476 |
| 八强 | 476,854 | 1,982 / 453 / 0 | 0.415641% | 0.510638% | 350 / 412 |
| 200 局单挑 | 237,563 | 45 / 18 / 0 | 0.018942% | 0.026519% | 34 / 200 |
| 四强多车 | 445,354 | 302 / 17 / 0 | 0.067811% | 0.071628% | 184 / 493 |

纯超期率为 `deadlineMisses / requests`，合计异常率为 `(deadlineMisses + busySkips + invalidPlans) / requests`。[运行时](src/players/runtime.ts#L266-L295)在上一请求仍忙时会跳过一次决策，不增加请求数。所以八强常引用的 **0.51%** 不能直接解释为已发出请求的超期概率。四强 Opus 的合计异常率虽降至 **0.072%**，但 52 局独狼中仍有 31 局出现过异常。

**八强异常增多的原因仍不确定。** 上游的[慢机补偿](scripts/slow-node.ts#L6-L79)会根据运行速度和异常反馈调整计时，同一局对各家采用同一机制。归档没有每局实际放宽倍数，10 ms 的名义预算不能保证每次都有完全相同的物理计算时间。两批补测还改变了阵容、地图、模式与并发，不能把差异单独归因于 E 核。

<details>
<summary>补充诊断与复核边界</summary>

复核时另取八强 Agent2 与 Opus 直接交手的 18 个种子，保持座位顺序，每轮同时运行一组 P 核和一组 E 核，两轮共 72 局。P 核两批比分按 Agent2 在前为 24 比 27、21 比 30，E 核两批为 30 比 24、21 比 33。两组 E 核均未出现超期或忙跳，但有 9/18 局的独活结局不同。E 核 36 局均观测到计时放宽，P 核 36 局均未观测到。该诊断有采样开销，未随机化所有负载条件，不能倒推历史调度。

这 72 局不计入五批榜单，诊断日志和重采样程序未随本仓库提交。例如[八强 Opus 对 Astra 第二份的第 2 局](blind-eval-8/chunks/1v1-rw-opus56-vs-rw-astra63-2.json#L81-L129)合计 213 次异常、1,680 次请求，达到调整后续计时的反馈条件。触发反馈不保证实际放宽，仍取决于校准结果。上表异常数可由各分块的 `decisionStatistics` 汇总。要识别核心类型的影响，需要在相同阵容、种子、座位和并发下随机交叉分配核心，并逐局保留实际运行核心、计时倍数与决策耗时。

</details>

## 归档和已知问题

| 路径 | 用途 |
|---|---|
| [根目录提交](submission/) · [训练录像](练习录像/) · [源码](src/) | Agent2 的本地环境名为 `test_a2`，在仓库中对应根目录，登记名为 `contestant`。另有[规则说明](START_HERE.md)、[文档](docs/)、[测试](tests/)和[命令入口](contest)。 |
| [test_a/submission/](test_a/submission/) · [agent1-submission/](agent1-submission/) | Agent1 交卷物和逐字节相同的副本。两处目录均含代码、报告、计时、结果和 `.last-check.json`。另存有[训练录像与实验脚本](test_a/练习录像/)。 |
| [test_a/src/bots/](test_a/src/bots/) | 赛后合并的对战环境。`contestant` 是 Agent1，`contestant2` 是 Agent2，另有六份 `rw-` 开头的注册项。 |
| [scripts/](scripts/) · [test_a/scripts/](test_a/scripts/) | 两处的五份批量评测脚本相同。根目录保存历史结果，重新模拟应使用注册齐全的 `test_a/`。 |

技术复核从 `chunks/*.json` 重新计分，与[存档版本](https://github.com/ky0147-design/tank/tree/93fd5e3b3a57e894833d7191bc8f806f012f481b)的五份汇总、五份报告及原 README 成绩表逐项对照，未发现末位差异。对局分块有计划和逐局结果，缺少重放每一步所需的完整决策流。复算能检查记录之间的一致性，无法重新裁判所有历史对局。参与 Agent2 开发的 Codex 也参与了这次技术复核。

<details>
<summary>团队胜率字段、练习录像、类型检查与代码版本</summary>

- **团队胜率。** [旧统计逻辑](src/simulation-statistics.ts#L44-L79)对名单第一个人使用团队结果，对其余人按 `winnerId` 是否指向本车计胜。如果把 `rates.win` 当队胜率，1,616 场团队局中有 1,371 场会出现差异，少计 2,168 条队员获胜记录。[同队两人各有 17 次队胜的例子](pcore-quad-520/chunks/2v2-A1+A2_vs_Opus+Fable-c0.json#L1895-L1962)中，该字段却分别给出 17 和 6。五批榜单使用敌方击杀与独活奖励。
- **训练记录。** Agent1、Agent2 分别保留 19、54 对标准录像与决策文件。将已接受的计划送回引擎，110,963 个采样帧中核对的车辆坐标、朝向、弹量、存活和击杀一致，200 次击毁的时点与归属也一致。两份末次体检只有汇总，无法逐局复原全部训练。Agent2 体检的两个四车项目各 30 局，四个出生位分布均为 10、10、5、5。
- **复盘误差。** [`review` 的死因判断](scripts/contest.ts#L932-L944)会在[前一个采样帧寻找最近的同一射手发出的子弹](scripts/contest.ts#L1000-L1035)。追踪实际命中对象后，194 次给出弹龄的记录中有 45 次认错弹，37 次反弹数与命中时不同，两类有重叠。[Agent2 报告](submission/report.md?plain=1#L5-L7)估计的两次自毁弹龄为 5.15 和 3.82 秒，实测约 5.625 和 3.842 秒。[Agent1 报告](test_a/submission/report.md?plain=1#L5-L9)中开场 8 次击杀有 7 次相距不到 100 像素，按开火时距离成立，按击毁时距离则有 8 次。报告称发生在两局的两起击毁实际都在 `SURVEY:0`，旧版 `opus56` 自毁在第 8,058 步，`sonnet56` 被击毁在第 12,367 步。工具按人展示的队伍独活奖励也不能相加。这些推断不参与五批计分。
- **工程检查。** 两套环境的现有测试各通过 180 项。根目录类型检查通过。`test_a/` 保留了 Fable 和 Neon 第一份的 共 5 处类型错误，与[上游说明](https://github.com/nightowl-builds/tank-battle/blob/d8eccc005fd3087e7c25db222a22f4d7dcae60be/四家重写/README.md?plain=1#L85)相符。可通过 `tsx` 对战，不能据此声称整个工程通过类型检查。
- **版本指纹。** [`sourceHash`](scripts/simulate.ts#L19-L46)只覆盖指定文件，未涵盖陪练 JavaScript 和运行环境。只有四强 29 块直接匹配当前 `test_a/`。按批次排除后来加入的脚本、选手与注册行，可以重建其余四批的指纹，仍不能代替赛前快照。

</details>

## 本地复核

### 只用归档数据算分

在仓库根目录执行下面的只读示例。只需 Python 3.9 或更高版本，无需安装游戏依赖。它从分块的 `plan` 和 `results` 计算模式均分、综合分及单挑总分，最后才读取 `summary.json` 做对照。它不检查历史调度，也不运行参赛程序。

<details>
<summary>展开五批计分复算命令</summary>

```bash
python3 - <<'PY'
from collections import defaultdict
from pathlib import Path
from statistics import mean
import json

batches = {
    "blind-eval": (49, 1020), "blind-eval-7": (77, 1022),
    "blind-eval-8": (146, 1016), "duel-a2-vs-opus56-200": (10, 200),
    "pcore-quad-520": (29, 520),
}
seeds = set()
for name, (blocks, count) in batches.items():
    root = Path(name)
    paths = sorted((root / "chunks").glob("*.json"))
    assert len(paths) == blocks, name
    scores = defaultdict(lambda: defaultdict(list))
    games = 0
    for path in paths:
        data = json.loads(path.read_bytes())
        plan = data["plan"]
        bots = plan["bots"]
        sides = plan.get("teams") or list(range(len(bots)))
        if len(bots) == 2:
            mode = "duel"
        elif len(set(sides)) == len(bots):
            mode = "ffa3" if len(bots) == 3 else "ffa"
        else:
            mode = "solo" if any(sides.count(t) == 1 for t in sides) else "two"
        assert len(data["results"]) == plan["count"], path
        for i, r in enumerate(data["results"]):
            assert r["index"] == i and r["seed"] == f"{plan['seed']}:{i}"
            seed = r["seed"].upper()
            assert seed not in seeds, seed
            seeds.add(seed)
            games += 1
            order = r["slotOrder"]
            assert order == [(s - i) % len(bots) for s in range(len(bots))]
            team = [sides[j] for j in order]
            alive = {t for t, live in zip(team, r["alive"]) if live}
            for seat, j in enumerate(order):
                t = team[seat]
                if mode == "solo" and team.count(t) > 1:
                    continue
                kills = sum(k for k, side in zip(r["kills"], team) if side == t)
                scores[mode][bots[j]].append(kills + 2 * (alive == {t}))
    assert games == count, name
    saved = json.loads((root / "summary.json").read_bytes())
    if name == "duel-a2-vs-opus56-200":
        assert games == saved["rounds"]
        totals = [sum(scores["duel"][b]) for b in ("contestant2", "rw-opus56")]
        assert totals == [saved["totalA"], saved["totalB"]]
        print(name, games, totals)
        continue
    averages = {m: {b: mean(v) for b, v in rows.items()} for m, rows in scores.items()}
    bots = set().union(*averages.values())
    rating = {b: mean(100 * a[b] / max(a.values()) for a in averages.values()) for b in bots}
    assert games == saved["totalRounds"] and bots == {r["bot"] for r in saved["overall"]}
    for row in saved["overall"]:
        b = row["bot"]
        assert abs(rating[b] - row["avgRating"]) < 1e-10
        assert all(abs(a[b] - row[m]["mean"]) < 1e-10 for m, a in averages.items())
    print(name, games, [(b, round(rating[b], 3)) for b in sorted(bots, key=rating.get, reverse=True)])
print("OK", len(seeds))
PY
```

正常输出以 `OK 3778` 结束。`contestant`、`contestant2` 分别对应 Agent1、Agent2。单挑应输出 `[258, 328]`。请保留 Python 的断言检查。

</details>

### 重新模拟

建议使用 Linux 和 Node.js `v22.22.1`，在新检出的仓库根目录执行。重跑会写入该目录下对应的结果文件夹。下列五个入口可按需单独运行。

```bash
cd test_a
npm ci

npx tsx scripts/blind-tournament.ts
npx tsx scripts/blind-tournament-7.ts
npx tsx scripts/blind-tournament-8.ts

# 下列两项另需 taskset，先按本机拓扑核对 CPU 列表
npx tsx scripts/duel-200.ts
npx tsx scripts/pcore-quad-520.ts
```

**先检查缓存。** 五个脚本会跳过格式和记录条数符合预期的旧分块，见[八强的判断](scripts/blind-tournament-8.ts#L153-L161)。它们不会逐项核对种子、选手、代码指纹和座位。要完整重跑，请使用没有旧结果目录的副本。直接在仓库根目录启动脚本可能只重建旧榜单，根目录也没有注册齐全的参赛程序。

单挑脚本在 [`main` 内的 `cpuBuckets`](test_a/scripts/duel-200.ts#L137-L159) 设置核心列表，四强脚本用[顶部的 `CPU_BUCKETS`](test_a/scripts/pcore-quad-520.ts#L23)。换机器时先核对可用核心和编号。即使代码和种子相同，限时搜索、线程竞争和计时补偿也可能改变结果。请将新的运行记录和历史归档分开比较。
