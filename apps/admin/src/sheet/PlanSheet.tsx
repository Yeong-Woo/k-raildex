/**
 * 계획 사업 목록 [표로 보기](docs/design/plan-program-page.md 5b·6절): 고른 상위 계획(여러 개 — 합집합)에 실린 계획 사업.
 * 고른 상위 계획마다 그 계획에서의 분류(+ 추진방향) 칸. 읽기 전용 — 고치기는 사업 화면·상위 계획 [반영 항목] 탭에서.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import { codeLabel, stageLabel, type AdminPlanSheet, type Code } from '@k-raildex/contracts';
import { Empty } from '@k-raildex/ui';
import { api, qs } from '../lib/api';
import { planStageFilterValues } from '../lib/plan-stages';
import { useReference } from '../lib/reference';
import { SheetGrid, type SheetColumn } from './SheetGrid';
import { useSheetSources } from './hooks';
import { codeOptions, ymd } from './sheet';

/** delivery(0013 추진 방식)는 표 API 가 내려 줄 때만 — 없으면 빈 칸 */
type Row = AdminPlanSheet['plans'][number] & { delivery?: Code<'planDelivery'> | null };
type Ref = Row['refs'][number];

/** 단계 선택지: 진행도 순(추가검토 먼저, 폐기·휴면 끝) — 이름은 방식 없는 기본 이름 */
const STAGE_OPTIONS = planStageFilterValues().map((v) => ({ value: v, label: stageLabel(v) }));
const DELIVERY_OPTIONS = codeOptions('planDelivery');
const SCOPE_OPTIONS = codeOptions('planScope');
const REVIEW_OPTIONS = codeOptions('reviewStatus');

/** 반영 한 건: "신규 (3)" */
export const refText = (r: Ref) =>
  `${codeLabel('planRefClass', r.class)}${r.direction_no != null ? ` (${r.direction_no})` : ''}`;

export function PlanSheet({ program }: { program?: string }) {
  const q = useQuery({
    queryKey: ['plan-sheet-plans', program ?? ''],
    queryFn: () => api<AdminPlanSheet>(`/v1/admin/plan-sheet/plans${qs({ program })}`),
  });
  const ref = useReference();
  const areaName = useMemo(() => new Map((ref.data?.areas ?? []).map((a) => [a.code, a.name_ko])), [ref.data]);
  const chosen = useMemo(() => (program ? (q.data?.programs ?? []) : []), [program, q.data]);
  const sources = useSheetSources(chosen);

  const columns = useMemo<SheetColumn<Row>[]>(() => {
    const cols: SheetColumn<Row>[] = [
      { key: 'id', label: 'id', width: 200, value: (r) => r.id },
      {
        key: 'name_ko',
        label: '이름',
        width: 220,
        value: (r) => r.name_ko,
        render: (r) => (
          <Link to="/data/$type/$id" params={{ type: 'plan', id: r.id }} search={{}} className="hover:underline">
            {r.name_ko}
          </Link>
        ),
      },
      { key: 'scope', label: '범위', width: 80, options: SCOPE_OPTIONS, value: (r) => r.scope },
      {
        key: 'delivery',
        label: '추진 방식',
        width: 84,
        options: DELIVERY_OPTIONS,
        value: (r) => r.delivery ?? null,
      },
      {
        key: 'stage',
        label: '단계',
        width: 110,
        options: STAGE_OPTIONS,
        value: (r) => r.stage,
        render: (r) => (r.stage ? stageLabel(r.stage, r.delivery ?? null) : null),
      },
      { key: 'target_open', label: '개통 목표', width: 90, value: (r) => r.target_open },
      {
        key: 'areas',
        label: '권역',
        width: 120,
        value: (r) => r.areas.map((a) => areaName.get(a) ?? a).join(', ') || null,
      },
      { key: 'review_status', label: '검수', width: 80, options: REVIEW_OPTIONS, value: (r) => r.review_status },
      { key: 'source_count', label: '출처 수', kind: 'number', width: 64, value: (r) => r.source_count },
    ];
    for (const p of chosen) {
      const mine = (r: Row) => r.refs.filter((x) => x.program_id === p.id);
      cols.push({
        key: `program:${p.id}`,
        label: p.short || p.name_ko,
        width: 120,
        value: (r) => mine(r).map(refText).join(', ') || null,
        render: (r) => (
          <span
            title={mine(r)
              .map(
                (x) =>
                  `${x.section ?? x.item_id}${x.direction_name ? ` — (${x.direction_no}) ${x.direction_name}` : ''}`,
              )
              .join('\n')}
          >
            {mine(r).map(refText).join(', ')}
          </span>
        ),
      });
    }
    cols.push({
      key: 'refs',
      label: '반영 요약',
      width: 260,
      computed: true,
      value: (r) => r.refs.map((x) => `${x.program_short} ${codeLabel('planRefClass', x.class)}`).join(' · ') || null,
    });
    return cols;
  }, [chosen, areaName]);

  if (q.isLoading) return <Empty>불러오는 중…</Empty>;
  if (q.error) return <Empty>{q.error instanceof Error ? q.error.message : '오류'}</Empty>;
  const rows = q.data?.plans ?? [];

  return (
    <SheetGrid
      tableKey="plan-sheet"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      exportInfo={{
        filename: `계획사업-${ymd()}`,
        sheetName: '계획 사업',
        sources: [
          {
            label: '고른 상위 계획',
            value: chosen.length ? chosen.map((p) => p.short || p.name_ko).join(', ') + ' (합집합)' : '전체',
          },
          ...sources,
        ],
      }}
      toolbar={
        <span className="text-xs text-fg-muted">
          {chosen.length
            ? `고른 상위 계획 ${chosen.length}개 가운데 하나 이상에 실린 계획 사업`
            : '모든 계획 사업 — 상위 계획을 고르면 그 계획마다의 분류 칸이 생깁니다'}
        </span>
      }
      testId="plan-sheet-grid"
    />
  );
}
