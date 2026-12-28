import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { POINTS } from '../src/scoring.ts';
import type { SimulationReport, SimulationResult } from '../src/simulation.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'pcore-quad-520');
const CHUNK_DIR = path.join(OUT_DIR, 'chunks');
const TSX_BIN = path.join(ROOT, 'node_modules/.bin/tsx');
const SIM_SCRIPT = path.join(ROOT, 'scripts/simulate.ts');

const BOTS = ['contestant', 'contestant2', 'rw-opus56', 'rw-fable52'] as const;
type BotId = (typeof BOTS)[number];

const LABELS: Record<BotId, string> = {
  contestant: 'Agent1 (test_a / 4h13m)',
  contestant2: 'Agent2 (test_a2 / 2h01m)',
  'rw-opus56': 'Claude Opus 5.6 (重写)',
  'rw-fable52': 'Claude Fable 5.2 (重写)',
};

const CPU_BUCKETS = ['0-3', '4-7'] as const; // 2 concurrent processes, each pinned to 4 dedicated 5.4GHz Lion Cove P-cores

interface Job {
  id: string;
  mode: '2v2' | '1v3' | 'ffa3';
  groupKey: string;
  bots: BotId[];
  teams?: number[];
  rounds: number;
  seed: string;
  outFile: string;
}

function buildJobs(): Job[] {
  const jobs: Job[] = [];

  // 1. 2v2: 3 all-possible pairings x 68 rounds = 204 rounds (split 24 + 24 + 20, every chunk multiple of 4 for exact seat rotation)
  const twoPairings: readonly { key: string; bots: [BotId, BotId, BotId, BotId] }[] = [
    { key: 'A1+A2_vs_Opus+Fable', bots: ['contestant', 'contestant2', 'rw-opus56', 'rw-fable52'] },
    { key: 'A1+Opus_vs_A2+Fable', bots: ['contestant', 'rw-opus56', 'contestant2', 'rw-fable52'] },
    { key: 'A1+Fable_vs_A2+Opus', bots: ['contestant', 'rw-fable52', 'contestant2', 'rw-opus56'] },
  ];
  const twoChunks = [24, 24, 20];
  for (const p of twoPairings) {
    twoChunks.forEach((rounds, ci) => {
      const id = `2v2-${p.key}-c${ci}`;
      jobs.push({
        id,
        mode: '2v2',
        groupKey: p.key,
        bots: [...p.bots],
        teams: [0, 0, 1, 1],
        rounds,
        seed: `pq-${id}`,
        outFile: path.join(CHUNK_DIR, `${id}.json`),
      });
    });
  }

  // 2. 1v3: 4 solo rotations x 52 rounds = 208 rounds (split 20 + 16 + 16, every chunk multiple of 4)
  const oneVthreeChunks = [20, 16, 16];
  for (const solo of BOTS) {
    const others = BOTS.filter((b) => b !== solo);
    const groupKey = `${solo}_vs_${others.join('+')}`;
    oneVthreeChunks.forEach((rounds, ci) => {
      const id = `1v3-${solo}-c${ci}`;
      jobs.push({
        id,
        mode: '1v3',
        groupKey,
        bots: [solo, ...others],
        teams: [0, 1, 1, 1],
        rounds,
        seed: `pq-${id}`,
        outFile: path.join(CHUNK_DIR, `${id}.json`),
      });
    });
  }

  // 3. 4-choose-3 FFA: 4 tables x 27 rounds = 108 rounds (each bot plays 81 rounds; split 15 + 12, every chunk multiple of 3)
  const ffaChunks = [15, 12];
  for (const omit of BOTS) {
    const trio = BOTS.filter((b) => b !== omit);
    const groupKey = `no_${omit}`;
    ffaChunks.forEach((rounds, ci) => {
      const id = `ffa3-no-${omit}-c${ci}`;
      jobs.push({
        id,
        mode: 'ffa3',
        groupKey,
        bots: [...trio],
        rounds,
        seed: `pq-${id}`,
        outFile: path.join(CHUNK_DIR, `${id}.json`),
      });
    });
  }

  return jobs;
}

