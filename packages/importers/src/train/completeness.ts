/**
 * 표준데이터 운행정보 완전성 검사(ST-43): 기관별 판(kric_std_ops)이 그 기관 노선의 하루 운행을 온전히 담았는지 본다.
 * - 처음에는 옛 역별 시간표(timetable_set/entry) 발차 수와 대조했다. 옛 표는 0084 에서 없앴고(2026-12-03), 이제 **자체 기준**만 쓴다
 *   (2026-12-02 사용자 결정): 평일 열차가 ① 운영 노선의 운영 중 여객 정거장 90% 이상(기준 비율)에 서고 ② 가장 붐비는 정거장에서
 *   첫차~막차가 15시간 이상이며 ③ 그 사이 가장 긴 발차 간격이 40분 이하. 일부 열차만 든 자료는 ②·③에서 걸린다.
 *   하루는 원으로 본다 — 가장 긴 간격 하나는 밤 휴지로 보고 뺀다(자정 넘긴 막차 때문에 간격이 290분으로 잡히던 결함, 2026-12-02).
 * - 코레일 부분(op-korail)은 항상 건너뛴다(코레일 자료가 원천). 기준(기본 0.9) 미달도 건너뛴다 — 미리 보기·--apply 같은 규칙.
 */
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
  /** 이 노선 정거장의 정차 수(요일 구분별 합) */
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
  internal: InternalCheck;
  new_total: number;
  lines: CompletenessLine[];
  /** 쓰지 않음(건너뜀) 이유 — null 이면 씀 */
  skip: string | null;
}

export function stdCompleteness(
  b: BuiltEdition,
  net: TrainNetwork,
  minRatio: number = DEFAULT_MIN_COMPLETENESS,
): Completeness {
  const opLines = [...net.lineOperators].filter(([, ops]) => ops.includes(b.operator_id)).map(([l]) => l);
  const lines = new Map<string, CompletenessLine>();
  for (const t of b.trips)
    for (const s of t.stops) {
      const ls = s.line_station_id ? net.lineStations.get(s.line_station_id) : undefined;
      if (!ls || !opLines.includes(ls.line_id)) continue;
      const l =
        lines.get(ls.line_id) ??
        lines
          .set(ls.line_id, { line_id: ls.line_id, line_name: net.lineNames.get(ls.line_id) ?? ls.line_id, neu: 0 })
          .get(ls.line_id)!;
      for (const [, bit] of DAY_BITS) if (t.days & bit) l.neu += 1;
    }
  const pct = (r: number) => `${(r * 100).toFixed(1)}%`;
  const internal = internalCheck(b, net, opLines, minRatio);
  const skip =
    b.operator_id === 'op-korail'
      ? '코레일 부분 — 코레일 운행정보 파일이 원천(ST-43)'
      : internal.ok
        ? null
        : `일부만 있음(자체 기준) — 정거장 포함 ${pct(internal.coverage)}, 운행 시간대 ${internal.span_hours.toFixed(1)}시간, 최대 간격 ${Number.isFinite(internal.max_gap_min) ? internal.max_gap_min.toFixed(0) : '∞'}분`;
  return {
    operator_id: b.operator_id,
    internal,
    new_total: [...lines.values()].reduce((a, l) => a + l.neu, 0),
    lines: [...lines.values()].sort((a, b2) => b2.neu - a.neu || a.line_id.localeCompare(b2.line_id)),
    skip,
  };
}

export function completenessMarkdown(c: Completeness, minRatio: number): string {
  const pct = (r: number) => `${(r * 100).toFixed(1)}%`;
  return [
    '## 표준데이터 완전성(ST-43)',
    '',
    `- 자체 기준: 평일 정거장 포함 ${pct(c.internal.coverage)}(기준 ${pct(minRatio)}) · 가장 붐비는 정거장 운행 시간대 ${c.internal.span_hours.toFixed(1)}시간(기준 ${INTERNAL_MIN_SPAN_HOURS}) · 최대 발차 간격 ${Number.isFinite(c.internal.max_gap_min) ? c.internal.max_gap_min.toFixed(0) : '∞'}분(기준 ${INTERNAL_MAX_GAP_MIN}). 정차(운영 노선) ${c.new_total}.`,
    c.skip ? `- **${c.skip} — 건너뜀**(이 판은 쓰지 않는다)` : '- 기준 이상 — 이 판을 쓴다.',
    '',
    '| 노선 | 정차 |',
    '|---|---:|',
    ...c.lines.map((l) => `| ${l.line_name} (${l.line_id}) | ${l.neu} |`),
    '',
  ].join('\n');
}
