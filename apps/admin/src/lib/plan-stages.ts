/**
 * 계획 사업 단계 편집용 순수 규칙(0013, docs/design/plan-stage-procedure.md 3~7절):
 * 추진 방식별 진행 띠·단계 선택지 묶음·다음 단계·목록 필터 순서.
 */
import {
  codeLabel,
  codes,
  PLAN_STAGE_PROGRESS,
  RECORDED_PLAN_STAGES,
  STAGE_TRACK,
  stageLabel,
  type Code,
} from '@k-raildex/contracts';

type Stage = Code<'planStage'>;
type RecStage = Code<'planStageRecorded'>;
type Delivery = Code<'planDelivery'>;

/** B/C·AHP·미확보를 쓸 수 있는 타당성 조사 단계(contracts planStageEventSchema 와 같음) */
const STUDY_STAGES: ReadonlySet<Stage> = new Set<Stage>(['prefeasibility', 'feasibility', 'pfi_test']);
export const isStudyStage = (s: Stage | null | undefined): boolean => !!s && STUDY_STAGES.has(s);

const progress = (s: Stage) => PLAN_STAGE_PROGRESS[s];
const byProgress = <S extends Stage>(list: readonly S[]): S[] =>
  list
    .map((s, i) => ({ s, i }))
    .sort((a, b) => progress(a.s) - progress(b.s) || a.i - b.i)
    .map((x) => x.s);

const trackOf = (delivery: Delivery | null | undefined) => STAGE_TRACK[delivery ?? 'public'];

/**
 * 진행 띠: 추진 방식의 띠(방식이 없으면 재정 철도) + 띠 밖인데 도달한 단계를 진행도 자리에 끼운다
 * (같은 진행도면 띠 단계 뒤). 진행도 밖(폐기·휴면·추가검토)은 넣지 않는다.
 */
export function stageStrip(delivery: Delivery | null | undefined, reached: readonly Stage[]): Stage[] {
  const out: Stage[] = [...trackOf(delivery)];
  for (const s of reached) {
    if (out.includes(s) || progress(s) < 0) continue;
    let at = out.length;
    for (let i = 0; i < out.length; i++) {
      if (progress(out[i]!) > progress(s)) {
        at = i;
        break;
      }
    }
    out.splice(at, 0, s);
  }
  return out;
}

export interface StageOptionGroup {
  label: string;
  options: { value: RecStage; label: string }[];
}

/** 단계 선택지: 이 방식의 띠 단계 / 다른 방식의 단계 / 진행 밖(폐기·휴면) — 묶음 안은 진행도 순 */
export function stageOptionGroups(delivery: Delivery | null | undefined): StageOptionGroup[] {
  const track = new Set<Stage>(trackOf(delivery));
  const all = byProgress(RECORDED_PLAN_STAGES);
  const opt = (s: RecStage) => ({ value: s, label: stageLabel(s, delivery) });
  const groups: StageOptionGroup[] = [
    {
      label: `${codeLabel('planDelivery', delivery ?? 'public')} 단계`,
      options: all.filter((s) => progress(s) >= 0 && track.has(s)).map(opt),
    },
    { label: '다른 추진 방식의 단계', options: all.filter((s) => progress(s) >= 0 && !track.has(s)).map(opt) },
    { label: '진행 밖', options: all.filter((s) => progress(s) < 0).map(opt) },
  ];
  return groups.filter((g) => g.options.length > 0);
}

/**
 * [단계 추가]의 기본 단계: 방식의 띠에서 현재보다 진행도가 높은 첫 단계.
 * 상위계획 반영은 반영 항목에서 계산하므로(0013) 고르지 않는다. 끝이면 개통.
 */
export function nextStage(cur: Stage | null, delivery: Delivery | null | undefined): RecStage {
  const track = trackOf(delivery).filter((s): s is RecStage => s !== 'plan_listed' && s !== 'review_listed');
  if (!cur || progress(cur) < 0) return 'concept';
  return track.find((s) => progress(s) > progress(cur)) ?? 'opened';
}

/** 목록 필터의 단계 순서: 계산 단계 추가검토 → 진행도 순 → 폐기·휴면 */
export function planStageFilterValues(): Stage[] {
  const all = [...codes.planStage.values] as Stage[];
  const computed = all.filter((s) => s === 'review_listed');
  const active = byProgress(all.filter((s) => progress(s) >= 0));
  const out = all.filter((s) => progress(s) < 0 && s !== 'review_listed');
  return [...computed, ...active, ...out];
}

/** 사업 수치 단위(codes.planMetricKind 의 설명 — 억 원·%·연) */
export const metricUnit = (k: Code<'planMetricKind'>): string =>
  (codes.planMetricKind.labels[k] as { desc?: string }).desc ?? '';

/** 사업 수치 보이는 순서(행 번호): 종류(코드 순) → 기준 시점(빈 칸은 뒤) → 입력 순 */
export function metricDisplayOrder(
  metrics: readonly { kind: Code<'planMetricKind'>; as_of?: { value: string | null } | null }[],
): number[] {
  const kindAt = (k: Code<'planMetricKind'>) => codes.planMetricKind.values.indexOf(k);
  return metrics
    .map((m, i) => ({ k: kindAt(m.kind), d: m.as_of?.value ?? null, i }))
    .sort((a, b) => {
      if (a.k !== b.k) return a.k - b.k;
      if (a.d !== b.d) {
        if (a.d === null) return 1;
        if (b.d === null) return -1;
        return a.d < b.d ? -1 : 1;
      }
      return a.i - b.i;
    })
    .map((x) => x.i);
}
