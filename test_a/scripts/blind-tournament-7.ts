import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { POINTS } from '../src/scoring.ts';
import type { SimulationReport, SimulationResult } from '../src/simulation.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'blind-eval-7');
const CHUNK_DIR = path.join(OUT_DIR, 'chunks');
const TSX_BIN = path.join(ROOT, 'node_modules/.bin/tsx');
const SIM_SCRIPT = path.join(ROOT, 'scripts/simulate.ts');

const BOTS = [
  'contestant',
  'rw-opus56',
  'rw-fable52',
  'rw-astra63',
  'rw-astra63-2',
  'rw-neon',
  'rw-neon-2',
] as const;
type BotId = (typeof BOTS)[number];

const LABELS: Record<BotId, string> = {
  contestant: '你的Agent (Codex/GPT-6)',
  'rw-opus56': 'Claude Opus 5.6 (重写)',
  'rw-fable52': 'Claude Fable 5.2 (重写)',
  'rw-astra63': 'GPT-6.3 Astra (重写1)',
  'rw-astra63-2': 'GPT-6.3 Astra (重写2)',
  'rw-neon': 'Gemini 4 Neon (重写1)',
  'rw-neon-2': 'Gemini 4 Neon (重写2)',
};

interface Job {
  id: string;
  mode: 'ffa' | '1v1' | '2v2' | '1v3';
  bots: BotId[];
  teams?: number[];
  rounds: number;
  seed: string;
  outFile: string;
}

function buildJobs(): Job[] {
  const jobs: Job[] = [];

  // 1. 6-Way FFA (7 choose 6 symmetric): 7 tables x 18 rounds = 126 rounds (108 rounds/bot)
  for (let omit = 0; omit < BOTS.length; omit++) {
    const six = BOTS.filter((_, idx) => idx !== omit);
    const id = `ffa-no-${BOTS[omit]}`;
    jobs.push({
      id,
      mode: 'ffa',
      bots: [...six],
      rounds: 18,
      seed: `b7-${id}`,
      outFile: path.join(CHUNK_DIR, `${id}.json`),
    });
  }

  // 2. 1v1 Full Round-Robin: 21 pairs x 24 rounds = 504 rounds (144 rounds/bot, 24 rounds/pair)
  for (let i = 0; i < BOTS.length; i++) {
    for (let j = i + 1; j < BOTS.length; j++) {
      const a = BOTS[i];
      const b = BOTS[j];
      const id = `1v1-${a}-vs-${b}`;
      jobs.push({
        id,
        mode: '1v1',
        bots: [a, b],
        rounds: 24,
        seed: `b7-${id}`,
        outFile: path.join(CHUNK_DIR, `${id}.json`),
      });
    }
  }

  // 3. 2v2 Exact Balanced Cyclic Design (Z_7): 21 matchups x 8 rounds = 168 rounds (96 rounds/bot)
  // Every pair are teammates exactly 2 matchups (16 rounds) and opponents exactly 4 matchups (32 rounds)!
  const twoTemplates: readonly [[number, number], [number, number]][] = [
    [
      [0, 1],
      [2, 4],
    ],
    [
      [0, 2],
      [1, 4],
    ],
    [
      [0, 3],
      [4, 5],
    ],
  ];
  for (let orb = 0; orb < twoTemplates.length; orb++) {
    const [[a0, a1], [b0, b1]] = twoTemplates[orb];
    for (let shift = 0; shift < 7; shift++) {
      const t0a = BOTS[(a0 + shift) % 7];
      const t0b = BOTS[(a1 + shift) % 7];
      const t1a = BOTS[(b0 + shift) % 7];
      const t1b = BOTS[(b1 + shift) % 7];
      const id = `2v2-o${orb}-s${shift}-${t0a}+${t0b}-vs-${t1a}+${t1b}`;
      jobs.push({
        id,
        mode: '2v2',
        bots: [t0a, t0b, t1a, t1b],
        teams: [0, 0, 1, 1],
        rounds: 8,
        seed: `b7-${id}`,
        outFile: path.join(CHUNK_DIR, `${id}.json`),
      });
    }
  }

  // 4. 1v3 Exact Balanced Cyclic Gauntlet: 7 solo x 4 complementary trios x 8 rounds = 224 rounds (32 solo rounds/bot)
  // Each solo bot faces every one of the other 6 bots in exact 2 of its 4 trios (16 rounds each)!
  const trioOffsets: readonly [number, number, number][] = [
    [1, 2, 4],
    [3, 5, 6],
    [1, 3, 5],
    [2, 4, 6],
  ];
  for (let i = 0; i < 7; i++) {
    const solo = BOTS[i];
    for (let k = 0; k < trioOffsets.length; k++) {
      const [d1, d2, d3] = trioOffsets[k];
      const trio: [BotId, BotId, BotId] = [BOTS[(i + d1) % 7], BOTS[(i + d2) % 7], BOTS[(i + d3) % 7]];
      const id = `1v3-${solo}-t${k}-vs-${trio.join('+')}`;
      jobs.push({
        id,
        mode: '1v3',
        bots: [solo, ...trio],
        teams: [0, 1, 1, 1],
        rounds: 8,
        seed: `b7-${id}`,
        outFile: path.join(CHUNK_DIR, `${id}.json`),
      });
    }
  }

  return jobs;
}

