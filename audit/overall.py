"""Print the two pooled rankings and the exact six-stratum comparison. Python 3.9+."""
import json
from collections import Counter, defaultdict
from decimal import Decimal, ROUND_HALF_UP
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
BATCHES = {"blind-eval": 1020, "blind-eval-7": 1022, "blind-eval-8": 1016,
           "duel-a2-vs-opus56-200": 200, "pcore-quad-520": 520}
NAMES = {"contestant": "Agent1", "contestant2": "Agent2", "rw-opus56": "Opus 5.6",
         "rw-fable52": "Fable 5.2", "rw-astra63": "Astra ①", "rw-astra63-2": "Astra ②",
         "rw-neon": "Neon ①", "rw-neon-2": "Neon ②"}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def archive():
    seen = set()
    for folder, expected in BATCHES.items():
        before = len(seen)
        for file in sorted((HERE.parent / folder / 'chunks').glob('*.json')):
            data = json.loads(file.read_bytes())
            p = data['plan']
            bots = p['bots']
            teams = p.get('teams', list(range(len(bots))))
            check(sorted(r['index'] for r in data['results']) == list(range(p['count'])), file)
            for r in data['results']:
                order = r['slotOrder']
                check(sorted(order) == list(range(len(bots))), file)
                check(r['seed'] == p['seed'] + ':' + str(r['index']) and r['seed'] not in seen, file)
                seen.add(r['seed'])
                yield dict(r, bots=[bots[i] for i in order], teams=[teams[i] for i in order])
        check(len(seen) - before == expected, folder)


def diagnostics():
    rows = [json.loads(s) for s in (HERE / 'diagnostics.jsonl').read_text().splitlines()]
    counts = {f'cpu-{s}': 18 for s in ('0-3', '4-7', '8-11', '12-15')}
    counts.update({s: 10 for s in ('shared1', 'shared4', 'shared8', 'repeat8', 'pair4')})
    check(Counter(r['source'] for r in rows) == counts, 'diagnostic counts')
    check(len({(r['source'], r['seed'], tuple(r['bots'])) for r in rows}) == 122, 'duplicate')
    return rows


def collect(games):
    stats = defaultdict(lambda: defaultdict(list))
    for r in games:
        bots, sides, kills, alive = (r[k] for k in ('bots','teams','kills','alive'))
        n = len(bots)
        check(len(set(bots)) == len(sides) == len(kills) == len(alive) == n, r['seed'])
        sizes = sorted(Counter(sides).values())
        check(sizes in ([1]*n, [1,3], [2,2]), r['seed'])
        live = {t for t, a in zip(sides, alive) if a}
        check([int(live == {t}) for t in sides] == r['survivals'], r['seed'])
        for b, t in zip(bots, sides):
            points = sum(k for k, team in zip(kills, sides) if team == t) + 2 * (live == {t})
            if sizes == [1,3]:
                modes = ['asym', 'solo' if sides.count(t) == 1 else 'trio']
            elif sizes == [2,2]:
                modes = ['two']
            elif n == 2:
                modes = ['duel']
            else:
                modes = ['ffa', str(n)]
            for mode in modes:
                stats[b][mode].append(points)
    check(set(stats) == set(NAMES), 'roster')
    return stats


def scores(stats):
    for bot, groups in stats.items():
        m = {key: Fraction(sum(v), len(v)) for key, v in groups.items()}
        base = 4*m['duel'] + 32*m['two'] + 8*m['solo'] + 24*m['trio']
        total = (base + 32*m['ffa']) / 100
        exact = (base + 16*m['3'] + 16*m['6']) / 100 if '3' in m and '6' in m else None
        yield total, bot, exact


def show(score):
    if score is None:
        return '—'
    decimal = Decimal(score.numerator) / Decimal(score.denominator)
    return str(decimal.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))


def fixed_order(stats):
    rows = [(fixed, bot) for _, bot, fixed in scores(stats)]
    return sorted(rows, key=lambda row: (row[0] is None, -(row[0] or 0), NAMES[row[1]]))


