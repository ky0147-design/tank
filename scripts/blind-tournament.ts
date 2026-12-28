import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { POINTS } from '../src/scoring.ts';
import type { SimulationPlan, SimulationReport, SimulationResult } from '../src/simulation.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'blind-eval');
const CHUNK_DIR = path.join(OUT_DIR, 'chunks');
const TSX_BIN = path.join(ROOT, 'node_modules/.bin/tsx');
const SIM_SCRIPT = path.join(ROOT, 'scripts/simulate.ts');

const BOTS = ['contestant', 'rw-fable52', 'rw-opus56', 'rw-astra63', 'rw-neon'] as const;
type BotId = (typeof BOTS)[number];

const LABELS: Record<BotId, string> = {
  contestant: '你的Agent (Codex/GPT-6)',
  'rw-fable52': 'Claude Fable 5.2 (重写)',
  'rw-opus56': 'Claude Opus 5.6 (重写)',
  'rw-astra63': 'GPT-6.3 Astra (重写)',
  'rw-neon': 'Gemini 4 Neon (重写)',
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

  // 1. 5-Way FFA: 100 rounds = 4 chunks x 25 rounds (each 25 = 5 full 5-seat rotations)
  for (let c = 0; c < 4; c++) {
    const id = `ffa-c${c}`;
    jobs.push({
      id,
      mode: 'ffa',
      bots: [...BOTS],
      rounds: 25,
      seed: `blind-${id}`,
      outFile: path.join(CHUNK_DIR, `${id}.json`),
    });
  }

  // 2. 1v1 Round-Robin: 10 pairs x 50 rounds = 500 rounds (200 rounds/bot, 50 rounds/pair)
  for (let i = 0; i < BOTS.length; i++) {
    for (let j = i + 1; j < BOTS.length; j++) {
      const a = BOTS[i];
      const b = BOTS[j];
      const id = `1v1-${a}-vs-${b}`;
      jobs.push({
        id,
        mode: '1v1',
        bots: [a, b],
        rounds: 50,
        seed: `blind-${id}`,
        outFile: path.join(CHUNK_DIR, `${id}.json`),
      });
    }
  }

  // 3. 2v2 All 15 Symmetric Pairings x 12 rounds = 180 rounds (144 rounds/bot)
  for (let omit = 0; omit < BOTS.length; omit++) {
    const four = BOTS.filter((_, idx) => idx !== omit);
    const [p0, p1, p2, p3] = four;
    const splits: [BotId, BotId, BotId, BotId][] = [
      [p0, p1, p2, p3],
      [p0, p2, p1, p3],
      [p0, p3, p1, p2],
    ];
    for (const [a, b, c, d] of splits) {
      const id = `2v2-${a}+${b}-vs-${c}+${d}`;
      jobs.push({
        id,
        mode: '2v2',
        bots: [a, b, c, d],
        teams: [0, 0, 1, 1],
        rounds: 12,
        seed: `blind-${id}`,
        outFile: path.join(CHUNK_DIR, `${id}.json`),
      });
    }
  }

  // 4. 1v3 All 20 Symmetric Matchups x 12 rounds = 240 rounds (48 solo rounds/bot)
  for (let soloIdx = 0; soloIdx < BOTS.length; soloIdx++) {
    const solo = BOTS[soloIdx];
    const others = BOTS.filter((_, idx) => idx !== soloIdx);
    for (let omit = 0; omit < others.length; omit++) {
      const trio = others.filter((_, idx) => idx !== omit);
      const id = `1v3-${solo}-vs-${trio.join('+')}`;
      jobs.push({
        id,
        mode: '1v3',
        bots: [solo, trio[0], trio[1], trio[2]],
        teams: [0, 1, 1, 1],
        rounds: 12,
        seed: `blind-${id}`,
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
    `\n=== [${label}] 总任务 ${jobs.length}（跳过已完成 ${skipped}，待跑 ${pending.length}，并发 ${concurrency}）===`,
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
  const twoIndivKills = Object.fromEntries(BOTS.map((b) => [b, { kills: 0, deaths: 0 }])) as Record<
    BotId,
    { kills: number; deaths: number }
  >;
  const solo1v3Buckets = Object.fromEntries(BOTS.map((b) => [b, newBucket()])) as Record<BotId, StatBucket>;

  const globalDecisions = Object.fromEntries(BOTS.map((b) => [b, { requests: 0, misses: 0 }])) as Record<
    BotId,
    { requests: number; misses: number }
  >;

  // 1v1 Head-to-head matrix
  interface H2H {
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

  // 2v2 synergy for contestant with each ally
  const contestantAllies = new Map<BotId, StatBucket>();
  // 1v3 detail per solo bot vs each trio
  const soloTrios = new Map<string, { solo: BotId; trio: string; rounds: number; pts: number; kills: number; deaths: number; surv: number }>();

  let totalRounds = 0;

  for (const job of jobs) {
    const report = JSON.parse(readFileSync(job.outFile, 'utf8')) as SimulationReport;
    const plan: SimulationPlan = report.plan;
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
        const slotA = slotOf(r, 0);
        const slotB = slotOf(r, 1);
        const killsA = r.kills[slotA] ?? 0;
        const killsB = r.kills[slotB] ?? 0;
        const deathsA = r.deaths?.[slotA] ?? 0;
        const deathsB = r.deaths?.[slotB] ?? 0;
        const survA = r.survivals?.[slotA] ?? 0;
        const survB = r.survivals?.[slotB] ?? 0;
        const ptsA = killsA * POINTS.kill + survA * POINTS.survive;
        const ptsB = killsB * POINTS.kill + survB * POINTS.survive;

        for (const [bot, slot, kills, deaths, surv, pts] of [
          [a, slotA, killsA, deathsA, survA, ptsA] as const,
          [bBot, slotB, killsB, deathsB, survB, ptsB] as const,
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
        rec.killsA += killsA;
        rec.killsB += killsB;
        if (survA > survB) rec.winsA++;
        else if (survB > survA) rec.winsB++;
        else rec.ties++;
        h2h.set(key, rec);
      } else if (job.mode === '2v2') {
        // Team 0 = [0, 1], Team 1 = [2, 3]. Each member receives their team's round points (team kills + 2*teamSurv).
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
            twoIndivKills[bot].kills += r.kills[slot] ?? 0;
            twoIndivKills[bot].deaths += r.deaths?.[slot] ?? 0;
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
        // Index 0 is solo tank
        const solo = job.bots[0];
        const slot = slotOf(r, 0);
        const kills = r.kills[slot] ?? 0;
        const deaths = r.deaths?.[slot] ?? 0;
        const surv = r.survivals?.[slot] ?? 0;
        const pts = kills * POINTS.kill + surv * POINTS.survive;
        const bk = solo1v3Buckets[solo];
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
        const trioLabel = job.bots.slice(1).join(' + ');
        const key = `${solo}|${trioLabel}`;
        const tr = soloTrios.get(key) ?? { solo, trio: trioLabel, rounds: 0, pts: 0, kills: 0, deaths: 0, surv: 0 };
        tr.rounds++;
        tr.pts += pts;
        tr.kills += kills;
        tr.deaths += deaths;
        tr.surv += surv;
        soloTrios.set(key, tr);
      }
    }
    void plan;
  }

  const ffaRows = summarizeMode(ffaBuckets);
  const duelRows = summarizeMode(duelBuckets);
  const twoRows = summarizeMode(twoTeamBuckets);
  const soloRows = summarizeMode(solo1v3Buckets);

  // Combined 4-mode rating (equal-weighted average of the 4 modes' 100-pt ratings)
  const ratingOf = (rows: ReturnType<typeof summarizeMode>, bot: BotId) =>
    rows.find((r) => r.bot === bot)?.rating ?? 0;
  const meanOf = (rows: ReturnType<typeof summarizeMode>, bot: BotId) =>
    rows.find((r) => r.bot === bot)?.mean ?? 0;

  const overall = BOTS.map((bot) => {
    const rFfa = ratingOf(ffaRows, bot);
    const rDuel = ratingOf(duelRows, bot);
    const rTwo = ratingOf(twoRows, bot);
    const rSolo = ratingOf(soloRows, bot);
    const avgRating = (rFfa + rDuel + rTwo + rSolo) / 4;
    return {
      bot,
      label: LABELS[bot],
      avgRating,
      ffa: { mean: meanOf(ffaRows, bot), rating: rFfa },
      duel: { mean: meanOf(duelRows, bot), rating: rDuel },
      two: { mean: meanOf(twoRows, bot), rating: rTwo },
      solo: { mean: meanOf(soloRows, bot), rating: rSolo },
      requests: globalDecisions[bot].requests,
      misses: globalDecisions[bot].misses,
    };
  }).sort((a, b) => b.avgRating - a.avgRating);

  // Build Markdown report
  const md: string[] = [];
  md.push('# 盲测终极对决报告：你的 Agent vs 四家重写新版');
  md.push('');
  md.push(`- **总对局数**：**${totalRounds} 局**（全部采用官方正式赛制：` + '`--contest --size wide`' + `、初始座位完整轮换、击杀 +1 分 / 独活 +2 分）`);
  md.push('- **参赛 5 家**：你的 Agent (`contestant` / OpenAI Codex GPT-6)、Claude Fable 5.2 (重写)、Claude Opus 5.6 (重写)、GPT-6.3 Astra (重写)、Gemini 4 Neon (重写)');
  md.push('');
  md.push('## 总榜（四项百分制均分，各项目按第一名归一化为 100）');
  md.push('');
  md.push('| 总排名 | 选手 | 综合百分制 | 混战(100局) | 单挑(200局/家) | 二打二(144局/家) | 一打三独狼(48局/家) | 全程超时/总请求 |');
  md.push('|---:|---|---:|---:|---:|---:|---:|---:|');
  overall.forEach((o, i) => {
    md.push(
      `| ${i + 1} | ${o.label} | **${o.avgRating.toFixed(1)}** | ${o.ffa.mean.toFixed(2)} (${o.ffa.rating.toFixed(1)}) | ${o.duel.mean.toFixed(2)} (${o.duel.rating.toFixed(1)}) | ${o.two.mean.toFixed(2)} (${o.two.rating.toFixed(1)}) | ${o.solo.mean.toFixed(2)} (${o.solo.rating.toFixed(1)}) | ${o.misses} / ${o.requests} |`,
    );
  });

  md.push('');
  md.push('## 一、五家大混战（5-Way FFA，100 局）');
  md.push('');
  md.push(renderTable(ffaRows));

  md.push('');
  md.push('## 二、全循环单挑（1v1，10 组 × 50 局 = 500 局，每家 200 局）');
  md.push('');
  md.push(renderTable(duelRows));
  md.push('');
  md.push('### 1v1 两两交手明细（每组 50 局，左 vs 右）');
  md.push('');
  md.push('| 对阵 | 比分(总分) | 场均分(左 / 右) | 独活(左 - 平 - 右) | 击杀(左 : 右) |');
  md.push('|---|---:|---:|---:|---:|');
  for (let i = 0; i < BOTS.length; i++) {
    for (let j = i + 1; j < BOTS.length; j++) {
      const a = BOTS[i];
      const b = BOTS[j];
      const rec = h2h.get(`${a}|${b}`)!;
      md.push(
        `| ${LABELS[a]} vs ${LABELS[b]} | **${rec.ptsA} : ${rec.ptsB}** | ${(rec.ptsA / rec.rounds).toFixed(2)} / ${(rec.ptsB / rec.rounds).toFixed(2)} | ${rec.winsA} - ${rec.ties} - ${rec.winsB} | ${rec.killsA} : ${rec.killsB} |`,
      );
    }
  }

  md.push('');
  md.push('## 三、全组合二打二（2v2，15 组 × 12 局 = 180 局，每家 144 局）');
  md.push('');
  md.push('*(按官方组队规则，以所在队伍的每局总得分计入个人场均分；另附个人击杀/阵亡数据。)*');
  md.push('');
  md.push(renderTable(twoRows));
  md.push('');
  md.push('### 2v2 个人单兵战绩（144 局内个人击杀与死亡）');
  md.push('');
  md.push('| 选手 | 个人击杀 | 个人死亡 | 个人 K/D |');
  md.push('|---|---:|---:|---:|');
  for (const r of twoRows) {
    const ind = twoIndivKills[r.bot];
    md.push(
      `| ${r.label} | ${ind.kills} | ${ind.deaths} | ${(ind.kills / Math.max(1, ind.deaths)).toFixed(2)} |`,
    );
  }
  md.push('');
  md.push('### 你的 Agent 与四家搭档表现（各 36 局）');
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
  md.push('## 四、全对称一打三独狼赛（1v3，20 组 × 12 局 = 240 局，每家独狼 48 局）');
  md.push('');
  md.push(renderTable(soloRows));
  md.push('');
  md.push('### 你的 Agent 独狼 1v3 分组明细（每组 12 局）');
  md.push('');
  md.push('| 对手三人组 | 局数 | 场均分 | 总分 | 击杀 | 死亡 | 独活 |');
  md.push('|---|---:|---:|---:|---:|---:|---:|');
  for (const rec of soloTrios.values()) {
    if (rec.solo !== 'contestant') continue;
    md.push(
      `| ${rec.trio} | ${rec.rounds} | ${(rec.pts / rec.rounds).toFixed(2)} | ${rec.pts} | ${rec.kills} | ${rec.deaths} | ${rec.surv}/${rec.rounds} |`,
    );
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
  const totalStarted = performance.now();

  await runWave(jobs.filter((j) => j.mode === 'ffa'), 4, '五家混战 100局');
  await runWave(jobs.filter((j) => j.mode === '1v1'), 5, '全循环单挑 500局');
  await runWave(jobs.filter((j) => j.mode === '2v2'), 4, '全组合2v2 180局');
  await runWave(jobs.filter((j) => j.mode === '1v3'), 4, '全对称1v3 240局');

  console.log(`\n全部 1,020 局跑完，总耗时 ${((performance.now() - totalStarted) / 1000).toFixed(1)}s！`);
  analyze(jobs);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exitCode = 1;
});
