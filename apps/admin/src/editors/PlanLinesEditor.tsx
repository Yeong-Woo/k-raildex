/**
 * 계획 "노선과 역할"(plan_line) 편집 — 일반 하위 목록 편집기(역할·구간·대표 안·근거·안 탈락) + [새 노선 만들기]·[다른 안 추가].
 * - 새 노선 만들기(2026-11-27, X-plan-no-line): 계획 출처로 노선을 만들고 이 계획에 역할과 함께 잇는다.
 * - 다른 안 추가(LG.6, 2026-11-30): 같은 계획의 신설·연장 노선을 기준 안으로 이름·범주·분류·합칠 노선을 물려받은 노선을 만들고
 *   대표가 아닌 안으로 잇는다. 역 그룹은 함께 쓰고 정거장은 노선마다(정거장 복사). 대표 안에는 근거가 필요하다(V-H22).
 * 착공 전 노선(상태 비움 = 계획에서 계산, LG-2)은 계획 연결이 있어야 하므로(V-H21) 노선 만들기와 계획 연결을 한 변경 묶음으로
 * 저장한다(POST /v1/admin/plans/:id/lines) — 그래서 계획에 저장하지 않은 변경이 없을 때만 쓴다.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import {
  codeLabel,
  codes,
  entityContracts,
  ID_PREFIX,
  isEntityId,
  type Code,
  type PlanLine,
  type Widget,
} from '@k-raildex/contracts';
import { Button, Dialog, Input, Select } from '@k-raildex/ui';
import { Copy, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorText, type EntityResponse } from '../lib/api';
import type { Z } from '../form/introspect';
import { WidgetInput } from '../form/widgets/Widget';

type Obj = Record<string, unknown>;

const planShape = (entityContracts.plan.create as unknown as { shape: Record<string, Z> }).shape;
const LINES_WIDGET: Widget = { kind: 'editor', editor: 'plan_lines' } as Widget;
const META_KEYS = new Set(['version', 'created_at', 'updated_at', 'deleted_at', 'last_changeset_id', 'reviewed_at']);

/** plan-seoul-seobu-line → line-seoul-seobu-line */
const suggestLineId = (planId: string) =>
  planId.startsWith(`${ID_PREFIX.plan}-`) ? `${ID_PREFIX.line}-${planId.slice(ID_PREFIX.plan.length + 1)}` : '';

const label = (t: string, el: ReactNode, htmlFor?: string) => (
  <div>
    <label className="mb-1 block text-xs text-fg-muted" htmlFor={htmlFor}>
      {t}
    </label>
    {el}
  </div>
);

/** 노선 만들기 + 계획 연결(한 변경 묶음). 성공하면 계획을 다시 불러온다 */
function useAddLine(planId: string, onDone: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Obj) =>
      api<{ line_id: string; changeset_id: string | null }>(`/v1/admin/plans/${encodeURIComponent(planId)}/lines`, {
        method: 'POST',
        json: body,
      }),
    onSuccess: async (r) => {
      toast.success(`노선 ${r.line_id} 를 만들어 이 계획에 이었습니다 (${r.changeset_id ?? ''})`);
      onDone();
      await Promise.all(
        [['entity', 'plan', planId], ['entity', 'line'], ['quality'], ['list']].map((k) =>
          qc.invalidateQueries({ queryKey: k }),
        ),
      );
    },
    onError: (e) => toast.error(errorText(e)),
  });
}

