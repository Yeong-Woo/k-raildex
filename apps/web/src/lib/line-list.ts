/**
 * 철도 노선 목록 보기(순수 함수 — test/line-list.test.ts, 2026-12-04).
 * 시설 지선(기지선·연결선·삼각선)은 본선이 목록에 보이면 본선 행 아래 접고 목록 개수에서 뺀다.
 * 탭 숫자도 같은 함수로 센다 — "탭 숫자 = 그 탭을 눌렀을 때 보이는 개수"(접힌 지선 제외, 다른 필터는 지금 값 그대로).
 */
import { areaMatches, byKo } from './filters';

export interface LineLike {
  id: string;
  name_ko: string;
  areas: readonly string[];
  rail_class: string | null;
  passenger: boolean;
  line_role: string | null;
  branch_of: { id: string } | null;
}

export function lineListView<T extends LineLike>(
  base: readonly T[],
  inClass: (l: T) => boolean,
  area: string,
): { shown: T[]; folded: Map<string, T[]>; foldedCount: number } {
  const matched = base.filter((l) => inClass(l) && areaMatches(l.areas, area)).sort(byKo);
  const matchedIds = new Set(matched.map((l) => l.id));
  // 시설 지선은 대개 여객 미취급이라 법적 분류 탭과 상관없이(권역·상태 조건만 맞으면) 본선 아래에 모은다
  const folded = new Map<string, T[]>();
  for (const l of base.filter((x) => areaMatches(x.areas, area)).sort(byKo)) {
    if (l.line_role && l.branch_of && matchedIds.has(l.branch_of.id)) {
      const list = folded.get(l.branch_of.id) ?? [];
      list.push(l);
      folded.set(l.branch_of.id, list);
    }
  }
  const foldedIds = new Set([...folded.values()].flat().map((l) => l.id));
  return { shown: matched.filter((l) => !foldedIds.has(l.id)), folded, foldedCount: foldedIds.size };
}
