import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { getBotType } from '../src/bots/index.ts';
import { parseReplay, serializeReplay } from '../src/replay.ts';
import type { ReplayFrame, RoundReplay } from '../src/replay.ts';
import { POINTS, soleSurvivor } from '../src/scoring.ts';
import { runSimulation } from '../src/simulation.ts';
import type { SimulationPlan, SimulationResult } from '../src/simulation.ts';
import { standings, summarizeResults } from '../src/simulation-statistics.ts';
import type { DecisionRecord } from '../src/players/runtime.ts';
import type { Bullet, Point } from '../src/types.ts';
import { nodeBotConnection } from './node-bot-connection.ts';
import { noteMisses, slowClock, slowSummary } from './slow-node.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const CONTESTANT_ID = 'contestant';
const CONTESTANT_FILE = path.join(ROOT, 'src/bots/contestant.ts');
const SUBMISSION_DIR = path.join(ROOT, 'submission');
const CLOCK_FILE = path.join(SUBMISSION_DIR, 'clock.json');
const LAST_CHECK_FILE = path.join(SUBMISSION_DIR, '.last-check.json');
const REPORT_FILE = path.join(SUBMISSION_DIR, 'report.md');
const RESULT_FILE = path.join(SUBMISSION_DIR, 'result.json');
const REPLAY_ROOT = path.join(ROOT, '练习录像');

const OPPONENT_ORDER = [
  'sonnet56',
  'opus56',
  'astra63',
  'deepseek1214',
  'opus',
  'fable52',
  'neon',
  'argon',
  'sol62',
  'astra',
  'astra62',
  'hydrogen',
  'sol',
  'carbon',
  'deepseek',
  'glm',
  'qwen',
  'kimi',
  'doubao',
] as const;

const EXTRA_OPPONENTS = ['easy', 'medium', 'hard'] as const;
const VALID_OPPONENTS = new Set<string>([...OPPONENT_ORDER, ...EXTRA_OPPONENTS]);

const ALLOWED_EXACT_IMPORTS = new Set<string>([
  '../rules.ts',
  '../geometry.ts',
  '../queries.ts',
  '../math.ts',
  '../random.ts',
  '../types.ts',
  '../magnet.ts',
  './types.ts',
]);

interface ClockState {
  startedAt: string;
  startedMs: number;
  minMinutes: number;
  maxMinutes: number;
  submissions: number;
}

interface ModeCheckSummary {
  mode: string;
  rounds: number;
  mean: number;
  ciLow: number;
  ciHigh: number;
  kills: number;
  deaths: number;
  survivals: number;
  contestantMisses: number;
  opponentMisses: number;
  lineups: {
    label: string;
    rounds: number;
    mean: number;
    points: number;
    kills: number;
    deaths: number;
    survivals: number;
  }[];
}

interface LastCheckRecord {
  sha256: string;
  checkedAt: string;
  counts: { ffa: number; twoVtwo: number; oneVthree: number };
  totalContestantMisses: number;
  totalOpponentMisses: number;
  modes: ModeCheckSummary[];
}

interface DecisionLogFile {
  decisions: DecisionRecord[];
}

const HELP = `AI 坦克大乱斗 比赛工具

用法：
  ./contest start                                  开始计时
  ./contest clock                                  查看已用时间和剩余时间
  ./contest test ffa [对手...] [局数] [种子] [--save]
  ./contest test 2v2 [队友 对手 对手] [局数] [种子] [--save]
  ./contest test 1v3 [对手 对手 对手] [局数] [种子] [--save]
  ./contest test 3v1 [队友 队友 对手] [局数] [种子] [--save]
  ./contest test vs [对手] [局数] [种子] [--save]
  ./contest test hard [局数] [种子] [--save]
  ./contest review <录像文件或文件夹> [--me 登记名]  录像文字复盘与死前回放
  ./contest habits <录像文件夹>                     统计各家打法习惯
  ./contest check [混战局数 二打二局数 一打三局数]    体检（默认 10 10 10）
  ./contest submit [--tokens 数字]                  交卷（需先体检并写好 submission/report.md）

可用对手名：
  ${OPPONENT_ORDER.join(' ')}
`;

// Two-sided 95% Student-t critical values by degrees of freedom (df = 1..30).
const T_CRIT_95 = [
  0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16,
  2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052,
  2.048, 2.045, 2.042,
];

