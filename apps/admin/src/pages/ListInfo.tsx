/**
 * 목록 한눈에 보기 열(2026-11-29 사용자 지시): 역 그룹·정거장·철도 노선·운행 노선·시설·계획 사업의 요약.
 * 주소·좌표·철도 노선·운영기관 등이 있는지, 근사인지, 비었는지를 배지로 보여 수정·보강·누락을 바로 알 수 있게 한다.
 * 데이터 = 목록 API 항목의 `info`(packages/domain/src/list.ts LIST_INFO_SQL).
 */
import { Link } from '@tanstack/react-router';
import { codeLabel, isCode, type CodeDomain, type EntityType } from '@k-raildex/contracts';
import { GEOMETRY_QUALITY_LABELS } from '@k-raildex/map';
import { Badge } from '@k-raildex/ui';

type Info = Record<string, unknown>;
type Tone = 'neutral' | 'good' | 'warn' | 'danger' | 'info';
interface Ref {
  id: string;
  name_ko: string;
  status?: string;
  role?: string;
}

const td = 'px-3 py-1.5 text-xs align-top';

/** 종류별 열 제목 */
export const INFO_HEADERS: Partial<Record<EntityType, string[]>> = {
  station: ['시·도', '주소', '좌표', 'OSM', '철도 노선', '운영기관'],
  line_station: ['철도 노선', '역 그룹', '번호 · km', '좌표', '운영기관'],
  line: ['범주 · 길이', '시·도', '운영기관', '정거장', '선형'],
  service: ['종류 · 등급', '철도 노선', '운영기관', '정차', '선형'],
  facility: ['종류 · 시·도', '주소', '좌표', 'OSM', '철도 노선', '운영기관'],
  plan: ['사업 유형 · 노선', '상위 계획', '표시 선형'],
  plan_item: ['상위 계획', '분류 · 계보', '사업구간 · 사업내용', '연장 · 사업비', '계획 사업'],
};

const label = (domain: CodeDomain, v: unknown) =>
  typeof v === 'string' ? (isCode(domain, v) ? codeLabel(domain, v) : v) : null;
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const Missing = ({ text = '없음' }: { text?: string }) => <Badge tone="danger">{text}</Badge>;

function Names({ items, max = 4 }: { items: string[]; max?: number }) {
  if (!items.length) return <Missing />;
  const shown = items.slice(0, max);
  return (
    <span title={items.join(', ')}>
      {shown.join(', ')}
      {items.length > max ? <span className="text-fg-muted"> 외 {items.length - max}</span> : null}
    </span>
  );
}

function LineLinks({ items, max = 4, role }: { items: Ref[]; max?: number; role?: boolean }) {
  if (!items.length) return <Missing />;
  return (
    <ul className="flex flex-col gap-0.5" title={items.map((l) => l.name_ko).join(', ')}>
      {items.slice(0, max).map((l, i) => (
        <li key={`${l.id}:${i}`} className="flex items-center gap-1">
          {role && l.role ? (
            <Badge tone={l.role === 'new' ? 'info' : l.role === 'extends' ? 'good' : 'neutral'}>
              {label('planLineRole', l.role) ??
                (l.role === 'serves' ? '담당' : l.role === 'connects' ? '붙은 선로' : l.role)}
            </Badge>
          ) : null}
          <Link to="/data/$type/$id" params={{ type: 'line', id: l.id }} search={{}} className="hover:underline">
            {l.name_ko}
          </Link>
          {l.status && l.status !== 'operating' ? (
            <span className="text-fg-muted">({label('status', l.status)})</span>
          ) : null}
        </li>
      ))}
      {items.length > max ? <li className="text-fg-muted">외 {items.length - max}</li> : null}
    </ul>
  );
}

const COORD: Record<string, [Tone, string]> = {
  exact: ['good', '있음'],
  approx: ['warn', '근사'],
  borrowed: ['info', '다른 역 좌표'],
  none: ['danger', '없음'],
};
function Coord({ i }: { i: Info }) {
  const [tone, text] = COORD[String(i.coord)] ?? ['neutral', String(i.coord)];
  const basis = label('coordBasis', i.coord_basis);
  const src = label('coordSource', i.coord_source);
  return (
    <Badge tone={tone} title={[src, basis && `${basis} 기준`].filter(Boolean).join(' · ') || undefined}>
      {text}
    </Badge>
  );
}

