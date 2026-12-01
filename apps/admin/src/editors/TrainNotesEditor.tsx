/**
 * 열차 메모·관계 편집기(ST-14·ST-9, 0075 operator_train_note·operator_train_relation). 열차는 개체가 아니라 운영기관 + 열차번호 키라
 * 운영기관 레코드의 train_notes·train_relations 배열을 고친다 — 배열은 통째로 저장하므로 다른 열차번호 항목을 그대로 둔다.
 * - trainNo 를 주면 그 열차번호 항목만 보이고(관계는 상대 번호 쪽도), 새 행의 열차번호를 채운다(열차 탭 상세).
 * - 주지 않으면 운영기관 편집 화면에서 전체(열차번호 거르기 입력).
 * 출처는 필수, 날짜는 퍼지 날짜(YYYY · YYYY-MM · YYYY-MM-DD · ?).
 */
import { codes, type OperatorTrainNote, type OperatorTrainRelation } from '@k-raildex/contracts';
import { Button, Input, Select } from '@k-raildex/ui';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { FuzzyCell } from '../form/widgets/FuzzyCell';
import { RefInput } from '../form/widgets/RefInput';

type Note = Partial<OperatorTrainNote>;
type Rel = Partial<OperatorTrainRelation>;

const codeOptions = <D extends 'trainNoteKind' | 'trainRelationKind'>(d: D) =>
  codes[d].values.map((v) => (
    <option key={v} value={v}>
      {(codes[d].labels as Record<string, { ko: string }>)[v]?.ko ?? v}
    </option>
  ));

