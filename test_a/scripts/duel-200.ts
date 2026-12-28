import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { POINTS } from '../src/scoring.ts';
import type { SimulationReport } from '../src/simulation.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'duel-a2-vs-opus56-200');
const CHUNK_DIR = path.join(OUT_DIR, 'chunks');
const TSX_BIN = path.join(ROOT, 'node_modules/.bin/tsx');
const SIM_SCRIPT = path.join(ROOT, 'scripts/simulate.ts');

const BOT_A = 'contestant2';
const BOT_B = 'rw-opus56';
const LABEL_A = 'Agent2 (test_a2 / GPT-6.3 Astra 2h01m)';
const LABEL_B = 'Claude Opus 5.6 (重写)';

const CHUNKS = 10;
const ROUNDS_PER_CHUNK = 20;
const CONCURRENCY = 2; // 2 processes x 3 threads = 6 threads pinned to 8 P-cores (CPU 0-7)

interface ChunkJob {
  index: number;
  seed: string;
  outFile: string;
  cpuList: string;
}

function isDone(job: ChunkJob): boolean {
  if (!existsSync(job.outFile)) return false;
  try {
    const d = JSON.parse(readFileSync(job.outFile, 'utf8')) as SimulationReport;
    return d.format === 'tank-trouble-simulation' && d.results.length === ROUNDS_PER_CHUNK;
  } catch {
    return false;
  }
}

function runChunk(job: ChunkJob): Promise<{
  elapsedSec: number;
  ptsA: number;
  ptsB: number;
  winsA: number;
  winsB: number;
  ties: number;
  missA: number;
  missB: number;
}> {
  return new Promise((resolve, reject) => {
    const args = [
      '-c',
      job.cpuList,
      TSX_BIN,
      SIM_SCRIPT,
      BOT_A,
      BOT_B,
      '--rounds',
      String(ROUNDS_PER_CHUNK),
      '--contest',
      '--size',
      'wide',
      '--seed',
      job.seed,
      '--out',
      job.outFile,
    ];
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
        reject(new Error(`Chunk ${job.index} failed (${code}):\n${stderr}\n${stdout}`));
        return;
      }
      const rep = JSON.parse(readFileSync(job.outFile, 'utf8')) as SimulationReport;
      let ptsA = 0,
        ptsB = 0,
        winsA = 0,
        winsB = 0,
        ties = 0,
        missA = 0,
        missB = 0;
      for (const r of rep.results) {
        const sA = r.slotOrder!.indexOf(0);
        const sB = r.slotOrder!.indexOf(1);
        const svA = r.survivals?.[sA] ?? 0;
        const svB = r.survivals?.[sB] ?? 0;
        ptsA += (r.kills[sA] ?? 0) * POINTS.kill + svA * POINTS.survive;
        ptsB += (r.kills[sB] ?? 0) * POINTS.kill + svB * POINTS.survive;
        if (svA > svB) winsA++;
        else if (svB > svA) winsB++;
        else ties++;
        const stA = r.decisionStatistics?.[sA];
        const stB = r.decisionStatistics?.[sB];
        if (stA) missA += stA.deadlineMisses + stA.busySkips + stA.invalidPlans;
        if (stB) missB += stB.deadlineMisses + stB.busySkips + stB.invalidPlans;
      }
      resolve({
        elapsedSec: (performance.now() - started) / 1000,
        ptsA,
        ptsB,
        winsA,
        winsB,
        ties,
        missA,
        missB,
      });
    });
  });
}

function ci95(values: number[]): { mean: number; low: number; high: number } {
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / Math.max(1, n);
  if (n <= 1) return { mean, low: mean, high: mean };
  const v = values.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1);
  const half = 1.96 * Math.sqrt(v / n);
  return { mean, low: Math.max(0, mean - half), high: mean + half };
}

function diffCi95(diffs: number[]): { mean: number; low: number; high: number; z: number } {
  const n = diffs.length;
  const mean = diffs.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const v = diffs.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, n - 1);
  const se = Math.sqrt(v / Math.max(1, n));
  return { mean, low: mean - 1.96 * se, high: mean + 1.96 * se, z: se > 0 ? mean / se : 0 };
}

