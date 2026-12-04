/**
 * 엑셀식 표(docs/design/plan-program-page.md 5b절) — 상위 계획 [반영 항목] 탭·계획 사업 표 보기가 함께 쓴다.
 * 머리줄·첫 칸 고정, 칸 머리 눌러 정렬(오름 → 내림 → 없음), 칸마다 거르기(글자·목록), 칸 보이기·숨기기·너비(표마다 localStorage),
 * 키보드 칸 이동(화살표·Tab·Enter), 범위 선택(끌기·Shift) + Ctrl+C 복사(탭 구분 — 엑셀에 붙여 넣기), Ctrl+V 붙여 넣기,
 * 고칠 수 있는 칸은 바로 고침(바뀐 칸 표시 — 저장은 부르는 쪽이 변경 묶음으로). 행이 적어(≤ 600) 가상 스크롤 없이 그린다.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button, cn, Input, Select } from '@k-raildex/ui';
import { errorText } from '../lib/api';
import { downloadSheet } from './download';
import {
  buildExport,
  displayText,
  EMPTY_FILTER,
  filterRows,
  parseInput,
  parseTsv,
  rangeOf,
  sortRows,
  toTsv,
  type CellValue,
  type SheetColumnBase,
  type SheetOption,
  type SortState,
} from './sheet';

export interface SheetEdit<R> {
  type: 'text' | 'number' | 'select';
  /** 목록 칸 선택지(행마다 다를 수 있음 — 그 행의 상위 계획 추진방향) */
  options?: readonly SheetOption[] | ((row: R) => readonly SheetOption[]);
  /** 목록 값이 숫자(추진방향 번호) */
  numeric?: boolean;
  /** 이 행에서는 못 고침(추가검토의 추진방향 등) */
  disabled?: (row: R) => boolean;
}

export interface SheetColumn<R> extends SheetColumnBase<R> {
  /** 화면 너비(px). 기본 120 */
  width?: number;
  /** 화면 표시(링크 등). 고친 칸은 글자로 보인다 */
  render?: (row: R) => ReactNode;
  edit?: SheetEdit<R>;
  /** 처음에 숨김 */
  hiddenByDefault?: boolean;
  /** 계산 칸(읽기 전용 — 흐리게) */
  computed?: boolean;
}

export type SheetEdits = Record<string, Record<string, CellValue>>;

interface Props<R> {
  /** 칸 보이기·너비를 기억하는 이름(localStorage) */
  tableKey: string;
  columns: readonly SheetColumn<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  /** 고친 값(행 key → 칸 key → 값). 칸 key = 행의 필드 이름이어야 계산 칸에도 반영된다 */
  edits?: SheetEdits;
  onEdit?: (rowKey: string, colKey: string, value: CellValue, original: CellValue) => void;
  /** 묶어 보기: 묶음 순서(order) → 묶음 안은 정렬 순서 */
  group?: (row: R) => { key: string; label: string; order: number };
  /** 내려받기 — 없으면 단추를 숨긴다 */
  exportInfo?: { filename: string; sheetName: string; sources?: { label: string; value: string }[] };
  /** 왼쪽 위 도구 자리 */
  toolbar?: ReactNode;
  maxHeight?: string;
  testId?: string;
}

interface Pos {
  r: number;
  c: number;
}
interface Stored {
  hidden?: string[];
  widths?: Record<string, number>;
}

const storeKey = (k: string) => `k-raildex:sheet:${k}`;
function loadStored(k: string): Stored | null {
  try {
    const s = localStorage.getItem(storeKey(k));
    return s ? (JSON.parse(s) as Stored) : null;
  } catch {
    return null;
  }
}
function saveStored(k: string, v: Stored) {
  try {
    localStorage.setItem(storeKey(k), JSON.stringify(v));
  } catch {
    /* 저장 못 해도 화면은 그대로 */
  }
}

