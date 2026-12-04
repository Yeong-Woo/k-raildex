/**
 * 사업 수치(0013 plan_metric) 편집기: 총사업비(억 원)·공정률(%)·사업기간(연)을 기준 시점·출처와 함께 줄로 쌓는다.
 * 보이는 순서는 종류 → 기준 시점(저장 순서는 그대로 — 행 번호로 고친다).
 */
import { codeLabel, codes, type FuzzyDate, type PlanMetric } from '@k-raildex/contracts';
import { Button, Input, Select } from '@k-raildex/ui';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { FuzzyCell } from '../form/widgets/FuzzyCell';
import { RefInput } from '../form/widgets/RefInput';
import { metricDisplayOrder, metricUnit } from '../lib/plan-stages';

export function PlanMetricsEditor({
  metrics,
  onChange,
  errors,
}: {
  metrics: PlanMetric[];
  onChange: (v: PlanMetric[]) => void;
  errors: Record<string, string>;
}) {
  const set = (i: number, p: Partial<PlanMetric>) => onChange(metrics.map((m, j) => (j === i ? { ...m, ...p } : m)));
  const err = (i: number) =>
    Object.entries(errors)
      .filter(([k]) => k === `metrics.${i}` || k.startsWith(`metrics.${i}.`))
      .map(([k, v]) => `${k.split('.').slice(2).join('.') || ''} ${v}`.trim());

  return (
    <div className="flex flex-col gap-2" data-testid="plan-metrics-editor">
      {metrics.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-xs">
            <thead className="text-left text-fg-muted">
              <tr>
                <th className="px-1 py-1 font-medium">종류</th>
                <th className="px-1 py-1 font-medium">값</th>
                <th className="px-1 py-1 font-medium">기준 시점</th>
                <th className="px-1 py-1 font-medium">원문 표기</th>
                <th className="px-1 py-1 font-medium">출처</th>
                <th className="px-1 py-1 font-medium">쪽</th>
                <th className="px-1 py-1 font-medium">메모</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {metricDisplayOrder(metrics).map((i) => {
                const m = metrics[i]!;
                const msgs = err(i);
                return (
                  <tr key={i} className="border-t border-border align-top" data-testid="metric-row">
                    <td className="w-32 px-1 py-1">
                      <Select
                        className="h-8 text-xs"
                        aria-label="수치 종류"
                        value={m.kind}
                        onChange={(ev) => set(i, { kind: ev.target.value as PlanMetric['kind'] })}
                      >
                        {codes.planMetricKind.values.map((k) => (
                          <option key={k} value={k}>
                            {codeLabel('planMetricKind', k)}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="w-32 px-1 py-1">
                      <div className="flex items-center gap-1">
                        <NumInput value={m.value ?? null} onChange={(v) => set(i, { value: v as number })} />
                        <span className="shrink-0 text-fg-muted">{metricUnit(m.kind)}</span>
                      </div>
                    </td>
                    <td className="w-28 px-1 py-1">
                      <FuzzyCell
                        label="기준 시점"
                        value={m.as_of}
                        onChange={(v) => set(i, { as_of: v as FuzzyDate })}
                      />
                    </td>
                    <td className="px-1 py-1">
                      <Input
                        className="h-8 text-xs"
                        aria-label="원문 표기"
                        placeholder="예: 3조 2,000억 원"
                        value={m.raw ?? ''}
                        onChange={(ev) => set(i, { raw: ev.target.value || null })}
                      />
                    </td>
                    <td className="min-w-[14rem] px-1 py-1">
                      <RefInput
                        target="source"
                        value={m.source_id ?? null}
                        onChange={(v) => set(i, { source_id: v as string })}
                      />
                    </td>
                    <td className="w-20 px-1 py-1">
                      <Input
                        className="h-8 text-xs"
                        aria-label="쪽"
                        value={m.locator ?? ''}
                        onChange={(ev) => set(i, { locator: ev.target.value || null })}
                      />
                    </td>
                    <td className="px-1 py-1">
                      <Input
                        className="h-8 text-xs"
                        aria-label="메모"
                        value={m.note ?? ''}
                        onChange={(ev) => set(i, { note: ev.target.value || null })}
                      />
                      {msgs.map((x) => (
                        <p key={x} className="mt-1 text-danger">
                          {x}
                        </p>
                      ))}
                    </td>
                    <td className="px-1 py-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="사업 수치 삭제"
                        onClick={() => onChange(metrics.filter((_, j) => j !== i))}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-fg-muted">수치 없음</p>
      )}
      <Button
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={() =>
          onChange([
            ...metrics,
            {
              kind: 'total_cost',
              value: null as unknown as number,
              as_of: null as unknown as FuzzyDate,
              raw: null,
              source_id: metrics.at(-1)?.source_id ?? (null as unknown as string),
              locator: null,
              note: null,
            },
          ])
        }
      >
        <Plus className="size-4" /> 수치 추가
      </Button>
    </div>
  );
}

/** 숫자 칸 — 칸을 떠날 때 반영. 빈 칸은 null(계약 검증이 알린다) */
function NumInput({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(value == null ? '' : String(value));
    setBad(false);
  }, [value]);
  return (
    <Input
      inputMode="decimal"
      className="h-8 px-1.5 text-xs"
      aria-label="값"
      aria-invalid={bad}
      value={text}
      onChange={(ev) => setText(ev.target.value)}
      onBlur={() => {
        const t = text.replace(/,/g, '').trim();
        const n = t === '' ? null : Number(t);
        if (n !== null && !Number.isFinite(n)) return setBad(true);
        setBad(false);
        if (n !== value) onChange(n);
      }}
    />
  );
}