function isCompletedChunk(job: Job): boolean {
  if (!existsSync(job.outFile)) return false;
  try {
    const data = JSON.parse(readFileSync(job.outFile, 'utf8')) as SimulationReport;
    return data.format === 'tank-trouble-simulation' && data.results.length === job.rounds;
  } catch {
    return false;
  }
}

function runJob(job: Job): Promise<{ job: Job; elapsedSec: number; misses: number }> {
  return new Promise((resolve, reject) => {
    const args = [
      SIM_SCRIPT,
      ...job.bots,
      '--rounds',
      String(job.rounds),
      '--contest',
      '--size',
      'wide',
      '--seed',
      job.seed,
      '--out',
      job.outFile,
    ];
    if (job.teams) args.push('--teams', job.teams.join(','));

    const started = performance.now();
    const child = spawn(TSX_BIN, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`Job ${job.id} failed (exit ${code}):\n${stderr}\n${stdout}`));
        return;
      }
      const report = JSON.parse(readFileSync(job.outFile, 'utf8')) as SimulationReport;
      const misses = report.results
        .flatMap((r) => r.decisionStatistics ?? [])
        .reduce((s, st) => s + st.deadlineMisses + st.busySkips + st.invalidPlans, 0);
      resolve({ job, elapsedSec: (performance.now() - started) / 1000, misses });
    });
  });
}

async function runWave(jobs: Job[], concurrency: number, label: string): Promise<void> {
  const pending = jobs.filter((j) => !isCompletedChunk(j));
  const skipped = jobs.length - pending.length;
  console.log(
    `\n=== [${label}] 任务数 ${jobs.length}（跳过 ${skipped}，待跑 ${pending.length}，并发 ${concurrency}）===`,
  );
  if (pending.length === 0) return;

  let next = 0;
  let done = 0;
  const started = performance.now();
  const workers = Array.from({ length: Math.min(concurrency, pending.length) }, async () => {
    while (next < pending.length) {
      const job = pending[next++];
      const res = await runJob(job);
      done++;
      const totalSec = ((performance.now() - started) / 1000).toFixed(1);
      console.log(
        `  [${label}] (${done}/${pending.length}) ${job.id} (${job.rounds}局) 用时 ${res.elapsedSec.toFixed(1)}s | 超时=${res.misses} | 累计 ${totalSec}s`,
      );
    }
  });
  await Promise.all(workers);
}

interface StatBucket {
  rounds: number;
  pointsList: number[];
  kills: number;
  deaths: number;
  survivals: number;
  requests: number;
  misses: number;
}

function newBucket(): StatBucket {
  return { rounds: 0, pointsList: [], kills: 0, deaths: 0, survivals: 0, requests: 0, misses: 0 };
}

function ci95(values: number[]): { mean: number; low: number; high: number } {
  const n = values.length;
  if (n === 0) return { mean: 0, low: 0, high: 0 };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (n === 1) return { mean, low: mean, high: mean };
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1);
  const half = 1.96 * Math.sqrt(variance / n);
  return { mean, low: Math.max(0, mean - half), high: mean + half };
}

function slotOf(result: SimulationResult, botIdx: number): number {
  return result.slotOrder!.indexOf(botIdx);
}