function isCompleted(job: Job): boolean {
  if (!existsSync(job.outFile)) return false;
  try {
    const d = JSON.parse(readFileSync(job.outFile, 'utf8')) as SimulationReport;
    return d.format === 'tank-trouble-simulation' && d.results.length === job.rounds;
  } catch {
    return false;
  }
}

function runJob(job: Job, cpuList: string): Promise<{ elapsedSec: number; misses: number; requests: number }> {
  return new Promise((resolve, reject) => {
    const args = [
      '-c',
      cpuList,
      TSX_BIN,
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
    const child = spawn('taskset', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => {
      stdout += c.toString('utf8');
    });
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`Job ${job.id} failed (${code}):\n${stderr}\n${stdout}`));
        return;
      }
      const rep = JSON.parse(readFileSync(job.outFile, 'utf8')) as SimulationReport;
      let misses = 0;
      let requests = 0;
      for (const r of rep.results) {
        for (const s of r.decisionStatistics ?? []) {
          requests += s.requests;
          misses += s.deadlineMisses + s.busySkips + s.invalidPlans;
        }
      }
      resolve({ elapsedSec: (performance.now() - started) / 1000, misses, requests });
    });
  });
}

async function runWave(jobs: Job[], label: string): Promise<void> {
  const pending = jobs.filter((j) => !isCompleted(j));
  console.log(
    `\n=== [${label}] 任务数 ${jobs.length}（跳过 ${jobs.length - pending.length}，待跑 ${pending.length}，绑定 P 核 0-3 / 4-7 并发 2）===`,
  );
  if (pending.length === 0) return;

  let next = 0;
  let done = 0;
  const started = performance.now();
  const workers = Array.from({ length: Math.min(CPU_BUCKETS.length, pending.length) }, async (_, w) => {
    const cpuList = CPU_BUCKETS[w];
    while (next < pending.length) {
      const job = pending[next++];
      const res = await runJob(job, cpuList);
      done++;
      const totalSec = ((performance.now() - started) / 1000).toFixed(1);
      const pct = ((100 * res.misses) / Math.max(1, res.requests)).toFixed(3);
      console.log(
        `  [${label}] (${done}/${pending.length}, CPU ${cpuList}) ${job.id} (${job.rounds}局) ${res.elapsedSec.toFixed(1)}s | 超时 ${res.misses}/${res.requests} (${pct}%) | 累计 ${totalSec}s`,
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
  const v = values.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1);
  const half = 1.96 * Math.sqrt(v / n);
  return { mean, low: Math.max(0, mean - half), high: mean + half };
}

function slotOf(r: SimulationResult, botIdx: number): number {
  return r.slotOrder!.indexOf(botIdx);
}

function summarize(buckets: Record<BotId, StatBucket>) {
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
      missPct: b.requests > 0 ? (100 * b.misses) / b.requests : 0,
      rating: 0,
    };
  });
  rows.sort((a, b) => b.mean - a.mean || b.kd - a.kd || b.kills - a.kills || a.deaths - b.deaths);
  const best = rows[0]?.mean ?? 0;
  for (const r of rows) r.rating = best > 0 ? (r.mean / best) * 100 : 0;
  return rows;
}