export function TrainNotesEditor({
  notes,
  relations,
  onChange,
  trainNo,
  errors = {},
}: {
  notes: Note[];
  relations: Rel[];
  onChange: (patch: { train_notes?: Note[]; train_relations?: Rel[] }) => void;
  /** 이 열차번호만(열차 탭) */
  trainNo?: string;
  errors?: Record<string, string>;
}) {
  const [filter, setFilter] = useState('');
  const key = trainNo ?? filter.trim();
  const showNote = (n: Note) => !key || n.train_no === key || (!trainNo && !!n.train_no?.includes(key));
  const showRel = (r: Rel) =>
    !key ||
    r.train_no === key ||
    r.related_train_no === key ||
    (!trainNo && (!!r.train_no?.includes(key) || !!r.related_train_no?.includes(key)));
  const setNote = (i: number, p: Partial<Note>) =>
    onChange({ train_notes: notes.map((n, j) => (j === i ? { ...n, ...p } : n)) });
  const setRel = (i: number, p: Partial<Rel>) =>
    onChange({ train_relations: relations.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const err = (prefix: string, i: number) =>
    Object.entries(errors)
      .filter(([k]) => k === `${prefix}.${i}` || k.startsWith(`${prefix}.${i}.`))
      .map(([k, v]) => `${k.split('.').slice(2).join('.')} ${v}`.trim());
  const shownNotes = notes.map((n, i) => [n, i] as const).filter(([n]) => showNote(n));
  const shownRels = relations.map((r, i) => [r, i] as const).filter(([r]) => showRel(r));

  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="train-notes-editor">
      {!trainNo ? (
        <div className="flex items-center gap-2">
          <Input
            className="h-8 w-48"
            placeholder="열차번호 거르기"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <span className="text-xs text-fg-muted">
            메모 {notes.length}개 · 관계 {relations.length}개 — 저장하면 다른 열차번호 항목도 그대로 함께 저장됩니다
          </span>
        </div>
      ) : null}

      <div>
        <div className="mb-1 flex items-center gap-2 text-xs font-semibold">
          열차 메모
          <Button
            size="sm"
            variant="ghost"
            className="h-6 text-xs"
            onClick={() =>
              onChange({ train_notes: [...notes, { train_no: key || '', kind: 'note', text: '', date: null }] })
            }
          >
            <Plus className="size-3.5" /> 메모 추가
          </Button>
        </div>
        {shownNotes.length === 0 ? <p className="text-xs text-fg-muted">없음</p> : null}
        <div className="flex flex-col gap-1.5">
          {shownNotes.map(([n, i]) => (
            <div key={i} className="flex flex-wrap items-center gap-1.5 rounded border border-border p-1.5">
              <Input
                className="h-8 w-24 text-xs"
                aria-label="열차번호"
                placeholder="열차번호"
                value={n.train_no ?? ''}
                disabled={!!trainNo}
                onChange={(e) => setNote(i, { train_no: e.target.value })}
              />
              <Select
                className="h-8 w-28 text-xs"
                aria-label="종류"
                value={n.kind ?? 'note'}
                onChange={(e) => setNote(i, { kind: e.target.value as Note['kind'] })}
              >
                {codeOptions('trainNoteKind')}
              </Select>
              <FuzzyCell
                className="h-8 w-32 px-1.5 text-xs"
                label="날짜"
                value={n.date ?? null}
                onChange={(v) => setNote(i, { date: v })}
              />
              <Input
                className="h-8 min-w-48 flex-1 text-xs"
                aria-label="내용"
                placeholder="내용"
                value={n.text ?? ''}
                onChange={(e) => setNote(i, { text: e.target.value })}
              />
              <div className="w-64">
                <RefInput
                  target="source"
                  value={n.source_id ?? null}
                  onChange={(v) => setNote(i, { source_id: v ?? undefined })}
                />
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="h-8"
                aria-label="메모 삭제"
                onClick={() => onChange({ train_notes: notes.filter((_, j) => j !== i) })}
              >
                <Trash2 className="size-3.5" />
              </Button>
              {err('train_notes', i).length ? (
                <p className="w-full text-xs text-danger">{err('train_notes', i).join(' · ')}</p>
              ) : !n.source_id ? (
                <p className="w-full text-xs text-warn">출처를 고르세요(필수)</p>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center gap-2 text-xs font-semibold">
          열차 관계(중련·분할·병결 — 출처로 확인된 것만)
          <Button
            size="sm"
            variant="ghost"
            className="h-6 text-xs"
            onClick={() =>
              onChange({
                train_relations: [
                  ...relations,
                  { train_no: key || '', related_train_no: '', kind: 'coupled', valid_from: null, valid_to: null },
                ],
              })
            }
          >
            <Plus className="size-3.5" /> 관계 추가
          </Button>
        </div>
        {shownRels.length === 0 ? <p className="text-xs text-fg-muted">없음</p> : null}
        <div className="flex flex-col gap-1.5">
          {shownRels.map(([r, i]) => (
            <div key={i} className="flex flex-wrap items-center gap-1.5 rounded border border-border p-1.5">
              <Input
                className="h-8 w-24 text-xs"
                aria-label="열차번호"
                placeholder="열차번호"
                value={r.train_no ?? ''}
                onChange={(e) => setRel(i, { train_no: e.target.value })}
              />
              <Select
                className="h-8 w-24 text-xs"
                aria-label="관계"
                value={r.kind ?? 'coupled'}
                onChange={(e) => setRel(i, { kind: e.target.value as Rel['kind'] })}
              >
                {codeOptions('trainRelationKind')}
              </Select>
              <Input
                className="h-8 w-24 text-xs"
                aria-label="상대 열차번호"
                placeholder="상대 번호"
                value={r.related_train_no ?? ''}
                onChange={(e) => setRel(i, { related_train_no: e.target.value })}
              />
              <FuzzyCell
                className="h-8 w-28 px-1.5 text-xs"
                label="유효 시작"
                value={r.valid_from ?? null}
                onChange={(v) => setRel(i, { valid_from: v })}
              />
              <FuzzyCell
                className="h-8 w-28 px-1.5 text-xs"
                label="유효 끝"
                value={r.valid_to ?? null}
                onChange={(v) => setRel(i, { valid_to: v })}
              />
              <Input
                className="h-8 min-w-32 flex-1 text-xs"
                aria-label="메모"
                placeholder="메모"
                value={r.note ?? ''}
                onChange={(e) => setRel(i, { note: e.target.value || null })}
              />
              <div className="w-64">
                <RefInput
                  target="source"
                  value={r.source_id ?? null}
                  onChange={(v) => setRel(i, { source_id: v ?? undefined })}
                />
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="h-8"
                aria-label="관계 삭제"
                onClick={() => onChange({ train_relations: relations.filter((_, j) => j !== i) })}
              >
                <Trash2 className="size-3.5" />
              </Button>
              {err('train_relations', i).length ? (
                <p className="w-full text-xs text-danger">{err('train_relations', i).join(' · ')}</p>
              ) : !r.source_id ? (
                <p className="w-full text-xs text-warn">출처를 고르세요(필수)</p>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