const ADDRESS: Record<string, [Tone, string]> = {
  both: ['good', '도로명·지번'],
  road: ['warn', '도로명만'],
  jibun: ['warn', '지번만'],
  none: ['danger', '없음'],
};
function Address({ i }: { i: Info }) {
  const [tone, text] = ADDRESS[String(i.address)] ?? ['neutral', String(i.address)];
  const full = [i.address_road, i.address_jibun].filter((v) => typeof v === 'string').join('\n');
  return (
    <Badge tone={tone} title={full || undefined}>
      {text}
    </Badge>
  );
}

const GEOMETRY: Record<string, [Tone, string]> = {
  osm: ['good', 'OSM'],
  osm_construction: ['info', 'OSM 공사'],
  plan: ['warn', '계획 선형'],
  approx: ['warn', '근사'],
  none: ['danger', '없음'],
};
function Geometry({ v }: { v: unknown }) {
  const [tone, text] = GEOMETRY[String(v)] ?? ['neutral', String(v)];
  return <Badge tone={tone}>{text}</Badge>;
}

interface OsmRef {
  ref: string;
  name: string | null;
  kind: string;
  source: string;
  distance_m: number | null;
}
const OSM_STATE: Record<string, [Tone, string]> = {
  matched: ['good', '있음'],
  far: ['warn', '멀리'],
  none: ['danger', '없음'],
};
const OSM_SOURCE: Record<string, string> = {
  map_ref: '지정',
  auto_name: '이름',
  auto_area: '영역 안',
};
/** OSM 객체 대응(0058): 상태 배지 + 마우스를 올리면 객체 목록(참조·이름·종류·거리·대응 방식) */
function Osm({ i }: { i: Info }) {
  const [tone, text] = OSM_STATE[String(i.osm)] ?? ['neutral', String(i.osm)];
  const refs = arr<OsmRef>(i.osm_refs);
  const title = refs
    .map(
      (r) =>
        `${r.ref} ${r.name ?? '(이름 없음)'} · ${r.kind}${r.distance_m != null ? ` · ${r.distance_m}m` : ''} · ${OSM_SOURCE[r.source] ?? r.source}`,
    )
    .join('\n');
  return (
    <Badge tone={tone} title={title || undefined}>
      {text}
      {refs.length > 1 ? ` ${refs.length}` : ''}
    </Badge>
  );
}

/** 계획 표시 선형 배지 색: OSM·공식 = 초록, 도면 추출·OSM 계획 = 파랑, 개략 = 주황, 없음 = 빨강 */
const SHAPE_TONE: Record<string, Tone> = {
  osm_construction: 'good',
  osm_existing: 'good',
  official: 'good',
  traced: 'info',
  osm_proposed: 'info',
  schematic: 'warn',
};

