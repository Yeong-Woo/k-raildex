/**
 * [OSM 수집] → [OSM 객체](2026-11-30 사용자 지시): 받아 둔 OSM 객체를 역·철도 노선·시설별로 목록·세부 정보·지도로 본다(읽기 전용).
 * 역·시설 = osm.feature, 노선 = osm.relation, 계획 선로 = OSM 계획 선로(이름별 묶음). 세부에 연결된 우리 데이터(정거장·시설·철도 노선·계획 사업)와
 * 연결 방식을 표로 보인다. 연결을 고치려면 그 개체의 [OSM] 탭(정거장·시설)·철도 노선·계획 OSM 대응으로 간다.
 * [우리 데이터](2026-12-01)는 거꾸로 우리 개체를 OSM 연결 상태(연결 없음·멀리·연결됨)로 거른다.
 * OSM(ODbL) — 표시만(C-5).
 */
import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Badge, Button, Card, Empty, Input, Select } from '@k-raildex/ui';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import type { OsmObjectDetail, OsmObjectItem, OsmObjectMatch, OsmObjectsResult } from '@k-raildex/domain';
import { codeLabel, isCode } from '@k-raildex/contracts';
import { api, qs } from '../lib/api';
import { KIND as FEATURE_KIND, SOURCE as FEATURE_SOURCE } from '../editors/OsmFeaturesPanel';
import type { FeatureCollection } from '../map/useMap';
import type { OsmSearch } from '../router';
import { LinkPanel, unlinkPlan, useOsmMapWrite } from './OsmObjectLink';
import { OsmOurData } from './OsmOurData';

