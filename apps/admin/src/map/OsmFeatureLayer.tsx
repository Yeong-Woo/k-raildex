/**
 * 역·시설·철도 노선 편집 지도의 OSM 역·시설 객체(0058, 참고·검증용 ODbL — 2026-11-30 사용자 지시).
 * (1) 지금 보이는 범위(줌 MIN_ZOOM 이상)의 OSM 객체를 속 빈 고리로 그린다(역 = 청록, 시설 = 자홍). 켜고 끌 수 있다(기본 켬).
 *     점을 누르면 이름·OSM 링크·종류·대응한 우리 역 그룹·시설 팝업. 좌표 찍기·다른 역 좌표 고르기 중에는 팝업을 띄우지 않는다(isMapBusy).
 * (2) 고른 역 그룹·시설에 대응한 OSM 객체를 빨강 "OSM" 표식으로, 우리 좌표를 파랑 "우리 좌표" 고리로 보여 주고 거리를 잰다.
 * OSM 좌표는 표시만 한다 — 자체 좌표에 저장하지 않는다(C-5·C-6).
 */
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Marker, Popup, type Map as MlMap, type MapMouseEvent } from 'maplibre-gl';
import type { LayerSpec } from '@k-raildex/map';
import { api, apiOptional, qs } from '../lib/api';
import { bboxParam, haversineKm } from './geo';
import { BASE, clickBox, OSM_FEATURE_LAYER, type PickKind } from './pick';
import { EMPTY_FC, isMapBusy, useGeoJsonLayer, type FeatureCollection } from './useMap';

/** 이 줌보다 멀면 범위 안 객체를 받지 않는다(전국 수천 개) */
export const OSM_FEATURE_MIN_ZOOM = 12;
const OSM_STATION_COLOR = '#0891B2';
const OSM_FACILITY_COLOR = '#C026D3';
const OUR_COLOR = '#2563EB';
const MATCH_COLOR = '#DC2626';
export const OSM_ODBL = '© OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright) — 참고용, 저장하지 않음';

/** 0058 osm.feature.kind 중 역 쪽(나머지는 시설 쪽) */
const STATION_KINDS = [
  'station',
  'halt',
  'tram_stop',
  'station_construction',
  'station_proposed',
  'station_disused',
  // 0072 정거장 시설
  'platform',
  'stop_position',
  'stop_area',
  'station_building',
];
const KIND_LABEL: Record<string, string> = {
  station: '역',
  halt: '간이역',
  tram_stop: '트램 정류장',
  station_construction: '공사 중 역',
  station_proposed: '계획 역',
  station_disused: '폐역',
  rail_area: '철도 부지',
  yard: '조차장',
  signal_box: '신호 취급소',
  platform: '승강장',
  stop_position: '정차 위치',
  stop_area: '역 묶음',
  station_building: '역사 건물',
  other: '기타',
};
const SOURCE_LABEL: Record<string, string> = {
  map_ref: '지정',
  route_stop: '노선 relation',
  line_stop: '노선 선로 위',
  stop_area: '역 묶음',
  auto_name: '이름 자동',
  auto_area: '영역 안 자동',
};
const OSM_URL: Record<string, string> = { n: 'node', w: 'way', r: 'relation' };

const LAYERS: LayerSpec[] = [
  {
    id: OSM_FEATURE_LAYER,
    type: 'circle',
    source: 'osm-features',
    minzoom: OSM_FEATURE_MIN_ZOOM,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 7],
      'circle-color': 'rgba(255,255,255,0.25)',
      'circle-stroke-color': ['match', ['get', 'kind'], STATION_KINDS, OSM_STATION_COLOR, OSM_FACILITY_COLOR],
      'circle-stroke-width': 2,
    },
  },
];

