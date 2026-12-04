/** 표 화면 공용: 내려받기 "출처" 시트(C-1)·고친 칸을 변경 묶음 하나로 저장 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, errorText } from '../lib/api';
import type { UpdateOp } from './sheet';

interface SourceRow {
  id: string;
  title: string;
  publisher: string;
  url: string | null;
  published_raw: string | null;
  notice_number: string | null;
  retrieved_at: string;
}

/** 상위 계획의 출처(문서) → 출처 시트 줄(제목 · 발행 · 고시 번호 · 주소 · 확인일) */
export function useSheetSources(programs: readonly { id: string; name_ko: string; source_ids: string[] }[]) {
  const ids = [...new Set(programs.flatMap((p) => p.source_ids))].sort();
  const q = useQuery({
    queryKey: ['sheet-sources', ids],
    enabled: ids.length > 0,
    staleTime: 5 * 60_000,
    queryFn: () =>
      Promise.all(
        ids.map((id) =>
          api<{ data: SourceRow }>(`/v1/admin/source/${encodeURIComponent(id)}`)
            .then((r) => r.data)
            .catch(() => null),
        ),
      ),
  });
  const rows: { label: string; value: string }[] = [];
  for (const p of programs) rows.push({ label: '상위 계획', value: `${p.name_ko} (${p.id})` });
  for (const s of q.data ?? []) {
    if (!s) continue;
    rows.push({
      label: `출처 ${s.id}`,
      value: [s.title, s.publisher, s.notice_number, s.published_raw, s.url, `확인일 ${s.retrieved_at}`]
        .filter(Boolean)
        .join(' · '),
    });
  }
  if (programs.length && !ids.length) rows.push({ label: '출처', value: '공식 출처 미확인' });
  rows.push({ label: '내려받은 날', value: new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10) });
  rows.push({ label: '자료', value: '한국철도도감 관리 앱 — 화면의 표 그대로(거르기·정렬·보이는 칸 반영)' });
  return rows;
}

export interface SavedChangeset {
  id: string;
  applied: boolean;
}

/** 고친 칸 → 변경 묶음 하나(draft 제출 → 바로 승인 — 도메인 적용기). 승인이 실패하면 draft 로 남는다 */
export function useSaveOps(invalidate: readonly unknown[][], onSaved: (r: SavedChangeset) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ title, rationale, ops }: { title: string; rationale?: string; ops: UpdateOp[] }) => {
      const draft = await api<{ id: string }>('/v1/admin/changesets', {
        method: 'POST',
        json: { title, ...(rationale ? { rationale } : {}), origin: 'admin_edit', ops },
      });
      try {
        const r = await api<{ changeset_id: string }>(`/v1/admin/changesets/${encodeURIComponent(draft.id)}/approve`, {
          method: 'POST',
          json: {},
        });
        return { id: r.changeset_id ?? draft.id, applied: true };
      } catch (e) {
        toast.error(`반영하지 못해 검수 대기로 남겼습니다(${draft.id})\n${errorText(e)}`);
        return { id: draft.id, applied: false };
      }
    },
    onSuccess: async (r) => {
      if (r.applied) toast.success(`변경 묶음으로 저장했습니다 (${r.id})`);
      onSaved(r);
      await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
    },
    onError: (e) => toast.error(errorText(e)),
  });
}
