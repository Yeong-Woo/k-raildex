/**
 * 상위 계획 상세 [반영 항목] 탭(docs/design/plan-program-page.md 5·5b절): 반영 항목 엑셀식 표.
 * 고친 칸은 변경 묶음 하나(plan_item update — 도메인 적용기)로 저장한다. 사업명·가리키는 계획 사업·계보는 계산 칸(읽기 전용).
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';
import { codeLabel, type AdminPlanItemSheet, type AdminPlanItemSheetRow } from '@k-raildex/contracts';
import { Badge, Button, buttonVariants, Empty, Input } from '@k-raildex/ui';
import { api, qs } from '../lib/api';
import { SheetGrid, type SheetColumn, type SheetEdits } from './SheetGrid';
import { useSaveOps, useSheetSources, type SavedChangeset } from './hooks';
import { codeOptions, editOps, setEdit, ymd, type CellValue } from './sheet';
import { itemGroup, itemName, lineageLine } from './plan-items';

type Row = AdminPlanItemSheetRow;

const CLASS_OPTIONS = codeOptions('planRefClass');
const CATEGORY_OPTIONS = codeOptions('planRefCategory');
const REVIEW_OPTIONS = codeOptions('reviewStatus');

export function PlanItemsSheet({ programId }: { programId: string }) {
  const q = useQuery({
    queryKey: ['plan-sheet-items', programId],
    queryFn: () => api<AdminPlanItemSheet>(`/v1/admin/plan-sheet/items${qs({ program: programId })}`),
  });
  const [edits, setEdits] = useState<SheetEdits>({});
  const [grouped, setGrouped] = useState(true);
  const [rationale, setRationale] = useState('');
  const [saved, setSaved] = useState<SavedChangeset | null>(null);
  const program = q.data?.programs.find((p) => p.id === programId) ?? q.data?.programs[0];
  const directions = useMemo(() => program?.directions ?? [], [program]);
  const dirOptions = useMemo(
    () => directions.map((d) => ({ value: String(d.no), label: `(${d.no}) ${d.name}` })),
    [directions],
  );
  const sources = useSheetSources(program ? [program] : []);
  const rows = q.data?.items ?? [];
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  const save = useSaveOps([['plan-sheet-items'], ['list', 'plan_item'], ['entity', 'plan_item']], (r) => {
    setSaved(r);
    if (r.applied) {
      setEdits({});
      setRationale('');
    }
  });

  const onEdit = useCallback(
    (key: string, col: string, value: CellValue, original: CellValue) => {
      setEdits((e) => {
        let next = setEdit(e, key, col, value, original);
        // 추가검토는 추진방향이 없다(V-PL04 · 계약) — 분류를 추가검토로 바꾸면 추진방향을 비운다
        const row = byId.get(key);
        if (col === 'class' && value === 'review' && row) {
          const dir = next[key]?.direction_no !== undefined ? next[key]!.direction_no : row.direction_no;
          if (dir != null) next = setEdit(next, key, 'direction_no', null, row.direction_no);
        }
        return next;
      });
    },
    [byId],
  );

  const columns = useMemo<SheetColumn<Row>[]>(
    () => [
      { key: 'ord', label: '번호', kind: 'number', width: 56, value: (r) => r.ord, edit: { type: 'number' } },
      {
        key: 'name',
        label: '사업명',
        width: 260,
        computed: true,
        value: (r) => itemName(r),
        render: (r) => (
          <Link
            to="/data/$type/$id"
            params={{ type: 'plan-item', id: r.id }}
            search={{}}
            className="hover:underline"
            title={itemName(r)}
          >
            {itemName(r)}
          </Link>
        ),
      },
      {
        key: 'category',
        label: '구분',
        width: 84,
        options: CATEGORY_OPTIONS,
        value: (r) => r.category,
        edit: { type: 'select', options: CATEGORY_OPTIONS },
      },
      { key: 'line_name', label: '노선명', width: 120, value: (r) => r.line_name, edit: { type: 'text' } },
      { key: 'section', label: '사업구간', width: 160, value: (r) => r.section, edit: { type: 'text' } },
      { key: 'content', label: '사업내용', width: 130, value: (r) => r.content, edit: { type: 'text' } },
      {
        key: 'length_km',
        label: '연장(km)',
        kind: 'number',
        width: 76,
        value: (r) => r.length_km,
        edit: { type: 'number' },
      },
      {
        key: 'cost_100m_krw',
        label: '총사업비(억원)',
        kind: 'number',
        width: 100,
        value: (r) => r.cost_100m_krw,
        edit: { type: 'number' },
      },
      {
        key: 'class',
        label: '분류',
        width: 80,
        options: CLASS_OPTIONS,
        value: (r) => r.class,
        edit: { type: 'select', options: CLASS_OPTIONS },
        render: (r) => (
          <Badge
            tone={
              r.class === 'review'
                ? 'warn'
                : r.class === 'continued'
                  ? 'neutral'
                  : r.class === 'carried'
                    ? 'info'
                    : 'good'
            }
          >
            {codeLabel('planRefClass', r.class)}
          </Badge>
        ),
      },
      { key: 'timing', label: '소분류', width: 100, value: (r) => r.timing, edit: { type: 'text' } },
      {
        key: 'direction_no',
        label: '추진방향',
        width: 180,
        options: dirOptions,
        value: (r) => r.direction_no,
        edit: { type: 'select', options: dirOptions, numeric: true, disabled: (r) => r.class === 'review' },
      },
      { key: 'locator', label: '쪽', width: 64, value: (r) => r.locator, edit: { type: 'text' } },
      { key: 'note', label: '각주', width: 160, value: (r) => r.note, edit: { type: 'text' } },
      {
        key: 'plans',
        label: '가리키는 계획 사업',
        width: 200,
        computed: true,
        value: (r) => r.plans.map((p) => `${p.name_ko}${p.part ? ` (${p.part})` : ''}`).join(', ') || null,
        render: (r) =>
          r.plans.length ? (
            <span className="flex gap-2">
              {r.plans.map((p) => (
                <Link
                  key={p.id}
                  to="/data/$type/$id"
                  params={{ type: 'plan', id: p.id }}
                  search={{}}
                  className="hover:underline"
                  title={`${p.id}${p.stage ? ` · ${codeLabel('planStage', p.stage)}` : ''}`}
                >
                  {p.name_ko}
                  {p.part ? <span className="text-fg-muted"> ({p.part})</span> : null}
                </Link>
              ))}
            </span>
          ) : (
            <Badge tone="danger">사업 없음</Badge>
          ),
      },
      { key: 'lineage', label: '계보', width: 200, computed: true, value: (r) => lineageLine(r) || null },
      {
        key: 'edition',
        label: '판(변경 고시)',
        width: 100,
        hiddenByDefault: true,
        value: (r) => r.edition,
        edit: { type: 'text' },
      },
      {
        key: 'title',
        label: '문서의 사업명',
        width: 160,
        hiddenByDefault: true,
        value: (r) => r.title,
        edit: { type: 'text' },
      },
      {
        key: 'review_status',
        label: '검수',
        width: 80,
        hiddenByDefault: true,
        options: REVIEW_OPTIONS,
        value: (r) => r.review_status,
      },
      { key: 'source_id', label: '출처', width: 140, hiddenByDefault: true, value: (r) => r.source_id },
      { key: 'id', label: 'id', width: 180, computed: true, value: (r) => r.id },
    ],
    [dirOptions],
  );

  const group = useCallback((r: Row) => itemGroup(r, directions), [directions]);
  const ops = editOps('plan_item', rows, edits);

  if (q.isLoading) return <Empty>불러오는 중…</Empty>;
  if (q.error) return <Empty>{q.error instanceof Error ? q.error.message : '오류'}</Empty>;
  if (!program) return <Empty>상위 계획을 찾지 못했습니다</Empty>;

  const short = program.short || program.id;

  return (
    <div className="flex flex-col gap-3" data-testid="plan-items-sheet">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Link
          to="/data/$type/$id"
          params={{ type: 'plan-item', id: 'new' }}
          search={{
            init: { program_id: program.id, ...(program.source_ids[0] ? { source_id: program.source_ids[0] } : {}) },
          }}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          줄 추가
        </Link>
        <Link
          to="/bulk"
          search={{ target: 'plan_refs' }}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          여러 건 입력(표 붙여 넣기)
        </Link>
        <Link
          to="/data/$type"
          params={{ type: 'plan-item' }}
          search={{ program: program.id }}
          className="text-fg-muted hover:underline"
        >
          반영 항목 목록으로
        </Link>
        {directions.length === 0 ? (
          <span className="text-xs text-fg-muted">추진방향이 없는 상위 계획 — [추진방향] 탭에서 넣을 수 있습니다</span>
        ) : null}
        <span className="ml-auto" />
        {saved ? (
          <span className="text-xs" data-testid="sheet-saved">
            {saved.applied ? '저장한 변경 묶음' : '검수 대기 변경 묶음'}{' '}
            <Link to="/changesets/$id" params={{ id: saved.id }} className="underline">
              {saved.id}
            </Link>
          </span>
        ) : null}
        {ops.length ? (
          <>
            <Input
              className="h-8 w-48"
              placeholder="변경 이유(선택)"
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
            />
            <Button size="sm" variant="ghost" onClick={() => setEdits({})}>
              고친 것 버리기
            </Button>
          </>
        ) : null}
        <Button
          size="sm"
          disabled={!ops.length || save.isPending}
          onClick={() =>
            save.mutate({
              title: `${short} 반영 항목 ${ops.length}건 고치기`,
              rationale: rationale.trim() || undefined,
              ops,
            })
          }
          data-testid="sheet-save"
        >
          {save.isPending ? '저장 중…' : `변경 묶음으로 저장${ops.length ? ` (${ops.length}행)` : ''}`}
        </Button>
      </div>
      <SheetGrid
        tableKey="plan-items"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        edits={edits}
        onEdit={onEdit}
        group={grouped ? group : undefined}
        exportInfo={{ filename: `${short}-반영항목-${ymd()}`, sheetName: '반영 항목', sources }}
        toolbar={
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} />
            추진방향 × 분류로 묶기
          </label>
        }
        testId="plan-items-grid"
      />
      <p className="text-xs text-fg-muted">
        분류 = 원문 구분({CLASS_OPTIONS.map((o) => o.label).join('·')} — 이월 = 원문 &quot;*&quot;). 추가검토는
        추진방향이 없습니다. 계보 칸은 계보 간선으로 계산한 것(읽기 전용 —{' '}
        <Link to="/plan-lineage" search={{}} className="underline">
          계획 계보
        </Link>
        에서 고침).
      </p>
    </div>
  );
}
