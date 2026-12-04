/**
 * 계획 화면 규칙(순수 함수 — test/plans.test.ts).
 * - 단계 진행 띠(06 문서 4-1절, 0013): 추진 방식별 칸(STAGE_TRACK) — 칸마다 도달 연도(단계 이력 중 '도달'), 현재 칸,
 *   기대 일정이 있는 앞 칸("예정"). 띠에 없는 단계에 도달했으면 진행도 자리에 끼워 넣는다
 * - 목록 필터(06 문서 2절 `/plans/`: 차수·구분·단계·권역·범위) — 기존 사이트 기본 차수는 제4차 국가철도망(legacy site-structure 1절)
 */
import {
  codeLabel,
  formatFuzzy,
  PLAN_STAGE_PROGRESS,
  STAGE_TRACK,
  stageLabel as contractStageLabel,
  type Code,
  type FuzzyDate,
  type PublicPlanListItem,
} from '@k-raildex/contracts';
import { STAGE_GROUP, type StageGroup } from '@k-raildex/ui/tokens';

type Stage = Code<'planStage'>;
type Delivery = Code<'planDelivery'>;

/** 추진 방식별 진행 띠 칸 순서(구상 → 개통). 방식이 없으면 재정 철도. 추가검토·폐기·휴면은 띠 밖 */
export function stageTrack(delivery: Delivery | null | undefined): readonly Stage[] {
  return STAGE_TRACK[delivery ?? 'public'];
}

/** 띠 칸에 쓰는 짧은 이름(도시철도는 같은 코드에 다른 이름 — stripLabel) */
const STAGE_STRIP_LABEL: Readonly<Record<Stage, string>> = {
  review_listed: '추가검토',
  concept: '구상',
  plan_listed: '계획 반영',
  private_proposal: '민간제안',
  prefeasibility: '사전타당성',
  feasibility: '예비타당성',
  pfi_test: '적격성조사',
  strategic_eia: '전략환경',
  basic_plan: '기본계획',
  third_party_notice: '제3자 공고',
  negotiator: '협상대상자',
  concession: '실시협약',
  basic_design: '기본설계',
  eia: '환경영향',
  detail_design: '실시설계',
  implementation_approved: '실시계획 승인',
  construction: '공사',
  trial_run: '시운전',
  opened: '개통',
  abandoned: '폐기',
  dormant: '휴면',
};

export type StripState = 'done' | 'current' | 'expected' | 'todo';

/** 띠 칸 짧은 이름. 도시철도는 방식별 이름(contracts stageLabel)이 다르면 그것 */
export function stripLabel(stage: Stage, delivery?: Delivery | null): string {
  if (delivery === 'urban') {
    const own = contractStageLabel(stage, delivery);
    if (own !== codeLabel('planStage', stage)) return own;
  }
  return STAGE_STRIP_LABEL[stage];
}

export interface StripCell {
  stage: Stage;
  n: number;
  label: string;
  /** 긴 이름(추진 방식별 — title·화면 읽기용) */
  title: string;
  state: StripState;
  /** 도달 연도(단계 이력) 또는 기대 연도("2027 예정") */
  year: string | null;
}

interface StageEventLike {
  stage: Stage;
  kind: string;
  date: FuzzyDate | null;
}
interface MilestoneLike {
  stage: Stage;
  expected: FuzzyDate | null;
}

const yearOf = (f: FuzzyDate | null | undefined) => (f?.value ? f.value.slice(0, 4) : null);

/**
 * 진행 띠. 칸 = 추진 방식의 STAGE_TRACK + (띠에 없지만 현재 단계이거나 도달한 단계 — 진행도 자리에 끼움).
 * 현재 단계 = stage(추가검토·폐기·휴면이면 도달 이력 중 가장 높은 단계까지만 done, 현재 칸 없음).
 * 같은 진행도 칸(예: 기본계획·제3자 제안공고)은 현재 단계만 current, 나머지는 도달했으면 done.
 * 도달 연도는 가장 이른 '도달' 이력('미확보'는 도달이 아님), 현재 단계 뒤 칸은 기대 일정(milestones)이 있으면 expected.
 */
