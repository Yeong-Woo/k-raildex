import { codes, PLAN_STAGE_PROGRESS, RECORDED_PLAN_STAGES, STAGE_TRACK } from '@k-raildex/contracts';
import { describe, expect, it } from 'vitest';
import {
  isStudyStage,
  metricDisplayOrder,
  metricUnit,
  nextStage,
  planStageFilterValues,
  stageOptionGroups,
  stageStrip,
} from './plan-stages';

describe('stageStrip', () => {
  it('uses the delivery track, public by default', () => {
    expect(stageStrip(null, [])).toEqual(STAGE_TRACK.public);
    expect(stageStrip('ppp', [])).toEqual(STAGE_TRACK.ppp);
  });

  it('inserts reached off-track stages at their progress position, after ties', () => {
    // 도시철도 띠에는 사전타당성조사(2)가 없다 → 상위계획 반영(1) 뒤, 예비타당성조사(3) 앞
    const s = stageStrip('urban', ['prefeasibility', 'feasibility']);
    expect(s.indexOf('prefeasibility')).toBe(s.indexOf('plan_listed') + 1);
    expect(s.indexOf('feasibility')).toBe(s.indexOf('prefeasibility') + 1);
    // 재정 띠에 적격성조사(3, 예타와 같은 자리) → 예타 뒤
    const p = stageStrip('public', ['pfi_test']);
    expect(p.indexOf('pfi_test')).toBe(p.indexOf('feasibility') + 1);
    // 진행도 밖은 넣지 않고, 이미 있는 단계는 겹치지 않는다
    expect(stageStrip('public', ['abandoned', 'basic_plan'])).toEqual(STAGE_TRACK.public);
  });

  it('stays in non-decreasing progress order', () => {
    const s = stageStrip('mixed', ['private_proposal', 'pfi_test', 'strategic_eia', 'prefeasibility']);
    const ps = s.map((x) => PLAN_STAGE_PROGRESS[x]);
    expect([...ps].sort((a, b) => a - b)).toEqual(ps);
  });
});

describe('stageOptionGroups', () => {
  it('lists every recorded stage once, track first, out-of-progress last', () => {
    const g = stageOptionGroups('ppp');
    const all = g.flatMap((x) => x.options.map((o) => o.value));
    expect([...all].sort()).toEqual([...RECORDED_PLAN_STAGES].sort());
    expect(g[0]!.options.map((o) => o.value)).toEqual(STAGE_TRACK.ppp);
    expect(g.at(-1)!.options.map((o) => o.value)).toEqual(['abandoned', 'dormant']);
  });

  it('labels stages by delivery', () => {
    const urban = stageOptionGroups('urban').flatMap((x) => x.options);
    expect(urban.find((o) => o.value === 'implementation_approved')?.label).toBe('사업계획 승인');
    const pub = stageOptionGroups(null).flatMap((x) => x.options);
    expect(pub.find((o) => o.value === 'implementation_approved')?.label).toBe('실시계획 승인');
  });
});

describe('nextStage', () => {
  it('follows the delivery track and skips the computed plan_listed', () => {
    expect(nextStage(null, null)).toBe('concept');
    expect(nextStage('abandoned', null)).toBe('concept');
    expect(nextStage('concept', 'public')).toBe('prefeasibility');
    expect(nextStage('concept', 'ppp')).toBe('private_proposal');
    expect(nextStage('feasibility', 'urban')).toBe('basic_plan');
    expect(nextStage('basic_plan', 'ppp')).toBe('negotiator');
    expect(nextStage('detail_design', 'public')).toBe('eia');
    expect(nextStage('opened', 'public')).toBe('opened');
  });
});

describe('planStageFilterValues', () => {
  it('puts review_listed first, progress order, abandoned/dormant last', () => {
    const v = planStageFilterValues();
    expect([...v].sort()).toEqual([...codes.planStage.values].sort());
    expect(v[0]).toBe('review_listed');
    expect(v.slice(-2)).toEqual(['abandoned', 'dormant']);
    const ps = v.slice(1, -2).map((x) => PLAN_STAGE_PROGRESS[x]);
    expect([...ps].sort((a, b) => a - b)).toEqual(ps);
  });
});

describe('metrics helpers', () => {
  it('orders by kind then as_of (empty last)', () => {
    const d = (value: string | null) => ({ value, precision: 'year' as const });
    expect(
      metricDisplayOrder([
        { kind: 'progress', as_of: d('2024') },
        { kind: 'total_cost', as_of: d('2025') },
        { kind: 'total_cost', as_of: null },
        { kind: 'total_cost', as_of: d('2020') },
      ]),
    ).toEqual([3, 1, 2, 0]);
  });

  it('shows units from the code table', () => {
    expect(metricUnit('total_cost')).toBe('억 원');
    expect(metricUnit('progress')).toBe('%');
  });

  it('knows study stages', () => {
    expect(isStudyStage('pfi_test')).toBe(true);
    expect(isStudyStage('basic_plan')).toBe(false);
  });
});