function summarizeMode(buckets: Record<BotId, StatBucket>) {
  const rows = BOTS.map((bot) => {
    const b = buckets[bot];
    const totalPoints = b.pointsList.reduce((x, y) => x + y, 0);
    const { mean, low, high } = ci95(b.pointsList);
    const kd = b.kills / Math.max(1, b.deaths);
    return {
      bot,
      label: LABELS[bot],
      rounds: b.rounds,
      totalPoints,
      mean,
      low,
      high,
      kills: b.kills,
      deaths: b.deaths,
      kd,
      survivals: b.survivals,
      survRate: b.rounds > 0 ? (100 * b.survivals) / b.rounds : 0,
      requests: b.requests,
      misses: b.misses,
      rating: 0,
    };
  });
  rows.sort((a, b) => b.mean - a.mean || b.kd - a.kd || b.kills - a.kills || a.deaths - b.deaths);
  const best = rows[0]?.mean ?? 0;
  for (const r of rows) r.rating = best > 0 ? (r.mean / best) * 100 : 0;
  return rows;
}

function renderTable(rows: ReturnType<typeof summarizeMode>): string {
  const lines = [
    '| 排名 | 选手 | 局数 | 场均分 | 95% 范围 | 百分制 | 总分 | 击杀 | 死亡 | K/D | 独活(率) | 决策超时 |',
    '|---:|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|',
  ];
  rows.forEach((r, idx) => {
    lines.push(
      `| ${idx + 1} | ${r.label} | ${r.rounds} | **${r.mean.toFixed(2)}** | ${r.low.toFixed(2)} ~ ${r.high.toFixed(2)} | ${r.rating.toFixed(1)} | ${r.totalPoints} | ${r.kills} | ${r.deaths} | ${r.kd.toFixed(2)} | ${r.survivals} (${r.survRate.toFixed(1)}%) | ${r.misses} |`,
    );
  });
  return lines.join('\n');
}