import type { ViewSpec } from '../map/OsmObjectMap';
const OsmObjectMap = lazy(() => import('../map/OsmObjectMap'));
// 역·시설(feature, 2026-11-30): 신호소·신호장도 우리 분류로는 역이라 OSM 역·시설 객체를 한 분류로 보고 정거장(0072)·시설 어느 쪽으로도 잇는다
type Category = 'feature' | 'line' | 'way' | 'proposed';
const CATEGORIES: [Category, string][] = [
  ['feature', '역·시설'],
  ['line', '철도 노선'],
  ['way', '선로 묶음'],
  ['proposed', '계획 선로'],
];
const LIMIT = 100;
/** 노선 relation 의 route 태그 */
const ROUTE_KIND: Record<string, string> = {
  train: '열차 노선',
  subway: '지하철 노선',
  light_rail: '경전철 노선',
  tracks: '선로(철도 노선)',
};
/** 선로 묶음의 railway(공사 중이면 construction:railway) 태그 */
const TRACK_KIND: Record<string, string> = {
  rail: '철도',
  subway: '지하철',
  light_rail: '경전철',
  tram: '트램',
  monorail: '모노레일',
  construction: '공사 중(종류 미상)',
  abandoned: '폐선(abandoned)',
  disused: '휴지(disused)',
  razed: '철거(razed)',
};
/** 계획 선로의 proposed:railway 태그 */
const PROPOSED_KIND: Record<string, string> = {
  rail: '철도',
  subway: '지하철',
  light_rail: '경전철',
  tram: '트램',
  monorail: '모노레일',
};
/** 노선(relation) 상태 — 구성 선로 태그로 정한다(운영 선로가 하나라도 있으면 운영 중) */
const STATE: Record<string, [string, 'neutral' | 'good' | 'warn' | 'info']> = {
  operating: ['운영 중', 'good'],
  construction: ['공사 중', 'warn'],
  proposed: ['계획', 'info'],
  disused: ['폐선', 'neutral'],
  none: ['선로 없음', 'neutral'],
};
/** 상태 필터: 공사 중·계획은 일부 구간만 그런 노선도 포함 */
const STATE_FILTER: [string, string][] = [
  ['operating', '운영 중'],
  ['construction', '공사 중(일부 구간 포함)'],
  ['proposed', '계획(일부 구간 포함)'],
  ['disused', '폐선'],
];
const WAY_STATE: Record<string, [string, string]> = {
  construction: ['공사 중', 'text-warn'],
  proposed: ['계획', 'text-info'],
  old: ['폐선', 'text-fg-muted'],
};
/** 연결된 우리 데이터의 종류 */
const ENTITY_LABEL: Record<string, string> = {
  line_station: '정거장',
  facility: '시설',
  line: '철도 노선',
  plan: '계획 사업',
};
/** 연결 방식(종류 → source → [이름, 설명]) */
const LINK_SOURCE: Record<string, Record<string, [string, string]>> = {
  // 0072: 정거장(노선별) 대응
  line_station: {
    map_ref: ['지정', '정거장 [OSM] 탭에서 이 객체를 지정함'],
    route_stop: [
      '노선 relation',
      '그 노선 OSM relation 의 정차 구성원이고 이름이 같아(이름 없으면 150m 안) 자동으로 이어짐',
    ],
    line_stop: ['노선 선로 위', '그 노선 OSM 선로 50m 안의 정차 위치·승강장이고 이름이 같아 자동으로 이어짐'],
    stop_area: ['역 묶음', '이름이 같은 OSM 역 묶음(stop_area)이 정거장 반경 안이라 자동으로 이어짐'],
    auto_name: [
      '이름 자동',
      '이름("역"·"신호장" 등 떼고)이 같고 정거장 좌표에서 반경(기본 500m) 안이라 자동으로 이어짐',
    ],
  },
  facility: {
    map_ref: ['지정', '시설 [OSM] 탭에서 이 객체를 지정함'],
    auto_name: ['이름 자동', '이름이 같고 시설 좌표에서 반경 안이라 자동으로 이어짐'],
    auto_area: ['영역 안 자동', '시설 좌표가 이 객체 영역(다각형) 안이라 자동으로 이어짐'],
  },
  line: {
    relation: ['relation 지정', '노선 OSM 대응(relation_ids)에 이 relation 이 들어 있음'],
    way: ['선로 공유', '이 OSM 객체의 선로가 노선 OSM 선형에 배정됨'],
    // 착공 전 노선의 OSM 계획 선로(osm.v_line_proposed_way, LG-5)
    map_relation: ['relation 지정', '노선 OSM 대응에 지정한 relation 의 계획 선로'],
    map_name: ['선로 이름 지정', '노선 OSM 대응(way_names)에 이 선로 이름을 지정함'],
    map_way: ['선로 id 지정', '노선 OSM 대응(way_ids)에 이 선로 id 를 지정함'],
    auto_name: ['노선 이름 자동', '선로 이름이 착공 전 노선 이름과 같아 자동으로 이어짐'],
  },
};
/** 연결이 없을 때 어디서 잇는지 */
const LINK_HOW: Record<Category, string> = {
  feature:
    '아래 [우리 데이터와 연결]에서 역(정거장)·시설을 고르거나, 정거장·시설 상세 [OSM] 탭에서 지정하면 이어집니다',
  line: '노선 OSM 대응에 relation id 를 넣으면 이어집니다(OSM 수집 → OSM 매핑 점검)',
  way: '노선 OSM 대응에 선로 id(way_ids)나 선로 이름(way_names)을 넣으면 이어집니다 — 아래 [우리 데이터와 연결]',
  proposed:
    '착공 전 노선(계획·계획안·공사 중)의 OSM 대응에 선로 이름(way_names)이나 선로 id(way_ids)를 넣으면 이어집니다',
};
/** 필터 줄 아래 설명: "연결 있음"의 뜻 */
const MATCH_HELP: Record<Category, string> = {
  feature:
    '역·시설 = OSM 역·승강장·정차 위치·역 묶음·역사 건물·신호소·차량기지·선로 구역 등 점·영역 객체(신호소·신호장도 우리 분류로는 역이라 한 분류로 본다). 연결 = 우리 정거장(노선별)·시설과 이어진 것 — [OSM] 탭이나 아래 [우리 데이터와 연결]에서 지정했거나, 정거장은 노선 relation 정차 구성원·철도 노선 선로 위 정차 위치·역 묶음·이름이 같고 반경(기본 500m) 안, 시설은 좌표가 객체 영역 안이거나 이름이 같고 반경 안이라 자동으로 이어진 것',
  line: '연결 = 우리 노선과 이어진 relation — OSM 대응에 relation id 를 지정했거나, 구성 선로가 그 노선 선형에 쓰인 것(선로 공유). relation 에 들지 않은 선로는 [선로 묶음]에서 찾는다',
  way: '선로 묶음 = 이름 있는 OSM 선로(계획 선로 제외)를 이름별로 묶은 것 — relation 없이 way 몇 개로 된 노선(공사 중 신선 등)도 여기서 찾는다("relation 밖" = relation 에 들지 않은 선로 수). 연결 = 그 선로가 배정된 노선(선로 id·선로 이름 지정 또는 relation·이름 공유)',
  proposed:
    '계획 선로 = OSM 계획(proposed) 선로를 이름별로 묶은 것(이름 없는 선로는 하나씩). 연결 = 계획 사업 OSM 대응에 지정(relation·선로 이름·선로 id)했거나 계획 이름과 같아 자동으로 이어진 것',
};
function StateBadge({ it }: { it: OsmObjectItem }) {
  const [label, tone] = STATE[it.state ?? 'none'] ?? [it.state ?? '', 'neutral'];
  const partial = it.state === 'operating' && (it.ways_construction ?? 0) > 0;
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge tone={tone}>{label}</Badge>
      {partial ? <Badge tone="warn">일부 공사 중</Badge> : null}
    </span>
  );
}
const OSM_URL: Record<string, string> = { n: 'node', w: 'way', r: 'relation' };

