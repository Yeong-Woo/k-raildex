/**
 * 열차 탭(ST-37) — 목록: 열차 운행을 운영기관 + 열차번호로 묶는다. 판(기본 = 오늘 유효한 판)·운영기관·운행 노선·등급·열차번호·문제 거르기.
 * 운행·정차는 기계적 데이터(읽기 전용). 문제 표시는 품질 규칙 X-trip-* 와 같은 조건.
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { AdminTimetableEdition, AdminTrainList, AdminTrainProblems } from '@k-raildex/contracts';
import { Badge, Button, Card, Empty, Input, Select } from '@k-raildex/ui';
import { useState } from 'react';
import { RefInput } from '../form/widgets/RefInput';
import { api, errorText, qs } from '../lib/api';

export interface TrainsSearch {
  edition?: string;
  operator_id?: string;
  service_id?: string;
  train_class_id?: string;
  q?: string;
  problem?: 'any' | 'unresolved_stop' | 'no_service' | 'no_number_range' | 'coupling';
  offset?: number;
}

const LIMIT = 100;
const STATE_LABEL = { current: '현재', past: '지난 판', future: '다음 판' } as const;

export const PROBLEM_LABELS: Record<NonNullable<TrainsSearch['problem']>, string> = {
  any: '문제 있음(전부)',
  unresolved_stop: '미해석 정차',
  no_service: '운행 노선 미배정',
  no_number_range: '열차번호대 없음',
  coupling: '중련 후보',
};

export function useEditions() {
  return useQuery({
    queryKey: ['timetable-editions'],
    queryFn: () => api<{ items: AdminTimetableEdition[] }>('/v1/admin/timetable-editions'),
    staleTime: 60_000,
  });
}

export function editionLabel(e: AdminTimetableEdition) {
  return `${e.title} · ${e.valid_from}~${e.valid_to ?? ''} (${STATE_LABEL[e.state]}, ${e.trip_count})`;
}

/** 문제 배지 */
export function ProblemBadges({ p }: { p: AdminTrainProblems }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {p.unresolved_stops ? <Badge tone="danger">미해석 {p.unresolved_stops}</Badge> : null}
      {p.no_service ? <Badge tone="danger">운행 노선 없음</Badge> : null}
      {p.no_number_range ? <Badge tone="warn">번호대 없음</Badge> : null}
      {p.coupling_with.length ? <Badge tone="info">중련 후보 {p.coupling_with.join('·')}</Badge> : null}
    </span>
  );
}

