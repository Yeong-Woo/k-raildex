/**
 * 노선 흡수(LG.7 — 11 문서 8-1절): 연장·개량 구간 노선(합칠 노선이 적힌 노선)을 개통 때 받을 노선에 합친다.
 * 미리 보기(GET /lines/:id/merge-preview) — 붙일 위치·옮길 정거장(새 id)·합칠 같은 역 그룹 정거장·참조 → 사유 → 적용
 * (POST /lines/:id/merge). 되돌릴 수 없다(역 병합과 같음). 개통 처리(정거장 상태·개통일·역번호·계획 단계)는 따로 한다.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { codeLabel, isCode } from '@k-raildex/contracts';
import { Badge, Button, Dialog, Input, Select } from '@k-raildex/ui';
import { GitMerge } from 'lucide-react';
import { toast } from 'sonner';
import type { MergeLinePreview } from '@k-raildex/domain';
import { api, errorText, qs } from '../lib/api';
import { RefInput } from '../form/widgets/RefInput';

const statusText = (s: string | null) => (s && isCode('status', s) ? codeLabel('status', s) : (s ?? '착공 전'));

function MergeLineDialog({
  fromId,
  defaultIntoId,
  onOpenChange,
  onDone,
}: {
  fromId: string;
  defaultIntoId: string | null;
  onOpenChange: (o: boolean) => void;
  onDone: (intoId: string) => void;
}) {
  const qc = useQueryClient();
  const [intoId, setIntoId] = useState<string | null>(defaultIntoId);
  const [after, setAfter] = useState('');
  const [linkRole, setLinkRole] = useState<'extends' | 'keep'>('extends');
  const [reason, setReason] = useState('');
  const stops = useQuery({
    queryKey: ['line-stations', intoId],
    enabled: !!intoId,
    queryFn: () =>
      api<{ items: { id: string; seq: number; station_name_ko: string; branch: string | null }[] }>(
        `/v1/admin/lines/${encodeURIComponent(intoId!)}/stations`,
      ),
  });
  const pv = useQuery({
    queryKey: ['merge-line-preview', fromId, intoId, after],
    enabled: !!intoId && intoId !== fromId,
    queryFn: () =>
      api<MergeLinePreview>(
        `/v1/admin/lines/${encodeURIComponent(fromId)}/merge-preview${qs({ into_id: intoId!, after_line_station_id: after || undefined })}`,
      ),
  });
  const merge = useMutation({
    mutationFn: () =>
      api(`/v1/admin/lines/${encodeURIComponent(fromId)}/merge${qs({ rationale: reason || undefined })}`, {
        method: 'POST',
        json: {
          into_id: intoId,
          after_line_station_id: after || null,
          link_role: linkRole,
          reason: reason || undefined,
        },
      }),
    onSuccess: async () => {
      toast.success(`${fromId} 를 ${intoId} 에 합쳤습니다`);
      await Promise.all(['entity', 'list', 'quality', 'map'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onOpenChange(false);
      onDone(intoId!);
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const p = pv.data;
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="본 노선에 합치기"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button
            data-testid="merge-line-apply"
            disabled={!p || merge.isPending || !reason.trim()}
            title={!reason.trim() ? '합치는 사유를 적으세요' : undefined}
            onClick={() => merge.mutate()}
          >
            {merge.isPending ? '합치는 중…' : '합치기(되돌릴 수 없음)'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm" data-testid="merge-line-dialog">
        <div>
          <label className="mb-1 block text-xs text-fg-muted">받을 노선</label>
          <RefInput target="line" value={intoId} onChange={(v) => (setIntoId(v), setAfter(''))} />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-fg-muted" htmlFor="ml-after">
              붙일 위치(이 정거장 뒤)
            </label>
            <Select id="ml-after" value={after} onChange={(e) => setAfter(e.target.value)}>
              <option value="">자동(같은 역 그룹 정거장 뒤, 없으면 본선 끝)</option>
              {(stops.data?.items ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.seq}. {s.station_name_ko}
                  {s.branch ? ` (지선 ${s.branch})` : ''}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-fg-muted" htmlFor="ml-role">
              계획 연결 역할
            </label>
            <Select id="ml-role" value={linkRole} onChange={(e) => setLinkRole(e.target.value as 'extends' | 'keep')}>
              <option value="extends">신설 → 연장으로 바꿈</option>
              <option value="keep">그대로</option>
            </Select>
          </div>
        </div>
        {pv.isError ? <p className="text-xs text-danger">{errorText(pv.error)}</p> : null}
        {p ? (
          <div className="flex flex-col gap-2 text-xs" data-testid="merge-line-preview">
            <div>
              <b>{p.from.name_ko}</b> <code className="text-fg-muted">{p.from.id}</code> ({statusText(p.from.status)}) →{' '}
              <b>{p.into.name_ko}</b> <code className="text-fg-muted">{p.into.id}</code> ({statusText(p.into.status)}) ·
              붙일 위치: {p.after ? `${p.after.name} 뒤` : '맨 앞'}
            </div>
            <div>
              <div className="font-semibold">옮길 정거장 {p.moving.length}</div>
              <ul className="space-y-0.5">
                {p.moving.map((m) => (
                  <li key={m.id}>
                    {m.name} <code className="text-fg-muted">{m.id}</code> → <code>{m.new_id}</code>{' '}
                    <Badge tone="neutral">{statusText(m.status)}</Badge>
                  </li>
                ))}
              </ul>
            </div>
            {p.twins.length ? (
              <div>
                <div className="font-semibold">같은 역 그룹이라 합칠 정거장 {p.twins.length}</div>
                <ul className="space-y-0.5">
                  {p.twins.map((t) => (
                    <li key={t.id}>
                      {t.name} <code className="text-fg-muted">{t.id}</code> → <code>{t.into_id}</code>(받을 노선 값
                      우선, 빈칸만 채움)
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              옮길 참조: {p.references.length ? p.references.map((r) => `${r.table} ${r.count}`).join(' · ') : '없음'} ·
              별칭·출처·첨부는 받을 노선으로, 이 노선 이름은 받을 노선의 옛 이름으로, 옛 id 는 리다이렉트
            </div>
            {p.warnings.map((w) => (
              <p key={w} className="text-warning">
                {w}
              </p>
            ))}
          </div>
        ) : null}
        <div>
          <label className="mb-1 block text-xs text-fg-muted" htmlFor="ml-reason">
            사유(변경 이력에 남음)
          </label>
          <Input
            id="ml-reason"
            value={reason}
            placeholder="예: 2028-12 개통으로 본선에 합침"
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      </div>
    </Dialog>
  );
}

export function MergeLineButton({
  fromId,
  intoId,
  onDone,
}: {
  fromId: string;
  intoId: string | null;
  onDone: (intoId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" data-testid="merge-line-open" onClick={() => setOpen(true)}>
        <GitMerge className="size-4" /> 본 노선에 합치기
      </Button>
      {open ? <MergeLineDialog fromId={fromId} defaultIntoId={intoId} onOpenChange={setOpen} onDone={onDone} /> : null}
    </>
  );
}
