/**
 * 계획 OSM 계획 선로 → 노선 OSM 대응 이관(2026-11-30 사용자 지시, 0056 후속).
 * 미리 보기(GET /plans/:id/osm-transfer-preview) → 적용(POST /plans/:id/osm-transfer, 노선·계획 한 변경 묶음).
 * 검수 목록 X-plan-osm-transfer 행과 계획 상세에서 연다.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { codeLabel, isCode } from '@k-raildex/contracts';
import type { PlanOsmTransferPreview } from '@k-raildex/domain';
import { Badge, Button, Dialog, Input } from '@k-raildex/ui';
import { ArrowRightLeft } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorText, qs } from '../lib/api';

const statusText = (s: string) => (isCode('status', s) ? codeLabel('status', s) : s);
const roleText = (r: string) => (isCode('planLineRole', r) ? codeLabel('planLineRole', r) : r);
const list = (xs: (string | number)[]) => (xs.length ? xs.join(', ') : '없음');

function PlanOsmTransferDialog({
  planId,
  defaultLineId,
  open,
  onOpenChange,
}: {
  planId: string;
  defaultLineId?: string | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [lineId, setLineId] = useState<string | null>(defaultLineId ?? null);
  const [reason, setReason] = useState('');
  const preview = useQuery({
    queryKey: ['plan-osm-transfer', planId, lineId],
    enabled: open,
    queryFn: () =>
      api<PlanOsmTransferPreview>(
        `/v1/admin/plans/${encodeURIComponent(planId)}/osm-transfer-preview${qs({ line_id: lineId ?? undefined })}`,
      ),
  });
  const p = preview.data;
  const chosen = lineId ?? p?.line_id ?? null;
  const apply = useMutation({
    mutationFn: () =>
      api(`/v1/admin/plans/${encodeURIComponent(planId)}/osm-transfer`, {
        method: 'POST',
        json: { line_id: chosen, reason: reason.trim() || undefined },
      }),
    onSuccess: async () => {
      toast.success(`OSM 계획 선로를 ${chosen} 노선 OSM 대응으로 옮겼습니다`);
      onOpenChange(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['quality'] }),
        qc.invalidateQueries({ queryKey: ['entity'] }),
        qc.invalidateQueries({ queryKey: ['map'] }),
      ]);
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const empty = !p?.plan_osm_map || (!p.plan_osm_map.way_names.length && !p.plan_osm_map.way_ids.length);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="OSM 계획 선로 → 노선으로 이관"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button
            data-testid="plan-osm-transfer-apply"
            disabled={!p || empty || !chosen || apply.isPending}
            onClick={() => apply.mutate()}
          >
            <ArrowRightLeft className="size-4" /> {apply.isPending ? '옮기는 중…' : '이관'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm" data-testid="plan-osm-transfer-dialog">
        {preview.isLoading ? (
          <p className="text-xs text-fg-muted">미리 보기 불러오는 중…</p>
        ) : preview.error ? (
          <p className="text-xs text-danger">{errorText(preview.error)}</p>
        ) : p ? (
          <>
            <div className="text-xs">
              계획 <span className="font-semibold">{p.plan_name}</span>{' '}
              <code className="text-fg-muted">{p.plan_id}</code>
            </div>
            {empty ? <p className="text-xs text-danger">이 계획에는 옮길 OSM 계획 선로가 없습니다.</p> : null}
            <div>
              <div className="mb-1 text-xs font-semibold">옮길 노선(계획의 신설·연장 노선)</div>
              {p.candidates.length ? (
                <ul className="space-y-1 text-xs">
                  {p.candidates.map((c) => (
                    <li key={c.line_id}>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="radio"
                          name="plan-osm-transfer-line"
                          checked={chosen === c.line_id}
                          onChange={() => setLineId(c.line_id)}
                        />
                        {c.name_ko} <code className="text-fg-muted">{c.line_id}</code>
                        <span className="text-fg-muted">
                          · {roleText(c.role)} · {statusText(c.status)}
                        </span>
                        {c.reasons.map((r) => (
                          <Badge key={r} tone="info">
                            {r}
                          </Badge>
                        ))}
                      </label>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-danger">
                  신설·연장 노선이 없습니다. 계획 편집 → 노선과 역할에서 먼저 잇습니다.
                </p>
              )}
            </div>
            {p.names.length ? (
              <div>
                <div className="mb-1 text-xs font-semibold">way 이름별 OSM 선로</div>
                <ul className="space-y-0.5 text-xs" data-testid="plan-osm-transfer-names">
                  {p.names.map((n) => (
                    <li key={n.name}>
                      {n.name} — 계획 선로 {n.proposed} · 공사 중·완공 {n.track}
                      {n.track === 0 ? (
                        <span className="text-warn"> (아직 계획 선로뿐 — 이관하면 이 이름의 선형이 사라짐)</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {p.line_osm_map_after ? (
              <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                <div className="rounded border border-border p-2">
                  <div className="text-[11px] text-fg-muted">노선 OSM 대응 — 지금</div>
                  <div>relation: {list(p.line_osm_map_before?.relation_ids ?? [])}</div>
                  <div>way 이름: {list(p.line_osm_map_before?.way_names ?? [])}</div>
                  <div>way id: {list(p.line_osm_map_before?.way_ids ?? [])}</div>
                </div>
                <div className="rounded border border-border p-2">
                  <div className="text-[11px] text-fg-muted">이관 뒤</div>
                  <div>relation: {list(p.line_osm_map_after.relation_ids)}</div>
                  <div>way 이름: {list(p.line_osm_map_after.way_names)}</div>
                  <div>way id: {list(p.line_osm_map_after.way_ids)}</div>
                </div>
              </div>
            ) : null}
            <div>
              <label className="mb-1 block text-xs text-fg-muted" htmlFor="plan-osm-transfer-reason">
                사유(선택)
              </label>
              <Input
                id="plan-osm-transfer-reason"
                value={reason}
                placeholder="예: 2027-03 착공, OSM 공사 중 표시"
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <p className="text-xs text-fg-muted">
              계획 쪽 OSM 계획 선로는 비워집니다. 한 변경 묶음이라 되돌리기도 한 번입니다.
            </p>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}

export function PlanOsmTransferButton({ planId, lineId }: { planId: string; lineId?: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="h-7 text-xs"
        data-testid="plan-osm-transfer-open"
        onClick={() => setOpen(true)}
      >
        <ArrowRightLeft className="size-3.5" /> 노선으로 이관…
      </Button>
      {open ? (
        <PlanOsmTransferDialog planId={planId} defaultLineId={lineId} open={open} onOpenChange={setOpen} />
      ) : null}
    </>
  );
}
