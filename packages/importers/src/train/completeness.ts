/**
 * 표준데이터 운행정보 완전성 검사(ST-43): 기관별 판(kric_std_ops)의 정차 수를 옛 역별 시간표(timetable_set/entry) 발차 수와 대조한다.
 * - 대조 단위 = (노선, 역 그룹, 요일 구분 평일·토요일·휴일). 평일 = 수요일 비트, 휴일 = 일요일·공휴일 비트(보고서 7절과 같은 규칙).
 * - 옛 세트는 판 운영기관이 운영하는 노선(line_operator role operator)의 정거장에 걸린 것. 방향은 보지 않는다(방향 정의가 다르다).
 * - 비율 = Σ min(새, 옛) / Σ 옛 — 옛 시간표가 없는 기관은 비율 없음(대조 기준 없음).
 * - 코레일 부분(op-korail)은 항상 건너뛴다(코레일 운행정보 파일이 원천). 기준(기본 0.9) 미만·비율 없음도 건너뛴다 — 미리 보기·--apply 같은 규칙.
 */
import type { Queryable } from '@k-raildex/domain';
import type { BuiltEdition } from './build';
import type { TrainNetwork } from './network';

export const DEFAULT_MIN_COMPLETENESS = 0.9;

const DAY_BITS: [string, number][] = [
  ['weekday', 4],
  ['saturday', 32],
  ['holiday', 192],
];

export interface CompletenessLine {
  line_id: string;
  line_name: string;
  old: number;
  matched: number;
  neu: number;
}

export interface Completeness {
  operator_id: string;
  ratio: number | null;
  old_total: number;
  matched: number;
  new_total: number;
  lines: CompletenessLine[];
  /** 쓰지 않음(건너뜀) 이유 — null 이면 씀 */
  skip: string | null;
}

export async function stdCompleteness(
  db: Queryable,
  b: BuiltEdition,
  net: TrainNetwork,
  minRatio: number = DEFAULT_MIN_COMPLETENESS,
): Promise<Completeness> {
  const opLines = [...net.lineOperators].filter(([, ops]) => ops.includes(b.operator_id)).map(([l]) => l);
  const neu = new Map<string, number>();
  for (const t of b.trips)
    for (const s of t.stops) {
      const ls = s.line_station_id ? net.lineStations.get(s.line_station_id) : undefined;
      if (!ls) continue;
      for (const [dt, bit] of DAY_BITS)
        if (t.days & bit) {
          const k = `${ls.line_id}|${ls.station_id}|${dt}`;
          neu.set(k, (neu.get(k) ?? 0) + 1);
        }
    }
  const old = await db.query<{ line_id: string; station_id: string; day_type: string; n: number }>(
    `SELECT ls.line_id, ls.station_id, t.day_type, count(e.*)::int AS n
       FROM timetable_set t JOIN timetable_entry e ON e.set_id = t.id
       JOIN line_station ls ON ls.id = t.line_station_id AND ls.deleted_at IS NULL
      WHERE ls.line_id = ANY($1::text[])
      GROUP BY 1, 2, 3`,
    [opLines],
  );
  const lines = new Map<string, CompletenessLine>();
  const line = (id: string) =>
    lines.get(id) ??
    lines.set(id, { line_id: id, line_name: net.lineNames.get(id) ?? id, old: 0, matched: 0, neu: 0 }).get(id)!;
  for (const r of old.rows) {
    const n = neu.get(`${r.line_id}|${r.station_id}|${r.day_type}`) ?? 0;
    const l = line(r.line_id);
    l.old += r.n;
    l.matched += Math.min(n, r.n);
  }
  for (const [k, n] of neu) {
    const lineId = k.split('|')[0]!;
    if (opLines.includes(lineId)) line(lineId).neu += n;
  }
  const oldTotal = [...lines.values()].reduce((a, l) => a + l.old, 0);
  const matched = [...lines.values()].reduce((a, l) => a + l.matched, 0);
  const newTotal = [...lines.values()].reduce((a, l) => a + l.neu, 0);
  const ratio = oldTotal ? matched / oldTotal : null;
  const pct = (r: number) => `${(r * 100).toFixed(1)}%`;
  const skip =
    b.operator_id === 'op-korail'
      ? '코레일 부분 — 코레일 운행정보 파일이 원천(ST-43)'
      : ratio === null
        ? '대조할 옛 역별 시간표 없음 — 완전성을 확인할 수 없음'
        : ratio < minRatio
          ? `일부만 있음 — 완전성 ${pct(ratio)} < 기준 ${pct(minRatio)}`
          : null;
  return {
    operator_id: b.operator_id,
    ratio,
    old_total: oldTotal,
    matched,
    new_total: newTotal,
    lines: [...lines.values()].sort((a, b2) => b2.old - a.old || a.line_id.localeCompare(b2.line_id)),
    skip,
  };
}

export function completenessMarkdown(c: Completeness, minRatio: number): string {
  const pct = (r: number | null) => (r === null ? '-' : `${(r * 100).toFixed(1)}%`);
  return [
    '## 표준데이터 완전성(ST-43)',
    '',
    `- 옛 역별 시간표 발차 ${c.old_total} 중 새 자료로 채워지는 수 ${c.matched} → **완전성 ${pct(c.ratio)}** (기준 ${pct(minRatio)}). 새 자료 정차(운영 노선) ${c.new_total}.`,
    c.skip ? `- **${c.skip} — 건너뜀**(이 판은 쓰지 않는다)` : '- 기준 이상 — 이 판을 쓴다.',
    '',
    '| 노선 | 옛 | 채움 | 새 | 비율 |',
    '|---|---:|---:|---:|---:|',
    ...c.lines.map(
      (l) =>
        `| ${l.line_name} (${l.line_id}) | ${l.old} | ${l.matched} | ${l.neu} | ${pct(l.old ? l.matched / l.old : null)} |`,
    ),
    '',
  ].join('\n');
}
