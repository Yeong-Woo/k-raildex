/**
 * 노선 정거장 순서 편집기(FR-ADM-050): 드래그 순서·행 추가/삭제·구간 일괄 상태·km 역행 경고.
 * 2026-12-04 사용자 지시: 노선 상세 [정거장 순서] 탭에서 바로 편집·저장한다(전체 너비, [정거장 순서 저장] = PUT /lines/:id/stations).
 * 지도 편집의 [정거장 표] 모드는 없앴다(지도 옆 좁은 칸에 넓은 표가 들어가 편집이 안 됐다). readOnly 는 남겨 둔다(보기 전용 자리용).
 * 역 추가: 기존 역 그룹 고르기 또는 [새 역 그룹 만들어 넣기](2026-11-27). 행을 하나 고르면 그 뒤에, 아니면 끝에 넣는다.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { codeLabel, codes } from '@k-raildex/contracts';
import { Badge, Button, Card, CardHeader, cn, Empty, Input, Select } from '@k-raildex/ui';
import { AlertTriangle, ArrowDown, ArrowUp, ExternalLink, GripVertical, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { api, errorText, qs } from '../lib/api';
import { FuzzyCell } from '../form/widgets/FuzzyCell';
import { kmRegressions, rangeKeys, setStatusFor, type LsRow } from '../lib/line-stations';
import { RefInput, useLabel } from '../form/widgets/RefInput';
import { NewStationForLine } from './NewStationForLine';
import { useLineEdit } from '../map/lineEdit';
import { newLineStationRow, useLineStations } from './useLineStations';

export function LineStationsEditor({ lineId, readOnly = false }: { lineId: string; readOnly?: boolean }) {
  // 통합 편집 문맥 안이면 초안을 거기 둔다(탭을 옮겨도 남고, 저장은 지도 위 단추)
  const edit = useLineEdit();
  const basket = !readOnly && edit?.lineId === lineId ? edit : null;
  const { query: q, rows, setRows, dirty, save, reset, rowErrors, serverErrors } = useLineStations(lineId, basket);
  const operators = useQuery({
    queryKey: ['list', 'operator', 'all'],
    staleTime: 60_000,
    queryFn: () => api<{ items: { id: string; name_ko: string | null }[] }>(`/v1/admin/operator${qs({ limit: 200 })}`),
  });

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [bulkStatus, setBulkStatus] = useState('under_construction');
  const [hideBranches, setHideBranches] = useState(false);

  const regress = kmRegressions(rows);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const update = (key: string, patch: Partial<LsRow>) =>
    setRows((rs) => rs.map((r) => (r._key === key ? { ...r, ...patch } : r)));
  const move = (i: number, j: number) => {
    if (j < 0 || j >= rows.length) return;
    setRows((rs) => arrayMove(rs, i, j));
  };
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = rows.findIndex((r) => r._key === e.active.id);
    const to = rows.findIndex((r) => r._key === e.over!.id);
    if (from >= 0 && to >= 0) setRows((rs) => arrayMove(rs, from, to));
  };
  const toggle = (key: string, shift: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (shift && anchor) for (const k of rangeKeys(rows, anchor, key)) next.add(k);
      else if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setAnchor(key);
  };
  // 넣을 자리: 행을 하나만 골랐으면 그 뒤, 아니면 끝
  const afterKey = selected.size === 1 ? [...selected][0]! : null;
  const afterIndex = afterKey ? rows.findIndex((r) => r._key === afterKey) : -1;
  const insertRow = (stationId: string, status?: string) =>
    setRows((rs) => {
      const at = afterKey ? rs.findIndex((r) => r._key === afterKey) : -1;
      const row = newLineStationRow(
        stationId,
        status ?? (at >= 0 ? rs[at]!.status : (rs.at(-1)?.status ?? 'operating')),
      );
      return at >= 0 ? [...rs.slice(0, at + 1), row, ...rs.slice(at + 1)] : [...rs, row];
    });
  const addStation = (stationId: string | null) => {
    if (stationId) insertRow(stationId);
  };
  const lineStatus = useQuery({
    queryKey: ['entity', 'line', lineId],
    queryFn: () => api<{ data: { status: string } }>(`/v1/admin/line/${encodeURIComponent(lineId)}`),
  }).data?.data.status;

  if (q.isLoading) return <Empty>불러오는 중…</Empty>;
  if (q.error) return <Empty>{errorText(q.error)}</Empty>;

  const visible = rows.filter((r) => !hideBranches || r.branch == null);
  const junctions = rows
    .filter((r): r is LsRow & { id: string } => !!r.id)
    .map((r) => ({
      id: r.id,
      branch: r.branch,
      label: `${rows.indexOf(r) + 1}. ${r.station_name_ko ?? r.station_id}${r.branch ? ` (${r.branch})` : ''}`,
    }));
  const branches = new Set(rows.map((r) => r.branch).filter(Boolean));

  return (
    <Card>
      <CardHeader
        title={`정거장 순서 · ${rows.length}개 역${dirty ? ' · 저장 안 됨' : ''}`}
        actions={
          <div className="flex items-center gap-2">
            {readOnly ? (
              <Link
                to="/map"
                search={{ tab: 'edit', target: 'line', mode: 'table', line: lineId } as never}
                className="rounded-md border border-border px-3 py-1 text-sm hover:bg-muted"
                data-testid="ls-edit-in-map"
              >
                지도 편집에서 고치기 →
              </Link>
            ) : (
              <>
                <Button variant="ghost" size="sm" disabled={!dirty} onClick={reset}>
                  <RotateCcw className="size-4" /> 되돌리기
                </Button>
                {basket ? (
                  <span className="text-xs text-fg-muted">저장은 지도 위 [저장]</span>
                ) : (
                  <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
                    {save.isPending ? '저장 중…' : '정거장 순서 저장'}
                  </Button>
                )}
              </>
            )}
          </div>
        }
      />
      {/* 읽기 전용: 칸·단추를 모두 잠근다(fieldset disabled) */}
      <fieldset disabled={readOnly} className="contents" data-testid={readOnly ? 'ls-readonly' : undefined}>
        <div
          className={cn(
            'flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-sm',
            readOnly && 'hidden',
          )}
        >
          <span className="text-fg-muted">선택 {selected.size}개</span>
          <Select
            className="h-8 w-36"
            aria-label="일괄 상태"
            value={bulkStatus}
            onChange={(e) => setBulkStatus(e.target.value)}
          >
            {codes.status.values.map((s) => (
              <option key={s} value={s}>
                {codeLabel('status', s)}
              </option>
            ))}
          </Select>
          <Button
            variant="secondary"
            size="sm"
            disabled={selected.size === 0}
            onClick={() => setRows((rs) => setStatusFor(rs, selected, bulkStatus))}
          >
            선택 범위 상태 바꾸기
          </Button>
          <Button variant="ghost" size="sm" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
            선택 해제
          </Button>
          {branches.size ? (
            <label className="ml-auto flex items-center gap-1 text-xs text-fg-muted">
              <input type="checkbox" checked={hideBranches} onChange={(e) => setHideBranches(e.target.checked)} />
              지선 접기({branches.size})
            </label>
          ) : null}
          <span className={cn('text-xs text-fg-muted', branches.size ? '' : 'ml-auto')}>
            Shift+클릭으로 범위 선택 · 손잡이를 끌어 순서 변경
          </span>
        </div>
        {regress.size ? (
          <p className="flex items-center gap-1 border-b border-border bg-warn/10 px-4 py-1.5 text-xs text-warn">
            <AlertTriangle className="size-3.5" /> km 역행 {regress.size}곳 — 순서나 km 를 확인하세요(V-S04)
          </p>
        ) : null}
        {serverErrors.length ? (
          <ul className="border-b border-border bg-danger/10 px-4 py-1.5 text-xs text-danger" role="alert">
            {serverErrors.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        ) : null}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm" data-testid="line-stations-table">
              <thead className="text-left text-xs text-fg-muted">
                <tr>
                  <th className="w-8 px-1 py-2" />
                  <th className="w-8 px-1 py-2">
                    <input
                      type="checkbox"
                      aria-label="모두 선택"
                      checked={rows.length > 0 && selected.size === rows.length}
                      onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r._key)) : new Set())}
                    />
                  </th>
                  <th className="w-8 px-1 py-2">#</th>
                  <th className="px-2 py-2">역</th>
                  <th className="w-20 px-1 py-2">지선</th>
                  <th className="w-20 px-1 py-2">km</th>
                  <th className="w-20 px-1 py-2">역번호</th>
                  <th className="w-10 px-1 py-2" title="순서 확정">
                    확정
                  </th>
                  <th className="w-32 px-1 py-2">노선별 상태</th>
                  <th className="w-28 px-1 py-2">개통</th>
                  <th className="w-28 px-1 py-2">폐지</th>
                  <th className="w-28 px-1 py-2">노선별 이름</th>
                  <th className="w-36 px-1 py-2">운영기관</th>
                  <th className="w-24 px-1 py-2" />
                </tr>
              </thead>
              <SortableContext items={visible.map((r) => r._key)} strategy={verticalListSortingStrategy}>
                <tbody>
                  {visible.map((r) => {
                    const i = rows.indexOf(r);
                    return (
                      <SortableRow
                        key={r._key}
                        row={r}
                        index={i}
                        last={i === rows.length - 1}
                        selected={selected.has(r._key)}
                        regress={regress.has(i)}
                        error={rowErrors[i]}
                        operators={operators.data?.items ?? []}
                        junctions={junctions}
                        onToggle={(shift) => toggle(r._key, shift)}
                        onChange={(p) => update(r._key, p)}
                        onMove={(d) => move(i, i + d)}
                        onRemove={() => setRows((rs) => rs.filter((x) => x._key !== r._key))}
                        onOpenStop={basket ? basket.openStop : undefined}
                      />
                    );
                  })}
                </tbody>
              </SortableContext>
            </table>
          </div>
        </DndContext>
        {rows.length === 0 ? (
          <Empty>정거장이 없습니다. 아래에서 기존 역 그룹을 고르거나 새 역 그룹을 만들어 넣으세요.</Empty>
        ) : null}
        <div className={cn('flex flex-wrap items-center gap-2 border-t border-border px-4 py-3', readOnly && 'hidden')}>
          <Plus className="size-4 text-fg-muted" />
          <span className="shrink-0 text-sm text-fg-muted" data-testid="add-where">
            역 추가({afterIndex >= 0 ? `${afterIndex + 1}번째 역 뒤에` : '끝에'})
          </span>
          <div className="w-80" data-testid="add-line-station">
            <RefInput target="station" value={null} onChange={addStation} />
          </div>
          <NewStationForLine
            lineId={lineId}
            defaultStatus={
              lineStatus === 'closed' || lineStatus === 'abandoned' ? lineStatus : (rows.at(-1)?.status ?? 'operating')
            }
            where={afterIndex >= 0 ? `${afterIndex + 1}번째 역 뒤` : '끝'}
            onCreated={(sid, status) => insertRow(sid, status)}
          />
        </div>
      </fieldset>
    </Card>
  );
}

