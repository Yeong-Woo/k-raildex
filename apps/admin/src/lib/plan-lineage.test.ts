import { describe, expect, it } from 'vitest';
import type { AdminPlanLineage } from '@k-raildex/contracts';
import { groupMatches, lineageGroups } from './plan-lineage';

type Item = AdminPlanLineage['items'][number];
const item = (id: string, round: number, planId: string, section: string): Item => ({
  id,
  program_id: `pp-national-rail-${round}`,
  round,
  ord: 0,
  title: null,
  section,
  content: null,
  class: 'new',
  lineage: null,
  plans: [{ id: planId, name_ko: planId.replace('plan-', ''), stage: null, part: null }],
});

describe('계획 계보 묶음', () => {
  const items = [
    item('pi-1-pw', 1, 'plan-pw', '평택-원주'),
    item('pi-2-pb', 2, 'plan-pb', '평택~부발'),
    item('pi-2-yw', 2, 'plan-yw', '여주~원주'),
    item('pi-3-yw', 3, 'plan-yw', '여주~원주'),
    item('pi-1-x', 1, 'plan-x', '가~나'),
    item('pi-2-x', 2, 'plan-x', '가~나'),
    item('pi-1-alone', 1, 'plan-alone', '홀로'),
  ];
  const edges: AdminPlanLineage['edges'] = [
    { from: 'pi-1-pw', to: 'pi-2-pb', basis: 'stored', note: null },
    { from: 'pi-1-pw', to: 'pi-2-yw', basis: 'stored', note: null },
    { from: 'pi-2-yw', to: 'pi-3-yw', basis: 'same_plan', note: null },
    { from: 'pi-1-x', to: 'pi-2-x', basis: 'same_plan', note: null },
  ];

  it('분할·통합이 있는 묶음 먼저, 그다음 큰 것', () => {
    const g = lineageGroups(items, edges);
    expect(g.map((x) => [x.items.length, x.stored])).toEqual([
      [4, 2],
      [2, 0],
      [1, 0],
    ]);
    expect(g[0]!.planIds.sort()).toEqual(['plan-pb', 'plan-pw', 'plan-yw']);
    expect(g[0]!.edges).toHaveLength(3);
  });

  it('찾기: 사업 이름·구간', () => {
    const [big] = lineageGroups(items, edges);
    expect(groupMatches(big!, '부발')).toBe(true);
    expect(groupMatches(big!, 'plan-yw')).toBe(true);
    expect(groupMatches(big!, '홀로')).toBe(false);
  });
});