function analyze(jobs: Job[]): void {
  const ffaBuckets = Object.fromEntries(BOTS.map((b) => [b, newBucket()])) as Record<BotId, StatBucket>;
  const duelBuckets = Object.fromEntries(BOTS.map((b) => [b, newBucket()])) as Record<BotId, StatBucket>;
  const twoTeamBuckets = Object.fromEntries(BOTS.map((b) => [b, newBucket()])) as Record<BotId, StatBucket>;
  const twoIndiv = Object.fromEntries(BOTS.map((b) => [b, { kills: 0, deaths: 0 }])) as Record<
    BotId,
    { kills: number; deaths: number }
  >;
  const soloBuckets = Object.fromEntries(BOTS.map((b) => [b, newBucket()])) as Record<BotId, StatBucket>;
  const globalDecisions = Object.fromEntries(BOTS.map((b) => [b, { requests: 0, misses: 0 }])) as Record<
    BotId,
    { requests: number; misses: number }
  >;

  interface H2H {
    a: BotId;
    b: BotId;
    rounds: number;
    ptsA: number;
    ptsB: number;
    winsA: number;
    winsB: number;
    ties: number;
    killsA: number;
    killsB: number;
  }
  const h2h = new Map<string, H2H>();
  const contestantAllies = new Map<BotId, StatBucket>();
  const contestantSoloTrios: { trio: string; rounds: number; pts: number; kills: number; deaths: number; surv: number }[] = [];

  let totalRounds = 0;

  for (const job of jobs) {
    const report = JSON.parse(readFileSync(job.outFile, 'utf8')) as SimulationReport;
    totalRounds += report.results.length;

    for (const r of report.results) {
      const stats = r.decisionStatistics ?? [];
      for (let i = 0; i < job.bots.length; i++) {
        const bot = job.bots[i];
        const s = stats[slotOf(r, i)];
        if (s) {
          globalDecisions[bot].requests += s.requests;
          globalDecisions[bot].misses += s.deadlineMisses + s.busySkips + s.invalidPlans;
        }
      }

      if (job.mode === 'ffa') {
        for (let i = 0; i < job.bots.length; i++) {
          const bot = job.bots[i];
          const slot = slotOf(r, i);
          const kills = r.kills[slot] ?? 0;
          const deaths = r.deaths?.[slot] ?? 0;
          const surv = r.survivals?.[slot] ?? 0;
          const pts = kills * POINTS.kill + surv * POINTS.survive;
          const b = ffaBuckets[bot];
          b.rounds++;
          b.pointsList.push(pts);
          b.kills += kills;
          b.deaths += deaths;
          b.survivals += surv;
          const s = stats[slot];
          if (s) {
            b.requests += s.requests;
            b.misses += s.deadlineMisses + s.busySkips + s.invalidPlans;
          }
        }
      } else if (job.mode === '1v1') {
        const [a, bBot] = job.bots;
        const sA = slotOf(r, 0);
        const sB = slotOf(r, 1);
        const kA = r.kills[sA] ?? 0;
        const kB = r.kills[sB] ?? 0;
        const dA = r.deaths?.[sA] ?? 0;
        const dB = r.deaths?.[sB] ?? 0;
        const svA = r.survivals?.[sA] ?? 0;
        const svB = r.survivals?.[sB] ?? 0;
        const ptsA = kA * POINTS.kill + svA * POINTS.survive;
        const ptsB = kB * POINTS.kill + svB * POINTS.survive;

        for (const [bot, slot, kills, deaths, surv, pts] of [
          [a, sA, kA, dA, svA, ptsA] as const,
          [bBot, sB, kB, dB, svB, ptsB] as const,
        ]) {
          const bk = duelBuckets[bot];
          bk.rounds++;
          bk.pointsList.push(pts);
          bk.kills += kills;
          bk.deaths += deaths;
          bk.survivals += surv;
          const s = stats[slot];
          if (s) {
            bk.requests += s.requests;
            bk.misses += s.deadlineMisses + s.busySkips + s.invalidPlans;
          }
        }

        const key = `${a}|${bBot}`;
        const rec = h2h.get(key) ?? {
          a,
          b: bBot,
          rounds: 0,
          ptsA: 0,
          ptsB: 0,
          winsA: 0,
          winsB: 0,
          ties: 0,
          killsA: 0,
          killsB: 0,
        };
        rec.rounds++;
        rec.ptsA += ptsA;
        rec.ptsB += ptsB;
        rec.killsA += kA;
        rec.killsB += kB;
        if (svA > svB) rec.winsA++;
        else if (svB > svA) rec.winsB++;
        else rec.ties++;
        h2h.set(key, rec);
      } else if (job.mode === '2v2') {
        for (const teamIndices of [
          [0, 1],
          [2, 3],
        ] as const) {
          const s0 = slotOf(r, teamIndices[0]);
          const s1 = slotOf(r, teamIndices[1]);
          const teamKills = (r.kills[s0] ?? 0) + (r.kills[s1] ?? 0);
          const teamDeaths = (r.deaths?.[s0] ?? 0) + (r.deaths?.[s1] ?? 0);
          const teamSurv = r.survivals?.[s0] ?? 0;
          const teamPts = teamKills * POINTS.kill + teamSurv * POINTS.survive;
          for (const idx of teamIndices) {
            const bot = job.bots[idx];
            const slot = slotOf(r, idx);
            twoIndiv[bot].kills += r.kills[slot] ?? 0;
            twoIndiv[bot].deaths += r.deaths?.[slot] ?? 0;
            const bk = twoTeamBuckets[bot];
            bk.rounds++;
            bk.pointsList.push(teamPts);
            bk.kills += teamKills;
            bk.deaths += teamDeaths;
            bk.survivals += teamSurv;
            const st = stats[slot];
            if (st) {
              bk.requests += st.requests;
              bk.misses += st.deadlineMisses + st.busySkips + st.invalidPlans;
            }
          }
          const b0 = job.bots[teamIndices[0]];
          const b1 = job.bots[teamIndices[1]];
          if (b0 === 'contestant' || b1 === 'contestant') {
            const ally = b0 === 'contestant' ? b1 : b0;
            const ab = contestantAllies.get(ally) ?? newBucket();
            ab.rounds++;
            ab.pointsList.push(teamPts);
            ab.kills += teamKills;
            ab.deaths += teamDeaths;
            ab.survivals += teamSurv;
            contestantAllies.set(ally, ab);
          }
        }
      } else if (job.mode === '1v3') {
        const solo = job.bots[0];
        const slot = slotOf(r, 0);
        const kills = r.kills[slot] ?? 0;
        const deaths = r.deaths?.[slot] ?? 0;
        const surv = r.survivals?.[slot] ?? 0;
        const pts = kills * POINTS.kill + surv * POINTS.survive;
        const bk = soloBuckets[solo];
        bk.rounds++;
        bk.pointsList.push(pts);
        bk.kills += kills;
        bk.deaths += deaths;
        bk.survivals += surv;
        const st = stats[slot];
        if (st) {
          bk.requests += st.requests;
          bk.misses += st.deadlineMisses + st.busySkips + st.invalidPlans;
        }
      }
    }

    if (job.mode === '1v3' && job.bots[0] === 'contestant') {
      let pts = 0;
      let kills = 0;
      let deaths = 0;
      let surv = 0;
      for (const r of report.results) {
        const slot = slotOf(r, 0);
        const k = r.kills[slot] ?? 0;
        const sv = r.survivals?.[slot] ?? 0;
        kills += k;
        deaths += r.deaths?.[slot] ?? 0;
        surv += sv;
        pts += k * POINTS.kill + sv * POINTS.survive;
      }
      contestantSoloTrios.push({
        trio: job.bots
          .slice(1)
          .map((b) => LABELS[b])
          .join(' + '),
        rounds: report.results.length,
        pts,
        kills,
        deaths,
        surv,
      });
    }
  }

  const ffaRows = summarizeMode(ffaBuckets);
  const duelRows = summarizeMode(duelBuckets);
  const twoRows = summarizeMode(twoTeamBuckets);
  const soloRows = summarizeMode(soloBuckets);

  const ratingOf = (rows: ReturnType<typeof summarizeMode>, bot: BotId) =>
    rows.find((r) => r.bot === bot)?.rating ?? 0;
  const meanOf = (rows: ReturnType<typeof summarizeMode>, bot: BotId) =>
    rows.find((r) => r.bot === bot)?.mean ?? 0;

  const overall = BOTS.map((bot) => {
    const rFfa = ratingOf(ffaRows, bot);
    const rDuel = ratingOf(duelRows, bot);
    const rTwo = ratingOf(twoRows, bot);
    const rSolo = ratingOf(soloRows, bot);
    return {
      bot,
      label: LABELS[bot],
      avgRating: (rFfa + rDuel + rTwo + rSolo) / 4,
      ffa: { mean: meanOf(ffaRows, bot), rating: rFfa },
      duel: { mean: meanOf(duelRows, bot), rating: rDuel },
      two: { mean: meanOf(twoRows, bot), rating: rTwo },
      solo: { mean: meanOf(soloRows, bot), rating: rSolo },
      requests: globalDecisions[bot].requests,
      misses: globalDecisions[bot].misses,
    };
  }).sort((a, b) => b.avgRating - a.avgRating);

  const md: string[] = [];
  md.push('# 七强全对称盲测总决赛（你的 Agent + 全部 6 份重写版，1,022 局）');
  md.push('');
  md.push(`- **总对局数**：**${totalRounds} 局**（全部采用官方正式赛制：` + '`--contest --size wide`' + `、初始座位完整轮换、击杀 +1 / 独活 +2）`);
  md.push('- **参赛 7 家**：你的 Agent (`contestant`)、Claude Opus 5.6 (重写)、Claude Fable 5.2 (重写)、GPT-6.3 Astra (重写1 & 重写2)、Gemini 4 Neon (重写1 & 重写2)');
  md.push('');
  md.push('## 总榜（四项百分制均分，各项目按第一名归一化为 100）');
  md.push('');
  md.push('| 总排名 | 选手 | 综合百分制 | 6车混战(108局/家) | 单挑(144局/家) | 二打二(96局/家) | 一打三独狼(32局/家) | 全程超时 / 总请求 |');
  md.push('|---:|---|---:|---:|---:|---:|---:|---:|');
  overall.forEach((o, i) => {
    md.push(
      `| ${i + 1} | ${o.label} | **${o.avgRating.toFixed(1)}** | ${o.ffa.mean.toFixed(2)} (${o.ffa.rating.toFixed(1)}) | ${o.duel.mean.toFixed(2)} (${o.duel.rating.toFixed(1)}) | ${o.two.mean.toFixed(2)} (${o.two.rating.toFixed(1)}) | ${o.solo.mean.toFixed(2)} (${o.solo.rating.toFixed(1)}) | ${o.misses} / ${o.requests} |`,
    );
  });

  md.push('');
  md.push('## 一、七选六大混战（6-Way FFA，7 桌 × 18 局 = 126 局，每家 108 局）');
  md.push('');
  md.push(renderTable(ffaRows));

  md.push('');
  md.push('## 二、全循环单挑（1v1，21 组 × 24 局 = 504 局，每家 144 局）');
  md.push('');
  md.push(renderTable(duelRows));
  md.push('');
  md.push('### 1v1 两两交手明细（每组 24 局）');
  md.push('');
  md.push('| 对阵 | 比分(总分) | 场均分(左 / 右) | 独活(左 - 平 - 右) | 击杀(左 : 右) |');
  md.push('|---|---:|---:|---:|---:|');
  for (let i = 0; i < BOTS.length; i++) {
    for (let j = i + 1; j < BOTS.length; j++) {
      const rec = h2h.get(`${BOTS[i]}|${BOTS[j]}`)!;
      md.push(
        `| ${LABELS[rec.a]} vs ${LABELS[rec.b]} | **${rec.ptsA} : ${rec.ptsB}** | ${(rec.ptsA / rec.rounds).toFixed(2)} / ${(rec.ptsB / rec.rounds).toFixed(2)} | ${rec.winsA} - ${rec.ties} - ${rec.winsB} | ${rec.killsA} : ${rec.killsB} |`,
      );
    }
  }

  md.push('');
  md.push('## 三、全对称二打二（2v2，21 组 × 8 局 = 168 局，每家 96 局）');
  md.push('');
  md.push('*(精确循环区组设计：任意两家搭档 16 局、对阵 32 局，完全对称。)*');
  md.push('');
  md.push(renderTable(twoRows));
  md.push('');
  md.push('### 2v2 个人单兵战绩（96 局内个人击杀与死亡）');
  md.push('');
  md.push('| 选手 | 个人击杀 | 个人死亡 | 个人 K/D |');
  md.push('|---|---:|---:|---:|');
  for (const r of twoRows) {
    const ind = twoIndiv[r.bot];
    md.push(`| ${r.label} | ${ind.kills} | ${ind.deaths} | ${(ind.kills / Math.max(1, ind.deaths)).toFixed(2)} |`);
  }
  md.push('');
  md.push('### 你的 Agent 与六家搭档表现（各 16 局）');
  md.push('');
  md.push('| 队友 | 局数 | 全队场均分 | 95% 范围 | 队独活 |');
  md.push('|---|---:|---:|---|---:|');
  for (const ally of BOTS.filter((b) => b !== 'contestant')) {
    const ab = contestantAllies.get(ally)!;
    const c = ci95(ab.pointsList);
    md.push(
      `| ${LABELS[ally]} | ${ab.rounds} | ${c.mean.toFixed(2)} | ${c.low.toFixed(2)} ~ ${c.high.toFixed(2)} | ${ab.survivals}/${ab.rounds} (${((100 * ab.survivals) / ab.rounds).toFixed(1)}%) |`,
    );
  }

  md.push('');
  md.push('## 四、全对称一打三独狼赛（1v3，28 组 × 8 局 = 224 局，每家独狼 32 局）');
  md.push('');
  md.push('*(每位独狼面对其余 6 家每人恰好出场 16 局，完全对称。)*');
  md.push('');
  md.push(renderTable(soloRows));
  md.push('');
  md.push('### 你的 Agent 独狼 1v3 分组明细（每组 8 局）');
  md.push('');
  md.push('| 对手三人组 | 局数 | 场均分 | 总分 | 击杀 | 死亡 | 独活 |');
  md.push('|---|---:|---:|---:|---:|---:|---:|');
  for (const t of contestantSoloTrios) {
    md.push(`| ${t.trio} | ${t.rounds} | ${(t.pts / t.rounds).toFixed(2)} | ${t.pts} | ${t.kills} | ${t.deaths} | ${t.surv}/${t.rounds} |`);
  }

  const reportText = md.join('\n') + '\n';
  writeFileSync(path.join(OUT_DIR, 'report.md'), reportText, 'utf8');
  writeFileSync(
    path.join(OUT_DIR, 'summary.json'),
    JSON.stringify({ totalRounds, overall, ffaRows, duelRows, twoRows, soloRows }, null, 2) + '\n',
    'utf8',
  );
  console.log('\n' + reportText);
}

async function main(): Promise<void> {
  mkdirSync(CHUNK_DIR, { recursive: true });
  const jobs = buildJobs();
  const totalRounds = jobs.reduce((s, j) => s + j.rounds, 0);
  console.log(`准备运行七强全对称大赛：共 ${jobs.length} 个子任务、${totalRounds} 局。`);
  const started = performance.now();

  await runWave(jobs.filter((j) => j.mode === 'ffa'), 4, '七选六混战 126局');
  await runWave(jobs.filter((j) => j.mode === '1v1'), 5, '七家全循环单挑 504局');
  await runWave(jobs.filter((j) => j.mode === '2v2'), 4, '七家全对称2v2 168局');
  await runWave(jobs.filter((j) => j.mode === '1v3'), 4, '七家全对称1v3 224局');

  console.log(`\n全部 ${totalRounds} 局跑完，总耗时 ${((performance.now() - started) / 1000).toFixed(1)}s！`);
  analyze(jobs);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exitCode = 1;
});