const kindLabel = (cat: Category, k: string) =>
  (cat === 'line'
    ? ROUTE_KIND[k]
    : cat === 'way'
      ? TRACK_KIND[k]
      : cat === 'proposed'
        ? PROPOSED_KIND[k]
        : FEATURE_KIND[k]) ?? k;
const linkSource = (m: OsmObjectMatch): [string, string] =>
  LINK_SOURCE[m.type]?.[m.source] ??
  (m.type === 'line_station' || m.type === 'facility' ? [FEATURE_SOURCE[m.source] ?? m.source, ''] : [m.source, '']);
const statusText = (m: OsmObjectMatch) =>
  !m.status
    ? null
    : m.type === 'plan'
      ? isCode('planStage', m.status)
        ? codeLabel('planStage', m.status)
        : m.status
      : isCode('status', m.status)
        ? codeLabel('status', m.status)
        : m.status;

function EntityLink({
  m,
  className,
}: {
  m: { type: string; id: string; name_ko?: string | null };
  className?: string;
}) {
  return (
    <Link
      to="/data/$type/$id"
      params={{ type: m.type.replace(/_/g, '-'), id: m.id }}
      search={m.type === 'station' || m.type === 'facility' ? { tab: 'osm' } : {}}
      className={className ?? 'font-medium hover:underline'}
      onClick={(e) => e.stopPropagation()}
    >
      {m.name_ko ?? m.id}
    </Link>
  );
}

/** 목록 칸: 종류 + 이름(최대 3) */
function MatchLinks({ item }: { item: OsmObjectItem }) {
  if (!item.matches.length) return <span className="text-fg-muted">연결 없음</span>;
  const shown = item.matches.slice(0, 3);
  return (
    <span className="flex flex-col gap-0.5">
      {shown.map((m) => (
        <span key={`${m.type}-${m.id}`} data-testid="osm-object-link">
          <span className="mr-1 text-fg-muted">{ENTITY_LABEL[m.type] ?? m.type}</span>
          <EntityLink m={m} />
        </span>
      ))}
      {item.matches.length > shown.length ? (
        <span className="text-fg-muted">외 {item.matches.length - shown.length}</span>
      ) : null}
    </span>
  );
}

