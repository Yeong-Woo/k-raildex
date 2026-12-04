/** 목록 추가 필터(2026-11-28): 개체별로 시·도·권역·종류·철도 노선·운영기관 등. 값은 URL 검색 매개변수 = API 목록 매개변수 */
import { useQuery } from '@tanstack/react-query';
import { codes, type CodeDomain, type EntityType } from '@k-raildex/contracts';
import { GEOMETRY_QUALITY_LABELS } from '@k-raildex/map';
import { Select } from '@k-raildex/ui';
import { api, qs } from '../lib/api';
import { toSlug } from '../lib/entity-types';
import { useReference } from '../lib/reference';

type ListFilter =
  | { key: string; label: string; kind: 'code'; domain: CodeDomain }
  | { key: string; label: string; kind: 'region' | 'area' | 'bool' }
  | { key: string; label: string; kind: 'ref'; target: EntityType }
  | { key: string; label: string; kind: 'options'; options: readonly { value: string; label: string }[] };

const REGION: ListFilter = { key: 'region', label: '시·도', kind: 'region' };
const AREA: ListFilter = { key: 'area', label: '권역', kind: 'area' };
const LINE: ListFilter = { key: 'line', label: '철도 노선', kind: 'ref', target: 'line' };
const OPERATOR: ListFilter = { key: 'operator', label: '운영기관', kind: 'ref', target: 'operator' };
/** 2026-11-29 누락·보강 찾기 필터 */
const COORD: ListFilter = {
  key: 'coord',
  label: '좌표',
  kind: 'options',
  options: [
    { value: 'exact', label: '있음(기관·수기)' },
    { value: 'approx', label: '근사(추정·대표점)' },
    { value: 'borrowed', label: '다른 역 좌표' },
    { value: 'none', label: '없음' },
  ],
};
const ADDRESS: ListFilter = {
  key: 'address',
  label: '주소',
  kind: 'options',
  options: [
    { value: 'both', label: '도로명·지번' },
    { value: 'partial', label: '하나만' },
    { value: 'road', label: '도로명만' },
    { value: 'jibun', label: '지번만' },
    { value: 'none', label: '없음' },
  ],
};
/** 0058 OSM 역·시설 객체 대응 */
const OSM: ListFilter = {
  key: 'osm',
  label: 'OSM',
  kind: 'options',
  options: [
    { value: 'matched', label: '있음(300m 안)' },
    { value: 'far', label: '멀리(300m 넘음)' },
    { value: 'none', label: '없음' },
  ],
};