interface Match {
  id: string;
  name_ko: string;
  source: string;
  distance_m: number | null;
}
export interface OsmFeatureProps {
  ref: string;
  osm_type: 'n' | 'w' | 'r';
  osm_id: number;
  kind: string;
  name: string | null;
  stations: Match[];
  facilities: Match[];
}
interface OsmFc {
  type: 'FeatureCollection';
  truncated?: boolean;
  features: {
    type: 'Feature';
    geometry: { type: 'Point'; coordinates: [number, number] };
    properties: OsmFeatureProps;
  }[];
}

/** MapLibre 는 중첩 속성(배열·객체)을 JSON 문자열로 넘긴다 */
function parseList<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v as T[];
  if (typeof v === 'string' && v.startsWith('[')) {
    try {
      return JSON.parse(v) as T[];
    } catch {
      return [];
    }
  }
  return [];
}

export const osmUrl = (p: { osm_type: string; osm_id: number | string }) =>
  `https://www.openstreetmap.org/${OSM_URL[p.osm_type] ?? 'node'}/${p.osm_id}`;
export const osmKindLabel = (k: string) => KIND_LABEL[k] ?? k;

/** 범위 안 OSM 객체 점 + 클릭 팝업. 켜짐 상태·건수는 OsmFeatureToggle 이 보여 준다 */
export function useOsmFeatureLayer(map: MlMap | null, on: boolean, onPick: (kind: PickKind, id: string) => void) {
  const [bbox, setBbox] = useState<string | null>(null);
  useEffect(() => {
    if (!map || !on) return setBbox(null);
    let t: ReturnType<typeof setTimeout> | undefined;
    const update = () => setBbox(map.getZoom() >= OSM_FEATURE_MIN_ZOOM ? bboxParam(map.getBounds()) : null);
    // 끌기를 여러 번 이어 할 때 요청이 몰리지 않게 잠깐 기다린다
    const onMove = () => {
      clearTimeout(t);
      t = setTimeout(update, 250);
    };
    update();
    map.on('moveend', onMove);
    return () => {
      clearTimeout(t);
      map.off('moveend', onMove);
    };
  }, [map, on]);

  const q = useQuery({
    queryKey: ['map', 'osm-features', bbox],
    enabled: on && !!bbox,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
    queryFn: () => apiOptional<OsmFc>(`/v1/admin/map/osm-features${qs({ bbox })}`),
  });
  const data = on && bbox ? (q.data ?? null) : null;
  useGeoJsonLayer(map, 'osm-features', (data ?? EMPTY_FC) as FeatureCollection, LAYERS, BASE.station![0]);

  // 점 클릭 → 팝업. 역 그룹·시설 점이 겹치면 그쪽(useMapPick·useFeaturePopup)이 먼저, 찍기·고르기 중에는 띄우지 않는다
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  useEffect(() => {
    if (!map || !on) return;
    const popup = new Popup({ closeButton: true, closeOnClick: false, offset: 8, maxWidth: '280px' });
    const ours = [...(BASE.station ?? []), ...(BASE.facility ?? [])];
    const onClick = (e: MapMouseEvent) => {
      if (isMapBusy(map) || !map.getLayer(OSM_FEATURE_LAYER)) return void popup.remove();
      const box = clickBox(e.point);
      const present = ours.filter((l) => map.getLayer(l));
      if (present.length && map.queryRenderedFeatures(box, { layers: present }).length) return void popup.remove();
      const f = map.queryRenderedFeatures(box, { layers: [OSM_FEATURE_LAYER] })[0];
      if (!f) return void popup.remove();
      const coords = (f.geometry as { coordinates?: [number, number] }).coordinates ?? [e.lngLat.lng, e.lngLat.lat];
      popup
        .setLngLat(coords)
        .setDOMContent(popupContent(f.properties ?? {}, (k, id) => (popup.remove(), pickRef.current(k, id))))
        .addTo(map);
    };
    const enter = () => {
      if (!isMapBusy(map)) map.getCanvas().style.cursor = 'pointer';
    };
    const leave = () => {
      if (!isMapBusy(map)) map.getCanvas().style.cursor = '';
    };
    map.on('click', onClick);
    map.on('mouseenter', OSM_FEATURE_LAYER, enter);
    map.on('mouseleave', OSM_FEATURE_LAYER, leave);
    return () => {
      map.off('click', onClick);
      map.off('mouseenter', OSM_FEATURE_LAYER, enter);
      map.off('mouseleave', OSM_FEATURE_LAYER, leave);
      popup.remove();
    };
  }, [map, on]);

  return { zoomedIn: !!bbox, data, loading: q.isFetching };
}