function StationName({ id }: { id: string }) {
  const l = useLabel('station', id);
  return <>{l.data?.label ?? id}</>;
}

function SortableRow({
  row,
  index,
  last,
  selected,
  regress,
  error,
  operators,
  junctions,
  onToggle,
  onChange,
  onMove,
  onRemove,
  onOpenStop,
}: {
  row: LsRow;
  index: number;
  last: boolean;
  selected: boolean;
  regress: boolean;
  error: string | undefined;
  operators: { id: string; name_ko: string | null }[];
  /** 갈라지는 정거장 후보(저장된 정거장) */
  junctions: { id: string; label: string; branch: string | null }[];
  onToggle: (shift: boolean) => void;
  onChange: (p: Partial<LsRow>) => void;
  onMove: (d: number) => void;
  onRemove: () => void;
  /** 정거장 서랍(위치·주소) 열기 — 통합 편집 안에서만 */
  onOpenStop?: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: row._key,
  });
  const style = {
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
    transition,
  };
  const s = (v: string) => (v === '' ? null : v);
  return (
    <>
      <tr
        ref={setNodeRef}
        style={style}
        data-testid="ls-row"
        className={cn(
          'border-t border-border align-middle',
          selected && 'bg-primary/5',
          isDragging && 'relative z-10 bg-bg-elevated shadow-lg',
          !row.id && 'bg-good/5',
        )}
      >
        <td className="px-1">
          <button
            ref={setActivatorNodeRef}
            type="button"
            className="cursor-grab rounded p-1 text-fg-muted hover:bg-muted active:cursor-grabbing"
            aria-label={`${index + 1}번 행 끌기`}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-4" />
          </button>
        </td>
        <td className="px-1">
          <input
            type="checkbox"
            aria-label={`${index + 1}번 행 선택`}
            checked={selected}
            onChange={() => undefined}
            onClick={(e) => onToggle(e.shiftKey)}
          />
        </td>
        <td className="px-1 text-xs text-fg-muted">{index + 1}</td>
        <td className="px-2 py-1">
          <div className="flex items-center gap-1.5">
            <span className="font-medium" data-testid="ls-station-name">
              {row.station_name_ko ?? <StationName id={row.station_id} />}
            </span>
            <Link
              to="/data/$type/$id"
              params={{ type: 'station', id: row.station_id }}
              search={{}}
              className="text-fg-muted"
              title={row.station_id}
            >
              <ExternalLink className="size-3" />
            </Link>
            {!row.id ? <Badge tone="good">새 행</Badge> : null}
            {row.id && onOpenStop ? (
              <button
                type="button"
                className="rounded border border-border px-1 text-[10px] text-fg-muted hover:bg-muted"
                title="좌표 출처·빌리기·주소·OSM 대응(서랍)"
                data-testid="ls-stop-open"
                onClick={() => onOpenStop(row.id!)}
              >
                위치·주소
              </button>
            ) : null}
            {regress ? (
              <span title="km 역행" className="text-warn">
                <AlertTriangle className="size-3.5" />
              </span>
            ) : null}
          </div>
          {row.station_name_ko ? <div className="text-[11px] text-fg-muted">{row.station_id}</div> : null}
        </td>
        <td className="px-1">
          <Input
            className="h-8 px-1.5 text-xs"
            aria-label="지선"
            value={row.branch ?? ''}
            onChange={(e) =>
              onChange({ branch: s(e.target.value), ...(e.target.value ? {} : { branch_from_id: null }) })
            }
          />
          {row.branch ? (
            <select
              className="mt-0.5 h-6 w-full rounded border border-border bg-bg px-0.5 text-[10px]"
              aria-label="갈라지는 정거장"
              title="이 지선이 갈라져 나오는 정거장(지선 행 하나에만 — 정거장 앞뒤 계산)"
              data-testid="ls-branch-from"
              value={row.branch_from_id ?? ''}
              onChange={(e) => onChange({ branch_from_id: s(e.target.value) })}
            >
              <option value="">갈라지는 곳 —</option>
              {junctions
                .filter((j) => j.branch !== row.branch && j.id !== row.id)
                .map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.label}
                  </option>
                ))}
            </select>
          ) : null}
        </td>
        <td className="px-1">
          <Input
            className={cn('h-8 px-1.5 text-xs', regress && 'border-warn')}
            aria-label="km"
            type="number"
            step="any"
            value={row.km ?? ''}
            onChange={(e) => onChange({ km: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </td>
        <td className="px-1">
          <Input
            className="h-8 px-1.5 text-xs"
            aria-label="역번호"
            value={row.station_code ?? ''}
            onChange={(e) => onChange({ station_code: s(e.target.value) })}
          />
        </td>
        <td className="px-1 text-center">
          <input
            type="checkbox"
            aria-label="순서 확정"
            checked={row.order_confirmed}
            onChange={(e) => onChange({ order_confirmed: e.target.checked })}
          />
        </td>
        <td className="px-1">
          <Select
            className="h-8 px-1.5 text-xs"
            aria-label="노선별 상태"
            value={row.status}
            onChange={(e) => onChange({ status: e.target.value })}
          >
            {codes.status.values.map((v) => (
              <option key={v} value={v}>
                {codeLabel('status', v)}
              </option>
            ))}
          </Select>
        </td>
        <td className="px-1">
          <FuzzyCell label="개통" value={row.opened} onChange={(v) => onChange({ opened: v })} />
        </td>
        <td className="px-1">
          <FuzzyCell label="폐지" value={row.closed} onChange={(v) => onChange({ closed: v })} />
        </td>
        <td className="px-1">
          <Input
            className="h-8 px-1.5 text-xs"
            aria-label="노선별 이름"
            placeholder="역 이름과 같음"
            value={row.name_ko ?? ''}
            onChange={(e) => onChange({ name_ko: s(e.target.value) })}
          />
        </td>
        <td className="px-1">
          <Select
            className="h-8 px-1.5 text-xs"
            aria-label="운영기관"
            value={row.operator_id ?? ''}
            onChange={(e) => onChange({ operator_id: s(e.target.value) })}
          >
            <option value="">노선 운영기관</option>
            {operators.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name_ko ?? o.id}
              </option>
            ))}
            {row.operator_id && !operators.some((o) => o.id === row.operator_id) ? (
              <option value={row.operator_id}>{row.operator_id}</option>
            ) : null}
          </Select>
        </td>
        <td className="px-1">
          <div className="flex justify-end">
            <Button variant="ghost" size="icon" aria-label="위로" disabled={index === 0} onClick={() => onMove(-1)}>
              <ArrowUp className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon" aria-label="아래로" disabled={last} onClick={() => onMove(1)}>
              <ArrowDown className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon" aria-label="행 삭제" onClick={onRemove}>
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        </td>
      </tr>
      {error ? (
        <tr>
          <td colSpan={14} className="px-4 pb-1 text-xs text-danger">
            {index + 1}번 행: {error}
          </td>
        </tr>
      ) : null}
    </>
  );
}