/** 개체별 필터. key 는 API 목록 매개변수(region·area·line·operator) 또는 스칼라 열 이름 */
export const LIST_FILTERS: Partial<Record<EntityType, ListFilter[]>> = {
  station: [
    REGION,
    AREA,
    { key: 'kind', label: '역 종류', kind: 'code', domain: 'stationKind' },
    LINE,
    OPERATOR,
    ADDRESS,
    COORD,
    OSM,
  ],
  line_station: [
    LINE,
    REGION,
    OPERATOR,
    { key: 'korail_class', label: '정거장 등급', kind: 'code', domain: 'korailStationClass' },
    { key: 'order_confirmed', label: '순서 확정', kind: 'bool' },
    COORD,
  ],
  line: [
    REGION,
    AREA,
    { key: 'category', label: '범주', kind: 'code', domain: 'lineCategory' },
    { key: 'rail_class', label: '법적 분류', kind: 'code', domain: 'railClass' },
    { key: 'line_role', label: '시설 선로', kind: 'code', domain: 'lineRole' },
    OPERATOR,
    { ...LINE, label: '본선·합칠 노선' },
    { key: 'passenger_service', label: '여객 취급', kind: 'bool' },
    { key: 'is_wide_area', label: '광역철도', kind: 'bool' },
    {
      key: 'geometry',
      label: '선형',
      kind: 'options',
      options: [
        { value: 'osm', label: 'OSM' },
        { value: 'osm_construction', label: 'OSM 공사' },
        { value: 'plan', label: '자체 선형(공식·도면·OSM 계획·개략)' },
        { value: 'none', label: '없음' },
      ],
    },
  ],
  service: [
    AREA,
    { key: 'kind', label: '종류', kind: 'code', domain: 'serviceKind' },
    { key: 'train_class_id', label: '열차 등급', kind: 'ref', target: 'train_class' },
    LINE,
    OPERATOR,
    {
      key: 'geometry',
      label: '선형',
      kind: 'options',
      options: [
        { value: 'osm', label: 'OSM' },
        { value: 'approx', label: '근사' },
        { value: 'none', label: '없음' },
      ],
    },
  ],
  facility: [
    { key: 'kind', label: '시설 종류', kind: 'code', domain: 'facilityKind' },
    REGION,
    OPERATOR,
    LINE,
    ADDRESS,
    COORD,
    OSM,
  ],
  // 2026-12-04: 반영 항목 — 상위 계획·계보·계획 사업. 분류(신규·이월·기시행·추가검토)는 목록 위 상태 자리
  plan_item: [
    { key: 'program', label: '상위 계획', kind: 'ref', target: 'plan_program' },
    { key: 'lineage', label: '계보', kind: 'code', domain: 'planItemLineage' },
    { key: 'plan', label: '계획 사업', kind: 'ref', target: 'plan' },
  ],
  // 2026-11-29: 상위 계획·사업 유형(노선 연결 역할)·표시 선형. 현재 단계는 목록 위 상태 선택
  plan: [
    { key: 'program', label: '상위 계획', kind: 'ref', target: 'plan_program' },
    { key: 'plan_role', label: '사업 유형', kind: 'code', domain: 'planLineRole' },
    {
      key: 'shape',
      label: '표시 선형',
      kind: 'options',
      options: [
        ...['osm_construction', 'osm_existing', 'official', 'traced', 'osm_proposed', 'schematic'].map((v) => ({
          value: v,
          label: GEOMETRY_QUALITY_LABELS[v] ?? v,
        })),
        { value: 'none', label: '선형 없음' },
      ],
    },
    REGION,
    AREA,
  ],
};

interface Props {
  type: EntityType;
  values: Record<string, unknown>;
  onChange: (key: string, value: string | undefined) => void;
}

export function ListFilters({ type, values, onChange }: Props) {
  const defs = LIST_FILTERS[type];
  if (!defs) return null;
  return (
    <>
      {defs.map((d) => (
        <FilterSelect
          key={d.key}
          def={d}
          value={typeof values[d.key] === 'string' ? (values[d.key] as string) : ''}
          onChange={(v) => onChange(d.key, v || undefined)}
        />
      ))}
    </>
  );
}

function FilterSelect({ def, value, onChange }: { def: ListFilter; value: string; onChange: (v: string) => void }) {
  const ref = useReference();
  const refItems = useQuery({
    queryKey: ['filter-ref', def.kind === 'ref' ? def.target : null],
    enabled: def.kind === 'ref',
    staleTime: 5 * 60_000,
    queryFn: () =>
      api<{ items: { id: string; name_ko: string | null }[] }>(
        `/v1/admin/${toSlug((def as { target: EntityType }).target)}${qs({ sort: (def as { target: EntityType }).target === 'plan_program' ? 'ord' : 'name_ko', limit: 500, info: 'false' })}`,
      ),
  });
  let options: { value: string; label: string }[];
  if (def.kind === 'code') {
    const t = codes[def.domain] as { values: readonly string[]; labels: Record<string, { ko: string }> };
    options = t.values.map((v) => ({ value: v, label: t.labels[v]?.ko ?? v }));
  } else if (def.kind === 'region') {
    options = (ref.data?.regions ?? []).map((r) => ({ value: r.code, label: r.name_ko }));
  } else if (def.kind === 'area') {
    options = (ref.data?.areas ?? []).map((a) => ({ value: a.code, label: a.name_ko }));
  } else if (def.kind === 'options') {
    options = [...def.options];
  } else if (def.kind === 'bool') {
    options = [
      { value: 'true', label: '예' },
      { value: 'false', label: '아니오' },
    ];
  } else {
    options = (refItems.data?.items ?? []).map((it) => ({ value: it.id, label: it.name_ko ?? it.id }));
  }
  return (
    <Select
      className={def.kind === 'ref' ? 'w-48' : 'w-36'}
      aria-label={def.label}
      title={def.label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{`${def.label}: 전체`}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}