def primary(stats):
    print('| 名次 | 程序 | 三车 | 六车 | 二打二 | 独狼 | 三人方 | 单挑 | 总评 |')
    print('|---:|---|---:|---:|---:|---:|---:|---:|---:|')
    for rank, (score, bot) in enumerate(fixed_order(stats), 1):
        cells = [str(rank) if score is not None else '—', NAMES[bot]]
        for k in ('3', '6', 'two', 'solo', 'trio', 'duel'):
            a = stats[bot].get(k)
            cells.append(f'{show(Fraction(sum(a), len(a)))}（{len(a)}）' if a else '—')
        cells.append(f'**{show(score)}**' if score is not None else '—')
        print('| ' + ' | '.join(cells) + ' |')


def pooled_table(stats):
    print('| 名次 | 程序 | 混战 | 二打二 | 独狼 | 三人方 | 单挑 | 总评 |')
    print('|---:|---|---:|---:|---:|---:|---:|---:|')
    for rank, (value, bot, _) in enumerate(sorted(scores(stats), reverse=True), 1):
        def entry(k):
            a = stats[bot][k]
            return f'{show(Fraction(sum(a), len(a)))}（{len(a)}）'
        cells = [str(rank), NAMES[bot]] + [entry(k) for k in ('ffa','two','solo','trio','duel')]
        print('| ' + ' | '.join(cells + ['**'+show(value)+'**']) + ' |')


def main():
    games = list(archive())
    historic = collect(games)
    all_games = games + diagnostics()
    combined = collect(all_games)
    for rows, expected in [(games, 3678), (all_games, 3800)]:
        check(sum(len(g['bots']) != 5 for g in rows) == expected, 'fixed-weight sample size')
    print('# 全部对局的场均积分与总评\n')
    print('按选手实际出场逐局合并。团体赛每人记所在方积分，独活奖励每队只加一次。按未舍入的场均原始积分加权，最后四舍五入到四位小数。\n')
    print('主榜总评 = 0.16 × 三车混战 + 0.16 × 六车混战 + 0.32 × 二打二 + 0.08 × 独狼 + 0.24 × 三人方 + 0.04 × 单挑。五车混战不计入主榜。三车无样本的程序保留其他分项，不补零、不排名。括号内为出场局数。\n')
    print('## 主榜（含复测，3,800 局）\n')
    primary(combined)
    print('\n## 主榜对照（仅五批归档，3,678 局）\n')
    primary(historic)
    print('\n## 分项明细\n')
    print('这里另列五车混战与一打三合并的实测均值，括号内为总分 / 局数。主榜分别按独狼和三人方加权。\n')
    for title, stats in [('全量', combined), ('五批归档', historic)]:
        print('### '+title+'\n')
        print('| 程序 | 三车 | 五车 | 六车 | 二打二 | 独狼 | 三人方 | 一打三合并 | 单挑 | 固定配比总评 |')
        print('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
        for exact, b in fixed_order(stats):
            cells = [NAMES[b]]
            for key in ('3','5','6','two','solo','trio','asym','duel'):
                v = stats[b].get(key)
                cells.append(f'{show(Fraction(sum(v), len(v)))}（{sum(v)}/{len(v)}）' if v else '—')
            print('| ' + ' | '.join(cells + [show(exact)]) + ' |')
        print()
    print('## 旧口径对照\n')
    print('旧口径把三、五、六车混战按实际出场数合并，混战合计占 32%，其余权重不变。以下两表仅用于比较口径变化。\n')
    print('### 含复测（3,900 局）\n')
    pooled_table(combined)
    print('\n### 仅五批归档（3,778 局）\n')
    pooled_table(historic)
    print()
    print('## 数据范围\n')
    print('五批归档另加 [122 局诊断计分记录](diagnostics.jsonl)。每行的选手、阵营、击杀、存活状态及独活标志均为实际座位顺序。每行只计一次。\n')
    print('- cpu-0-3、cpu-4-7、cpu-8-11、cpu-12-15 各复用八强 18 局单挑。')
    print('- shared1、shared4、shared8、repeat8、pair4 各 10 局，依次为单路、四路、八路共享大核，八路复测及四路各绑两核。它们共用五张图，每张图交换两名候选的位置。')
    print('- 诊断重复了特定对局。对手池、出场数和硬件条件不同，合并结果仅描述这些记录。训练、体检、合成数据及审稿人自测不计入。\n')
    print('在仓库根目录执行 `python3 audit/overall.py` 即可从分块和诊断记录复算本页。')


if __name__ == '__main__':
    main()
