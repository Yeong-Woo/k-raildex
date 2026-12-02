/**
 * 표준데이터 운행정보 완전성 검사(ST-43): 기관별 판(kric_std_ops)의 정차 수를 옛 역별 시간표(timetable_set/entry) 발차 수와 대조한다.
 * - 대조 단위 = (노선, 역 그룹, 요일 구분 평일·토요일·휴일). 평일 = 수요일 비트, 휴일 = 일요일·공휴일 비트(보고서 7절과 같은 규칙).
 * - 옛 세트는 판 운영기관이 운영하는 노선(line_operator role operator)의 정거장에 걸린 것. 방향은 보지 않는다(방향 정의가 다르다).
 * - 비율 = Σ min(새, 옛) / Σ 옛.
 * - 옛 시간표가 없는 기관(광주·부산·대구 등 — 옛 역별 시간표는 수도권뿐)은 **자체 기준**(2026-12-02 사용자 결정)으로 본다:
 *   평일 열차가 ① 운영 노선의 운영 중 여객 정거장 90% 이상(기준 비율)에 서고 ② 가장 붐비는 정거장에서 첫차~막차가 15시간 이상이며
 *   ③ 그 사이 가장 긴 발차 간격이 40분 이하. 일부 열차만 든 자료는 ②·③에서 걸린다.
 *   하루는 원으로 본다 — 가장 긴 간격 하나는 밤 휴지로 보고 뺀다(자정 넘긴 막차 때문에 간격이 290분으로 잡히던 결함, 2026-12-02).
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

/** 옛 시간표가 없을 때의 자체 기준 */
export interface InternalCheck {
  coverage: number;
  span_hours: number;
  max_gap_min: number;
  ok: boolean;
}

export const INTERNAL_MIN_SPAN_HOURS = 15;
export const INTERNAL_MAX_GAP_MIN = 40;

export function internalCheck(b: BuiltEdition, net: TrainNetwork, opLines: string[], minRatio: number): InternalCheck {
  const want = new Set<string>();
  for (const ls of net.lineStations.values())
    if (opLines.includes(ls.line_id) && ls.status === 'operating' && !ls.non_passenger) want.add(ls.id);
  const deps = new Map<string, number[]>();
  for (const t of b.trips) {
    if (!(t.days & 4)) continue; // 평일(수요일 비트)
    for (const s of t.stops) {
      if (!s.line_station_id) continue;
      const sec = s.dep_sec ?? s.arr_sec;
      if (sec == null) continue;
      (deps.get(s.line_station_id) ?? deps.set(s.line_station_id, []).get(s.line_station_id)!).push(sec);
    }
  }
  const covered = [...want].filter((id) => deps.has(id)).length;
  const coverage = want.size ? covered / want.size : 0;
  const busiest = [...deps.values()].sort((a, c) => c.length - a.length)[0] ?? [];
  // 하루를 원으로 본다(2026-12-02): 자정을 넘긴 막차(00:10)와 첫차(05:00) 사이는 "밤 휴지"이지 빠진 열차가 아니다.
  // 시각을 24시간으로 접어 정렬하고, 가장 긴 간격 하나(밤 휴지)를 뺀 나머지에서 운행 시간대와 최대 발차 간격을 잰다.
  const sorted = [...new Set(busiest.map((x) => ((x % 86400) + 86400) % 86400))].sort((a, c) => a - c);
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) gaps.push(sorted[i]! - sorted[i - 1]!);
  if (sorted.length > 1) gaps.push(sorted[0]! + 86400 - sorted[sorted.length - 1]!);
  gaps.sort((a, c) => c - a);
  const night = gaps[0] ?? 86400;
  const span = sorted.length > 1 ? (86400 - night) / 3600 : 0;
  const maxGapMin = gaps.length > 1 ? gaps[1]! / 60 : Infinity;
  return {
    coverage,
    span_hours: span,
    max_gap_min: maxGapMin,
    ok: coverage >= minRatio && span >= INTERNAL_MIN_SPAN_HOURS && maxGapMin <= INTERNAL_MAX_GAP_MIN,
  };
}

export interface Completeness {
  operator_id: string;
  /** 옛 시간표가 없을 때의 자체 기준 결과(있으면 ratio 는 null) */
  internal: InternalCheck | null;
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
  const internal = ratio === null ? internalCheck(b, net, opLines, minRatio) : null;
  const skip =
    b.operator_id === 'op-korail'
      ? '코레일 부분 — 코레일 운행정보 파일이 원천(ST-43)'
      : internal
        ? internal.ok
          ? null
          : `일부만 있음(자체 기준) — 정거장 포함 ${pct(internal.coverage)}, 운행 시간대 ${internal.span_hours.toFixed(1)}시간, 최대 간격 ${Number.isFinite(internal.max_gap_min) ? internal.max_gap_min.toFixed(0) : '∞'}분`
        : ratio === null
          ? '대조할 옛 역별 시간표 없음 — 완전성을 확인할 수 없음'
          : ratio < minRatio
            ? `일부만 있음 — 완전성 ${pct(ratio)} < 기준 ${pct(minRatio)}`
            : null;
  return {
    operator_id: b.operator_id,
    internal,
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
    ...(c.internal
      ? [
          `- 옛 역별 시간표가 없어 **자체 기준**: 평일 정거장 포함 ${pct(c.internal.coverage)}(기준 ${pct(minRatio)}) · 가장 붐비는 정거장 운행 시간대 ${c.internal.span_hours.toFixed(1)}시간(기준 ${INTERNAL_MIN_SPAN_HOURS}) · 최대 발차 간격 ${Number.isFinite(c.internal.max_gap_min) ? c.internal.max_gap_min.toFixed(0) : '∞'}분(기준 ${INTERNAL_MAX_GAP_MIN}).`,
        ]
      : []),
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
