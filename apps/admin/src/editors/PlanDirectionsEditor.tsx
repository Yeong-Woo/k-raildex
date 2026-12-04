/**
 * 상위 계획 [추진방향] 탭(docs/design/plan-program-page.md 3-1·5절): 원문 번호·이름·과제 이름·쪽·메모.
 * 상위 계획의 하위 행이라 상위 계획 저장(변경 묶음)으로 함께 고친다. 번호는 반영 항목의 추진방향 번호가 가리키는 키.
 */
import type { PlanProgramDirection } from '@k-raildex/contracts';
import { Button, Input } from '@k-raildex/ui';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';

type Dir = PlanProgramDirection;

/** 번호 순으로(같은 번호는 원래 순서) */
export const sortDirections = (ds: readonly Dir[]) => [...ds].sort((a, b) => a.no - b.no);

export function PlanDirectionsEditor({
  value,
  onChange,
  errors,
  usedNos,
}: {
  value: Dir[];
  onChange: (v: Dir[]) => void;
  errors: Record<string, string>;
  /** 반영 항목이 가리키는 번호(지우거나 바꾸면 항목 검증 V-PL04 에 걸린다) */
  usedNos?: ReadonlySet<number>;
}) {
  const set = (i: number, p: Partial<Dir>) => onChange(value.map((d, j) => (j === i ? { ...d, ...p } : d)));
  const opt = (s: string) => (s.trim() === '' ? null : s);
  const dup = new Set(value.map((d) => d.no).filter((n, i, a) => a.indexOf(n) !== i));
  const sorted = value.every((d, i) => i === 0 || value[i - 1]!.no <= d.no);
  const err = (i: number) =>
    Object.entries(errors)
      .filter(([k]) => k === `directions.${i}` || k.startsWith(`directions.${i}.`))
      .map(([, v]) => v);
  const swap = (i: number, j: number) => {
    if (j < 0 || j >= value.length) return;
    const a = value[i]!;
    const b = value[j]!;
    // 순서 = 번호: 자리를 바꾸면 번호도 맞바꾼다
    onChange(value.map((d, k) => (k === i ? { ...b, no: a.no } : k === j ? { ...a, no: b.no } : d)));
  };

  return (
    <div className="flex flex-col gap-2" data-testid="plan-directions-editor">
      {errors.directions ? <p className="text-sm text-danger">{errors.directions}</p> : null}
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-fg-muted">
          <tr>
            <th className="w-20 px-2 py-1">번호</th>
            <th className="px-2 py-1">이름(원문)</th>
            <th className="px-2 py-1">과제 이름</th>
            <th className="w-24 px-2 py-1">쪽</th>
            <th className="px-2 py-1">메모</th>
            <th className="w-28 px-2 py-1" />
          </tr>
        </thead>
        <tbody>
          {value.map((d, i) => {
            const e = err(i);
            return (
              <tr key={i} className="border-t border-border align-top">
                <td className="px-2 py-1">
                  <Input
                    aria-label="번호"
                    type="number"
                    min={1}
                    value={Number.isFinite(d.no) ? d.no : ''}
                    onChange={(ev) => set(i, { no: Number(ev.target.value) })}
                    className={dup.has(d.no) ? 'border-danger' : undefined}
                  />
                  {usedNos?.has(d.no) ? <div className="mt-0.5 text-xs text-fg-muted">항목이 씀</div> : null}
                </td>
                <td className="px-2 py-1">
                  <Input aria-label="이름" value={d.name} onChange={(ev) => set(i, { name: ev.target.value })} />
                  {e.length ? <div className="mt-0.5 text-xs text-danger">{e.join(' · ')}</div> : null}
                </td>
                <td className="px-2 py-1">
                  <Input
                    aria-label="과제 이름"
                    placeholder="이름과 다를 때"
                    value={d.task_name ?? ''}
                    onChange={(ev) => set(i, { task_name: opt(ev.target.value) })}
                  />
                </td>
                <td className="px-2 py-1">
                  <Input
                    aria-label="쪽"
                    placeholder="p.41"
                    value={d.locator ?? ''}
                    onChange={(ev) => set(i, { locator: opt(ev.target.value) })}
                  />
                </td>
                <td className="px-2 py-1">
                  <Input
                    aria-label="메모"
                    value={d.note ?? ''}
                    onChange={(ev) => set(i, { note: opt(ev.target.value) })}
                  />
                </td>
                <td className="whitespace-nowrap px-2 py-1">
                  <Button size="sm" variant="ghost" title="위로(번호 맞바꿈)" onClick={() => swap(i, i - 1)}>
                    <ArrowUp className="size-4" />
                  </Button>
                  <Button size="sm" variant="ghost" title="아래로(번호 맞바꿈)" onClick={() => swap(i, i + 1)}>
                    <ArrowDown className="size-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    title={
                      usedNos?.has(d.no) ? '반영 항목이 이 번호를 씁니다 — 지우면 저장 때 검증에 걸립니다' : '지우기'
                    }
                    onClick={() => onChange(value.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {value.length === 0 ? (
        <p className="text-sm text-fg-muted">추진방향이 없습니다(원문에 있을 때만 넣습니다).</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            onChange([
              ...value,
              {
                no: value.reduce((m, d) => Math.max(m, Number.isFinite(d.no) ? d.no : 0), 0) + 1,
                name: '',
                task_name: null,
                locator: null,
                note: null,
              },
            ])
          }
        >
          <Plus className="size-4" /> 추진방향 추가
        </Button>
        {!sorted ? (
          <Button size="sm" variant="ghost" onClick={() => onChange(sortDirections(value))}>
            번호 순으로 늘어놓기
          </Button>
        ) : null}
        {dup.size ? <span className="text-xs text-danger">같은 번호가 있습니다: {[...dup].join(', ')}</span> : null}
        <span className="ml-auto text-xs text-fg-muted">위 [저장] 단추로 상위 계획 변경 묶음에 함께 저장합니다</span>
      </div>
    </div>
  );
}
