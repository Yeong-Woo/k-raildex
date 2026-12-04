/**
 * 계산 규칙의 TS 구현 — DB 뷰(0013)와 같은 결과(교차 시험으로 보장). 관리 앱의 실시간 미리 보기에 쓴다.
 */
import { compareFuzzy, fuzzyFrom, PLAN_STAGE_PROGRESS, type Code, type FuzzyDate } from '@k-raildex/contracts';

type Stage = Code<'planStage'>;
type Status = Code<'status'>;

export interface StageEventLike {
  stage: Stage;
  kind: Code<'planStageEventKind'>;
  date: FuzzyDate;
}

const isTerminal = (e: StageEventLike) =>
  e.kind === 'dormant' || (e.kind === 'reached' && (e.stage === 'abandoned' || e.stage === 'dormant'));

/** 현재 단계: reached 최고 진행도 / withdrawn 직전 단계 / dormant 휴면 / abandoned 폐기(이후 reached 로 되살림) */
export function currentStage(events: StageEventLike[], override: Stage | null = null): Stage | null {
  if (override) return override;
  const sorted = events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => {
      const fa = fuzzyFrom(a.e.date);
      const fb = fuzzyFrom(b.e.date);
      if (fa !== fb) {
        if (fa === null) return 1;
        if (fb === null) return -1;
        return fa < fb ? -1 : 1;
      }
      // 같은 날짜: 폐기·휴면(reached abandoned·dormant, kind dormant)은 진행 단계 뒤(0018)
      const ta = isTerminal(a.e) ? 1 : 0;
      const tb = isTerminal(b.e) ? 1 : 0;
      if (ta !== tb) return ta - tb;
      const pa = PLAN_STAGE_PROGRESS[a.e.stage];
      const pb = PLAN_STAGE_PROGRESS[b.e.stage];
      return pa !== pb ? pa - pb : a.i - b.i;
    })
    .map((x) => x.e);
  // 0013: 현재 단계 = 진행도가 가장 높은 도달 이력의 단계(같으면 나중 것) — DB plan_current_stage 와 같은 규칙.
  // 미확보(not_passed)는 기록만, 철회는 그보다 앞선 도달 이력 가운데 가장 높은 것으로 돌아간다(없으면 구상)
  let best = -1;
  let cur: Stage | null = null;
  let reached: { stage: Stage; p: number }[] = [];
  for (const e of sorted) {
    const p = PLAN_STAGE_PROGRESS[e.stage];
    if (e.kind === 'reached') {
      if (e.stage === 'abandoned') cur = 'abandoned';
      else if (e.stage === 'dormant') cur = 'dormant';
      else {
        reached.push({ stage: e.stage, p });
        if (p >= best) {
          best = p;
          cur = e.stage;
        }
      }
    } else if (e.kind === 'withdrawn') {
      let found: { stage: Stage; p: number } | null = null;
      for (let i = reached.length - 1; i >= 0; i--) {
        const r = reached[i]!;
        if (r.p < p && (!found || r.p > found.p)) found = r;
      }
      best = found ? found.p : 0;
      cur = found ? found.stage : 'concept';
      reached = reached.filter((r) => r.p < p);
    } else if (e.kind === 'dormant') {
      cur = 'dormant';
    }
  }
  return cur;
}

export interface MilestoneLike {
  stage: Stage;
  expected: FuzzyDate;
  as_of: FuzzyDate | null;
}

/** 개통 목표 = opened 기대 일정 중 발표 시점(as_of)이 가장 최근인 것(같으면 나중에 넣은 것) */
export function targetOpen(milestones: MilestoneLike[]): FuzzyDate | null {
  let best: { m: MilestoneLike; i: number } | null = null;
  milestones.forEach((m, i) => {
    if (m.stage !== 'opened') return;
    if (!best) {
      best = { m, i };
      return;
    }
    const c = compareFuzzy(m.as_of, best.m.as_of);
    // as_of 가 늦을수록 우선, 미상은 뒤
    const later = fuzzyFrom(m.as_of) !== null && (fuzzyFrom(best.m.as_of) === null || c > 0);
    if (later || (c === 0 && i > best.i)) best = { m, i };
  });
  return best ? (best as { m: MilestoneLike }).m.expected : null;
}

export interface LineStationLike {
  status: Status;
  opened: FuzzyDate | null;
  closed: FuzzyDate | null;
}

export interface StationStatusResult {
  status: Status | null;
  opened: FuzzyDate | null;
  closed: FuzzyDate | null;
}

const STATUS_PRIORITY: Status[] = ['operating', 'suspended', 'under_construction', 'planned', 'closed', 'abandoned'];

/** 역 상태·개통·폐지 = 정거장에서(가장 이른 개통, 모두 폐지면 가장 늦은 폐지). 정거장이 없으면 단독 값 */
export function stationStatus(lineStations: LineStationLike[], own: StationStatusResult): StationStatusResult {
  if (lineStations.length === 0) return own;
  const status = STATUS_PRIORITY.find((s) => lineStations.some((x) => x.status === s)) ?? 'abandoned';
  const opened =
    lineStations
      .map((x) => x.opened)
      .filter((d): d is FuzzyDate => d != null)
      .sort(compareFuzzy)[0] ?? null;
  let closed: FuzzyDate | null = null;
  if (lineStations.every((x) => x.status === 'closed' || x.status === 'abandoned')) {
    const cl = lineStations.map((x) => x.closed).filter((d): d is FuzzyDate => d != null);
    closed = cl.sort((a, b) => compareFuzzy(b, a))[0] ?? null;
  }
  return { status, opened, closed };
}

// ---------------------------------------------------------------------------
// LG(0064): 노선 상태·표시 선형 고르기 — v_line_status·v_line_shape 와 같은 규칙(교차 시험 lg-views.test.ts)
// ---------------------------------------------------------------------------

export interface BuildLinkLike {
  /** 계획-노선 역할 */
  role: Code<'planLineRole'>;
  /** 안 탈락(날짜가 있으면 탈락) */
  dropped: FuzzyDate | null;
  /** 계획 현재 단계(없으면 null) */
  planStage: Stage | null;
}

/** 노선 상태(LG-2): 저장값이 있으면 그것, 비었으면 신설·연장 연결 중 살아 있는(미탈락·계획 폐기 아님) 것이 있으면 planned, 없으면 abandoned */
export function lineStatus(stored: Status | null, links: BuildLinkLike[]): Status {
  if (stored) return stored;
  const alive = links.some(
    (l) => (l.role === 'new' || l.role === 'extends') && l.dropped == null && l.planStage !== 'abandoned',
  );
  return alive ? 'planned' : 'abandoned';
}

/** 노선 선형 출처 기본 우선순위(LG-9) */
export const LINE_GEOMETRY_PRIORITY: readonly Code<'lineGeometrySource'>[] = [
  'osm',
  'osm_construction',
  'official',
  'traced',
  'osm_proposed',
  'schematic',
];

/** 표시 선형 출처 고르기: 수동 지정이 후보에 있으면 그것, 아니면 기본 우선순위의 첫 후보. 후보가 없으면 null */
export function pickLineShape(
  candidates: readonly Code<'lineGeometrySource'>[],
  manual: Code<'lineGeometrySource'> | null,
): { source: Code<'lineGeometrySource'>; manual: boolean } | null {
  if (manual && candidates.includes(manual)) return { source: manual, manual: true };
  const source = LINE_GEOMETRY_PRIORITY.find((s) => candidates.includes(s));
  return source ? { source, manual: false } : null;
}
