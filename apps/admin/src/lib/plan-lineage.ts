/**
 * 계획 계보 화면의 순수 규칙(0009 PL — test/plan-lineage.test.ts): 반영 항목·간선을 연결 요소(계보 묶음)로 나누고 찾는다.
 * 묶음 = 간선(저장 분할·통합 + 같은 사업 이월)으로 이어진 항목들. 분할·통합(저장 간선)이 있는 묶음을 먼저, 그다음 큰 것부터.
 */
import type { AdminPlanLineage } from '@k-raildex/contracts';

type Item = AdminPlanLineage['items'][number];
type Edge = AdminPlanLineage['edges'][number];

export interface LineageGroup {
  key: string;
  items: Item[];
  edges: Edge[];
  /** 저장 간선(분할·통합) 수 */
  stored: number;
  planIds: string[];
}

export function lineageGroups(items: readonly Item[], edges: readonly Edge[]): LineageGroup[] {
  const parent = new Map<string, string>(items.map((i) => [i.id, i.id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const known = edges.filter((e) => parent.has(e.from) && parent.has(e.to));
  for (const e of known) {
    const a = find(e.from);
    const b = find(e.to);
    if (a !== b) parent.set(a, b);
  }
  const groups = new Map<string, LineageGroup>();
  for (const it of items) {
    const k = find(it.id);
    const g = groups.get(k) ?? { key: k, items: [], edges: [], stored: 0, planIds: [] };
    g.items.push(it);
    for (const p of it.plans) if (!g.planIds.includes(p.id)) g.planIds.push(p.id);
    groups.set(k, g);
  }
  for (const e of known) {
    const g = groups.get(find(e.from))!;
    g.edges.push(e);
    if (e.basis === 'stored') g.stored++;
  }
  return [...groups.values()]
    .map((g) => ({ ...g, key: g.items.reduce((m, i) => (i.id < m ? i.id : m), g.items[0]!.id) }))
    .sort((a, b) => b.stored - a.stored || b.items.length - a.items.length || a.key.localeCompare(b.key));
}

/** 찾기: 사업 id·이름, 항목 id·구간·사업명 표기(부분 일치, 대소문자 무시) */
export function groupMatches(g: LineageGroup, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return g.items.some(
    (i) =>
      i.id.toLowerCase().includes(t) ||
      (i.section ?? '').toLowerCase().includes(t) ||
      (i.title ?? '').toLowerCase().includes(t) ||
      i.plans.some((p) => p.id.toLowerCase().includes(t) || p.name_ko.toLowerCase().includes(t)),
  );
}