function NewLineDialog({
  record,
  version,
  onOpenChange,
}: {
  record: Obj;
  version: number;
  onOpenChange: (o: boolean) => void;
}) {
  const planId = String(record.id ?? '');
  const [id, setId] = useState(suggestLineId(planId));
  const [nameKo, setNameKo] = useState(String(record.name_ko ?? ''));
  const [nameEn, setNameEn] = useState(String(record.name_en ?? ''));
  const [altName, setAltName] = useState('');
  const [category, setCategory] = useState<Code<'lineCategory'> | ''>('');
  const [railClass, setRailClass] = useState<Code<'railClass'> | ''>('');
  const [status, setStatus] = useState<'' | 'under_construction'>('');
  const [role, setRole] = useState<Code<'planLineRole'>>('new');
  const add = useAddLine(planId, () => onOpenChange(false));
  const idOk = isEntityId('line', id);
  // 착공부터는 범주·법적 분류가 필요하다(0065)
  const classOk = status === '' || (!!category && !!railClass);
  const hasSources = ((record.sources as unknown[] | null) ?? []).length > 0;

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="새 노선 만들기"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button
            data-testid="new-line-create"
            disabled={!idOk || !nameKo.trim() || !hasSources || !classOk || add.isPending}
            onClick={() =>
              add.mutate({
                plan_version: version,
                line: {
                  id,
                  name_ko: nameKo.trim(),
                  name_en: nameEn.trim() || null,
                  alternative_name: altName.trim() || null,
                  category: category || null,
                  rail_class: railClass || null,
                  status: status || null,
                },
                link: { role },
              })
            }
          >
            {add.isPending ? '만드는 중…' : '노선 만들어 잇기'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2" data-testid="new-line-dialog">
        {label(
          '노선 id',
          <>
            <Input id="nl-id" value={id} onChange={(e) => setId(e.target.value.trim())} />
            {!idOk ? <p className="mt-1 text-xs text-danger">line- 로 시작하는 영문 소문자·숫자·하이픈</p> : null}
          </>,
          'nl-id',
        )}
        {label(
          '이 계획에서의 역할',
          <Select id="nl-role" value={role} onChange={(e) => setRole(e.target.value as Code<'planLineRole'>)}>
            {codes.planLineRole.values.map((v) => (
              <option key={v} value={v}>
                {codeLabel('planLineRole', v)}
              </option>
            ))}
          </Select>,
          'nl-role',
        )}
        {label('이름', <Input id="nl-name" value={nameKo} onChange={(e) => setNameKo(e.target.value)} />, 'nl-name')}
        {label(
          '영문 이름',
          <Input id="nl-name-en" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />,
          'nl-name-en',
        )}
        {label(
          '안 이름(선택 — 여러 안이 있을 때, 예: A안)',
          <Input id="nl-alt" value={altName} onChange={(e) => setAltName(e.target.value)} />,
          'nl-alt',
        )}
        {label(
          '상태',
          <Select
            id="nl-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as '' | 'under_construction')}
          >
            <option value="">착공 전(계획에서 계산)</option>
            <option value="under_construction">{codeLabel('status', 'under_construction')}</option>
          </Select>,
          'nl-status',
        )}
        {label(
          '노선 종류',
          <Select
            id="nl-category"
            value={category}
            onChange={(e) => setCategory(e.target.value as Code<'lineCategory'> | '')}
          >
            <option value="">미확인</option>
            {codes.lineCategory.values.map((v) => (
              <option key={v} value={v}>
                {codeLabel('lineCategory', v)}
              </option>
            ))}
          </Select>,
          'nl-category',
        )}
        {label(
          '철도 구분(법적 분류)',
          <Select
            id="nl-rail"
            value={railClass}
            onChange={(e) => setRailClass(e.target.value as Code<'railClass'> | '')}
          >
            <option value="">미확인</option>
            {codes.railClass.values.map((v) => (
              <option key={v} value={v}>
                {codeLabel('railClass', v)}
              </option>
            ))}
          </Select>,
          'nl-rail',
        )}
        {!classOk ? (
          <p className="text-xs text-danger sm:col-span-2">공사 중 노선은 노선 종류·철도 구분이 필요합니다</p>
        ) : null}
        <p className="text-xs text-fg-muted sm:col-span-2">
          {hasSources ? (
            '계획의 출처를 노선 출처로 붙입니다. 근거로 정할 수 없는 종류·구분은 미확인으로 두면 품질 목록(X-line-class-unknown)에 올라갑니다. 역·선형은 만든 뒤 노선 편집·미래 노선 편집에서 채웁니다.'
          ) : (
            <span className="text-danger">계획에 출처가 없습니다 — 계획에 출처를 먼저 붙이세요</span>
          )}
        </p>
      </div>
    </Dialog>
  );
}