export function Trains() {
  const search = useSearch({ from: '/trains' });
  const navigate = useNavigate({ from: '/trains' });
  const set = (patch: Partial<TrainsSearch>) => void navigate({ search: { ...search, offset: undefined, ...patch } });
  const [q, setQ] = useState(search.q ?? '');
  const editions = useEditions();
  const list = useQuery({
    queryKey: ['trains', search],
    queryFn: () =>
      api<AdminTrainList>(`/v1/admin/trains${qs({ ...search, limit: LIMIT, offset: search.offset ?? 0 })}`),
  });
  const offset = search.offset ?? 0;

  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-lg font-bold">열차</h1>
      <p className="text-xs text-fg-muted">
        열차 = 운영기관 + 열차번호(차량번호·편성번호 아님). 운행·정차 시각은 수집기가 판 단위로 넣는 기계적 데이터라
        여기서 고치지 않는다 — 미해석 역명은 정거장 별칭 제안, 메모·관계는 상세에서.
      </p>
      <Card className="flex flex-wrap items-end gap-2 p-3 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-fg-muted">판</span>
          <Select
            className="h-8 w-80"
            value={search.edition ?? 'current'}
            onChange={(e) => set({ edition: e.target.value === 'current' ? undefined : e.target.value })}
          >
            <option value="current">오늘 유효한 판 전부</option>
            <option value="all">모든 판</option>
            {editions.data?.items.map((e) => (
              <option key={e.id} value={e.id}>
                {editionLabel(e)}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex w-56 flex-col gap-1">
          <span className="text-xs text-fg-muted">운영기관</span>
          <RefInput
            target="operator"
            value={search.operator_id ?? null}
            onChange={(v) => set({ operator_id: v ?? undefined })}
          />
        </label>
        <label className="flex w-56 flex-col gap-1">
          <span className="text-xs text-fg-muted">운행 노선(주·경유)</span>
          <RefInput
            target="service"
            value={search.service_id ?? null}
            onChange={(v) => set({ service_id: v ?? undefined })}
          />
        </label>
        <label className="flex w-48 flex-col gap-1">
          <span className="text-xs text-fg-muted">등급</span>
          <RefInput
            target="train_class"
            value={search.train_class_id ?? null}
            onChange={(v) => set({ train_class_id: v ?? undefined })}
          />
        </label>
        <form
          className="flex flex-col gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            set({ q: q.trim() || undefined });
          }}
        >
          <span className="text-xs text-fg-muted">열차번호</span>
          <Input className="h-8 w-32" value={q} onChange={(e) => setQ(e.target.value)} placeholder="101" />
        </form>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-fg-muted">문제</span>
          <Select
            className="h-8 w-40"
            value={search.problem ?? ''}
            onChange={(e) => set({ problem: (e.target.value || undefined) as TrainsSearch['problem'] })}
          >
            <option value="">전부</option>
            {Object.entries(PROBLEM_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </label>
      </Card>
      <Card>
        {list.error ? (
          <Empty>{errorText(list.error)}</Empty>
        ) : !list.data?.items.length ? (
          <Empty>{list.isLoading ? '불러오는 중…' : '해당 열차 없음'}</Empty>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="train-list">
                <thead className="text-left text-xs text-fg-muted">
                  <tr>
                    <th className="px-3 py-2">열차번호</th>
                    <th className="px-3 py-2">운영기관</th>
                    <th className="px-3 py-2">운행 노선</th>
                    <th className="px-3 py-2">등급 · 차량 형식</th>
                    <th className="px-3 py-2">운행일 · 기점→종점 · 첫 출발 · 정차</th>
                    <th className="px-3 py-2">문제</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((it) => {
                    const services = [
                      ...new Map(
                        it.trips.flatMap((t) => [
                          ...(t.service ? [[t.service.id, t.service.name_ko] as const] : []),
                          ...t.via_services.map((v) => [v.id, `${v.name_ko}(경유)`] as const),
                        ]),
                      ).values(),
                    ];
                    const cls = [
                      ...new Set(
                        it.trips.flatMap((t) =>
                          [t.train_class?.name_ko, t.rolling_stock_model?.name_ko].filter(Boolean),
                        ),
                      ),
                    ];
                    return (
                      <tr key={`${it.operator.id}/${it.train_no}`} className="border-t border-border align-top">
                        <td className="px-3 py-1.5 font-medium">
                          <Link
                            to="/trains/$operator/$trainNo"
                            params={{ operator: it.operator.id, trainNo: it.train_no }}
                            className="hover:underline"
                          >
                            {it.train_no}
                          </Link>
                        </td>
                        <td className="px-3 py-1.5 text-xs">{it.operator.name_ko}</td>
                        <td className="px-3 py-1.5 text-xs">{services.join(', ') || '—'}</td>
                        <td className="px-3 py-1.5 text-xs">{cls.join(' · ') || '—'}</td>
                        <td className="px-3 py-1.5 text-xs">
                          {it.trips.map((t) => (
                            <div key={t.trip_id}>
                              {t.days_label} · {t.origin_name ?? '?'}→{t.dest_name ?? '?'} · {t.first_time ?? '—'} ·{' '}
                              {t.stop_count}
                            </div>
                          ))}
                        </td>
                        <td className="px-3 py-1.5">
                          <ProblemBadges p={it.problems} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex items-center gap-2 border-t border-border px-3 py-2 text-sm">
              <Button
                variant="secondary"
                disabled={offset === 0}
                onClick={() => set({ offset: Math.max(0, offset - LIMIT) || undefined })}
              >
                이전
              </Button>
              <span className="text-xs text-fg-muted">
                {offset + 1}–{offset + list.data.items.length} / {list.data.total}
              </span>
              <Button
                variant="secondary"
                disabled={offset + LIMIT >= list.data.total}
                onClick={() => set({ offset: offset + LIMIT })}
              >
                다음
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