export function stageStrip(
  stage: Stage | null,
  events: readonly StageEventLike[],
  milestones: readonly MilestoneLike[],
  delivery: Delivery | null = null,
): StripCell[] {
  const reached = new Map<Stage, string>();
  for (const e of events) {
    if (e.kind !== 'reached') continue;
    const y = yearOf(e.date);
    if (!y) {
      if (!reached.has(e.stage)) reached.set(e.stage, '');
      continue;
    }
    const prev = reached.get(e.stage);
    if (!prev || y < prev) reached.set(e.stage, y);
  }
  const stopped = !stage || PLAN_STAGE_PROGRESS[stage] < 0;
  const cur = stopped
    ? Math.max(-1, ...[...reached.keys()].map((s) => PLAN_STAGE_PROGRESS[s]).filter((n) => n >= 0))
    : PLAN_STAGE_PROGRESS[stage];
  const expected = new Map<Stage, string>();
  for (const m of milestones) {
    const y = yearOf(m.expected);
    if (y && !expected.has(m.stage)) expected.set(m.stage, y);
  }
  // 띠 칸: 방식의 칸 + 띠 밖 단계(현재·도달) — 같은 진행도 칸 뒤에 끼운다
  const track = [...stageTrack(delivery)];
  const extra = [...(stopped ? [] : [stage]), ...reached.keys()].filter(
    (s): s is Stage => s != null && PLAN_STAGE_PROGRESS[s] >= 0,
  );
  for (const s of extra) {
    if (track.includes(s)) continue;
    const p = PLAN_STAGE_PROGRESS[s];
    const at = track.findIndex((t) => PLAN_STAGE_PROGRESS[t] > p);
    track.splice(at < 0 ? track.length : at, 0, s);
  }
  return track.map((s, i) => {
    const p = PLAN_STAGE_PROGRESS[s];
    let state: StripState;
    if (p < cur || (stopped && p === cur)) state = 'done';
    else if (p === cur) state = s === stage ? 'current' : reached.has(s) ? 'done' : 'todo';
    else state = expected.has(s) ? 'expected' : 'todo';
    const year = state === 'expected' ? `${expected.get(s)} 예정` : reached.get(s) ? (reached.get(s) as string) : null;
    return { stage: s, n: i + 1, label: stripLabel(s, delivery), title: contractStageLabel(s, delivery), state, year };
  });
}

/** 띠 밖 상태(추가검토·폐기·휴면) — 띠 아래 안내로 보인다 */
export function stripOutsideStage(stage: Stage | null): Stage | null {
  return stage && PLAN_STAGE_PROGRESS[stage] < 0 ? stage : null;
}

// ------------------------------------------------------------------ 최초 추진 근거·사업 수치(0013)

export interface OriginLike {
  item_id: string;
  program_id: string;
  program_name_ko: string;
  item_label: string | null;
  notice_number: string | null;
  notice_date: FuzzyDate | null;
}

/** "제4차 국가철도망 구축계획(제2021-936호, 2021-07-05)" — 고시 번호·날짜가 없으면 괄호를 줄인다 */
export function originProgramText(o: OriginLike): string {
  const notice = [o.notice_number, o.notice_date?.value ? formatFuzzy(o.notice_date) : null].filter(Boolean).join(', ');
  return notice ? `${o.program_name_ko}(${notice})` : o.program_name_ko;
}

interface MetricLike {
  kind: Code<'planMetricKind'>;
  value: number;
  as_of: FuzzyDate | null;
  source_id: string;
}