async function main(): Promise<void> {
  mkdirSync(CHUNK_DIR, { recursive: true });
  const cpuBuckets = ['0-3', '4-7'];
  const jobs: ChunkJob[] = Array.from({ length: CHUNKS }, (_, i) => ({
    index: i,
    seed: `duel200-a2-opus56-c${i}`,
    outFile: path.join(CHUNK_DIR, `chunk-${String(i).padStart(2, '0')}.json`),
    cpuList: cpuBuckets[i % CONCURRENCY],
  }));

  const pending = jobs.filter((j) => !isDone(j));
  console.log(
    `开始 200 局高精度 1v1（绑定 P 核 0-3 / 4-7，并发 ${CONCURRENCY}）：${LABEL_A} vs ${LABEL_B}`,
  );
  console.log(`分块：${CHUNKS} × ${ROUNDS_PER_CHUNK} 局（跳过已完成 ${jobs.length - pending.length}，待跑 ${pending.length}）`);

  const totalStarted = performance.now();
  let next = 0;
  let done = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, pending.length) }, async (_, w) => {
    while (next < pending.length) {
      const job = pending[next++];
      job.cpuList = cpuBuckets[w % cpuBuckets.length];
      const res = await runChunk(job);
      done++;
      const totalSec = ((performance.now() - totalStarted) / 1000).toFixed(1);
      console.log(
        `  [chunk ${job.index + 1}/${CHUNKS}] (${done}/${pending.length}, CPU ${job.cpuList}) 比分 ${res.ptsA}:${res.ptsB} (胜平负 ${res.winsA}-${res.ties}-${res.winsB}) | 超时 A=${res.missA} B=${res.missB} | ${res.elapsedSec.toFixed(1)}s (累计 ${totalSec}s)`,
      );
    }
  });
  await Promise.all(workers);

  // Aggregate all 200 rounds
  const ptsAList: number[] = [];
  const ptsBList: number[] = [];
  const diffs: number[] = [];
  let killsA = 0,
    killsB = 0,
    deathsA = 0,
    deathsB = 0,
    survA = 0,
    survB = 0,
    winsA = 0,
    winsB = 0,
    ties = 0,
    reqA = 0,
    reqB = 0,
    dmA = 0,
    dmB = 0,
    bsA = 0,
    bsB = 0,
    ivA = 0,
    ivB = 0;
  let slot0WinsA = 0,
    slot0WinsB = 0,
    slot1WinsA = 0,
    slot1WinsB = 0;

  for (const job of jobs) {
    const rep = JSON.parse(readFileSync(job.outFile, 'utf8')) as SimulationReport;
    for (const r of rep.results) {
      const sA = r.slotOrder!.indexOf(0);
      const sB = r.slotOrder!.indexOf(1);
      const kA = r.kills[sA] ?? 0;
      const kB = r.kills[sB] ?? 0;
      const dA = r.deaths?.[sA] ?? 0;
      const dB = r.deaths?.[sB] ?? 0;
      const svA = r.survivals?.[sA] ?? 0;
      const svB = r.survivals?.[sB] ?? 0;
      const pA = kA * POINTS.kill + svA * POINTS.survive;
      const pB = kB * POINTS.kill + svB * POINTS.survive;
      ptsAList.push(pA);
      ptsBList.push(pB);
      diffs.push(pA - pB);
      killsA += kA;
      killsB += kB;
      deathsA += dA;
      deathsB += dB;
      survA += svA;
      survB += svB;
      if (svA > svB) {
        winsA++;
        if (sA === 0) slot0WinsA++;
        else slot1WinsA++;
      } else if (svB > svA) {
        winsB++;
        if (sA === 0) slot0WinsB++;
        else slot1WinsB++;
      } else {
        ties++;
      }
      const stA = r.decisionStatistics?.[sA];
      const stB = r.decisionStatistics?.[sB];
      if (stA) {
        reqA += stA.requests;
        dmA += stA.deadlineMisses;
        bsA += stA.busySkips;
        ivA += stA.invalidPlans;
      }
      if (stB) {
        reqB += stB.requests;
        dmB += stB.deadlineMisses;
        bsB += stB.busySkips;
        ivB += stB.invalidPlans;
      }
    }
  }

  const totalA = ptsAList.reduce((a, b) => a + b, 0);
  const totalB = ptsBList.reduce((a, b) => a + b, 0);
  const ciA = ci95(ptsAList);
  const ciB = ci95(ptsBList);
  const diff = diffCi95(diffs);
  const missA = dmA + bsA + ivA;
  const missB = dmB + bsB + ivB;
  const n = ptsAList.length;

  const md = [
    `# 200 局 P 核独占单挑报告：${LABEL_A} vs ${LABEL_B}`,
    '',
    `- **对局配置**：${n} 局（10 块 × 20 局，完整 100/100 座位轮换，` + '`--contest --size wide`' + `，各进程独占 4 个 5.4GHz Lion Cove P 核）`,
    `- **总比分**：**${totalA} : ${totalB}**（分差 ${totalA - totalB >= 0 ? '+' : ''}${totalA - totalB}）`,
    `- **独活胜平负**：**${winsA} 胜 - ${ties} 平 - ${winsB} 负**（Agent2 胜率 ${((100 * winsA) / n).toFixed(1)}%，Opus 5.6 胜率 ${((100 * winsB) / n).toFixed(1)}%）`,
    `- **配对每局分差（Agent2 - Opus 5.6）**：**${diff.mean >= 0 ? '+' : ''}${diff.mean.toFixed(3)} 分/局**（95% 置信区间 ${diff.low.toFixed(3)} ~ ${diff.high.toFixed(3)}，z = ${diff.z.toFixed(2)}）`,
    '',
    '| 选手 | 局数 | 总分 | 场均分 | 95% 范围 | 击杀 | 死亡 | K/D | 独活(率) | 决策超时/总请求 (率) |',
    '|---|---:|---:|---:|---|---:|---:|---:|---:|---:|',
    `| ${LABEL_A} | ${n} | **${totalA}** | **${ciA.mean.toFixed(2)}** | ${ciA.low.toFixed(2)} ~ ${ciA.high.toFixed(2)} | ${killsA} | ${deathsA} | ${(killsA / Math.max(1, deathsA)).toFixed(2)} | ${survA} (${((100 * survA) / n).toFixed(1)}%) | ${missA} / ${reqA} (${((100 * missA) / Math.max(1, reqA)).toFixed(4)}%) |`,
    `| ${LABEL_B} | ${n} | **${totalB}** | **${ciB.mean.toFixed(2)}** | ${ciB.low.toFixed(2)} ~ ${ciB.high.toFixed(2)} | ${killsB} | ${deathsB} | ${(killsB / Math.max(1, deathsB)).toFixed(2)} | ${survB} (${((100 * survB) / n).toFixed(1)}%) | ${missB} / ${reqB} (${((100 * missB) / Math.max(1, reqB)).toFixed(4)}%) |`,
    '',
    `- **分座位核对**：Agent2 坐 1 号位时 ${slot0WinsA} 胜 ${slot0WinsB} 负；坐 2 号位时 ${slot1WinsA} 胜 ${slot1WinsB} 负。`,
    `- **超时细分**：Agent2（超时 ${dmA} / 忙碌 ${bsA} / 无效 ${ivA}）；Opus 5.6（超时 ${dmB} / 忙碌 ${bsB} / 无效 ${ivB}）。`,
    '',
  ].join('\n');

  writeFileSync(path.join(OUT_DIR, 'report.md'), md, 'utf8');
  writeFileSync(
    path.join(OUT_DIR, 'summary.json'),
    JSON.stringify(
      {
        rounds: n,
        totalA,
        totalB,
        winsA,
        winsB,
        ties,
        killsA,
        killsB,
        deathsA,
        deathsB,
        ciA,
        ciB,
        diff,
        decisionsA: { reqA, dmA, bsA, ivA },
        decisionsB: { reqB, dmB, bsB, ivB },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
  console.log('\n' + md);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.stack ?? e.message : String(e));
  process.exitCode = 1;
});