/** 세부: 연결된 우리 데이터 표 */
function LinkedTable({ cat, detail }: { cat: Category; detail: OsmObjectDetail }) {
  const item = detail.item;
  const write = useOsmMapWrite();
  if (!item.matches.length)
    return (
      <p className="rounded border border-dashed border-border px-2 py-2 text-fg-muted" data-testid="osm-object-links">
        연결된 우리 데이터가 없습니다. 아래 [우리 데이터와 연결]에서 고르거나, {LINK_HOW[cat]}.
      </p>
    );
  return (
    <table className="w-full rounded border border-border" data-testid="osm-object-links">
      <thead className="text-left text-fg-muted">
        <tr>
          <th className="px-2 py-1 font-normal">종류</th>
          <th className="px-2 py-1 font-normal">우리 데이터</th>
          <th className="px-2 py-1 font-normal">연결 방식</th>
          <th className="px-2 py-1 text-right font-normal">비고</th>
          <th className="px-2 py-1" />
        </tr>
      </thead>
      <tbody>
        {item.matches.map((m) => {
          const [label, why] = linkSource(m);
          const st = statusText(m);
          return (
            <tr
              key={`${m.type}-${m.id}`}
              className="border-t border-border align-top"
              data-testid="osm-object-link-row"
            >
              <td className="px-2 py-1">
                <Badge tone={m.type === 'plan' ? 'info' : 'neutral'}>{ENTITY_LABEL[m.type] ?? m.type}</Badge>
              </td>
              <td className="px-2 py-1">
                <EntityLink m={m} />
                <div className="font-mono text-[11px] text-fg-muted">{m.id}</div>
              </td>
              <td className="px-2 py-1">
                <div>{label}</div>
                {why ? <div className="text-fg-muted">{why}</div> : null}
              </td>
              <td className="px-2 py-1 text-right text-fg-muted">
                {[
                  st,
                  m.distance_m != null ? `${m.distance_m.toLocaleString()}m` : null,
                  m.ways != null ? `선로 ${m.ways}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </td>
              <td className="w-16 px-2 py-1 text-right">
                {(() => {
                  const u = unlinkPlan(cat, detail, m);
                  if (!u.fn)
                    return (
                      <span className="cursor-help text-fg-muted" title={u.note}>
                        끊기 안내
                      </span>
                    );
                  const fn = u.fn;
                  return (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-xs text-danger"
                      data-testid="osm-link-remove"
                      disabled={write.isPending}
                      onClick={() => {
                        if (window.confirm(`연결을 끊을까요?\n${u.note}`))
                          write.mutate({
                            type: m.type,
                            id: m.id,
                            fn,
                            done: `${m.name_ko} 와의 연결을 끊었습니다`,
                          });
                      }}
                    >
                      끊기
                    </Button>
                  );
                })()}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Detail({
  cat,
  detail,
  highlightWay,
  onWay,
}: {
  cat: Category;
  detail: OsmObjectDetail;
  highlightWay: number | null;
  onWay: (id: number) => void;
}) {
  const it = detail.item;
  const tags = Object.entries(detail.tags).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div className="flex flex-col gap-3 p-3 text-xs" data-testid="osm-object-detail">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{it.name ?? '(이름 없음)'}</span>
        <Badge>{kindLabel(cat, it.kind)}</Badge>
        <a
          href={`https://www.openstreetmap.org/${OSM_URL[it.osm_type]}/${it.osm_id}`}
          target="_blank"
          rel="noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-fg-muted hover:underline"
        >
          {it.ref} <ExternalLink className="size-3" />
        </a>
      </div>
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-2 gap-y-1">
        {it.name_ko ? (
          <>
            <dt className="text-fg-muted">한국어 이름</dt>
            <dd>{it.name_ko}</dd>
          </>
        ) : null}
        {it.name_en ? (
          <>
            <dt className="text-fg-muted">영어 이름</dt>
            <dd>{it.name_en}</dd>
          </>
        ) : null}
        {it.ref_tag ? (
          <>
            <dt className="text-fg-muted">ref</dt>
            <dd>{it.ref_tag}</dd>
          </>
        ) : null}
        {it.operator ? (
          <>
            <dt className="text-fg-muted">운영(operator)</dt>
            <dd>{it.operator}</dd>
          </>
        ) : null}
        {cat === 'line' || cat === 'way' || cat === 'proposed' ? (
          <>
            <dt className="text-fg-muted">상태</dt>
            <dd>
              <StateBadge it={it} />
            </dd>
            <dt className="text-fg-muted">{cat === 'line' ? '구성 선로' : '선로'}</dt>
            <dd>
              way {it.ways ?? 0}
              {[
                it.ways_construction ? `공사 중 ${it.ways_construction}` : '',
                it.ways_proposed ? `계획 ${it.ways_proposed}` : '',
                it.ways_old ? `폐선 ${it.ways_old}` : '',
              ]
                .filter(Boolean)
                .map((x) => ` · ${x}`)
                .join('')}
              {it.length_km != null ? ` · ${it.length_km.toLocaleString()}km` : ''}
              {it.ways_free != null ? ` · relation 밖 ${it.ways_free}` : ''}
            </dd>
          </>
        ) : (
          <>
            <dt className="text-fg-muted">모양</dt>
            <dd>{it.has_area ? '대표점 + 영역' : '점'}</dd>
          </>
        )}
      </dl>

      <div>
        <div className="mb-1 font-semibold">연결된 우리 데이터 {it.matches.length}</div>
        <LinkedTable cat={cat} detail={detail} />
      </div>
      <LinkPanel cat={cat} detail={detail} />

      {detail.members ? (
        <div>
          <div className="mb-1 font-semibold">
            {cat === 'line' ? '구성 선로' : '선로'} {detail.members.length}
            <span className="ml-2 font-normal text-fg-muted">행을 누르면 지도에서 그 선로를 강조</span>
          </div>
          <div className="max-h-56 overflow-auto rounded border border-border">
            <table className="w-full">
              <tbody>
                {detail.members.map((w, i) => (
                  <tr
                    key={`${w.way_id}-${i}`}
                    data-testid="osm-object-member"
                    className={`cursor-pointer border-t border-border first:border-t-0 hover:bg-muted ${
                      highlightWay === w.way_id ? 'bg-muted' : ''
                    }`}
                    onClick={() => onWay(w.way_id)}
                  >
                    <td className="px-2 py-1 text-fg-muted">w{w.way_id}</td>
                    <td className="px-2 py-1">
                      {w.name ?? ''}
                      {WAY_STATE[w.state] ? (
                        <span className={`ml-1 ${WAY_STATE[w.state]![1]}`}>{WAY_STATE[w.state]![0]}</span>
                      ) : null}
                      {w.role ? <span className="ml-1 text-fg-muted">({w.role})</span> : null}
                    </td>
                    <td className="px-2 py-1">
                      {w.line_ids.length || w.plan_ids.length ? (
                        <span className="flex flex-col">
                          {w.line_ids.map((id) => (
                            <span key={id}>
                              <span className="mr-1 text-fg-muted">철도 노선</span>
                              <EntityLink m={{ type: 'line', id }} className="hover:underline" />
                            </span>
                          ))}
                          {w.plan_ids.map((id) => (
                            <span key={id}>
                              <span className="mr-1 text-fg-muted">계획</span>
                              <EntityLink m={{ type: 'plan', id }} className="hover:underline" />
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="text-fg-muted">쓰인 곳 없음</span>
                      )}
                    </td>
                    <td className="px-2 py-1 text-right text-fg-muted">{w.length_km ?? ''}km</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div>
        <div className="mb-1 font-semibold">태그 {tags.length}</div>
        <table className="w-full rounded border border-border" data-testid="osm-object-tags">
          <tbody>
            {tags.map(([k, v]) => (
              <tr key={k} className="border-t border-border first:border-t-0">
                <td className="w-40 px-2 py-1 align-top text-fg-muted">{k}</td>
                <td className="break-all px-2 py-1">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function OsmObjects() {
  const search = useSearch({ from: '/osm' });
  const navigate = useNavigate({ from: '/osm' });
  const cat: Category = search.cat ?? 'feature';
  const offset = search.offset ?? 0;
  const [q, setQ] = useState(search.q ?? '');
  const [highlightWay, setHighlightWay] = useState<number | null>(null);
  const set = useCallback(
    (patch: Partial<OsmSearch>) => void navigate({ search: (s) => ({ ...s, view: 'objects', ...patch }) }),
    [navigate],
  );

  const list = useQuery({
    queryKey: ['osm-objects', cat, search.q, search.kind, search.match, search.state, offset],
    queryFn: () =>
      api<OsmObjectsResult>(
        `/v1/admin/osm/objects/${cat}${qs({
          q: search.q,
          kind: search.kind,
          match: search.match,
          state: cat === 'line' || cat === 'way' ? search.state : undefined,
          limit: LIMIT,
          offset,
        })}`,
      ),
    placeholderData: (prev) => prev,
  });
  const detail = useQuery({
    queryKey: ['osm-object', cat, search.ref],
    enabled: !!search.ref,
    queryFn: () => api<OsmObjectDetail>(`/v1/admin/osm/objects/${cat}/${search.ref}`),
  });
  const context = useMemo<FeatureCollection | undefined>(() => {
    if (!list.data) return undefined;
    return {
      type: 'FeatureCollection',
      features: list.data.items
        .filter((i) => i.point && i.ref !== search.ref)
        .map((i) => ({
          type: 'Feature' as const,
          geometry: { type: 'Point', coordinates: i.point },
          properties: { ref: i.ref, name: i.name },
        })),
    };
  }, [list.data, search.ref]);
  const select = useCallback(
    (ref: string) => {
      setHighlightWay(null);
      set({ ref });
    },
    [set],
  );
  // 지도 범위 객체(2026-11-30): 역·시설 = OSM 점(분류 종류만), 노선 = 선로를 누르면 그 선로의 relation,
  // 선로 묶음·계획 선로 = 그 선로가 든 묶음(세부 조회가 묶음으로 찾아 준다)
  const mapView = useMemo<ViewSpec>(
    () =>
      cat === 'feature'
        ? {
            kind: 'points',
            onPick: (p) => typeof p.ref === 'string' && select(p.ref),
          }
        : {
            kind: 'ways',
            proposed: cat === 'proposed' ? true : cat === 'way' ? false : null,
            onPick: (p) => {
              const way = Number(p.way_id);
              if (!Number.isFinite(way)) return;
              if (cat === 'line') {
                const rel = (typeof p.relation_ids === 'string' ? JSON.parse(p.relation_ids) : p.relation_ids) as
                  number[] | null;
                if (rel?.length) select(`r${rel[0]}`);
                else toast.info(`way ${way} 는 relation 에 들지 않습니다 — [선로 묶음]에서 찾으세요`);
              } else if (cat === 'way' && !p.name && !p.name_ko) {
                toast.info(`way ${way} 는 이름이 없어 선로 묶음에 없습니다`);
              } else select(`w${way}`);
            },
          },
    [cat, select],
  );
  const total = list.data?.total ?? 0;

  return (
    <div className="flex flex-col gap-3" data-testid="osm-objects-page">
      <div className="flex flex-wrap items-center gap-2">
        {CATEGORIES.map(([c, label]) => (
          <button
            key={c}
            data-testid={`osm-object-cat-${c}`}
            className={`rounded border px-3 py-1 text-sm ${cat === c ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
            onClick={() => {
              setQ('');
              setHighlightWay(null);
              set({
                cat: c,
                ref: undefined,
                q: undefined,
                kind: undefined,
                match: undefined,
                state: undefined,
                offset: undefined,
              });
            }}
          >
            {label}
          </button>
        ))}
        <span className="mx-1 h-5 border-l border-border" />
        {(
          [
            [undefined, 'OSM 객체'],
            ['ours', '우리 데이터'],
          ] as const
        ).map(([v, label]) => (
          <button
            key={label}
            data-testid={`osm-object-side-${v ?? 'osm'}`}
            className={`rounded border px-3 py-1 text-sm ${search.side === v ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
            onClick={() => set({ side: v, ref: undefined, offset: undefined })}
          >
            {label}
          </button>
        ))}
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            set({ q: q || undefined, offset: undefined });
          }}
        >
          <Input
            className="w-56"
            placeholder="이름·ref·OSM id"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            data-testid="osm-object-q"
          />
        </form>
        <Select
          className="w-44"
          aria-label="종류"
          value={search.kind ?? ''}
          onChange={(e) => set({ kind: e.target.value || undefined, offset: undefined })}
        >
          <option value="">모든 종류</option>
          {Object.entries(list.data?.kinds ?? {}).map(([k, n]) => (
            <option key={k} value={k}>
              {kindLabel(cat, k)} ({n.toLocaleString()})
            </option>
          ))}
        </Select>
        <Select
          className="w-36"
          aria-label="연결"
          value={search.match ?? ''}
          onChange={(e) => set({ match: (e.target.value || undefined) as OsmSearch['match'], offset: undefined })}
        >
          <option value="">연결 전체</option>
          <option value="matched">연결 있음</option>
          <option value="unmatched">연결 없음</option>
        </Select>
        {cat === 'line' || cat === 'way' ? (
          <Select
            className="w-52"
            aria-label="상태"
            value={search.state ?? ''}
            onChange={(e) => set({ state: (e.target.value || undefined) as OsmSearch['state'], offset: undefined })}
          >
            <option value="">모든 상태</option>
            {STATE_FILTER.filter(([v]) => cat === 'line' || v !== 'proposed').map(([v, label]) => (
              <option key={v} value={v}>
                {label}
                {list.data?.states ? ` (${list.data.states[v as keyof typeof list.data.states].toLocaleString()})` : ''}
              </option>
            ))}
          </Select>
        ) : null}
        <span className="text-sm text-fg-muted">{total.toLocaleString()}건</span>
      </div>
      <p className="-mt-1 text-xs text-fg-muted" data-testid="osm-object-match-help">
        {MATCH_HELP[cat]}
      </p>

      {search.side === 'ours' ? (
        <OsmOurData key={cat} cat={cat} />
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <Card className="p-0">
            <div className="max-h-[760px] overflow-auto" data-testid="osm-object-list">
              {list.isLoading ? (
                <Empty>불러오는 중…</Empty>
              ) : !list.data?.items.length ? (
                <Empty>객체가 없습니다</Empty>
              ) : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-bg-elevated text-left text-fg-muted">
                    <tr>
                      <th className="px-3 py-1.5 font-normal">이름</th>
                      <th className="px-2 py-1.5 font-normal">종류</th>
                      <th className="px-2 py-1.5 font-normal">연결된 우리 데이터</th>
                      <th className="px-2 py-1.5 text-right font-normal">OSM</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.items.map((it) => (
                      <tr
                        key={it.ref}
                        data-testid="osm-object-row"
                        className={`cursor-pointer border-t border-border align-top hover:bg-muted ${
                          search.ref === it.ref ? 'bg-muted' : ''
                        }`}
                        onClick={() => select(it.ref)}
                      >
                        <td className="px-3 py-1.5">
                          <div className="font-medium">{it.name ?? '(이름 없음)'}</div>
                          {it.ref_tag || it.operator ? (
                            <div className="text-fg-muted">{[it.ref_tag, it.operator].filter(Boolean).join(' · ')}</div>
                          ) : null}
                        </td>
                        <td className="px-2 py-1.5">
                          <div>{kindLabel(cat, it.kind)}</div>
                          {cat === 'line' || cat === 'way' ? <StateBadge it={it} /> : null}
                        </td>
                        <td className="px-2 py-1.5">
                          <MatchLinks item={it} />
                        </td>
                        <td className="px-2 py-1.5 text-right text-fg-muted">
                          <div>{it.ref}</div>
                          {it.ways != null ? (
                            <div>
                              선로 {it.ways}
                              {it.length_km != null ? ` · ${it.length_km}km` : ''}
                              {it.ways_free ? ` · relation 밖 ${it.ways_free}` : ''}
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            {total > LIMIT ? (
              <div className="flex items-center gap-2 border-t border-border px-3 py-2 text-xs">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={offset === 0}
                  onClick={() => set({ offset: Math.max(0, offset - LIMIT) || undefined })}
                >
                  이전
                </Button>
                <span className="text-fg-muted">
                  {offset + 1}–{Math.min(offset + LIMIT, total)} / {total.toLocaleString()}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={offset + LIMIT >= total}
                  onClick={() => set({ offset: offset + LIMIT })}
                >
                  다음
                </Button>
              </div>
            ) : null}
          </Card>

          <Card className="flex flex-col p-0">
            <div className="h-[440px] border-b border-border">
              <Suspense fallback={<Empty>지도 불러오는 중…</Empty>}>
                <OsmObjectMap
                  context={context}
                  selected={search.ref ? detail.data?.geojson : undefined}
                  highlightWay={highlightWay}
                  onSelect={select}
                  onWay={setHighlightWay}
                  view={mapView}
                />
              </Suspense>
            </div>
            {!search.ref ? (
              <Empty>목록이나 지도에서 객체를 고르면 세부 정보가 나옵니다</Empty>
            ) : detail.isLoading ? (
              <Empty>불러오는 중…</Empty>
            ) : detail.data ? (
              <Detail cat={cat} detail={detail.data} highlightWay={highlightWay} onWay={setHighlightWay} />
            ) : (
              <Empty>객체를 찾지 못했습니다</Empty>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
