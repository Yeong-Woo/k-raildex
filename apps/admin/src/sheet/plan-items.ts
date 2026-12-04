/** 반영 항목 표의 계산 칸·묶음(순수 — plan-items.test 는 sheet.test.ts 에 함께) */
import { codeLabel, isCode, type AdminPlanItemSheetRow } from '@k-raildex/contracts';

type Item = Pick<AdminPlanItemSheetRow, 'title' | 'line_name' | 'section' | 'content'>;

/** 사업명 = 원문 사업명(title)이 있으면 그것, 없으면 노선명 + 사업구간 + 사업내용(저장하지 않음 — 5b절) */
export function itemName(r: Item): string {
  if (r.title) return r.title;
  return [r.line_name, r.section, r.content].filter((x) => x && x.trim()).join(' ');
}

/** 계보 한 줄: "분리 — 3차 추가검토 대구~광주에서" (처음 실림은 빈 글자) */
export function lineageLine(r: Pick<AdminPlanItemSheetRow, 'lineage' | 'from_items'>): string {
  const froms = r.from_items.map(
    (f) =>
      `${f.program_short} ${isCode('planRefClass', f.class) ? codeLabel('planRefClass', f.class) : f.class} ${f.section ?? f.id}에서`,
  );
  if (!r.lineage || r.lineage === 'first') return froms.join(' · ');
  const head = codeLabel('planItemLineage', r.lineage);
  return froms.length ? `${head} — ${froms.join(' · ')}` : head;
}

/**
 * 묶음: 추진방향 × 분류(공개 상위 계획 페이지와 같은 모양 — 4절). 추진방향 번호 순, 그 안에서 신규·이월 → 기시행.
 * 추진방향이 없는 항목은 분류 묶음만(뒤로), 추가검토는 맨 뒤.
 */
export function itemGroup(
  r: Pick<AdminPlanItemSheetRow, 'class' | 'direction_no'>,
  directions: readonly { no: number; name: string }[],
): { key: string; label: string; order: number } {
  if (r.class === 'review') return { key: 'review', label: '추가검토 사업', order: 1_000_000 };
  const part = r.class === 'continued' ? 1 : 0;
  const partLabel = part ? '기시행 사업' : '신규·이월 사업';
  if (r.direction_no == null)
    return { key: `none:${part}`, label: `추진방향 없음 · ${partLabel}`, order: 900_000 + part };
  const d = directions.find((x) => x.no === r.direction_no);
  return {
    key: `${r.direction_no}:${part}`,
    label: `(${r.direction_no}) ${d?.name ?? '(없는 추진방향)'} · ${partLabel}`,
    order: r.direction_no * 10 + part,
  };
}