function popupContent(p: Record<string, unknown>, pick: (kind: PickKind, id: string) => void): HTMLElement {
  const el = (tag: string, cls: string, text?: string) => {
    const x = document.createElement(tag);
    x.className = cls;
    if (text != null) x.textContent = text;
    return x;
  };
  const root = el('div', 'text-xs');
  root.dataset.testid = 'osm-feature-popup';
  const head = el('div', 'mb-1 pr-4');
  head.append(
    el('span', 'mr-1 text-fg-muted', `OSM ${osmKindLabel(String(p.kind ?? ''))}`),
    el('b', 'text-sm', typeof p.name === 'string' && p.name ? p.name : '(이름 없음)'),
  );
  const a = el('a', 'text-primary underline', String(p.ref ?? '')) as HTMLAnchorElement;
  a.href = osmUrl({ osm_type: String(p.osm_type ?? 'n'), osm_id: String(p.osm_id ?? '') });
  a.target = '_blank';
  a.rel = 'noreferrer';
  root.append(head, a);
  // 0072: 정거장 대응(노선별) — 누르면 그 역 그룹을 고른다
  const stops = parseList<Match & { station_id: string; line_id: string }>(p.stops);
  const matches = [
    ...(stops.length
      ? stops.map((m) => ['station', `정거장(${m.line_id})`, { ...m, id: m.station_id }] as const)
      : parseList<Match>(p.stations).map((m) => ['station', '역 그룹', m] as const)),
    ...parseList<Match>(p.facilities).map((m) => ['facility', '시설', m] as const),
  ];
  const list = el('ul', 'mt-1.5 flex flex-col gap-0.5');
  if (!matches.length) list.append(el('li', 'text-fg-muted', '대응한 우리 역 그룹·시설 없음'));
  for (const [kind, label, m] of matches) {
    const li = el('li', 'flex flex-wrap items-center gap-1');
    const b = el('button', 'text-primary underline decoration-dotted hover:decoration-solid', m.name_ko);
    (b as HTMLButtonElement).type = 'button';
    b.title = `${m.id} — ${label} 편집`;
    b.onclick = () => pick(kind, m.id);
    li.append(
      el('span', 'text-fg-muted', label),
      b,
      el(
        'span',
        'text-fg-muted',
        [SOURCE_LABEL[m.source] ?? m.source, m.distance_m != null ? `${Math.round(m.distance_m)} m` : null]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    list.append(li);
  }
  root.append(list, el('p', 'mt-1.5 text-[10px] text-fg-muted', '© OpenStreetMap contributors, ODbL'));
  return root;
}

/** 지도 왼쪽 아래: 켜기·끄기, 범례, 건수(또는 확대 안내), ODbL 표시 */
export function OsmFeatureToggle({
  on,
  onChange,
  state,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  state: ReturnType<typeof useOsmFeatureLayer>;
}) {
  return (
    <div
      className="absolute bottom-9 left-2 z-10 flex max-w-72 flex-col gap-0.5 rounded-md border border-border bg-bg-elevated/95 px-2.5 py-1.5 text-[11px] shadow"
      data-testid="edit-osm-features"
    >
      <label className="flex cursor-pointer items-center gap-1.5 font-semibold">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => onChange(e.target.checked)}
          data-testid="edit-osm-toggle"
        />
        OSM 역·시설 객체(참고)
      </label>
      {on ? (
        <>
          <span className="flex items-center gap-2 text-fg-muted">
            <span className="flex items-center gap-1">
              <span
                className="inline-block size-2.5 rounded-full border-2"
                style={{ borderColor: OSM_STATION_COLOR }}
              />
              역
            </span>
            <span className="flex items-center gap-1">
              <span
                className="inline-block size-2.5 rounded-full border-2"
                style={{ borderColor: OSM_FACILITY_COLOR }}
              />
              시설
            </span>
            <span className="text-fg-muted" data-testid="edit-osm-count">
              {!state.zoomedIn
                ? `줌 ${OSM_FEATURE_MIN_ZOOM} 이상에서 보입니다`
                : state.data
                  ? `${state.data.features.length}개${state.data.truncated ? '(상한 — 더 확대하세요)' : ''}`
                  : state.loading
                    ? '불러오는 중…'
                    : '없음'}
            </span>
          </span>
          <span className="text-[10px] text-fg-muted" data-testid="odbl-attribution">
            {OSM_ODBL}
          </span>
        </>
      ) : null}
    </div>
  );
}

const TOGGLE_KEY = 'kraildex.edit-map.osm-features';
/** 켜짐 상태(브라우저에 기억 — 없거나 못 읽으면 켬) */
export function useOsmFeatureToggle(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(TOGGLE_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const set = (v: boolean) => {
    setOn(v);
    try {
      localStorage.setItem(TOGGLE_KEY, v ? 'on' : 'off');
    } catch {
      // 저장소를 못 쓰면 이번 화면에서만
    }
  };
  return [on, set];
}

// ------------------------------------------------------------------ 고른 역 그룹·시설의 OSM 대응
type LngLat = { lng: number; lat: number };
export interface OsmMatch {
  ref: string;
  osm_type: string;
  osm_id: number;
  kind: string;
  name: string | null;
  coord: [number, number];
  source: string | null;
  /** 우리 좌표와의 거리(m, 우리 좌표가 없으면 null) */
  distance_m: number | null;
}

const distM = (a: [number, number], b: LngLat) => Math.round(haversineKm(a, [b.lng, b.lat]) * 1000);

function markerEl(kind: 'osm' | 'ours', label: string, title: string): HTMLElement {
  const color = kind === 'osm' ? MATCH_COLOR : OUR_COLOR;
  const root = document.createElement('div');
  // 클릭은 지도로 통과(찍기·끌기를 막지 않는다)
  root.className = 'pointer-events-none relative rounded-full';
  root.dataset.testid = kind === 'osm' ? 'osm-match-marker' : 'our-coord-marker';
  root.title = title;
  if (kind === 'osm') {
    root.style.cssText = `width:12px;height:12px;border:2.5px solid ${color};background:rgba(255,255,255,.7)`;
  } else {
    root.style.cssText = `width:26px;height:26px;border:3px solid ${color};background:rgba(37,99,235,.08)`;
  }
  const tag = document.createElement('span');
  tag.className = `absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded px-1 text-[10px] font-semibold text-white shadow ${kind === 'osm' ? 'bottom-full mb-0.5' : 'top-full mt-0.5'}`;
  tag.style.background = color;
  tag.textContent = label;
  root.append(tag);
  return root;
}

/**
 * 고른 개체에 대응한 OSM 객체(GET osm-features?station_id·facility_id) — 빨강 "OSM" 표식, 우리 저장 좌표 — 파랑 "우리 좌표" 고리.
 * 표식은 누름을 가로채지 않는다. 대응 목록(거리 포함)을 돌려준다
 */
export function useOsmMatchMarkers(
  map: MlMap | null,
  type: 'station' | 'facility',
  id: string | null,
  ours: LngLat | null,
): { matches: OsmMatch[] | null; loading: boolean } {
  const key = type === 'station' ? 'station_id' : 'facility_id';
  // 상세 [OSM] 탭(OsmFeaturesPanel)과 같은 키 — 그쪽에서 지정·제외하면 함께 새로 받는다
  const q = useQuery({
    queryKey: ['osm-features', type, id],
    enabled: !!id,
    queryFn: () => api<OsmFc>(`/v1/admin/map/osm-features${qs({ [key]: id })}`),
  });
  const matches: OsmMatch[] | null = q.data
    ? q.data.features.map((f) => {
        const p = f.properties;
        const mine = (type === 'station' ? p.stations : p.facilities).find((m) => m.id === id);
        const coord = f.geometry.coordinates;
        return {
          ref: p.ref,
          osm_type: p.osm_type,
          osm_id: p.osm_id,
          kind: p.kind,
          name: p.name,
          coord,
          source: mine?.source ?? null,
          distance_m: ours ? distM(coord, ours) : null,
        };
      })
    : null;

  const markers = useRef<Marker[]>([]);
  const sig = JSON.stringify([matches?.map((m) => [m.ref, m.coord]), ours]);
  useEffect(() => {
    for (const m of markers.current) m.remove();
    markers.current = [];
    if (!map || !id) return;
    for (const m of matches ?? [])
      markers.current.push(
        new Marker({ element: markerEl('osm', 'OSM', `${m.name ?? m.ref} (${m.ref}) — OSM 위치, 참고`) })
          .setLngLat(m.coord)
          .addTo(map),
      );
    if (ours && matches?.length)
      markers.current.push(
        new Marker({ element: markerEl('ours', '우리 좌표', '저장된 우리 좌표') }).setLngLat(ours).addTo(map),
      );
  }, [map, id, sig]);
  useEffect(
    () => () => {
      for (const m of markers.current) m.remove();
    },
    [],
  );
  return { matches, loading: q.isLoading };
}

/** 고른 개체 카드의 "OSM 대응" 줄(dl 안) — 이름·OSM 링크·거리 */
export function OsmMatchRows({
  matches,
  loading,
  hasCoord,
  pending,
}: {
  matches: OsmMatch[] | null;
  loading: boolean;
  hasCoord: boolean;
  pending: LngLat | null;
}) {
  return (
    <>
      <dt className="text-fg-muted">OSM 대응</dt>
      <dd data-testid="osm-match-list">
        {loading ? (
          '불러오는 중…'
        ) : !matches?.length ? (
          <span className="text-fg-muted">없음</span>
        ) : (
          // 대응 객체가 많으면(소사 12개 등) 접어 둔다 — 아래 좌표 단추가 화면 밖으로 밀리지 않게(품질 검토 U-11)
          <details open={matches.length <= 3}>
            <summary className="cursor-pointer">{matches.length}개</summary>
            <ul className="flex flex-col gap-0.5">
              {matches.map((m) => (
                <li key={m.ref}>
                  <span
                    className="mr-1 inline-block size-2 rounded-full border-2"
                    style={{ borderColor: MATCH_COLOR }}
                  />
                  {m.name ?? '(이름 없음)'}{' '}
                  <a href={osmUrl(m)} target="_blank" rel="noreferrer" className="text-primary underline">
                    {m.ref}
                  </a>
                  <span className="text-fg-muted">
                    {' '}
                    · {osmKindLabel(m.kind)}
                    {m.source ? ` · ${SOURCE_LABEL[m.source] ?? m.source}` : ''}
                  </span>
                  <span className="block font-semibold" data-testid="osm-match-distance">
                    {m.distance_m != null
                      ? `우리 좌표에서 ${m.distance_m.toLocaleString('ko-KR')} m`
                      : '우리 좌표 없음'}
                    {pending ? (
                      <span className="font-normal text-primary"> · 새 좌표에서 {distM(m.coord, pending)} m</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {matches?.length ? (
          <span className="block text-[10px] text-fg-muted">
            {hasCoord ? '' : '빨강 OSM 표식을 보고 찍을 수 있습니다(OSM 좌표는 저장하지 않음). '}© OpenStreetMap
            contributors, ODbL
          </span>
        ) : null}
      </dd>
    </>
  );
}