/** 종류별 셀(INFO_HEADERS 와 같은 순서) */
export function InfoCells({ type, info: i }: { type: EntityType; info: Info | undefined }) {
  const n = INFO_HEADERS[type]?.length ?? 0;
  if (!i) return n ? <td className={td} colSpan={n} /> : null;
  const ops = arr<string>(i.operators);
  switch (type) {
    case 'station':
      return (
        <>
          <td className={td}>{typeof i.region === 'string' ? i.region : <Missing text="미상" />}</td>
          <td className={td} data-testid="info-address">
            <Address i={i} />
          </td>
          <td className={td} data-testid="info-coord">
            <Coord i={i} />
          </td>
          <td className={td} data-testid="info-osm">
            <Osm i={i} />
          </td>
          <td className={td}>
            <LineLinks items={arr<Ref>(i.lines)} />
          </td>
          <td className={td}>
            <Names items={ops} />
          </td>
        </>
      );
    case 'line_station': {
      const line = i.line as Ref | null;
      const st = i.station as Ref | null;
      return (
        <>
          <td className={td}>{line ? <LineLinks items={[line]} /> : <Missing />}</td>
          <td className={td}>
            {st ? (
              <Link
                to="/data/$type/$id"
                params={{ type: 'station', id: st.id }}
                search={{}}
                className="hover:underline"
              >
                {st.name_ko}
              </Link>
            ) : null}
            {typeof i.korail_class === 'string' ? (
              <span className="ml-1 text-fg-muted">{label('korailStationClass', i.korail_class)}</span>
            ) : null}
          </td>
          <td className={td}>
            {typeof i.station_code === 'string' ? i.station_code : <span className="text-fg-muted">번호 없음</span>}
            {' · '}
            {typeof i.km === 'number' || typeof i.km === 'string' ? (
              `${Number(i.km).toFixed(1)} km`
            ) : (
              <Missing text="km 없음" />
            )}
            {i.order_confirmed === false ? (
              <Badge tone="warn" className="ml-1">
                순서 미확정
              </Badge>
            ) : null}
          </td>
          <td className={td} data-testid="info-coord">
            <Coord i={i} />
          </td>
          <td className={td}>
            <Names items={ops} />
          </td>
        </>
      );
    }
    case 'line': {
      const count = Number(i.station_count ?? 0);
      const noCoord = Number(i.stations_no_coord ?? 0);
      const noKm = Number(i.km_missing ?? 0);
      return (
        <>
          <td className={td}>
            {label('lineCategory', i.category) ?? <Missing text="범주 없음" />}
            {' · '}
            {i.length_km != null ? `${Number(i.length_km)} km` : <span className="text-fg-muted">길이 미상</span>}
            {i.passenger_service === false ? <span className="ml-1 text-fg-muted">(여객 안 함)</span> : null}
          </td>
          <td className={td}>
            <Names items={arr<string>(i.regions)} />
          </td>
          <td className={td}>
            <Names items={ops} />
          </td>
          <td className={td} data-testid="info-stations">
            {count === 0 ? (
              <Missing text="정거장 없음" />
            ) : (
              <span className="flex flex-wrap items-center gap-1">
                {count}곳{noCoord ? <Badge tone="warn">좌표 없음 {noCoord}</Badge> : null}
                {noKm ? <Badge tone="neutral">km 없음 {noKm}</Badge> : null}
              </span>
            )}
          </td>
          <td className={td} data-testid="info-geometry">
            <Geometry v={i.geometry} />
          </td>
        </>
      );
    }
    case 'service':
      return (
        <>
          <td className={td}>
            {label('serviceKind', i.kind)}
            {typeof i.train_class === 'string' ? <span className="text-fg-muted"> · {i.train_class}</span> : null}
          </td>
          <td className={td}>
            <LineLinks items={arr<Ref>(i.lines)} />
          </td>
          <td className={td}>
            <Names items={ops} />
          </td>
          <td className={td}>
            {Number(i.patterns ?? 0) === 0 ? (
              <Missing text="정차 패턴 없음" />
            ) : (
              <span>
                패턴 {Number(i.patterns)} · 정차 {Number(i.stops ?? 0)}곳
              </span>
            )}
          </td>
          <td className={td} data-testid="info-geometry">
            <Geometry v={i.geometry} />
          </td>
        </>
      );
    case 'facility':
      return (
        <>
          <td className={td}>
            {label('facilityKind', i.kind)}
            {' · '}
            {typeof i.region === 'string' ? i.region : <Missing text="시·도 미상" />}
          </td>
          <td className={td} data-testid="info-address">
            <Address i={i} />
          </td>
          <td className={td} data-testid="info-coord">
            <Coord i={i} />
          </td>
          <td className={td} data-testid="info-osm">
            <Osm i={i} />
          </td>
          <td className={td}>
            <LineLinks items={arr<Ref>(i.lines)} role />
          </td>
          <td className={td}>
            <Names items={ops} />
          </td>
        </>
      );
    case 'plan_item': {
      const prog = (i.program ?? null) as { id: string; name_ko: string; short: string | null } | null;
      const from = arr<{ id: string; short: string | null; section: string | null }>(i.from);
      const plans = arr<Ref & { part?: string | null }>(i.plans);
      const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : null);
      const km = num(i.length_km);
      const cost = num(i.cost_100m_krw);
      return (
        <>
          <td className={td} data-testid="pi-program">
            {prog ? (
              <Link
                to="/data/$type/$id"
                params={{ type: 'plan-program', id: prog.id }}
                search={{}}
                className="hover:underline"
                title={prog.id}
              >
                {prog.name_ko}
              </Link>
            ) : (
              <Missing />
            )}
          </td>
          <td className={td} data-testid="pi-class">
            <Badge
              tone={
                i.class === 'review'
                  ? 'warn'
                  : i.class === 'continued'
                    ? 'neutral'
                    : i.class === 'carried'
                      ? 'info'
                      : 'good'
              }
            >
              {label('planRefClass', i.class) ?? '-'}
            </Badge>
            {typeof i.timing === 'string' ? <span className="ml-1 text-fg-muted">{i.timing}</span> : null}
            {typeof i.direction_no === 'number' ? (
              <span className="ml-1 text-fg-muted" title="추진방향">
                ({i.direction_no})
              </span>
            ) : null}
            {typeof i.lineage === 'string' && i.lineage !== 'first' ? (
              <div className="mt-0.5 text-fg-muted">
                {label('planItemLineage', i.lineage)}
                {from.length ? ' ← ' : ''}
                {from.map((f, k) => (
                  <span key={f.id}>
                    {k ? ' · ' : ''}
                    <Link
                      to="/data/$type/$id"
                      params={{ type: 'plan-item', id: f.id }}
                      search={{}}
                      className="hover:underline"
                    >
                      {f.short ?? ''} 「{f.section ?? f.id}」
                    </Link>
                  </span>
                ))}
              </div>
            ) : null}
          </td>
          <td className={td}>
            {typeof i.line_name === 'string' ? <span className="text-fg-muted">{i.line_name} </span> : null}
            {typeof i.section === 'string' ? i.section : <span className="text-fg-muted">-</span>}
            {typeof i.content === 'string' ? <div className="text-fg-muted">{i.content}</div> : null}
          </td>
          <td className={`${td} whitespace-nowrap text-right tabular-nums`}>
            {km != null ? `${km} km` : <span className="text-fg-muted">-</span>}
            {cost != null ? <div className="text-fg-muted">{cost.toLocaleString('ko-KR')}억 원</div> : null}
          </td>
          <td className={td} data-testid="pi-plans">
            {plans.length ? (
              <ul className="flex flex-col gap-0.5">
                {plans.map((p) => (
                  <li key={p.id}>
                    <Link
                      to="/data/$type/$id"
                      params={{ type: 'plan', id: p.id }}
                      search={{}}
                      className="hover:underline"
                    >
                      {p.name_ko}
                    </Link>
                    {p.part ? <span className="text-fg-muted"> ({p.part})</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <Missing text="사업 없음" />
            )}
          </td>
        </>
      );
    }
    case 'plan': {
      const shape = typeof i.shape === 'string' ? i.shape : null;
      const programs = arr<Ref>(i.programs);
      return (
        <>
          <td className={td} data-testid="plan-roles">
            {arr<Ref>(i.lines).length ? (
              <LineLinks items={arr<Ref>(i.lines)} role max={6} />
            ) : (
              <span className="text-fg-muted">철도 노선 연결 없음</span>
            )}
          </td>
          <td className={td}>
            {programs.length ? programs.map((g) => g.name_ko).join(' · ') : <span className="text-fg-muted">-</span>}
          </td>
          <td className={td} data-testid="plan-shape">
            {shape ? (
              <Badge tone={SHAPE_TONE[shape] ?? 'neutral'}>{GEOMETRY_QUALITY_LABELS[shape] ?? shape}</Badge>
            ) : (
              <Missing />
            )}
          </td>
        </>
      );
    }
    default:
      return null;
  }
}