/** 종류별 가장 늦은 기준 시점의 값(기준 시점 없는 값은 가장 앞선 것으로 본다) */
export function latestMetrics<M extends MetricLike>(metrics: readonly M[]): Map<M['kind'], M> {
  const out = new Map<M['kind'], M>();
  for (const m of metrics) {
    const prev = out.get(m.kind);
    if (!prev || (m.as_of?.value ?? '') >= (prev.as_of?.value ?? '')) out.set(m.kind, m);
  }
  return out;
}

/** 공정률 "25.4%" */
export function fmtPercent(v: number): string {
  return `${Number(v.toFixed(1)).toLocaleString('ko-KR')}%`;
}

/** 사업기간 "2014~2029년" — 한쪽만 있으면 "2014년~"·"~2029년" */
export function fmtPeriod(start: number | null | undefined, end: number | null | undefined): string | null {
  if (start == null && end == null) return null;
  if (start == null) return `~${end}년`;
  if (end == null) return `${start}년~`;
  return `${start}~${end}년`;
}

/** 조사 결과 "B/C 0.76 · AHP 0.453"(없으면 null) */
export function studyResultText(e: { bc?: number | null; ahp?: number | null }): string | null {
  const parts = [e.bc != null ? `B/C ${e.bc}` : null, e.ahp != null ? `AHP ${e.ahp}` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

// ------------------------------------------------------------------ 목록 필터

/** 기존 사이트 기본 차수(제4차 국가철도망, legacy `national_rail_4` → Q69 A `pp-national-rail-4`) */
export const DEFAULT_PROGRAM = 'pp-national-rail-4';

export type StageFilter = StageGroup | 'all';
export const STAGE_FILTERS: readonly StageFilter[] = ['all', 'early', 'study', 'design', 'build', 'open', 'stopped'];
export const STAGE_FILTER_LABEL: Record<StageFilter, string> = {
  all: '전체',
  early: '구상·계획 반영',
  study: '타당성 조사',
  design: '기본계획·설계',
  build: '공사·시운전',
  open: '개통',
  stopped: '폐기·휴면',
};

export function stageGroupOf(stage: Stage | null): StageGroup | null {
  return stage ? STAGE_GROUP[stage] : null;
}

/** 상위 계획 고르기: 'all'(모든 계획) 또는 고른 상위 계획 id 들(합집합 — 사용자 결정 2026-12-04, 설계 plan-program-page 6절) */
export type ProgramSel = 'all' | readonly string[];

/**
 * `?program=` 읽기: 쉼표로 이은 값(`a,b`)과 되풀이 값(`program=a&program=b` — JS 없는 체크 목록 폼)을 함께 받는다.
 * 허용 목록(`allowed`, 표시 순서) 밖의 값은 버리고 그 순서로 정렬·중복 제거. `all` 이 있으면 'all', 남은 것이 없으면 기본값.
 */
export function parseProgramParam(
  v: string | readonly string[] | undefined,
  allowed: readonly string[],
  fallback: ProgramSel,
): ProgramSel {
  const raw = (typeof v === 'string' ? [v] : (v ?? [])).flatMap((x) => x.split(',')).map((x) => x.trim());
  if (raw.includes('all')) return 'all';
  const picked = allowed.filter((id) => id !== 'all' && raw.includes(id));
  return picked.length ? picked : fallback;
}

/** 주소에 쓰는 값(쉼표로 잇기) */
export function programParam(sel: ProgramSel): string {
  return sel === 'all' ? 'all' : sel.join(',');
}

const asSel = (program: string | ProgramSel): ProgramSel =>
  program === 'all' ? 'all' : typeof program === 'string' ? [program] : program;

/** 반영 행이 고른 상위 계획의 것인지 */
export function refInPrograms(r: { program_id: string }, program: string | ProgramSel): boolean {
  const sel = asSel(program);
  return sel === 'all' || sel.includes(r.program_id);
}

export interface PlanFilter {
  /** 'all', 상위 계획 id 하나 또는 여럿(합집합) */
  program: string | ProgramSel;
  /** 'all' 또는 planRefClass(고른 상위 계획 안의 구분) */
  cls: string;
  stage: StageFilter;
  area: string;
  scope: string;
}

type PlanLike = Pick<PublicPlanListItem, 'refs' | 'stage' | 'areas' | 'scope'>;

/** 고른 상위 계획 가운데 하나 이상에 실린 사업(합집합) */
export function planInProgram(p: Pick<PlanLike, 'refs'>, program: string | ProgramSel): boolean {
  return asSel(program) === 'all' || p.refs.some((r) => refInPrograms(r, program));
}

/** 구분 일치: 고른 상위 계획의 반영 행 가운데 그 구분이 있으면, 전체면 아무 반영 행 */
export function planClassMatches(p: Pick<PlanLike, 'refs'>, program: string | ProgramSel, cls: string): boolean {
  if (cls === 'all') return true;
  return p.refs.some((r) => refInPrograms(r, program) && r.class === cls);
}

export function planMatches(p: PlanLike, f: PlanFilter, areaMatches: (areas: readonly string[], a: string) => boolean) {
  return (
    planInProgram(p, f.program) &&
    planClassMatches(p, f.program, f.cls) &&
    (f.stage === 'all' || stageGroupOf(p.stage) === f.stage) &&
    (f.scope === 'all' || p.scope === f.scope) &&
    areaMatches(p.areas, f.area)
  );
}

/** 정렬: 단계 진행도 높은 것 먼저(개통 제외는 앞), 같으면 이름 */
export function comparePlans(a: PublicPlanListItem, b: PublicPlanListItem): number {
  const pa = a.stage_progress < 0 ? -2 : a.stage_progress === PLAN_STAGE_PROGRESS.opened ? -1 : a.stage_progress;
  const pb = b.stage_progress < 0 ? -2 : b.stage_progress === PLAN_STAGE_PROGRESS.opened ? -1 : b.stage_progress;
  return pb - pa || a.name_ko.localeCompare(b.name_ko, 'ko');
}

/** 상위 계획 탭 묶음(기존 Q96: 국가철도망 / 시·도 도시철도망 / 기타) */
export function programGroupOf(kind: string): 'national_rail' | 'metro_network' | 'other' {
  return kind === 'national_rail' ? 'national_rail' : kind === 'metro_network' ? 'metro_network' : 'other';
}
export const PROGRAM_GROUP_LABEL = { national_rail: '국가철도망', metro_network: '시·도 도시철도망', other: '기타' };

/** 단계 이름(추진 방식별 — 도시철도·민간투자는 이름이 다를 수 있다). 없으면 '단계 미확인' */
export function stageLabel(s: Stage | null, delivery?: Delivery | null): string {
  return s ? contractStageLabel(s, delivery) : '단계 미확인';
}

// ------------------------------------------------------------------ 반영 항목 계보(0009 PL)

type Lineage = Code<'planItemLineage'>;
type ItemClass = Code<'planRefClass'>;

/**
 * 상위 계획 페이지의 항목 묶음 = 문서 표기(class) 그대로(사용자 결정 2026-12-04, 0011): 신규·이월(원문 "*")·기 시행·추가검토.
 * 계보(lineage)는 묶음을 바꾸지 않고 항목 옆 한 줄로만 보인다.
 */
export type ProgramItemGroup = ItemClass;

export const PROGRAM_ITEM_GROUPS: readonly { key: ProgramItemGroup; title: string; sub: string }[] = [
  { key: 'new', title: '신규 사업', sub: '이 계획에 신규사업으로 실린 사업' },
  { key: 'carried', title: '이월 사업', sub: '원문이 앞 회차 계획에 기포함으로 표시한 사업(*)' },
  { key: 'continued', title: '기 시행 사업', sub: '계획 수립 때 이미 시행 중인 사업' },
  { key: 'review', title: '추가검토 사업', sub: '여건 변화에 따라 추진을 검토하는 사업' },
];

/** 항목 묶음: 문서 표기(class) */
export function programItemGroup(cls: ItemClass): ProgramItemGroup {
  return cls;
}

/** 원문 표의 사업명 = 노선명 + 사업구간 + 사업내용(원문이 따로 쓴 사업명 title 이 있으면 그것) */
export function programItemName(it: {
  title: string | null;
  line_name: string | null;
  section: string | null;
  content: string | null;
}): string {
  if (it.title) return it.title;
  return [it.line_name, it.section, it.content].filter((x) => x && x !== '-').join(' ') || '—';
}

interface ItemLike {
  class: ItemClass;
  direction_no: number | null;
}
interface DirectionLike {
  no: number;
  name: string;
}

export interface DirectionCountRow {
  /** 추진방향 번호. null = 추가검토 줄 또는 추진방향 미지정 줄(key 로 구분) */
  no: number | null;
  key: string;
  name: string;
  new: number;
  carried: number;
  continued: number;
  total: number;
}

export interface DirectionSummary {
  rows: DirectionCountRow[];
  /** 추진방향 미지정(추가검토 아님) — 드묾. 없으면 null */
  unassigned: DirectionCountRow | null;
  review: number;
  total: { new: number; carried: number; continued: number; review: number; all: number };
}

/** 추진방향 × (신규·이월·기 시행) 건수 + 추가검토 건수 — 상위 계획 페이지 요약 표(설계 4절, nrp4-projects "건수" 표) */
export function directionSummary(items: readonly ItemLike[], directions: readonly DirectionLike[]): DirectionSummary {
  const known = new Set(directions.map((d) => d.no));
  const count = (pred: (it: ItemLike) => boolean, key: string, no: number | null, name: string): DirectionCountRow => {
    const rs = items.filter((it) => it.class !== 'review' && pred(it));
    const c = (k: ItemClass) => rs.filter((it) => it.class === k).length;
    return { no, key, name, new: c('new'), carried: c('carried'), continued: c('continued'), total: rs.length };
  };
  const rows = [...directions]
    .sort((a, b) => a.no - b.no)
    .map((d) => count((it) => it.direction_no === d.no, `d-${d.no}`, d.no, d.name));
  const un = count(
    (it) => it.direction_no == null || !known.has(it.direction_no),
    'unassigned',
    null,
    '추진방향 미지정',
  );
  const review = items.filter((it) => it.class === 'review').length;
  const all = [...rows, un];
  const sum = (k: 'new' | 'carried' | 'continued') => all.reduce((n, r) => n + r[k], 0);
  return {
    rows,
    unassigned: un.total ? un : null,
    review,
    total: { new: sum('new'), carried: sum('carried'), continued: sum('continued'), review, all: items.length },
  };
}

export interface FromItem {
  item_id: string;
  program_id: string;
  program_short: string | null;
  section: string | null;
  title: string | null;
}

/** 계보 구분 짧은 말(L6) — 처음 실림·앞 항목 없음은 null. 앞 회차 항목은 화면이 「구간」 링크로 붙인다 */
export function lineageText(lineage: Lineage | null, from: readonly FromItem[]): string | null {
  if (!lineage || lineage === 'first' || from.length === 0) return null;
  switch (lineage) {
    case 'carried':
      return '이월';
    case 'reappeared':
      return '재등장(회차 건너뜀)';
    case 'split_from':
      return '분리';
    case 'merged_from':
      return '통합';
    case 'succeeded_from':
      return '승계';
    default:
      return null;
  }
}

/** 앞 회차 항목 링크 글자: "1차 「평택-원주」" */
export function fromItemLabel(f: FromItem): string {
  return `${f.program_short ?? f.program_id} 「${f.title ?? f.section ?? '—'}」`;
}
