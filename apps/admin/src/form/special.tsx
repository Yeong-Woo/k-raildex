/** 특수 편집기(FR-ADM-050~) — UI 메타데이터 widget editor 이름으로 일반 하위 목록 편집기를 바꾼다 */
import type { ReactNode } from 'react';
import type { Code, FuzzyDate, PlanMetric, PlanMilestone, PlanStageEvent, StopPattern } from '@k-raildex/contracts';
import { PlanLinesEditor } from '../editors/PlanLinesEditor';
import { PlanMetricsEditor } from '../editors/PlanMetricsEditor';
import { PlanStagesEditor } from '../editors/PlanStagesEditor';
import { StopPatternMatrix } from '../editors/StopPatternMatrix';
import { TrainNotesEditor } from '../editors/TrainNotesEditor';

type Obj = Record<string, unknown>;

interface SpecialEditor {
  /** 다른 특수 편집기가 함께 그리는 필드 */
  hidden?: boolean;
  label?: string;
  /** 하위 행 오류를 편집기 안에서 보여 준다 */
  ownErrors?: boolean;
  render: (p: { name: string; record: Obj; onChange: (v: Obj) => void; errors: Record<string, string> }) => ReactNode;
}

const SPECIAL: Record<string, SpecialEditor> = {
  stop_patterns: {
    render: ({ name, record, onChange }) => (
      <StopPatternMatrix
        value={(record[name] as StopPattern[] | null) ?? []}
        lines={(record.lines as string[] | null) ?? []}
        onChange={(v) => onChange({ ...record, [name]: v })}
      />
    ),
  },
  plan_stages: {
    label: '단계 이력 · 기대 일정',
    ownErrors: true,
    render: ({ record, onChange, errors }) => (
      <PlanStagesEditor
        events={(record.stage_events as PlanStageEvent[] | null) ?? []}
        milestones={(record.milestones as PlanMilestone[] | null) ?? []}
        override={(record.stage_override as Code<'planStage'> | null) ?? null}
        opened={(record.opened as FuzzyDate | null) ?? null}
        delivery={(record.delivery as Code<'planDelivery'> | null) ?? null}
        errors={errors}
        onChange={(patch) => onChange({ ...record, ...patch })}
      />
    ),
  },
  plan_milestones: { hidden: true, render: () => null },
  // 사업 수치(0013): 종류·값(단위)·기준 시점·원문 표기·출처·쪽·메모 표
  plan_metrics: {
    ownErrors: true,
    render: ({ name, record, onChange, errors }) => (
      <PlanMetricsEditor
        metrics={(record[name] as PlanMetric[] | null) ?? []}
        errors={errors}
        onChange={(v) => onChange({ ...record, [name]: v })}
      />
    ),
  },
  // 열차 메모·관계(0075): 두 배열을 한 편집기로 — 관계 칸은 메모 칸이 함께 그린다
  train_notes: {
    label: '열차 메모 · 관계',
    ownErrors: true,
    render: ({ record, onChange, errors }) => (
      <TrainNotesEditor
        notes={(record.train_notes as Obj[] | null) ?? []}
        relations={(record.train_relations as Obj[] | null) ?? []}
        errors={errors}
        onChange={(patch) => onChange({ ...record, ...patch })}
      />
    ),
  },
  train_relations: { hidden: true, render: () => null },
  // 상위 계획 추진방향(0011): [정보] 탭에는 그리지 않고 상세의 [추진방향] 탭(PlanDirectionsEditor)이 그린다
  plan_program_directions: { hidden: true, render: () => null },
  plan_lines: {
    render: ({ name, record, onChange }) => <PlanLinesEditor name={name} record={record} onChange={onChange} />,
  },
};

export function specialEditor(name: string): SpecialEditor | null {
  return SPECIAL[name] ?? null;
}