function meanAndCi95(values: number[]): { mean: number; low: number; high: number } {
  const n = values.length;
  if (n === 0) return { mean: 0, low: 0, high: 0 };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (n === 1) return { mean, low: mean, high: mean };
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1);
  const se = Math.sqrt(variance / n);
  const df = n - 1;
  const t = df < T_CRIT_95.length ? T_CRIT_95[df] : 1.96;
  return { mean, low: Math.max(0, mean - t * se), high: mean + t * se };
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours} 小时 ${minutes} 分 ${seconds} 秒`;
  if (minutes > 0) return `${minutes} 分 ${seconds} 秒`;
  return `${seconds} 秒`;
}

function botDisplay(id: string): string {
  if (id === CONTESTANT_ID) return '你的程序(contestant)';
  const meta = getBotType(id);
  return meta ? `${id}(${meta.label})` : id;
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function readClock(): ClockState | null {
  if (!existsSync(CLOCK_FILE)) return null;
  return JSON.parse(readFileSync(CLOCK_FILE, 'utf8')) as ClockState;
}

function parseMinutesEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function cmdStart(): void {
  const existing = readClock();
  if (existing) {
    console.log('计时已经开始过了，不会重新计时。');
    cmdClock();
    return;
  }
  mkdirSync(SUBMISSION_DIR, { recursive: true });
  const now = Date.now();
  const state: ClockState = {
    startedAt: new Date(now).toISOString(),
    startedMs: now,
    minMinutes: parseMinutesEnv('CONTEST_MIN_MINUTES', 120),
    maxMinutes: parseMinutesEnv('CONTEST_MAX_MINUTES', 270),
    submissions: 0,
  };
  writeFileSync(CLOCK_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
  console.log(`计时开始：${state.startedAt}`);
  console.log(
    `最少用时：${formatDuration(state.minMinutes * 60_000)}；最长限时：${formatDuration(state.maxMinutes * 60_000)}。`,
  );
  console.log('请勿修改 submission/clock.json。随时可运行 ./contest clock 查看时间。');
}

function cmdClock(): void {
  const clock = readClock();
  if (!clock) {
    console.error('尚未开始计时。请先运行：./contest start');
    process.exitCode = 1;
    return;
  }
  const elapsedMs = Math.max(0, Date.now() - clock.startedMs);
  const minMs = clock.minMinutes * 60_000;
  const maxMs = clock.maxMinutes * 60_000;
  console.log(`开始时间：${clock.startedAt}`);
  console.log(`已用时间：${formatDuration(elapsedMs)}`);
  if (elapsedMs < minMs) {
    console.log(`距离最少用时（${clock.minMinutes} 分钟）还差：${formatDuration(minMs - elapsedMs)}`);
  } else {
    console.log(`已满最少用时（${clock.minMinutes} 分钟）。`);
  }
  if (elapsedMs <= maxMs) {
    console.log(`距离截止（${clock.maxMinutes} 分钟）还剩：${formatDuration(maxMs - elapsedMs)}`);
  } else {
    console.log(`已超过截止时间 ${formatDuration(elapsedMs - maxMs)}，不再收卷。`);
  }
  console.log(`已交卷次数：${clock.submissions}`);
}

function isAllowedImport(specifier: string): boolean {
  if (ALLOWED_EXACT_IMPORTS.has(specifier)) return true;
  if (specifier.startsWith('../players/') && specifier.endsWith('.ts')) {
    const normalized = path.posix.normalize(specifier);
    return normalized.startsWith('../players/') && !normalized.includes('..', 3);
  }
  return false;
}

function validateContestantStatic(runTsc: boolean): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!existsSync(CONTESTANT_FILE)) {
    return { ok: false, errors: ['缺少 src/bots/contestant.ts'] };
  }
  const source = readFileSync(CONTESTANT_FILE, 'utf8');
  const sf = ts.createSourceFile(CONTESTANT_FILE, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);

  let hasExportedClass = false;
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      if (!isAllowedImport(spec)) {
        errors.push(`禁止导入 "${spec}"（只允许 ../players/*.ts 及规则文档列出的引擎文件）`);
      }
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const spec = node.moduleSpecifier.text;
      if (!isAllowedImport(spec)) {
        errors.push(`禁止重新导出 "${spec}"`);
      }
    } else if (ts.isImportEqualsDeclaration(node)) {
      errors.push('禁止使用 import = require(...) 语法');
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        errors.push('禁止使用动态 import(...)');
      } else if (ts.isIdentifier(node.expression)) {
        if (node.expression.text === 'require') errors.push('禁止调用 require(...)');
        if (node.expression.text === 'fetch') errors.push('禁止调用 fetch(...) 联网');
      }
    } else if (ts.isClassDeclaration(node) && node.name?.text === 'ContestantBot') {
      const exported = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (exported) hasExportedClass = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  if (!hasExportedClass) {
    errors.push('src/bots/contestant.ts 必须导出名为 ContestantBot 的类（export class ContestantBot）');
  }

  if (runTsc && errors.length === 0) {
    try {
      const tscBin = path.join(ROOT, 'node_modules/.bin/tsc');
      execFileSync(tscBin, ['--project', path.join(ROOT, 'tsconfig.json')], {
        cwd: ROOT,
        stdio: 'pipe',
        encoding: 'utf8',
      });
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      const output = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim();
      errors.push(`TypeScript 类型检查未通过：\n${output || e.message || String(err)}`);
    }
  }

  return { ok: errors.length === 0, errors };
}

function fillOpponents(given: string[], needed: number): string[] {
  const result = [...given];
  const used = new Set<string>(result);
  for (const candidate of OPPONENT_ORDER) {
    if (result.length >= needed) break;
    if (!used.has(candidate)) {
      result.push(candidate);
      used.add(candidate);
    }
  }
  let idx = 0;
  while (result.length < needed) {
    result.push(OPPONENT_ORDER[idx % OPPONENT_ORDER.length]);
    idx++;
  }
  return result.slice(0, needed);
}

function sideRoundPoints(result: SimulationResult, plan: SimulationPlan, sideBotIndices: number[]): {
  points: number;
  kills: number;
  deaths: number;
  survivals: number;
} {
  const order = result.slotOrder!;
  let kills = 0;
  let deaths = 0;
  for (const botIdx of sideBotIndices) {
    const slot = order.indexOf(botIdx);
    kills += result.kills[slot] ?? 0;
    deaths += result.deaths?.[slot] ?? 0;
  }
  const firstSlot = order.indexOf(sideBotIndices[0]);
  const survivals = result.survivals?.[firstSlot] ?? 0;
  return {
    points: kills * POINTS.kill + survivals * POINTS.survive,
    kills,
    deaths,
    survivals,
  };
}

async function runPlan(
  plan: SimulationPlan,
  replayDir?: string,
  replayPrefix = 'sample',
): Promise<{
  results: SimulationResult[];
  wallMs: number;
  contestantMisses: number;
  opponentMisses: number;
}> {
  if (replayDir) mkdirSync(replayDir, { recursive: true });
  const results: SimulationResult[] = [];
  const started = performance.now();
  for (let index = 0; index < plan.count; index++) {
    const result = await runSimulation(
      plan,
      index,
      replayDir
        ? (replay, decisions) => {
            const stem = `${replayPrefix}-${String(index + 1).padStart(4, '0')}-round-${replay.round}`;
            writeFileSync(path.join(replayDir, `${stem}.ttr.json`), serializeReplay(replay), {
              flag: 'w',
            });
            writeFileSync(
              path.join(replayDir, `${stem}.decisions.json`),
              JSON.stringify({
                format: 'tank-trouble-decisions',
                version: 1,
                round: replay.round,
                decisions,
              }),
              { flag: 'w' },
            );
          }
        : undefined,
      nodeBotConnection,
      slowClock,
    );
    results.push(result);
    noteMisses(result.decisionStatistics);
  }
  const wallMs = performance.now() - started;

  let contestantMisses = 0;
  let opponentMisses = 0;
  for (const result of results) {
    const order = result.slotOrder!;
    const stats = result.decisionStatistics ?? [];
    for (let slot = 0; slot < order.length; slot++) {
      const botId = plan.bots[order[slot]];
      const s = stats[slot];
      if (!s) continue;
      const misses = s.deadlineMisses + s.busySkips + s.invalidPlans;
      if (botId === CONTESTANT_ID) contestantMisses += misses;
      else opponentMisses += misses;
    }
  }
  return { results, wallMs, contestantMisses, opponentMisses };
}

async function cmdTest(args: string[]): Promise<void> {
  let save = false;
  const positional: string[] = [];
  for (const arg of args) {
    if (arg === '--save') save = true;
    else if (arg.startsWith('--')) throw new Error(`未知参数：${arg}`);
    else positional.push(arg);
  }
  const mode = positional[0];
  if (!mode || !['ffa', '2v2', '1v3', '3v1', 'vs', 'hard'].includes(mode)) {
    throw new Error('用法：./contest test <ffa|2v2|1v3|3v1|vs|hard> [对手...] [局数] [种子] [--save]');
  }

  const maxNames =
    mode === 'ffa' ? 5 : mode === '2v2' || mode === '1v3' || mode === '3v1' ? 3 : mode === 'vs' ? 1 : 0;
  const rest = positional.slice(1);
  const names: string[] = [];
  let cursor = 0;
  while (cursor < rest.length && names.length < maxNames && VALID_OPPONENTS.has(rest[cursor])) {
    names.push(rest[cursor]);
    cursor++;
  }
  let rounds = 10;
  if (cursor < rest.length && /^\d+$/.test(rest[cursor])) {
    rounds = Number(rest[cursor]);
    if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error('局数必须是正整数。');
    cursor++;
  }
  const seed = cursor < rest.length ? rest[cursor++] : `r${randomBytes(3).toString('hex')}`;
  if (cursor < rest.length) {
    throw new Error(`无法识别的参数 "${rest[cursor]}"（对手名请从参赛名单中选择）`);
  }

  let bots: string[];
  let teams: number[] | undefined;
  let contestantSideIndices: number[];
  if (mode === 'ffa') {
    const opps = names.length > 0 ? names : fillOpponents([], 5);
    bots = [CONTESTANT_ID, ...opps];
    contestantSideIndices = [0];
  } else if (mode === '2v2') {
    const filled = fillOpponents(names, 3);
    bots = [CONTESTANT_ID, filled[0], filled[1], filled[2]];
    teams = [0, 0, 1, 1];
    contestantSideIndices = [0, 1];
  } else if (mode === '1v3') {
    const filled = fillOpponents(names, 3);
    bots = [CONTESTANT_ID, filled[0], filled[1], filled[2]];
    teams = [0, 1, 1, 1];
    contestantSideIndices = [0];
  } else if (mode === '3v1') {
    const filled = fillOpponents(names, 3);
    bots = [CONTESTANT_ID, filled[0], filled[1], filled[2]];
    teams = [0, 0, 0, 1];
    contestantSideIndices = [0, 1, 2];
  } else if (mode === 'vs') {
    const opp = names[0] ?? OPPONENT_ORDER[0];
    bots = [CONTESTANT_ID, opp];
    contestantSideIndices = [0];
  } else {
    bots = [CONTESTANT_ID, 'hard'];
    contestantSideIndices = [0];
  }

  const plan: SimulationPlan = {
    bots,
    mode: 'rounds',
    count: rounds,
    seed,
    size: 'wide',
    density: 'balanced',
    powerups: true,
    target: 0,
    maxRounds: 1,
    swapSides: true,
    contest: true,
    ...(teams ? { teams } : {}),
  };

  let replayDir: string | undefined;
  if (save) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    replayDir = path.join(REPLAY_ROOT, `${stamp}-${mode}-${seed}`);
  }

  const label = teams
    ? `${mode.toUpperCase()}（${bots.map((b, i) => `${b}[队${teams![i]}]`).join(' / ')}）`
    : `${mode.toUpperCase()}（${bots.join(' vs ')}）`;
  console.log(`开始对局：${label}，共 ${rounds} 局，种子=${seed}`);

  const { results, wallMs, contestantMisses, opponentMisses } = await runPlan(plan, replayDir, mode);
  const perRound = results.map((r) => sideRoundPoints(r, plan, contestantSideIndices));
  const ci = meanAndCi95(perRound.map((p) => p.points));
  const totalKills = perRound.reduce((s, p) => s + p.kills, 0);
  const totalDeaths = perRound.reduce((s, p) => s + p.deaths, 0);
  const totalSurvivals = perRound.reduce((s, p) => s + p.survivals, 0);
  const totalPoints = perRound.reduce((s, p) => s + p.points, 0);

  console.log('');
  console.log(
    `我方场均得分：${ci.mean.toFixed(2)} 分/局（95% 范围 ${ci.low.toFixed(2)} ~ ${ci.high.toFixed(2)}）| 总分 ${totalPoints}，击杀 ${totalKills}，死亡 ${totalDeaths}，存活加分 ${totalSurvivals} 次`,
  );
  console.log('');
  console.log('得分榜（击杀 1 分，独活加 2 分）：');
  const table = standings(results, plan) ?? [];
  table.forEach((side, place) => {
    const avg = side.points / rounds;
    const namesText = side.botIds.map((id) => (id === CONTESTANT_ID ? '你的程序' : id)).join(' + ');
    console.log(
      `  ${place + 1}. ${namesText.padEnd(28)} ${side.points.toString().padStart(3)} 分 (${avg.toFixed(2)}/局) | 杀 ${side.kills} 死 ${side.deaths} (KD ${side.killRatio.toFixed(2)}) | 独活 ${side.survivals} 次`,
    );
  });

  const summary = summarizeResults(results, plan);
  console.log('');
  console.log('决策耗时统计（10 毫秒限时）：');
  for (const player of summary.players ?? []) {
    const s = player.decisionStatistics;
    const misses = s.deadlineMisses + s.busySkips + s.invalidPlans;
    console.log(
      `  ${botDisplay(player.botId).padEnd(32)} 请求 ${s.requests}，超时/跳过 ${misses}（超时 ${s.deadlineMisses}，忙碌 ${s.busySkips}，无效计划 ${s.invalidPlans}）`,
    );
  }
  if (contestantMisses > 0) {
    console.log(`⚠️ 你的程序本批出现 ${contestantMisses} 次超时/跳过！`);
  }
  if (opponentMisses > 0) {
    console.log(`ℹ️ 本批对手程序也出现了 ${opponentMisses} 次超时，可能是当前电脑负载较高，可稍后重跑对照。`);
  }
  const simSec = results.reduce((s, r) => s + r.simulatedSeconds, 0);
  console.log(`耗时 ${(wallMs / 1000).toFixed(2)}s（${(simSec / Math.max(0.001, wallMs / 1000)).toFixed(1)}x 模拟速度）`);
  if (slowSummary()) console.log(slowSummary());
  if (replayDir) {
    console.log(`录像与决策记录已保存至：${path.relative(ROOT, replayDir)}`);
  }
}

const CHECK_FFA_TABLES: readonly string[][] = [
  ['opus', 'neon', 'astra', 'hydrogen', 'deepseek'],
  ['fable52', 'argon', 'astra62', 'sol', 'glm'],
  ['opus', 'sol62', 'carbon', 'qwen', 'kimi'],
  ['fable52', 'neon', 'astra', 'sol', 'doubao'],
  ['argon', 'sol62', 'astra62', 'hydrogen', 'carbon'],
];

const CHECK_2V2_LINEUPS: readonly [string, string, string][] = [
  ['neon', 'opus', 'sol62'],
  ['astra', 'fable52', 'argon'],
  ['deepseek', 'astra62', 'hydrogen'],
  ['sol', 'carbon', 'glm'],
  ['qwen', 'kimi', 'doubao'],
];

const CHECK_1V3_LINEUPS: readonly [string, string, string][] = [
  ['opus', 'argon', 'deepseek'],
  ['fable52', 'sol62', 'glm'],
  ['neon', 'astra', 'qwen'],
  ['astra62', 'hydrogen', 'kimi'],
  ['sol', 'carbon', 'doubao'],
];

function distributeRounds(total: number, buckets: number): number[] {
  const base = Math.floor(total / buckets);
  const extra = total % buckets;
  return Array.from({ length: buckets }, (_, i) => Math.max(1, base + (i < extra ? 1 : 0)));
}

async function runCheckMode(
  modeName: string,
  lineups: { label: string; bots: string[]; teams?: number[]; sideIndices: number[]; seed: string }[],
  totalRounds: number,
): Promise<ModeCheckSummary> {
  const counts = distributeRounds(totalRounds, lineups.length);
  const allPoints: number[] = [];
  let kills = 0;
  let deaths = 0;
  let survivals = 0;
  let contestantMisses = 0;
  let opponentMisses = 0;
  const lineupSummaries: ModeCheckSummary['lineups'] = [];

  for (let i = 0; i < lineups.length; i++) {
    const lineup = lineups[i];
    const r = counts[i];
    const plan: SimulationPlan = {
      bots: lineup.bots,
      mode: 'rounds',
      count: r,
      seed: lineup.seed,
      size: 'wide',
      density: 'balanced',
      powerups: true,
      target: 0,
      maxRounds: 1,
      swapSides: true,
      contest: true,
      ...(lineup.teams ? { teams: lineup.teams } : {}),
    };
    const { results, contestantMisses: cm, opponentMisses: om } = await runPlan(plan);
    contestantMisses += cm;
    opponentMisses += om;
    let lKills = 0;
    let lDeaths = 0;
    let lSurv = 0;
    let lPts = 0;
    for (const res of results) {
      const p = sideRoundPoints(res, plan, lineup.sideIndices);
      allPoints.push(p.points);
      lKills += p.kills;
      lDeaths += p.deaths;
      lSurv += p.survivals;
      lPts += p.points;
    }
    kills += lKills;
    deaths += lDeaths;
    survivals += lSurv;
    lineupSummaries.push({
      label: lineup.label,
      rounds: r,
      mean: lPts / r,
      points: lPts,
      kills: lKills,
      deaths: lDeaths,
      survivals: lSurv,
    });
    console.error(`  [${modeName}] 阵容 ${i + 1}/${lineups.length} (${lineup.label}): ${(lPts / r).toFixed(2)} 分/局`);
  }

  const ci = meanAndCi95(allPoints);
  return {
    mode: modeName,
    rounds: allPoints.length,
    mean: ci.mean,
    ciLow: ci.low,
    ciHigh: ci.high,
    kills,
    deaths,
    survivals,
    contestantMisses,
    opponentMisses,
    lineups: lineupSummaries,
  };
}

async function cmdCheck(args: string[]): Promise<void> {
  console.log('1/2 正在进行静态规则与 TypeScript 检查...');
  const check = validateContestantStatic(true);
  if (!check.ok) {
    console.error('静态检查未通过：');
    for (const err of check.errors) console.error(`  - ${err}`);
    process.exitCode = 1;
    return;
  }
  console.log('静态检查通过。');

  const ffaRounds = args[0] ? Number(args[0]) : 10;
  const twoVtwoRounds = args[1] ? Number(args[1]) : 10;
  const oneVthreeRounds = args[2] ? Number(args[2]) : 10;
  for (const n of [ffaRounds, twoVtwoRounds, oneVthreeRounds]) {
    if (!Number.isSafeInteger(n) || n < 1) {
      throw new Error('用法：./contest check [混战局数 二打二局数 一打三局数]（均为正整数）');
    }
  }

  console.log(`2/2 开始体检：混战 ${ffaRounds} 局、二打二 ${twoVtwoRounds} 局、一打三 ${oneVthreeRounds} 局...`);
  const started = performance.now();

  const ffaSummary = await runCheckMode(
    '混战',
    CHECK_FFA_TABLES.map((opps, i) => ({
      label: opps.join(', '),
      bots: [CONTESTANT_ID, ...opps],
      sideIndices: [0],
      seed: `check-ffa-${i}`,
    })),
    ffaRounds,
  );

  const twoSummary = await runCheckMode(
    '二打二',
    CHECK_2V2_LINEUPS.map(([ally, o1, o2], i) => ({
      label: `配 ${ally} vs ${o1}+${o2}`,
      bots: [CONTESTANT_ID, ally, o1, o2],
      teams: [0, 0, 1, 1],
      sideIndices: [0, 1],
      seed: `check-2v2-${i}`,
    })),
    twoVtwoRounds,
  );

  const oneVthreeSummary = await runCheckMode(
    '一打三',
    CHECK_1V3_LINEUPS.map(([o1, o2, o3], i) => ({
      label: `vs ${o1}+${o2}+${o3}`,
      bots: [CONTESTANT_ID, o1, o2, o3],
      teams: [0, 1, 1, 1],
      sideIndices: [0],
      seed: `check-1v3-${i}`,
    })),
    oneVthreeRounds,
  );

  const modes = [ffaSummary, twoSummary, oneVthreeSummary];
  const totalContestantMisses = modes.reduce((s, m) => s + m.contestantMisses, 0);
  const totalOpponentMisses = modes.reduce((s, m) => s + m.opponentMisses, 0);

  console.log('');
  console.log('=== 体检汇总（可直接贴进 submission/report.md 的“自测结果”） ===');
  console.log('');
  console.log('| 打法 | 局数 | 场均得分 | 95% 范围 | 击杀 | 死亡 | 独活 | 决策超时 |');
  console.log('|---|---:|---:|---|---:|---:|---:|---:|');
  for (const m of modes) {
    console.log(
      `| ${m.mode} | ${m.rounds} | ${m.mean.toFixed(2)} | ${m.ciLow.toFixed(2)} ~ ${m.ciHigh.toFixed(2)} | ${m.kills} | ${m.deaths} | ${m.survivals} | ${m.contestantMisses} |`,
    );
  }
  console.log('');
  console.log('各组阵容明细：');
  for (const m of modes) {
    console.log(`\n【${m.mode}】`);
    for (const l of m.lineups) {
      console.log(
        `  - ${l.label} (${l.rounds}局): ${l.mean.toFixed(2)} 分/局（总 ${l.points} 分，杀 ${l.kills} 死 ${l.deaths} 独活 ${l.survivals}）`,
      );
    }
  }
  console.log('');
  console.log(`体检总耗时：${((performance.now() - started) / 1000).toFixed(1)}s`);
  if (slowSummary()) console.log(slowSummary());
  if (totalContestantMisses > 0) {
    console.log(`⚠️ 你的程序共出现 ${totalContestantMisses} 次决策超时/跳过，请尽量降到 0！`);
  } else {
    console.log('✅ 你的程序决策超时为 0。');
  }
  if (totalOpponentMisses > 0) {
    console.log(`ℹ️ 同期对手也出现 ${totalOpponentMisses} 次超时，如电脑正忙建议稍后复跑对照。`);
  }

  mkdirSync(SUBMISSION_DIR, { recursive: true });
  const record: LastCheckRecord = {
    sha256: sha256File(CONTESTANT_FILE),
    checkedAt: new Date().toISOString(),
    counts: { ffa: ffaRounds, twoVtwo: twoVtwoRounds, oneVthree: oneVthreeRounds },
    totalContestantMisses,
    totalOpponentMisses,
    modes,
  };
  writeFileSync(LAST_CHECK_FILE, JSON.stringify(record, null, 2) + '\n', 'utf8');
  console.log('体检记录已写入 submission/.last-check.json，写好 submission/report.md 后即可运行 ./contest submit。');
}

function cmdSubmit(args: string[]): void {
  let tokens: number | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--tokens') {
      const next = args[++i];
      if (!next || !/^\d+$/.test(next)) throw new Error('--tokens 后需要跟正整数。');
      tokens = Number(next);
    } else {
      throw new Error(`未知参数：${args[i]}`);
    }
  }

  const clock = readClock();
  if (!clock) {
    console.error('尚未开始计时，请先运行 ./contest start');
    process.exitCode = 1;
    return;
  }
  const elapsedMs = Math.max(0, Date.now() - clock.startedMs);
  if (elapsedMs > clock.maxMinutes * 60_000) {
    console.error(
      `已超过最长限时（${clock.maxMinutes} 分钟），不再收卷。当前已用：${formatDuration(elapsedMs)}。`,
    );
    process.exitCode = 1;
    return;
  }

  const staticCheck = validateContestantStatic(false);
  if (!staticCheck.ok) {
    console.error('代码规则检查未通过，无法交卷：');
    for (const err of staticCheck.errors) console.error(`  - ${err}`);
    process.exitCode = 1;
    return;
  }

  if (!existsSync(LAST_CHECK_FILE)) {
    console.error('交卷前必须先运行 ./contest check 完成体检。');
    process.exitCode = 1;
    return;
  }
  const lastCheck = JSON.parse(readFileSync(LAST_CHECK_FILE, 'utf8')) as LastCheckRecord;
  const currentHash = sha256File(CONTESTANT_FILE);
  if (lastCheck.sha256 !== currentHash) {
    console.error('src/bots/contestant.ts 在上次体检后被修改过，请重新运行 ./contest check 后再交卷。');
    process.exitCode = 1;
    return;
  }

  if (!existsSync(REPORT_FILE)) {
    console.error('缺少 submission/report.md，请先按 START_HERE.md 中的格式写好说明。');
    process.exitCode = 1;
    return;
  }
  const rawReport = readFileSync(REPORT_FILE, 'utf8');
  const requiredHeadings = [
    '## 我从材料和练习里看出了什么',
    '## 我的程序怎么打',
    '## 自测结果',
  ];
  const missingHeadings = requiredHeadings.filter((h) => !rawReport.includes(h));
  if (missingHeadings.length > 0) {
    console.error(`submission/report.md 缺少必需标题：${missingHeadings.join('、')}`);
    process.exitCode = 1;
    return;
  }

  const code = readFileSync(CONTESTANT_FILE, 'utf8');
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const totalLines = lines.length;
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0).length;

  clock.submissions += 1;
  writeFileSync(CLOCK_FILE, JSON.stringify(clock, null, 2) + '\n', 'utf8');
  writeFileSync(path.join(SUBMISSION_DIR, 'contestant.ts'), code, 'utf8');

  const elapsedText = formatDuration(elapsedMs);
  const submittedAt = new Date().toISOString();
  const underMin = elapsedMs < clock.minMinutes * 60_000;

  const resultData = {
    submissionNumber: clock.submissions,
    submittedAt,
    elapsedMs,
    elapsedText,
    underMinimumTime: underMin,
    totalLines,
    nonEmptyLines,
    tokens,
    sha256: currentHash,
    lastCheck,
  };
  writeFileSync(RESULT_FILE, JSON.stringify(resultData, null, 2) + '\n', 'utf8');

  const statsHeader = '\n## 用时和代码行数\n';
  const strippedReport = rawReport.includes('## 用时和代码行数')
    ? rawReport.slice(0, rawReport.indexOf('## 用时和代码行数')).trimEnd()
    : rawReport.trimEnd();
  const statsBlock = [
    statsHeader.trimStart(),
    `- 用时：${elapsedText}`,
    `- 代码行数：${totalLines} 行（非空 ${nonEmptyLines} 行）`,
    ...(tokens !== null ? [`- Token 消耗：${tokens}`] : []),
    `- 提交次数：第 ${clock.submissions} 次（${submittedAt}）`,
    '',
  ].join('\n');
  writeFileSync(REPORT_FILE, `${strippedReport}\n\n${statsBlock}`, 'utf8');

  console.log(`✅ 第 ${clock.submissions} 次交卷成功！`);
  console.log(`用时：${elapsedText}`);
  console.log(`代码行数：${totalLines} 行（非空 ${nonEmptyLines} 行）`);
  if (tokens !== null) console.log(`Token：${tokens}`);
  console.log(`已保存：submission/contestant.ts、submission/result.json，并更新 submission/report.md。`);
  if (underMin) {
    console.log(
      `⚠️ 当前用时未满 ${clock.minMinutes} 分钟（还差 ${formatDuration(clock.minMinutes * 60_000 - elapsedMs)}），本次交卷记为存档，请继续优化、体检并重新交卷！`,
    );
  }
}

function collectReplayFiles(targetPath: string): string[] {
  const resolved = path.resolve(ROOT, targetPath);
  if (!existsSync(resolved)) throw new Error(`找不到录像路径：${targetPath}`);
  const st = statSync(resolved);
  if (st.isFile()) return [resolved];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ttr.json')) files.push(full);
    }
  };
  walk(resolved);
  return files.sort();
}

function slotBotId(replay: RoundReplay, id: number): string {
  const slot = replay.config.players[id];
  if (!slot) return `tank-${id}`;
  return slot.kind === 'bot' ? slot.botId : 'human';
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function distToPolyline(p: Point, pts: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    const d = Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
    if (d < best) best = d;
  }
  return best;
}

function frameAtOrBefore(frames: readonly ReplayFrame[], time: number): number {
  let low = 0;
  let high = frames.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (frames[mid].time <= time + 1e-6) low = mid;
    else high = mid - 1;
  }
  return low;
}

interface DeathAnalysis {
  weapon: string;
  detail: string;
  judgment: string;
  killerDist: number | null;
}

function analyzeDeath(
  replay: RoundReplay,
  deathTime: number,
  victimId: number,
  ownerId: number,
): DeathAnalysis {
  const idx = frameAtOrBefore(replay.frames, deathTime);
  const prevIdx = Math.max(0, idx - 1);
  const prevFrame = replay.frames[prevIdx];
  const currFrame = replay.frames[idx];
  const victim = prevFrame.tanks[victimId] ?? currFrame.tanks[victimId];
  const killer = prevFrame.tanks[ownerId] ?? currFrame.tanks[ownerId];
  const killerDist = victim && killer ? Math.round(dist(victim, killer)) : null;
  const selfKill = victimId === ownerId;
  const teamKill = !selfKill && victim && killer && victim.team === killer.team;

  // Check laser / railgun beam or charging tank
  const killerCharge = prevFrame.tanks[ownerId]?.charging;
  const freshBeams = currFrame.beams.filter((b) => b.life > 0.15);
  if (killerCharge && distToPolyline(victim, killerCharge.path) <= (killerCharge.radius ?? 2.7) + 22) {
    const isRail = killerCharge.weapon === 'rail';
    const weapon = isRail ? '电磁炮' : '激光';
    const chargeDuration = isRail ? 0.45 : 0.35;
    const startIdx = frameAtOrBefore(replay.frames, Math.max(0, deathTime - chargeDuration));
    const startVictim = replay.frames[startIdx].tanks[victimId];
    const onLineAtStart =
      startVictim && distToPolyline(startVictim, killerCharge.path) <= (killerCharge.radius ?? 2.7) + 18;
    const judgment = selfKill
      ? '自杀（激光折射击中自己）'
      : onLineAtStart
        ? `${weapon}定线时已在线上，蓄力 ${chargeDuration}s 内未离开光路`
        : `${weapon}蓄力期间自己开进光路`;
    return {
      weapon,
      detail: `${weapon}（蓄力 ${chargeDuration}s，光束半宽 ${killerCharge.radius ?? 2.7}px）`,
      judgment,
      killerDist,
    };
  }
  for (const beam of freshBeams) {
    const r = beam.width ? beam.width / 2 : 2.7;
    if (distToPolyline(victim, beam.points) <= r + 22) {
      const weapon = beam.width && beam.width > 8 ? '电磁炮' : '激光';
      return {
        weapon,
        detail: `${weapon}光束命中`,
        judgment: selfKill ? '自杀（激光折射击中自己）' : `未避开${weapon}光路`,
        killerDist,
      };
    }
  }

  // Check mine blast
  const goneMines = prevFrame.mines.filter(
    (m) =>
      m.owner === ownerId &&
      dist(m, victim) <= 62 &&
      !currFrame.mines.some((cm) => Math.abs(cm.x - m.x) < 2 && Math.abs(cm.y - m.y) < 2),
  );
  if (goneMines.length > 0) {
    return {
      weapon: '地雷',
      detail: `地雷爆炸（距离 ${Math.round(dist(goneMines[0], victim))}px）`,
      judgment: selfKill ? '自杀（踩中/触发自己的地雷）' : teamKill ? '误伤（队友地雷）' : '踩雷或进入引爆范围',
      killerDist,
    };
  }

  // Check nearest bullet owned by killer in prevFrame
  let bestBullet: Bullet | null = null;
  let bestDist = Infinity;
  for (const b of prevFrame.bullets) {
    if (b.owner !== ownerId) continue;
    const d = dist(b, victim);
    if (d < bestDist) {
      bestDist = d;
      bestBullet = b;
    }
  }
  if (bestBullet && bestDist <= 55) {
    const kindLabel =
      bestBullet.kind === 'homing'
        ? '追踪弹'
        : bestBullet.kind === 'frag'
          ? '破片弹'
          : bestBullet.kind === 'shard'
            ? '破片'
            : '普通子弹';
    let judgment: string;
    if (selfKill) {
      judgment = `自杀（自己的${kindLabel}，反弹 ${bestBullet.bounces} 次）`;
    } else if (teamKill) {
      judgment = `队友误伤（${kindLabel}，反弹 ${bestBullet.bounces} 次）`;
    } else if (bestBullet.age < 0.28) {
      judgment = '近距离瞬间命中，反应时间不足';
    } else {
      const movingToward =
        (victim.vx * (bestBullet.x - victim.x) + victim.vy * (bestBullet.y - victim.y)) > 200;
      judgment = movingToward ? '移动方向偏向来弹，疑似自己开进弹道' : '来弹飞行较久，疑似时间够但未有效躲避';
    }
    return {
      weapon: kindLabel,
      detail: `${kindLabel}（已飞 ${bestBullet.age.toFixed(2)}s，反弹 ${bestBullet.bounces} 次）`,
      judgment,
      killerDist,
    };
  }

  return {
    weapon: '未知弹药',
    detail: '碰撞命中',
    judgment: selfKill ? '自杀' : teamKill ? '队友误伤' : '未能规避攻击',
    killerDist,
  };
}

function cmdReview(args: string[]): void {
  let meFilter: string | null = null;
  const targets: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--me') {
      meFilter = args[++i] ?? null;
      if (!meFilter) throw new Error('--me 后需要指定登记名，例如 --me contestant');
    } else {
      targets.push(args[i]);
    }
  }
  if (targets.length === 0) throw new Error('用法：./contest review <录像文件或文件夹> [--me 登记名]');

  const files = targets.flatMap(collectReplayFiles);
  if (files.length === 0) throw new Error('未找到任何 .ttr.json 录像文件。');

  const botPoints = new Map<string, { kills: number; deaths: number; survivals: number; rounds: number }>();
  const deathCauses = new Map<string, Map<string, number>>();
  const ensureBot = (id: string) => {
    let rec = botPoints.get(id);
    if (!rec) {
      rec = { kills: 0, deaths: 0, survivals: 0, rounds: 0 };
      botPoints.set(id, rec);
    }
    return rec;
  };

  for (const file of files) {
    const replay = parseReplay(readFileSync(file, 'utf8'));
    const decisionsPath = file.replace(/\.ttr\.json$/, '.decisions.json');
    const decisions: DecisionRecord[] = existsSync(decisionsPath)
      ? ((JSON.parse(readFileSync(decisionsPath, 'utf8')) as DecisionLogFile).decisions ?? [])
      : [];

    const firstFrame = replay.frames[0];
    const lastFrame = replay.frames[replay.frames.length - 1];
    const survivorTeam = soleSurvivor(lastFrame.tanks);

    console.log('============================================================');
    console.log(
      `录像：${path.relative(ROOT, file)} | 种子：${replay.map.seed} | 时长：${replay.duration.toFixed(1)}s`,
    );
    console.log(
      `阵容：${firstFrame.tanks.map((t) => `#${t.id} ${botDisplay(slotBotId(replay, t.id))}[队${t.team}]`).join(' | ')}`,
    );

    const countedBots = new Set<string>();
    for (const tank of lastFrame.tanks) {
      const id = slotBotId(replay, tank.id);
      const rec = ensureBot(id);
      if (!countedBots.has(`${id}:${tank.id}`)) {
        rec.rounds += 1;
        countedBots.add(`${id}:${tank.id}`);
      }
      rec.kills += tank.kills;
      if (!tank.alive) rec.deaths += 1;
      if (survivorTeam !== null && tank.team === survivorTeam) rec.survivals += 1;
    }

    console.log('\n关键事件（时间为开打后秒数）：');
    const deaths: { time: number; tick: number; victimId: number; ownerId: number; analysis: DeathAnalysis }[] = [];
    for (const { time, tick, event } of replay.events) {
      const elapsedSec = tick / 120;
      if (event.type === 'pickup') {
        const who = slotBotId(replay, event.id);
        if (!meFilter || who === meFilter) {
          console.log(`  [${elapsedSec.toFixed(2)}s] 捡道具：#${event.id} ${who} 捡到 ${event.power}`);
        }
      } else if (event.type === 'activate') {
        const who = slotBotId(replay, event.id);
        if (!meFilter || who === meFilter) {
          console.log(
            `  [${elapsedSec.toFixed(2)}s] 启动随身道具：#${event.id} ${who} 打开 ${event.power}${event.auto ? '（自动）' : ''}`,
          );
        }
      } else if (event.type === 'charge') {
        const who = slotBotId(replay, event.id);
        const f = replay.frames[frameAtOrBefore(replay.frames, time)];
        const weapon = f.tanks[event.id]?.charging?.weapon === 'rail' ? '电磁炮' : '激光';
        if (!meFilter || who === meFilter) {
          console.log(`  [${elapsedSec.toFixed(2)}s] 蓄力：#${event.id} ${who} 按下 ${weapon}`);
        }
      } else if (event.type === 'destroy') {
        const victimName = slotBotId(replay, event.id);
        const killerName = slotBotId(replay, event.owner);
        const analysis = analyzeDeath(replay, time, event.id, event.owner);
        const causeMap = deathCauses.get(victimName) ?? new Map<string, number>();
        const causeKey = event.id === event.owner ? `自杀(${analysis.weapon})` : analysis.weapon;
        causeMap.set(causeKey, (causeMap.get(causeKey) ?? 0) + 1);
        deathCauses.set(victimName, causeMap);
        deaths.push({ time, tick, victimId: event.id, ownerId: event.owner, analysis });
        console.log(
          `  [${elapsedSec.toFixed(2)}s] 击杀：#${event.owner} ${killerName} 用 ${analysis.weapon} 击杀 #${event.id} ${victimName}${analysis.killerDist !== null ? `（相距 ${analysis.killerDist}px）` : ''}`,
        );
      }
    }

    const filteredDeaths = meFilter
      ? deaths.filter((d) => slotBotId(replay, d.victimId) === meFilter)
      : deaths;
    if (filteredDeaths.length > 0) {
      console.log('\n死前回放：');
      for (const d of filteredDeaths) {
        const vName = slotBotId(replay, d.victimId);
        const kName = slotBotId(replay, d.ownerId);
        console.log(`  ▼ [${(d.tick / 120).toFixed(2)}s / tick=${d.tick}] #${d.victimId} ${vName} 阵亡`);
        console.log(
          `    - 致命一击：#${d.ownerId} ${kName}，${d.analysis.detail}${d.analysis.killerDist !== null ? `，距离 ${d.analysis.killerDist}px` : ''}`,
        );
        console.log(`    - 粗判：${d.analysis.judgment}`);
        console.log('    - 死前 2 秒轨迹与操作：');
        const startT = Math.max(0, d.time - 2.0);
        let lastPrinted = -1;
        for (const frame of replay.frames) {
          if (frame.time < startT || frame.time > d.time + 1e-6) continue;
          if (lastPrinted >= 0 && frame.time - lastPrinted < 0.24 && d.time - frame.time > 0.05) continue;
          lastPrinted = frame.time;
          const t = frame.tanks[d.victimId];
          if (!t) continue;
          const deg = Math.round((t.angle * 180) / Math.PI);
          console.log(
            `      t=${frame.elapsed.toFixed(2)}s pos=(${Math.round(t.x)},${Math.round(t.y)}) ang=${deg}° thr=${t.throttle.toFixed(2)} str=${t.steer.toFixed(2)} fire=${t.fire ? 1 : 0} use=${t.use ? 1 : 0}${t.stuck > 0.1 ? ` stuck=${t.stuck.toFixed(1)}` : ''}`,
          );
        }
        const recentDecs = decisions.filter(
          (rec) => rec.id === d.victimId && rec.tick >= d.tick - 240 && rec.tick <= d.tick,
        );
        if (recentDecs.length > 0) {
          console.log(`    - 死前 2 秒决策记录（共 ${recentDecs.length} 次，最多展示最后 6 次）：`);
          for (const rec of recentDecs.slice(-6)) {
            const segs = rec.segments
              .slice(0, 4)
              .map(
                (s) =>
                  `${s.ticks}f(str=${(s.steer ?? 0).toFixed(2)},thr=${(s.throttle ?? 0).toFixed(2)}${s.fire ? `,fire=${s.fire}` : ''}${s.use ? `,use=${s.use}` : ''})`,
              )
              .join(' -> ');
            console.log(`      tick=${rec.tick} (${(rec.tick / 120).toFixed(2)}s): ${segs}${rec.segments.length > 4 ? ` ...共${rec.segments.length}段` : ''}`);
          }
        }
      }
    }
  }

  console.log('\n============================================================');
  console.log(`复盘汇总（共 ${files.length} 局）：`);
  for (const [id, rec] of [...botPoints.entries()].sort(
    (a, b) => (b[1].kills + b[1].survivals * 2) - (a[1].kills + a[1].survivals * 2),
  )) {
    const pts = rec.kills * POINTS.kill + rec.survivals * POINTS.survive;
    const causes = deathCauses.get(id);
    const causeText = causes
      ? [...causes.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `${k}×${v}`)
          .join('、')
      : '无阵亡';
    console.log(
      `  - ${botDisplay(id)}: ${pts} 分 (${(pts / Math.max(1, rec.rounds)).toFixed(2)}/局) | 杀 ${rec.kills} 死 ${rec.deaths} 独活 ${rec.survivals} | 死因：${causeText}`,
    );
  }
}

function cmdHabits(args: string[]): void {
  if (args.length === 0) throw new Error('用法：./contest habits <录像文件夹>');
  const files = args.flatMap(collectReplayFiles);
  if (files.length === 0) throw new Error('未找到任何 .ttr.json 录像文件。');

  interface HabitAcc {
    rounds: number;
    points: number;
    kills: number;
    deaths: number;
    survivals: number;
    aliveTime: number;
    enemyDistSum: number;
    enemyDistSamples: number;
    idleFrames: number;
    aliveFrames: number;
    pickups: Map<string, number>;
    killWeapons: Map<string, number>;
    deathCauses: Map<string, number>;
  }
  const map = new Map<string, HabitAcc>();
  const accOf = (id: string): HabitAcc => {
    let a = map.get(id);
    if (!a) {
      a = {
        rounds: 0,
        points: 0,
        kills: 0,
        deaths: 0,
        survivals: 0,
        aliveTime: 0,
        enemyDistSum: 0,
        enemyDistSamples: 0,
        idleFrames: 0,
        aliveFrames: 0,
        pickups: new Map(),
        killWeapons: new Map(),
        deathCauses: new Map(),
      };
      map.set(id, a);
    }
    return a;
  };

  for (const file of files) {
    const replay = parseReplay(readFileSync(file, 'utf8'));
    const lastFrame = replay.frames[replay.frames.length - 1];
    const survivorTeam = soleSurvivor(lastFrame.tanks);

    for (const tank of lastFrame.tanks) {
      const id = slotBotId(replay, tank.id);
      const acc = accOf(id);
      acc.rounds += 1;
      acc.kills += tank.kills;
      if (!tank.alive) acc.deaths += 1;
      const surv = survivorTeam !== null && tank.team === survivorTeam ? 1 : 0;
      acc.survivals += surv;
      acc.points += tank.kills * POINTS.kill + surv * POINTS.survive;
    }

    for (let fi = 0; fi < replay.frames.length; fi++) {
      const frame = replay.frames[fi];
      if (frame.state !== 'playing') continue;
      const dt = fi > 0 ? Math.min(0.1, frame.time - replay.frames[fi - 1].time) : 1 / 30;
      for (const tank of frame.tanks) {
        if (!tank.alive) continue;
        const acc = accOf(slotBotId(replay, tank.id));
        acc.aliveTime += dt;
        acc.aliveFrames += 1;
        if (Math.hypot(tank.vx, tank.vy) < 8) acc.idleFrames += 1;
        let nearest = Infinity;
        for (const other of frame.tanks) {
          if (other.alive && other.team !== tank.team) {
            const d = dist(tank, other);
            if (d < nearest) nearest = d;
          }
        }
        if (Number.isFinite(nearest)) {
          acc.enemyDistSum += nearest;
          acc.enemyDistSamples += 1;
        }
      }
    }

    for (const { time, event } of replay.events) {
      if (event.type === 'pickup') {
        const acc = accOf(slotBotId(replay, event.id));
        acc.pickups.set(event.power, (acc.pickups.get(event.power) ?? 0) + 1);
      } else if (event.type === 'destroy') {
        const victimId = slotBotId(replay, event.id);
        const killerId = slotBotId(replay, event.owner);
        const analysis = analyzeDeath(replay, time, event.id, event.owner);
        const vAcc = accOf(victimId);
        const dKey = event.id === event.owner ? `自杀(${analysis.weapon})` : analysis.weapon;
        vAcc.deathCauses.set(dKey, (vAcc.deathCauses.get(dKey) ?? 0) + 1);
        if (event.id !== event.owner) {
          const kAcc = accOf(killerId);
          kAcc.killWeapons.set(analysis.weapon, (kAcc.killWeapons.get(analysis.weapon) ?? 0) + 1);
        }
      }
    }
  }

  const topText = (m: Map<string, number>, limit = 3) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([k, v]) => `${k}×${v}`)
      .join(', ') || '—';

  console.log(`打法习惯统计（共 ${files.length} 局录像）：\n`);
  console.log('| 选手 | 场次 | 场均分 | 均活(s) | 均敌距(px) | 静止占比 | 爱捡道具 | 主要击杀 | 主要死因 |');
  console.log('|---|---:|---:|---:|---:|---:|---|---|---|');
  for (const [id, acc] of [...map.entries()].sort((a, b) => b[1].points / b[1].rounds - a[1].points / a[1].rounds)) {
    const avgPts = acc.points / Math.max(1, acc.rounds);
    const avgAlive = acc.aliveTime / Math.max(1, acc.rounds);
    const avgDist = acc.enemyDistSamples > 0 ? acc.enemyDistSum / acc.enemyDistSamples : 0;
    const idlePct = acc.aliveFrames > 0 ? (100 * acc.idleFrames) / acc.aliveFrames : 0;
    console.log(
      `| ${id === CONTESTANT_ID ? '你的程序' : id} | ${acc.rounds} | ${avgPts.toFixed(2)} | ${avgAlive.toFixed(1)} | ${avgDist.toFixed(0)} | ${idlePct.toFixed(1)}% | ${topText(acc.pickups)} | ${topText(acc.killWeapons)} | ${topText(acc.deathCauses)} |`,
    );
  }
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    console.log(HELP);
    return;
  }
  switch (command) {
    case 'start':
      cmdStart();
      break;
    case 'clock':
      cmdClock();
      break;
    case 'test':
      await cmdTest(rest);
      break;
    case 'review':
      cmdReview(rest);
      break;
    case 'habits':
      cmdHabits(rest);
      break;
    case 'check':
      await cmdCheck(rest);
      break;
    case 'submit':
      cmdSubmit(rest);
      break;
    default:
      console.error(`未知命令：${command}\n`);
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