function AlternativeDialog({
  record,
  version,
  rows,
  onOpenChange,
}: {
  record: Obj;
  version: number;
  rows: PlanLine[];
  onOpenChange: (o: boolean) => void;
}) {
  const planId = String(record.id ?? '');
  const bases = rows.filter((r) => r.role === 'new' || r.role === 'extends');
  const [baseId, setBaseId] = useState(bases.find((r) => r.is_representative)?.line_id ?? bases[0]?.line_id ?? '');
  const [id, setId] = useState(baseId ? `${baseId}-b` : '');
  const [altName, setAltName] = useState('B안');
  const [baseAlt, setBaseAlt] = useState('A안');
  const [copyStops, setCopyStops] = useState(true);
  const [repNote, setRepNote] = useState('');
  const add = useAddLine(planId, () => onOpenChange(false));
  const idOk = isEntityId('line', id);
  // 대표 안에 근거가 없으면 지금 적어야 한다(V-H22)
  const repNeedsBasis = rows.some(
    (r) =>
      (r.role === 'new' || r.role === 'extends') &&
      r.is_representative &&
      !r.representative_source_id &&
      !(r.representative_note ?? '').trim(),
  );

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="다른 안 추가"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button
            data-testid="alt-line-create"
            disabled={!idOk || !baseId || !altName.trim() || (repNeedsBasis && !repNote.trim()) || add.isPending}
            onClick={() =>
              add.mutate({
                plan_version: version,
                line: { id, alternative_name: altName.trim() },
                link: { role: 'new' },
                alternative_of: {
                  line_id: baseId,
                  base_alternative_name: baseAlt.trim() || null,
                  copy_stops: copyStops,
                },
                ...(repNeedsBasis ? { representative: { note: repNote.trim() } } : {}),
              })
            }
          >
            {add.isPending ? '만드는 중…' : '안 노선 만들어 잇기'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2" data-testid="alt-line-dialog">
        {label(
          '기준 안(이름·종류·구분·합칠 노선을 물려받음)',
          <Select
            id="al-base"
            value={baseId}
            onChange={(e) => {
              setBaseId(e.target.value);
              setId(`${e.target.value}-b`);
            }}
          >
            {bases.map((r) => (
              <option key={r.line_id} value={r.line_id}>
                {r.line_id}
                {r.is_representative ? ' (대표)' : ''}
              </option>
            ))}
          </Select>,
          'al-base',
        )}
        {label(
          '새 안 노선 id',
          <>
            <Input id="al-id" value={id} onChange={(e) => setId(e.target.value.trim())} />
            {!idOk ? <p className="mt-1 text-xs text-danger">line- 로 시작하는 영문 소문자·숫자·하이픈</p> : null}
          </>,
          'al-id',
        )}
        {label(
          '새 안 이름',
          <Input id="al-alt" value={altName} onChange={(e) => setAltName(e.target.value)} />,
          'al-alt',
        )}
        {label(
          '기준 안 이름(비어 있을 때만 붙임)',
          <Input id="al-base-alt" value={baseAlt} onChange={(e) => setBaseAlt(e.target.value)} />,
          'al-base-alt',
        )}
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={copyStops} onChange={(e) => setCopyStops(e.target.checked)} />
          기준 안의 정거장을 복사(역 그룹은 함께 쓰고 정거장은 새 안에 따로 — 상태 계획, 순서 미확정)
        </label>
        {repNeedsBasis ? (
          <div className="sm:col-span-2">
            {label(
              '대표 안 근거(대표가 아닌 안이 생기면 필요, V-H22)',
              <Input
                id="al-rep-note"
                value={repNote}
                placeholder="예: 기본계획 고시 노선안"
                onChange={(e) => setRepNote(e.target.value)}
              />,
              'al-rep-note',
            )}
          </div>
        ) : null}
        <p className="text-xs text-fg-muted sm:col-span-2">
          새 안은 대표가 아닌 안으로 이어지고 공개 사이트에 나오지 않습니다. 선형은 미래 노선 편집에서 그 노선을 골라
          그립니다.
        </p>
      </div>
    </Dialog>
  );
}

export function PlanLinesEditor({ name, record, onChange }: { name: string; record: Obj; onChange: (v: Obj) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState<'new' | 'alt' | null>(null);
  const rows = (record[name] as PlanLine[] | null) ?? [];
  const planId = String(record.id ?? '');
  const isNew = !isEntityId('plan', planId);
  const cached = isNew ? undefined : qc.getQueryData<EntityResponse>(['entity', 'plan', planId]);
  // 노선 만들기는 계획을 서버에서 바로 고친다 — 저장하지 않은 변경이 있으면 먼저 저장해야 한다
  const clean =
    !!cached &&
    Object.keys(record).every(
      (k) => META_KEYS.has(k) || JSON.stringify(record[k] ?? null) === JSON.stringify(cached.data[k] ?? null),
    );
  const hint = isNew ? '계획을 먼저 만드세요' : !clean ? '계획의 저장하지 않은 변경을 먼저 저장하세요' : undefined;
  const hasBuild = rows.some((r) => r.role === 'new' || r.role === 'extends');
  return (
    <div className="flex flex-col gap-2" data-testid="plan-lines-editor">
      {!rows.length ? (
        <p className="rounded border border-danger/30 bg-danger-soft/40 px-2 py-1 text-xs text-danger">
          이어진 노선이 없습니다. 기존 노선이면 [항목 추가]로 고르고, 새로 생기는 노선이면 [새 노선 만들기].
        </p>
      ) : null}
      <WidgetInput
        widget={LINES_WIDGET}
        schema={planShape[name]}
        value={rows}
        onChange={(v) => onChange({ ...record, [name]: v })}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          data-testid="new-line-open"
          disabled={!!hint}
          title={hint}
          onClick={() => setOpen('new')}
        >
          <Plus className="size-3.5" /> 새 노선 만들기
        </Button>
        {hasBuild ? (
          <Button
            size="sm"
            variant="outline"
            data-testid="alt-line-open"
            disabled={!!hint}
            title={hint}
            onClick={() => setOpen('alt')}
          >
            <Copy className="size-3.5" /> 다른 안 추가
          </Button>
        ) : null}
        {hint && !isNew ? <span className="text-xs text-fg-muted">{hint}</span> : null}
      </div>
      {open === 'new' && cached ? (
        <NewLineDialog record={record} version={cached.version} onOpenChange={(o) => setOpen(o ? 'new' : null)} />
      ) : null}
      {open === 'alt' && cached ? (
        <AlternativeDialog
          record={record}
          version={cached.version}
          rows={rows}
          onOpenChange={(o) => setOpen(o ? 'alt' : null)}
        />
      ) : null}
    </div>
  );
}