function optionsFor<R>(e: SheetEdit<R>, row: R): readonly SheetOption[] {
  return typeof e.options === 'function' ? e.options(row) : (e.options ?? []);
}

export function SheetGrid<R>({
  tableKey,
  columns,
  rows,
  rowKey,
  edits = {},
  onEdit,
  group,
  exportInfo,
  toolbar,
  maxHeight = '70vh',
  testId,
}: Props<R>) {
  const [stored, setStored] = useState<Stored>(() => loadStored(tableKey) ?? {});
  const hidden = useMemo(
    () => new Set(stored.hidden ?? columns.filter((c) => c.hiddenByDefault).map((c) => c.key)),
    [stored.hidden, columns],
  );
  const widths = stored.widths ?? {};
  const update = (patch: Stored) =>
    setStored((s) => {
      const next = { ...s, ...patch };
      saveStored(tableKey, next);
      return next;
    });

  const [sort, setSort] = useState<SortState>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [cur, setCur] = useState<Pos>({ r: 0, c: 0 });
  const [anchor, setAnchor] = useState<Pos>({ r: 0, c: 0 });
  const [editing, setEditing] = useState<{ r: number; c: number; initial: string } | null>(null);
  const [downloading, setDownloading] = useState<'xlsx' | 'csv' | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const visible = useMemo(() => columns.filter((c) => !hidden.has(c.key)), [columns, hidden]);
  const width = (c: SheetColumn<R>) => widths[c.key] ?? c.width ?? 120;

  /** 고친 값이 반영된 행(화면·복사·내려받기). 정렬·거르기는 원래 값으로(고치는 동안 행이 움직이지 않게) */
  const eff = useCallback(
    (row: R): R => {
      const e = edits[rowKey(row)];
      return e ? ({ ...(row as object), ...e } as R) : row;
    },
    [edits, rowKey],
  );

  const shown = useMemo(() => {
    const sorted = sortRows(filterRows(rows, columns, filters), columns, sort);
    if (!group) return sorted;
    return sorted
      .map((r, i) => ({ r, i, g: group(r) }))
      .sort((a, b) => a.g.order - b.g.order || a.i - b.i)
      .map((x) => x.r);
  }, [rows, columns, filters, sort, group]);

  const groupCounts = useMemo(() => {
    const m = new Map<string, number>();
    if (group) for (const r of shown) m.set(group(r).key, (m.get(group(r).key) ?? 0) + 1);
    return m;
  }, [shown, group]);

  // 범위가 표 밖으로 나가지 않게
  useEffect(() => {
    const clamp = (p: Pos) => ({
      r: Math.max(0, Math.min(p.r, shown.length - 1)),
      c: Math.max(0, Math.min(p.c, visible.length - 1)),
    });
    setCur(clamp);
    setAnchor(clamp);
  }, [shown.length, visible.length]);

  useEffect(() => {
    const el = boxRef.current?.querySelector<HTMLElement>(`[data-cell="${cur.r}:${cur.c}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [cur]);

  useEffect(() => {
    const up = () => (dragging.current = false);
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  }, []);

  const range = rangeOf(anchor, cur);
  const inRange = (r: number, c: number) => r >= range.r0 && r <= range.r1 && c >= range.c0 && c <= range.c1;

  const canEdit = (r: number, c: number) => {
    const col = visible[c];
    const row = shown[r];
    return !!(onEdit && col?.edit && row && !(col.edit.disabled?.(eff(row)) ?? false));
  };

  const commit = (r: number, c: number, raw: string) => {
    const col = visible[c];
    const row = shown[r];
    if (!col?.edit || !row || !onEdit) return false;
    const v = parseInput({ ...col.edit, options: optionsFor(col.edit, eff(row)) }, raw);
    if (v === undefined) {
      toast.error(`${col.label}: 받을 수 없는 값 "${raw}"`);
      return false;
    }
    onEdit(rowKey(row), col.key, v, col.value(row));
    return true;
  };

  const move = (dr: number, dc: number, extend = false) => {
    const next = {
      r: Math.max(0, Math.min(shown.length - 1, cur.r + dr)),
      c: Math.max(0, Math.min(visible.length - 1, cur.c + dc)),
    };
    setCur(next);
    if (!extend) setAnchor(next);
  };

  const focusBox = () => boxRef.current?.focus({ preventScroll: true });

  const rangeMatrix = () => {
    const out: string[][] = [];
    for (let r = range.r0; r <= range.r1; r++) {
      const row = shown[r];
      if (!row) continue;
      const e = eff(row);
      const line: string[] = [];
      for (let c = range.c0; c <= range.c1; c++) {
        const col = visible[c];
        if (col) line.push(displayText(col, col.value(e)));
      }
      out.push(line);
    }
    return out;
  };

  const copy = async () => {
    const m = rangeMatrix();
    try {
      await navigator.clipboard.writeText(toTsv(m));
      toast.success(`${m.length}행 × ${m[0]?.length ?? 0}칸을 복사했습니다`);
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const paste = (text: string) => {
    if (!onEdit) return;
    const m = parseTsv(text);
    let n = 0;
    let bad = 0;
    for (let i = 0; i < m.length; i++)
      for (let j = 0; j < (m[i]?.length ?? 0); j++) {
        const r = range.r0 + i;
        const c = range.c0 + j;
        if (r >= shown.length || c >= visible.length) continue;
        if (!canEdit(r, c)) {
          bad++;
          continue;
        }
        if (commit(r, c, m[i]![j]!)) n++;
      }
    if (n) toast.success(`${n}칸을 붙여 넣었습니다${bad ? ` (고칠 수 없는 칸 ${bad}개는 건너뜀)` : ''}`);
    else if (bad) toast.error('고칠 수 없는 칸입니다');
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing || !shown.length) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      void copy();
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setAnchor({ r: 0, c: 0 });
      setCur({ r: shown.length - 1, c: visible.length - 1 });
      return;
    }
    if (mod) return; // Ctrl+V 는 onPaste 로
    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault();
        return move(-1, 0, e.shiftKey);
      case 'ArrowDown':
        e.preventDefault();
        return move(1, 0, e.shiftKey);
      case 'ArrowLeft':
        e.preventDefault();
        return move(0, -1, e.shiftKey);
      case 'ArrowRight':
        e.preventDefault();
        return move(0, 1, e.shiftKey);
      case 'Tab':
        e.preventDefault();
        return move(0, e.shiftKey ? -1 : 1);
      case 'Home':
        e.preventDefault();
        return move(0, -cur.c, e.shiftKey);
      case 'End':
        e.preventDefault();
        return move(0, visible.length, e.shiftKey);
      case 'Enter':
      case 'F2':
        e.preventDefault();
        if (canEdit(cur.r, cur.c)) {
          const col = visible[cur.c]!;
          const v = col.value(eff(shown[cur.r]!));
          setEditing({ ...cur, initial: col.edit?.type === 'select' ? String(v ?? '') : v == null ? '' : String(v) });
        } else if (e.key === 'Enter') move(e.shiftKey ? -1 : 1, 0);
        return;
      case 'Delete':
      case 'Backspace': {
        e.preventDefault();
        let n = 0;
        for (let r = range.r0; r <= range.r1; r++)
          for (let c = range.c0; c <= range.c1; c++) if (canEdit(r, c) && commit(r, c, '')) n++;
        if (!n) toast.error('고칠 수 없는 칸입니다');
        return;
      }
      case 'Escape':
        setAnchor(cur);
        return;
      default:
        // 글자를 치면 바로 고치기(엑셀처럼 — 원래 값을 지우고 시작)
        if (e.key.length === 1 && !e.altKey && canEdit(cur.r, cur.c) && visible[cur.c]!.edit!.type !== 'select') {
          e.preventDefault();
          setEditing({ ...cur, initial: e.key });
        }
    }
  };

  const toggleSort = (key: string) =>
    setSort((s) => (s?.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null));

  const startResize = (key: string, startX: number, startW: number) => {
    let w = startW;
    const onMove = (ev: MouseEvent) => {
      w = Math.max(48, Math.min(800, startW + ev.clientX - startX));
      setStored((s) => ({ ...s, widths: { ...(s.widths ?? {}), [key]: w } }));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setStored((s) => {
        saveStored(tableKey, s);
        return s;
      });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const doDownload = async (format: 'xlsx' | 'csv') => {
    if (!exportInfo) return;
    setDownloading(format);
    try {
      await downloadSheet(
        buildExport({
          format,
          filename: exportInfo.filename,
          sheetName: exportInfo.sheetName,
          columns: visible.map((c) => ({ ...c, width: width(c) })),
          rows: shown.map(eff),
          sources: exportInfo.sources,
        }),
      );
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setDownloading(null);
    }
  };

  const editCount = Object.values(edits).reduce((n, e) => n + Object.keys(e).length, 0);
  const filterCount = Object.values(filters).filter((v) => v.trim() !== '').length;
  const totalWidth = visible.reduce((n, c) => n + width(c), 0);

  let lastGroup: string | null = null;

  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {toolbar}
        <span className="text-fg-muted" data-testid="sheet-count">
          {shown.length.toLocaleString()}행
          {shown.length !== rows.length ? ` / 전체 ${rows.length.toLocaleString()}` : ''}
          {editCount ? ` · 고친 칸 ${editCount}` : ''}
          {range.r1 > range.r0 || range.c1 > range.c0
            ? ` · 고른 범위 ${range.r1 - range.r0 + 1}×${range.c1 - range.c0 + 1}`
            : ''}
        </span>
        <span className="ml-auto" />
        {filterCount || sort ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setFilters({});
              setSort(null);
            }}
          >
            거르기·정렬 지우기
          </Button>
        ) : null}
        <details className="relative">
          <summary className="cursor-pointer select-none rounded-md border border-border px-2 py-1 text-sm">
            칸 {visible.length}/{columns.length}
          </summary>
          <div className="absolute right-0 z-40 mt-1 flex max-h-80 w-56 flex-col gap-1 overflow-auto rounded-md border border-border bg-surface p-2 shadow-lg">
            {columns.map((c) => (
              <label key={c.key} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={!hidden.has(c.key)}
                  onChange={(e) => {
                    const h = new Set(hidden);
                    if (e.target.checked) h.delete(c.key);
                    else h.add(c.key);
                    update({ hidden: [...h] });
                  }}
                />
                {c.label}
              </label>
            ))}
            <Button size="sm" variant="ghost" onClick={() => update({ hidden: undefined, widths: undefined })}>
              처음 모양으로
            </Button>
          </div>
        </details>
        {exportInfo ? (
          <>
            <Button size="sm" variant="outline" disabled={!!downloading} onClick={() => void doDownload('xlsx')}>
              {downloading === 'xlsx' ? '만드는 중…' : 'xlsx 내려받기'}
            </Button>
            <Button size="sm" variant="outline" disabled={!!downloading} onClick={() => void doDownload('csv')}>
              {downloading === 'csv' ? '만드는 중…' : 'csv 내려받기'}
            </Button>
          </>
        ) : null}
      </div>
      <div
        ref={boxRef}
        tabIndex={0}
        role="grid"
        aria-rowcount={shown.length}
        aria-colcount={visible.length}
        className="overflow-auto rounded-lg border border-border bg-bg-elevated outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ maxHeight }}
        onKeyDown={onKey}
        onPaste={(e) => {
          if (editing) return;
          e.preventDefault();
          paste(e.clipboardData.getData('text/plain'));
        }}
      >
        <table className="border-separate border-spacing-0 text-xs" style={{ tableLayout: 'fixed', width: totalWidth }}>
          <colgroup>
            {visible.map((c) => (
              <col key={c.key} style={{ width: width(c) }} />
            ))}
          </colgroup>
          <thead className="sticky top-0 z-20 bg-surface-muted">
            <tr>
              {visible.map((c, ci) => {
                const dir = sort?.key === c.key ? sort.dir : null;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
                    className={cn(
                      'relative border-b border-r border-border bg-surface-muted px-2 py-1.5 text-left font-semibold',
                      ci === 0 && 'sticky left-0 z-30',
                    )}
                  >
                    <button
                      type="button"
                      className="flex w-full items-center gap-1 truncate text-left hover:text-fg"
                      title={`${c.label} 기준 정렬${c.computed ? ' (계산 칸 — 읽기 전용)' : c.edit ? ' (고칠 수 있음)' : ''}`}
                      onClick={() => toggleSort(c.key)}
                    >
                      <span className="truncate">{c.label}</span>
                      {c.edit && onEdit ? <span className="text-fg-subtle">✎</span> : null}
                      <span aria-hidden="true" className="text-fg-muted">
                        {dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : ''}
                      </span>
                    </button>
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      title="끌어서 칸 너비 바꾸기"
                      className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        startResize(c.key, e.clientX, width(c));
                      }}
                    />
                  </th>
                );
              })}
            </tr>
            <tr>
              {visible.map((c, ci) => (
                <th
                  key={c.key}
                  className={cn(
                    'border-b border-r border-border bg-surface-muted px-1 py-1 font-normal',
                    ci === 0 && 'sticky left-0 z-30',
                  )}
                >
                  {c.options ? (
                    <Select
                      aria-label={`${c.label} 거르기`}
                      className="h-6 w-full px-1 py-0 text-xs"
                      value={filters[c.key] ?? ''}
                      onChange={(e) => setFilters((f) => ({ ...f, [c.key]: e.target.value }))}
                    >
                      <option value="">전체</option>
                      <option value={EMPTY_FILTER}>(빈 칸)</option>
                      {c.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input
                      aria-label={`${c.label} 거르기`}
                      className="h-6 w-full px-1 py-0 text-xs"
                      placeholder="거르기"
                      value={filters[c.key] ?? ''}
                      onChange={(e) => setFilters((f) => ({ ...f, [c.key]: e.target.value }))}
                    />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={visible.length} className="px-3 py-6 text-center text-fg-muted">
                  {rows.length ? '거르기에 맞는 행이 없습니다' : '행이 없습니다'}
                </td>
              </tr>
            ) : null}
            {shown.map((row, ri) => {
              const key = rowKey(row);
              const e = eff(row);
              const rowEdits = edits[key];
              const g = group?.(row);
              const header =
                g && g.key !== lastGroup ? (
                  <tr key={`g:${g.key}`}>
                    <td
                      colSpan={visible.length}
                      className="border-b border-border bg-accent-soft px-2 py-1 text-xs font-semibold text-accent-soft-fg"
                    >
                      <span className="sticky left-2">
                        {g.label} <span className="font-normal">({groupCounts.get(g.key) ?? 0})</span>
                      </span>
                    </td>
                  </tr>
                ) : null;
              if (g) lastGroup = g.key;
              return (
                <Fragment key={key}>
                  {header}
                  <tr data-row={key}>
                    {visible.map((c, ci) => {
                      const isCur = cur.r === ri && cur.c === ci;
                      const changed = !!rowEdits && c.key in rowEdits;
                      const isEditing = editing?.r === ri && editing.c === ci;
                      const editable = canEdit(ri, ci);
                      const v = c.value(e);
                      return (
                        <td
                          key={c.key}
                          data-cell={`${ri}:${ci}`}
                          aria-selected={inRange(ri, ci)}
                          title={
                            changed
                              ? `고침: ${displayText(c, c.value(row)) || '(빈 칸)'} → ${displayText(c, v) || '(빈 칸)'}`
                              : undefined
                          }
                          className={cn(
                            'h-7 overflow-hidden text-ellipsis whitespace-nowrap border-b border-r border-border px-2 py-1 align-top',
                            ci === 0 ? 'sticky left-0 z-10 bg-surface' : '',
                            c.kind === 'number' && 'text-right tabular-nums',
                            c.computed && 'text-fg-muted',
                            changed && 'bg-warn-soft',
                            inRange(ri, ci) && !changed && 'bg-accent-soft',
                            isCur && 'outline outline-2 -outline-offset-2 outline-focus',
                            editable && 'cursor-cell',
                          )}
                          onMouseDown={(ev) => {
                            if (isEditing) return;
                            if ((ev.target as HTMLElement).closest('a')) return;
                            ev.preventDefault();
                            focusBox();
                            setCur({ r: ri, c: ci });
                            if (!ev.shiftKey) setAnchor({ r: ri, c: ci });
                            dragging.current = true;
                          }}
                          onMouseEnter={() => {
                            if (dragging.current) setCur({ r: ri, c: ci });
                          }}
                          onDoubleClick={() => {
                            if (editable)
                              setEditing({
                                r: ri,
                                c: ci,
                                initial: v == null ? '' : String(v),
                              });
                          }}
                        >
                          {isEditing && c.edit ? (
                            <CellEditor
                              edit={c.edit}
                              options={optionsFor(c.edit, e)}
                              initial={editing.initial}
                              onDone={(raw, nav) => {
                                setEditing(null);
                                if (raw !== null) commit(ri, ci, raw);
                                focusBox();
                                if (nav === 'down') move(1, 0);
                                else if (nav === 'right') move(0, 1);
                                else if (nav === 'left') move(0, -1);
                              }}
                            />
                          ) : changed || !c.render ? (
                            displayText(c, v)
                          ) : (
                            c.render(e)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-fg-muted">
        칸 머리 = 정렬 · 화살표·Tab = 칸 이동 · Shift·끌기 = 범위 · Ctrl+C = 복사(엑셀에 붙여 넣기)
        {onEdit ? ' · Enter·두 번 누름·글자 입력 = 고치기 · Ctrl+V = 붙여 넣기 · Delete = 비우기' : ''}
      </p>
    </div>
  );
}

function CellEditor<R>({
  edit,
  options,
  initial,
  onDone,
}: {
  edit: SheetEdit<R>;
  options: readonly SheetOption[];
  initial: string;
  /** raw = null 이면 취소 */
  onDone: (raw: string | null, nav?: 'down' | 'right' | 'left') => void;
}) {
  const done = useRef(false);
  const finish = (raw: string | null, nav?: 'down' | 'right' | 'left') => {
    if (done.current) return;
    done.current = true;
    onDone(raw, nav);
  };
  const keys = (e: KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      finish(null);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      finish(e.currentTarget.value, 'down');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      finish(e.currentTarget.value, e.shiftKey ? 'left' : 'right');
    }
  };
  if (edit.type === 'select')
    return (
      <select
        autoFocus
        className="h-5 w-full rounded border border-focus bg-surface text-xs"
        defaultValue={initial}
        onKeyDown={keys}
        onChange={(e) => finish(e.target.value)}
        onBlur={() => finish(null)}
        onPaste={(e) => e.stopPropagation()}
      >
        <option value="">(비움)</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  return (
    <input
      autoFocus
      className="h-5 w-full rounded border border-focus bg-surface px-1 text-xs"
      inputMode={edit.type === 'number' ? 'decimal' : undefined}
      defaultValue={initial}
      onKeyDown={keys}
      onBlur={(e) => finish(e.target.value)}
      onPaste={(e) => e.stopPropagation()}
      onFocus={(e) => {
        const el = e.currentTarget;
        el.setSelectionRange(el.value.length, el.value.length);
      }}
    />
  );
}