function renderTable(rows: ReturnType<typeof summarize>): string {
  const lines = [
    '| 排名 | 选手 | 局数 | 场均分 | 95% 范围 | 百分制 | 总分 | 击杀 | 死亡 | K/D | 独活(率) | 超时 / 请求 (率) |',
    '|---:|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|',
  ];
  rows.forEach((r, i) => {
    lines.push(
      `| ${i + 1} | ${r.label} | ${r.rounds} | **${r.mean.toFixed(2)}** | ${r.low.toFixed(2)} ~ ${r.high.toFixed(2)} | ${r.rating.toFixed(1)} | ${r.totalPoints} | ${r.kills} | ${r.deaths} | ${r.kd.toFixed(2)} | ${r.survivals} (${r.survRate.toFixed(1)}%) | ${r.misses} / ${r.requests} (${r.missPct.toFixed(3)}%) |`,
    );
  });
  return lines.join('\n');
}

function analyze(jobs: Job[]): void {
  const twoBuckets = Object.fromEntries(BOTS.map((b) => [b, newBucket()])) as Record<BotId, StatBucket>;
  const twoIndiv = Object.fromEntries(BOTS.map((b) => [b, { kills: 0, deaths: 0 }])) as Record<
    BotId,
    { kills: number; deaths: number }
  >;
  const soloBuckets = Object.fromEntries(BOTS.map((b) => [b, newBucket()])) as Record<BotId, StatBucket>;
  const trioDefBuckets = Object.fromEntries(BOTS.map((b) => [b, newBucket()])) as Record<BotId, StatBucket>;
  const ffa3Buckets = Object.fromEntries(BOTS.map((b) => [b, newBucket()])) as Record<BotId, StatBucket>;
  const globalStats = Object.fromEntries(BOTS.map((b) => [b, { requests: 0, misses: 0 }])) as Record<
    BotId,
    { requests: number; misses: number }
  >;

  interface TwoGroup {
    team0: string;
    team1: string;
    rounds: number;
    pts0: number;
    pts1: number;
    wins0: number;
    wins1: number;
    ties: number;
    kills0: number;
    kills1: number;
    list0: number[];
    list1: number[];
  }
  const twoGroups = new Map<string, TwoGroup>();

  interface Ffa3Table {
    omit: BotId;
    bots: BotId[];
    rounds: number;
    pts: Record<string, number>;
    kills: Record<string, number>;
    surv: Record<string, number>;
  }
  const ffa3Tables = new Map<string, Ffa3Table>();

  let totalRounds = 0;

  for (const job of jobs) {
    const rep = JSON.parse(readFileSync(job.outFile, 'utf8')) as SimulationReport;
    totalRounds += rep.results.length;

    for (const r of rep.results) {
      const stats = r.decisionStatistics ?? [];
      for (let i = 0; i < job.bots.length; i++) {
        const bot = job.bots[i];
        const s = stats[slotOf(r, i)];
        if (s) {
          globalStats[bot].requests += s.requests;
          globalStats[bot].misses += s.deadlineMisses + s.busySkips + s.invalidPlans;
        }
      }

      if (job.mode === '2v2') {
        const s0 = slotOf(r, 0),
          s1 = slotOf(r, 1),
          s2 = slotOf(r, 2),
          s3 = slotOf(r, 3);
        const k0 = (r.kills[s0] ?? 0) + (r.kills[s1] ?? 0);
        const k1 = (r.kills[s2] ?? 0) + (r.kills[s3] ?? 0);
        const d0 = (r.deaths?.[s0] ?? 0) + (r.deaths?.[s1] ?? 0);
        const d1 = (r.deaths?.[s2] ?? 0) + (r.deaths?.[s3] ?? 0);
        const sv0 = r.survivals?.[s0] ?? 0;
        const sv1 = r.survivals?.[s2] ?? 0;
        const p0 = k0 * POINTS.kill + sv0 * POINTS.survive;
        const p1 = k1 * POINTS.kill + sv1 * POINTS.survive;

        const grp = twoGroups.get(job.groupKey) ?? {
          team0: `${LABELS[job.bots[0]]} + ${LABELS[job.bots[1]]}`,
          team1: `${LABELS[job.bots[2]]} + ${LABELS[job.bots[3]]}`,
          rounds: 0,
          pts0: 0,
          pts1: 0,
          wins0: 0,
          wins1: 0,
          ties: 0,
          kills0: 0,
          kills1: 0,
          list0: [],
          list1: [],
        };
        grp.rounds++;
        grp.pts0 += p0;
        grp.pts1 += p1;
        grp.kills0 += k0;
        grp.kills1 += k1;
        grp.list0.push(p0);
        grp.list1.push(p1);
        if (sv0 > sv1) grp.wins0++;
        else if (sv1 > sv0) grp.wins1++;
        else grp.ties++;
        twoGroups.set(job.groupKey, grp);

        for (const [indices, k, d, sv, p] of [
          [[0, 1] as const, k0, d0, sv0, p0] as const,
          [[2, 3] as const, k1, d1, sv1, p1] as const,
        ]) {
          for (const idx of indices) {
            const bot = job.bots[idx];
            const slot = slotOf(r, idx);
            twoIndiv[bot].kills += r.kills[slot] ?? 0;
            twoIndiv[bot].deaths += r.deaths?.[slot] ?? 0;
            const bk = twoBuckets[bot];
            bk.rounds++;
            bk.pointsList.push(p);
            bk.kills += k;
            bk.deaths += d;
            bk.survivals += sv;
            const st = stats[slot];
            if (st) {
              bk.requests += st.requests;
              bk.misses += st.deadlineMisses + st.busySkips + st.invalidPlans;
            }
          }
        }
      } else if (job.mode === '1v3') {
        const solo = job.bots[0];
        const sSolo = slotOf(r, 0);
        const kSolo = r.kills[sSolo] ?? 0;
        const dSolo = r.deaths?.[sSolo] ?? 0;
        const svSolo = r.survivals?.[sSolo] ?? 0;
        const pSolo = kSolo * POINTS.kill + svSolo * POINTS.survive;
        const sb = soloBuckets[solo];
        sb.rounds++;
        sb.pointsList.push(pSolo);
        sb.kills += kSolo;
        sb.deaths += dSolo;
        sb.survivals += svSolo;
        const stSolo = stats[sSolo];
        if (stSolo) {
          sb.requests += stSolo.requests;
          sb.misses += stSolo.deadlineMisses + stSolo.busySkips + stSolo.invalidPlans;
        }

        // Also record trio team points
        const trioSlots = [1, 2, 3].map((i) => slotOf(r, i));
        const kTrio = trioSlots.reduce((sum, s) => sum + (r.kills[s] ?? 0), 0);
        const dTrio = trioSlots.reduce((sum, s) => sum + (r.deaths?.[s] ?? 0), 0);
        const svTrio = r.survivals?.[trioSlots[0]] ?? 0;
        const pTrio = kTrio * POINTS.kill + svTrio * POINTS.survive;
        for (const i of [1, 2, 3]) {
          const b = job.bots[i];
          const slot = slotOf(r, i);
          const tb = trioDefBuckets[b];
          tb.rounds++;
          tb.pointsList.push(pTrio);
          tb.kills += kTrio;
          tb.deaths += dTrio;
          tb.survivals += svTrio;
          const st = stats[slot];
          if (st) {
            tb.requests += st.requests;
            tb.misses += st.deadlineMisses + st.busySkips + st.invalidPlans;
          }
        }
      } else if (job.mode === 'ffa3') {
        const omit = BOTS.find((b) => !job.bots.includes(b))!;
        const tbl = ffa3Tables.get(job.groupKey) ?? {
          omit,
          bots: [...job.bots],
          rounds: 0,
          pts: Object.fromEntries(job.bots.map((b) => [b, 0])),
          kills: Object.fromEntries(job.bots.map((b) => [b, 0])),
          surv: Object.fromEntries(job.bots.map((b) => [b, 0])),
        };
        tbl.rounds++;
        for (let i = 0; i < job.bots.length; i++) {
          const bot = job.bots[i];
          const slot = slotOf(r, i);
          const k = r.kills[slot] ?? 0;
          const d = r.deaths?.[slot] ?? 0;
          const sv = r.survivals?.[slot] ?? 0;
          const p = k * POINTS.kill + sv * POINTS.survive;
          tbl.pts[bot] += p;
          tbl.kills[bot] += k;
          tbl.surv[bot] += sv;
          const fb = ffa3Buckets[bot];
          fb.rounds++;
          fb.pointsList.push(p);
          fb.kills += k;
          fb.deaths += d;
          fb.survivals += sv;
          const st = stats[slot];
          if (st) {
            fb.requests += st.requests;
            fb.misses += st.deadlineMisses + st.busySkips + st.invalidPlans;
          }
        }
        ffa3Tables.set(job.groupKey, tbl);
      }
    }
  }

  const twoRows = summarize(twoBuckets);
  const soloRows = summarize(soloBuckets);
  const ffa3Rows = summarize(ffa3Buckets);

  const ratingOf = (rows: ReturnType<typeof summarize>, bot: BotId) =>
    rows.find((r) => r.bot === bot)?.rating ?? 0;
  const meanOf = (rows: ReturnType<typeof summarize>, bot: BotId) =>
    rows.find((r) => r.bot === bot)?.mean ?? 0;

  const overall = BOTS.map((bot) => {
    const rTwo = ratingOf(twoRows, bot);
    const rSolo = ratingOf(soloRows, bot);
    const rFfa = ratingOf(ffa3Rows, bot);
    const g = globalStats[bot];
    return {
      bot,
      label: LABELS[bot],
      avgRating: (rTwo + rSolo + rFfa) / 3,
      two: { mean: meanOf(twoRows, bot), rating: rTwo },
      solo: { mean: meanOf(soloRows, bot), rating: rSolo },
      ffa3: { mean: meanOf(ffa3Rows, bot), rating: rFfa },
      requests: g.requests,
      misses: g.misses,
      missPct: g.requests > 0 ? (100 * g.misses) / g.requests : 0,
    };
  }).sort((a, b) => b.avgRating - a.avgRating);

  const md: string[] = [];
  md.push('# P 核独占四强专项对决报告：Agent1 & Agent2 vs Claude Opus 5.6 & Fable 5.2（520 局）');
  md.push('');
  md.push(`- **总对局数**：**${totalRounds} 局**（2v2 204 局 + 1v3 208 局 + 四选三混战 108 局；全部 \`--contest --size wide\`，完整轮换初始位置）`);
  md.push('- **硬件隔离**：仅 2 并发，分别绑定到 5.4GHz Lion Cove P 核 `CPU 0-3` 和 `CPU 4-7`，彻底避开 E 核调度抖动。');
  md.push('');
  md.push('## 总榜（三项百分制均分，每项按第一名归一化为 100）');
  md.push('');
  md.push('| 总排名 | 选手 | 综合百分制 | 2v2(204局/家) | 1v3独狼(52局/家) | 三车混战(81局/家) | 全程超时 / 总请求 (率) |');
  md.push('|---:|---|---:|---:|---:|---:|---:|');
  overall.forEach((o, i) => {
    md.push(
      `| ${i + 1} | ${o.label} | **${o.avgRating.toFixed(1)}** | ${o.two.mean.toFixed(2)} (${o.two.rating.toFixed(1)}) | ${o.solo.mean.toFixed(2)} (${o.solo.rating.toFixed(1)}) | ${o.ffa3.mean.toFixed(2)} (${o.ffa3.rating.toFixed(1)}) | ${o.misses} / ${o.requests} (${o.missPct.toFixed(3)}%) |`,
    );
  });

  md.push('');
  md.push('## 一、轮流组队二打二（2v2，3 种配对 × 68 局 = 204 局）');
  md.push('');
  md.push('### 1.1 三种组队直接比分（各 68 局）');
  md.push('');
  md.push('| 对阵（红队 vs 蓝队） | 总分 | 场均(红 / 蓝) | 独活(红 - 平 - 蓝) | 击杀(红 : 蓝) |');
  md.push('|---|---:|---:|---:|---:|');
  for (const g of twoGroups.values()) {
    md.push(
      `| ${g.team0} **vs** ${g.team1} | **${g.pts0} : ${g.pts1}** | ${(g.pts0 / g.rounds).toFixed(2)} / ${(g.pts1 / g.rounds).toFixed(2)} | ${g.wins0} - ${g.ties} - ${g.wins1} | ${g.kills0} : ${g.kills1} |`,
    );
  }
  md.push('');
  md.push('### 1.2 2v2 综合排名（每家 204 局所在队伍总分）');
  md.push('');
  md.push(renderTable(twoRows));
  md.push('');
  md.push('### 1.3 2v2 个人单兵战绩（204 局个人击杀与死亡）');
  md.push('');
  md.push('| 选手 | 个人击杀 | 个人死亡 | 个人 K/D |');
  md.push('|---|---:|---:|---:|');
  for (const r of twoRows) {
    const ind = twoIndiv[r.bot];
    md.push(`| ${r.label} | ${ind.kills} | ${ind.deaths} | ${(ind.kills / Math.max(1, ind.deaths)).toFixed(2)} |`);
  }

  md.push('');
  md.push('## 二、轮流一打三独狼赛（1v3，4 家轮流独狼 × 52 局 = 208 局）');
  md.push('');
  md.push(renderTable(soloRows));

  md.push('');
  md.push('## 三、四选三家混战（3-Way FFA，4 桌 × 27 局 = 108 局，每家 81 局）');
  md.push('');
  md.push(renderTable(ffa3Rows));
  md.push('');
  md.push('### 3.1 四桌三车混战明细（每桌 27 局）');
  md.push('');
  md.push('| 休战方 | 参赛三家得分（场均 / 击杀 / 独活） |');
  md.push('|---|---|');
  for (const tbl of ffa3Tables.values()) {
    const detail = [...tbl.bots]
      .sort((a, b) => tbl.pts[b] - tbl.pts[a])
      .map(
        (b) =>
          `${LABELS[b]}: **${tbl.pts[b]}分** (${(tbl.pts[b] / tbl.rounds).toFixed(2)}/局, ${tbl.kills[b]}杀, ${tbl.surv[b]}独活)`,
      )
      .join(' ｜ ');
    md.push(`| 休 ${LABELS[tbl.omit]} | ${detail} |`);
  }

  const text = md.join('\n') + '\n';
  writeFileSync(path.join(OUT_DIR, 'report.md'), text, 'utf8');
  writeFileSync(
    path.join(OUT_DIR, 'summary.json'),
    JSON.stringify({ totalRounds, overall, twoRows, soloRows, ffa3Rows }, null, 2) + '\n',
    'utf8',
  );
  console.log('\n' + text);
}

async function main(): Promise<void> {
  mkdirSync(CHUNK_DIR, { recursive: true });
  const jobs = buildJobs();
  const totalRounds = jobs.reduce((s, j) => s + j.rounds, 0);
  console.log(`准备运行 P 核独占四强专项赛：共 ${jobs.length} 块、${totalRounds} 局。`);
  const started = performance.now();

  await runWave(jobs.filter((j) => j.mode === '2v2'), '2v2 轮流组队 204局');
  await runWave(jobs.filter((j) => j.mode === '1v3'), '1v3 轮流独狼 208局');
  await runWave(jobs.filter((j) => j.mode === 'ffa3'), '四选三混战 108局');

  console.log(`\n全部 ${totalRounds} 局跑完，总耗时 ${((performance.now() - started) / 1000).toFixed(1)}s！`);
  analyze(jobs);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.stack ?? e.message : String(e));
  process.exitCode = 1;
});
