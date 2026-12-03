/**
 * osm-rail 수집기(docs/08 3-1, docs/spec/03-data-model.md 4-19): OSM 철도 선형(ODbL)을 `osm` 스키마에 통째로 교체한다.
 * - 입력: 기존 저장소 추출 파일(`--from-raw <dir>`, 기본 LEGACY_ROOT/data/osm — fetch-osm-rail.ts 형식)
 *   rail-ways.geojson(way LineString) · rail-construction-kr.geojson(전국 공사 중 way, rail-ways 에 없는 것만 더함) ·
 *   rail-routes.json(relation 태그 + member way id) · manifest.json(쿼리 원문·추출 시각)
 *   또는 `--live`: Overpass API 를 직접 부른다(fetch-osm-rail.ts 의 쿼리 그대로, node:https — 새 의존성 없음).
 * - 파일(묶음)마다 osm.extract 1행(sha256 = 파일 내용, live 는 응답 본문). way 태그 = 추출 properties(osm_id 제외),
 *   is_construction = railway=construction(construction=* 태그만 있는 운영 way 는 제외, 아래 isConstructionTags). relation_member = member way 순서(seq 1..n).
 *   하위 relation 구성원(route=tracks 의 relation 구성원 등)은 기존 build-map 과 같이 쓰지 않는다(통계만).
 * - OSM 좌표는 osm 스키마에만 둔다(C-6). 자체 테이블에는 쓰지 않는다. 교체는 한 트랜잭션, 끝나면 refresh_derived().
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import type { Queryable } from '@k-raildex/domain';
import type { RunTrigger } from '../core/run';
import { withRun } from '../core/run';
import { snapshotOsmState, writeOsmChanges } from './diff';

export const OSM_TASK = 'osm-rail';
const DEFAULT_LEGACY_ROOT = '/home/kimyw/Git/future-rail-db';
export const OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter';
const USER_AGENT = 'k-raildex/0.1 (osm-rail importer)';

export function defaultOsmDir(): string {
  return join(process.env.LEGACY_ROOT ?? DEFAULT_LEGACY_ROOT, 'data/osm');
}

/** 역·시설 객체 선택(0058): 역(운영·공사·계획·폐역 접두 태그 포함)·철도 부지·조차장·신호 취급소 */
const FEATURE_SELECTORS = [
  'nwr(area.kr)["railway"~"^(station|halt|tram_stop|yard|signal_box|service_station|disused_station)$"];',
  'nwr(area.kr)["public_transport"="station"]["railway"];',
  'nwr(area.kr)["public_transport"="station"]["train"="yes"];',
  'nwr(area.kr)["public_transport"="station"]["subway"="yes"];',
  'nwr(area.kr)["public_transport"="station"]["light_rail"="yes"];',
  'nwr(area.kr)["railway"="construction"]["construction"~"^(station|halt)$"];',
  'nwr(area.kr)["construction:railway"~"^(station|halt)$"];',
  'nwr(area.kr)["railway"="proposed"]["proposed"~"^(station|halt)$"];',
  'nwr(area.kr)["proposed:railway"~"^(station|halt)$"];',
  'nwr(area.kr)["disused:railway"~"^(station|halt)$"];',
  'nwr(area.kr)["abandoned:railway"~"^(station|halt)$"];',
  'nwr(area.kr)["landuse"="railway"]["name"];',
  // 0072 정거장 시설: 승강장·정차 위치·역사 건물(정거장 자동 대응 근거)
  'nwr(area.kr)["railway"="platform"];',
  'nwr(area.kr)["public_transport"="platform"]["train"="yes"];',
  'nwr(area.kr)["public_transport"="platform"]["subway"="yes"];',
  'nwr(area.kr)["public_transport"="platform"]["light_rail"="yes"];',
  'nwr(area.kr)["public_transport"="platform"]["tram"="yes"];',
  'node(area.kr)["public_transport"="stop_position"]["train"="yes"];',
  'node(area.kr)["public_transport"="stop_position"]["subway"="yes"];',
  'node(area.kr)["public_transport"="stop_position"]["light_rail"="yes"];',
  'node(area.kr)["public_transport"="stop_position"]["tram"="yes"];',
  'node(area.kr)["railway"="stop"];',
  'nwr(area.kr)["building"="train_station"];',
].join('\n  ');

/** fetch-osm-rail.ts 의 쿼리(전국 대한민국 행정 경계). 노면전차(railway=tram — 위례선 등) 포함(2026-11-28) */
export const OSM_QUERIES = {
  ways_capital: `[out:json][timeout:600];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
way(area.kr)["railway"~"^(rail|subway|light_rail|monorail|tram|construction)$"][!"service"][!"railway:preserved"];
out geom;`,
  ways_highspeed: `[out:json][timeout:300];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
way(area.kr)["railway"="rail"]["highspeed"="yes"][!"service"];
out geom;`,
  routes_capital: `[out:json][timeout:600];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
rel(area.kr)["route"~"^(subway|light_rail|train|tracks)$"];
out body;`,
  routes_tracks_kr: `[out:json][timeout:300];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
rel(area.kr)["route"="tracks"];
out body;`,
  /** 노선 relation(route=tracks)의 구성 way 는 service=yard·spur 등(기지선·조차장선·인입선)이어도 받는다 — 시설 선로 노선(2026-11-22). 역 대피선(siding)·건넘선(crossover)은 노선 선형이 아니라 뺀다 */
  ways_tracks_members_kr: `[out:json][timeout:600];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
rel(area.kr)["route"="tracks"]->.t;
way(r.t)["railway"~"^(rail|construction)$"]["service"]["service"!~"^(siding|crossover)$"];
out geom;`,
  /** 차량기지·조차장 안 선로(service=yard) — 시설 선로(2026-11-27, 시설 OSM 보완). 노선 이름 배정에는 쓰지 않는다(v_line_way) */
  ways_yards_kr: `[out:json][timeout:600];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
way(area.kr)["railway"~"^(rail|subway|light_rail|monorail|tram)$"]["service"="yard"][!"railway:preserved"];
out geom;`,
  /** 옛 선로(폐선·미사용 — 2026-11-28, 중앙선 (구) 등 폐지 노선 지도). 레일바이크 등 보존 선로(railway=preserved)는 뺀다.
   *  폐지된 노선(status closed·abandoned)에만 배정한다(osm.is_old_way, 0041) */
  ways_old_kr: `[out:json][timeout:600];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
(
  way(area.kr)["railway"~"^(disused|abandoned|razed|dismantled)$"];
  way(area.kr)["disused:railway"][!"railway"];
  way(area.kr)["abandoned:railway"][!"railway"];
);
out geom;`,
  /** 계획 선로(2026-11-29 사용자 지시 — 계획 사업 선형 보조). railway=proposed, 또는 railway 없이 proposed:railway 만 있는 way.
   *  OSM 기여자가 그린 계획 선형이라 정확도가 낮다 — 운영·공사 노선 배정에는 쓰지 않는다(osm.is_proposed_way, 0056) */
  ways_proposed_kr: `[out:json][timeout:300];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
(
  way(area.kr)["railway"="proposed"];
  way(area.kr)["proposed:railway"][!"railway"];
);
out geom;`,
  /** 역·철도 시설 객체(0058, 2026-11-30): 대표점(노드 = 좌표, way·relation = 중심점) */
  features_points_kr: `[out:json][timeout:300];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
(
  ${FEATURE_SELECTORS}
);
out tags center;`,
  /** 같은 객체 중 닫힌 way 의 모양(영역) — 역 건물·철도 부지(차량기지 등) */
  features_areas_kr: `[out:json][timeout:300];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
(
  ${FEATURE_SELECTORS.replace(/nwr\(/g, 'way(')}
);
out geom;`,
  ways_construction_kr: `[out:json][timeout:300];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
way(area.kr)["railway"="construction"][!"service"];
out geom;`,
  /** 역 묶음 relation(0072) — 구성원(역사·승강장·정차 위치)과 중심점 */
  stop_areas_kr: `[out:json][timeout:300];
area["ISO3166-1"="KR"]["admin_level"="2"]->.kr;
rel(area.kr)["public_transport"="stop_area"];
out body center;`,
} as const;

// ---------------------------------------------------------------- 입력 형식(fetch-osm-rail.ts)
type Coord = [number, number];
export interface OsmWayFeature {
  type: 'Feature';
  id?: number;
  properties: Record<string, string | number | null | undefined>;
  geometry: { type: 'LineString'; coordinates: Coord[] } | null;
}
export interface OsmWaysFile {
  features: OsmWayFeature[];
  extracted_at?: string;
  osm_base_timestamp?: string | null;
  query?: string;
}
export interface OsmRoute {
  osm_id: number;
  tags: Record<string, string>;
  way_ids: number[];
  relation_ids?: number[];
  /** 정차 구성원(0072): role stop*·platform* 의 노드·way */
  stops?: { type: 'n' | 'w' | 'r'; ref: number; role: string }[];
}
export interface OsmRoutesFile {
  routes: OsmRoute[];
  extracted_at?: string;
}
/** 역·시설 객체(0058). type n·w·r, point = [경도, 위도], area = 닫힌 way 의 고리(없으면 null) */
export interface OsmFeatureInput {
  type: 'n' | 'w' | 'r';
  id: number;
  tags: Record<string, string>;
  point: Coord;
  area?: Coord[] | null;
  /** relation 구성원(0072 — 역 묶음 stop_area) */
  members?: { type: 'n' | 'w' | 'r'; ref: number; role: string }[];
}
export interface OsmFeaturesFile {
  features: OsmFeatureInput[];
  extracted_at?: string;
  osm_base_timestamp?: string | null;
  query?: string;
}
export interface OsmManifest {
  extracted_at?: string;
  osm_base_timestamp?: string | null;
  endpoint?: string;
  queries?: Record<string, string>;
}

/** 한 묶음(파일) — sha256 은 원문 바이트 기준 */
export interface OsmInputPart<T> {
  name: string;
  data: T;
  sha256: string;
}
export interface OsmInput {
  ways: OsmInputPart<OsmWaysFile>;
  construction?: OsmInputPart<OsmWaysFile>;
  routes: OsmInputPart<OsmRoutesFile>;
  /** 역·시설 객체(0058) — raw 추출에 없으면 비운다 */
  features?: OsmInputPart<OsmFeaturesFile>;
  manifest?: OsmManifest | null;
  /** raw | live */
  origin: string;
}

// ---------------------------------------------------------------- 정규화 결과
export interface OsmExtractRow {
  key: 'ways' | 'construction' | 'routes' | 'features';
  kind: string;
  bbox: [number, number, number, number] | null;
  fetched_at: string;
  overpass_query: string | null;
  sha256: string;
  note: string;
}
export interface OsmWayRow {
  id: number;
  extract: 'ways' | 'construction';
  tags: Record<string, string>;
  is_construction: boolean;
  coords: Coord[];
}
export interface OsmRelationRow {
  id: number;
  tags: Record<string, string>;
}
export interface OsmFeatureRow {
  type: 'n' | 'w' | 'r';
  id: number;
  kind: string;
  tags: Record<string, string>;
  point: Coord;
  area: Coord[] | null;
}
export interface OsmMemberRow {
  relation_id: number;
  way_id: number;
  role: string | null;
  seq: number;
}
/** 노선 relation 의 정차 구성원(0072, osm.route_stop) */
export interface OsmRouteStopRow {
  relation_id: number;
  seq: number;
  osm_type: 'n' | 'w' | 'r';
  osm_id: number;
  role: string;
}
/** 객체 구성원(0072, osm.feature_member — 역 묶음) */
export interface OsmFeatureMemberRow {
  parent_type: 'n' | 'w' | 'r';
  parent_id: number;
  seq: number;
  member_type: 'n' | 'w' | 'r';
  member_id: number;
  role: string | null;
}
export interface OsmDataset {
  extracts: OsmExtractRow[];
  ways: OsmWayRow[];
  relations: OsmRelationRow[];
  members: OsmMemberRow[];
  features: OsmFeatureRow[];
  routeStops: OsmRouteStopRow[];
  featureMembers: OsmFeatureMemberRow[];
  stats: {
    features: number;
    features_by_kind: Record<string, number>;
    ways: number;
    ways_construction: number;
    ways_from_construction_file: number;
    ways_skipped: number;
    ways_by_railway: Record<string, number>;
    relations: number;
    relation_members: number;
    members_missing_way: number;
    sub_relation_members_skipped: number;
  };
}

const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

function dedupe(coords: Coord[]): Coord[] {
  const out: Coord[] = [];
  for (const c of coords) {
    const last = out[out.length - 1];
    if (!last || last[0] !== c[0] || last[1] !== c[1]) out.push(c);
  }
  return out;
}

function validCoord(c: unknown): c is Coord {
  return (
    Array.isArray(c) &&
    typeof c[0] === 'number' &&
    typeof c[1] === 'number' &&
    Number.isFinite(c[0]) &&
    Number.isFinite(c[1]) &&
    Math.abs(c[0]) <= 180 &&
    Math.abs(c[1]) <= 90
  );
}

function wayTags(p: OsmWayFeature['properties']): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) {
    if (k === 'osm_id' || v === null || v === undefined) continue;
    tags[k] = String(v);
  }
  return tags;
}

/**
 * 공사 중 = railway=construction(기존 build-map 규칙). construction=* 태그만 있는 운영 way(railway=rail + construction=rail,
 * 2026-10 추출에서 중앙선 254 등 264건 — 복선화 뒤 남은 태그)는 운영 선형으로 둔다. 그렇지 않으면 운영 중 노선 선형이 지도에서 빠진다
 */
export function isConstructionTags(tags: Record<string, string>): boolean {
  return tags.railway === 'construction';
}

const STATION_VALUES = new Set(['station', 'halt']);
/**
 * 역·시설 객체 종류(0058). 생애 주기 접두 태그(construction:·proposed:·disused:·abandoned:)와 railway=construction·proposed 를 본다.
 * 역: station · halt · tram_stop · station_construction · station_proposed · station_disused, 시설: rail_area(landuse=railway) · yard ·
 * signal_box, 그 밖 other(service_station 등)
 */
export function featureKind(t: Record<string, string>): string {
  const r = t.railway;
  if (
    r === 'station' ||
    (t.public_transport === 'station' && !r && !t['construction:railway'] && !t['proposed:railway'])
  )
    return 'station';
  if (r === 'halt') return 'halt';
  if (r === 'tram_stop') return 'tram_stop';
  if (
    (r === 'construction' && STATION_VALUES.has(t.construction ?? '')) ||
    STATION_VALUES.has(t['construction:railway'] ?? '')
  )
    return 'station_construction';
  if ((r === 'proposed' && STATION_VALUES.has(t.proposed ?? '')) || STATION_VALUES.has(t['proposed:railway'] ?? ''))
    return 'station_proposed';
  if (
    r === 'disused_station' ||
    STATION_VALUES.has(t['disused:railway'] ?? '') ||
    STATION_VALUES.has(t['abandoned:railway'] ?? '')
  )
    return 'station_disused';
  if (r === 'yard') return 'yard';
  if (r === 'signal_box') return 'signal_box';
  // 0072 정거장 시설
  if (t.public_transport === 'stop_area') return 'stop_area';
  if (r === 'platform' || t.public_transport === 'platform') return 'platform';
  if (t.public_transport === 'stop_position' || r === 'stop') return 'stop_position';
  if (t.landuse === 'railway') return 'rail_area';
  if (t.public_transport === 'station') return 'station';
  if (t.building === 'train_station') return 'station_building';
  return 'other';
}

/** 닫힌 고리(첫 = 끝, 꼭짓점 4개 이상)만 영역으로 */
function closedRing(c: Coord[] | null | undefined): Coord[] | null {
  if (!c || c.length < 4) return null;
  const a = c[0]!;
  const b = c[c.length - 1]!;
  return a[0] === b[0] && a[1] === b[1] ? c : null;
}

/** 추출 파일 묶음 → osm 스키마 행(순수 함수) */
export function buildOsmDataset(input: OsmInput): OsmDataset {
  const m = input.manifest ?? null;
  const stats: OsmDataset['stats'] = {
    features: 0,
    features_by_kind: {},
    ways: 0,
    ways_construction: 0,
    ways_from_construction_file: 0,
    ways_skipped: 0,
    ways_by_railway: {},
    relations: 0,
    relation_members: 0,
    members_missing_way: 0,
    sub_relation_members_skipped: 0,
  };
  const ways = new Map<number, OsmWayRow>();
  const bboxOf = new Map<OsmExtractRow['key'], [number, number, number, number]>();
  const addWays = (part: OsmInputPart<OsmWaysFile>, key: 'ways' | 'construction') => {
    for (const f of part.data.features ?? []) {
      const id = Number(f.properties?.osm_id ?? f.id);
      if (!Number.isSafeInteger(id) || id <= 0 || ways.has(id)) {
        if (!ways.has(id)) stats.ways_skipped++;
        continue;
      }
      const raw = f.geometry?.type === 'LineString' ? f.geometry.coordinates : [];
      const coords = dedupe(raw.filter(validCoord).map((c) => [c[0], c[1]] as Coord));
      if (coords.length < 2) {
        stats.ways_skipped++;
        continue;
      }
      const tags = wayTags(f.properties ?? {});
      const row: OsmWayRow = { id, extract: key, tags, is_construction: isConstructionTags(tags), coords };
      ways.set(id, row);
      if (key === 'construction') stats.ways_from_construction_file++;
      const b = bboxOf.get(key) ?? [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of coords) {
        b[0] = Math.min(b[0], x);
        b[1] = Math.min(b[1], y);
        b[2] = Math.max(b[2], x);
        b[3] = Math.max(b[3], y);
      }
      bboxOf.set(key, b);
    }
  };
  addWays(input.ways, 'ways');
  if (input.construction) addWays(input.construction, 'construction');

  const sortedWays = [...ways.values()].sort((a, b) => a.id - b.id);
  for (const w of sortedWays) {
    stats.ways++;
    if (w.is_construction) stats.ways_construction++;
    const r = w.tags.railway ?? '?';
    stats.ways_by_railway[r] = (stats.ways_by_railway[r] ?? 0) + 1;
  }

  const relations = new Map<number, OsmRelationRow>();
  const members: OsmMemberRow[] = [];
  const routeStops: OsmRouteStopRow[] = [];
  for (const r of input.routes.data.routes ?? []) {
    const id = Number(r.osm_id);
    if (!Number.isSafeInteger(id) || id <= 0 || relations.has(id)) continue;
    relations.set(id, { id, tags: Object.fromEntries(Object.entries(r.tags ?? {}).map(([k, v]) => [k, String(v)])) });
    let seq = 0;
    for (const wid of r.way_ids ?? []) {
      if (!Number.isSafeInteger(wid) || wid <= 0) continue;
      members.push({ relation_id: id, way_id: wid, role: null, seq: ++seq });
      if (!ways.has(wid)) stats.members_missing_way++;
    }
    stats.sub_relation_members_skipped += r.relation_ids?.length ?? 0;
    let sseq = 0;
    for (const st of r.stops ?? []) {
      if (!['n', 'w', 'r'].includes(st.type) || !Number.isSafeInteger(st.ref) || st.ref <= 0) continue;
      routeStops.push({ relation_id: id, seq: ++sseq, osm_type: st.type, osm_id: st.ref, role: st.role });
    }
  }
  stats.relations = relations.size;
  stats.relation_members = members.length;

  const round = (b: [number, number, number, number] | undefined) =>
    b && Number.isFinite(b[0]) ? (b.map((v) => Math.round(v * 1e6) / 1e6) as [number, number, number, number]) : null;
  // fetched_at = 추출(호출) 시각. OSM 데이터 기준 시각(osm_base_timestamp)은 note 에 남긴다
  const when = (d: { extracted_at?: string }) => d.extracted_at ?? m?.extracted_at ?? new Date().toISOString();
  const base = (d: { osm_base_timestamp?: string | null }) => d.osm_base_timestamp ?? m?.osm_base_timestamp ?? '미기록';
  const q = (...keys: string[]) => {
    const parts = keys.map((k) => m?.queries?.[k]).filter((x): x is string => !!x);
    return parts.length ? parts.join('\n\n') : null;
  };
  const extracts: OsmExtractRow[] = [
    {
      key: 'ways',
      kind: 'ways',
      bbox: round(bboxOf.get('ways')),
      fetched_at: when(input.ways.data),
      overpass_query: input.ways.data.query ?? q('ways_capital', 'ways_highspeed'),
      sha256: input.ways.sha256,
      note: `${input.origin}: ${input.ways.name} (OSM 기준 ${base(input.ways.data)})`,
    },
  ];
  if (input.construction)
    extracts.push({
      key: 'construction',
      kind: 'construction',
      bbox: round(bboxOf.get('construction')),
      fetched_at: when(input.construction.data),
      overpass_query: input.construction.data.query ?? q('ways_construction_kr'),
      sha256: input.construction.sha256,
      note: `${input.origin}: ${input.construction.name} (OSM 기준 ${base(input.construction.data)}, ${input.ways.name} 에 없는 way ${stats.ways_from_construction_file})`,
    });
  extracts.push({
    key: 'routes',
    kind: 'routes',
    bbox: null,
    fetched_at: when(input.routes.data),
    overpass_query: q('routes_capital', 'routes_tracks_kr'),
    sha256: input.routes.sha256,
    note: `${input.origin}: ${input.routes.name} (OSM 기준 ${base({})})`,
  });
  const features = new Map<string, OsmFeatureRow>();
  const featureMembers: OsmFeatureMemberRow[] = [];
  for (const f of input.features?.data.features ?? []) {
    const id = Number(f.id);
    if (!['n', 'w', 'r'].includes(f.type) || !Number.isSafeInteger(id) || id <= 0 || !validCoord(f.point)) continue;
    const key = `${f.type}${id}`;
    if (features.has(key)) continue;
    const tags = Object.fromEntries(Object.entries(f.tags ?? {}).map(([k, v]) => [k, String(v)]));
    features.set(key, {
      type: f.type,
      id,
      kind: featureKind(tags),
      tags,
      point: [f.point[0], f.point[1]],
      area: closedRing(f.area?.filter(validCoord) ?? null),
    });
    let mseq = 0;
    for (const m of f.members ?? []) {
      if (!['n', 'w', 'r'].includes(m.type) || !Number.isSafeInteger(m.ref) || m.ref <= 0) continue;
      featureMembers.push({
        parent_type: f.type,
        parent_id: id,
        seq: ++mseq,
        member_type: m.type,
        member_id: m.ref,
        role: m.role || null,
      });
    }
  }
  const sortedFeatures = [...features.values()].sort((a, b) =>
    a.type === b.type ? a.id - b.id : a.type < b.type ? -1 : 1,
  );
  for (const f of sortedFeatures) {
    stats.features++;
    stats.features_by_kind[f.kind] = (stats.features_by_kind[f.kind] ?? 0) + 1;
  }
  if (input.features)
    extracts.push({
      key: 'features',
      kind: 'features',
      bbox: null,
      fetched_at: when(input.features.data),
      overpass_query: input.features.data.query ?? q('features_points_kr', 'features_areas_kr'),
      sha256: input.features.sha256,
      note: `${input.origin}: ${input.features.name} (OSM 기준 ${base(input.features.data)}, 객체 ${sortedFeatures.length})`,
    });
  return {
    extracts,
    features: sortedFeatures,
    ways: sortedWays,
    relations: [...relations.values()].sort((a, b) => a.id - b.id),
    members,
    routeStops,
    featureMembers,
    stats,
  };
}

// ---------------------------------------------------------------- 입력 읽기
function readPart<T>(dir: string, name: string, required: boolean): OsmInputPart<T> | undefined {
  const path = join(dir, name);
  if (!existsSync(path)) {
    if (required) throw new Error(`OSM 추출 파일 없음: ${path}`);
    return undefined;
  }
  const buf = readFileSync(path);
  return { name, data: JSON.parse(buf.toString('utf-8')) as T, sha256: sha256(buf) };
}

export function readOsmRaw(dir: string): OsmInput {
  const manifest = readPart<OsmManifest>(dir, 'manifest.json', false)?.data ?? null;
  return {
    ways: readPart<OsmWaysFile>(dir, 'rail-ways.geojson', true)!,
    construction: readPart<OsmWaysFile>(dir, 'rail-construction-kr.geojson', false),
    routes: readPart<OsmRoutesFile>(dir, 'rail-routes.json', true)!,
    features: readPart<OsmFeaturesFile>(dir, 'rail-features.json', false),
    manifest,
    origin: `raw ${dir}`,
  };
}

// ---------------------------------------------------------------- 실시간(Overpass)
interface OverpassElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  members?: { type: string; ref: number; role: string }[];
  /** node 좌표 */
  lat?: number;
  lon?: number;
  /** out center 의 way·relation 중심점 */
  center?: { lat: number; lon: number };
}
interface OverpassResponse {
  elements: OverpassElement[];
  osm3s?: { timestamp_osm_base?: string };
}
/** POST(form) → { status, text }. 시험에서는 가짜를 넣는다 */
export type OverpassPost = (endpoint: string, query: string) => Promise<{ status: number; text: string }>;

/** 기존 스크립트와 같이 node:https · IPv4 우선(이 환경의 undici fetch ETIMEDOUT 회피) */
export const httpsOverpassPost: OverpassPost = (endpoint, query) =>
  new Promise((resolve, reject) => {
    const body = `data=${encodeURIComponent(query)}`;
    const u = new URL(endpoint);
    const req = httpsRequest(
      {
        hostname: u.hostname,
        port: u.port || undefined,
        path: u.pathname + u.search,
        method: 'POST',
        family: 4,
        timeout: 330_000,
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf-8') }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });

const WAY_TAGS = [
  'railway',
  'name',
  'name:ko',
  'name:en',
  'ref',
  'usage',
  'service',
  'highspeed',
  'electrified',
  'construction',
  'bridge',
  'tunnel',
  /** 입체 구분(지하 −1·−2, 고가 1) — 겹친 노선이 공용 선로인지 층이 다른지 가리는 데 쓴다 */
  'layer',
  /** 옛 선로(ways_old_kr): 생애 주기 접두 태그·옛 이름(자전거길이 된 옛 선로는 name 이 길 이름) */
  'disused:railway',
  'abandoned:railway',
  'old_name',
  'old_railway_name',
  /** 계획 선로(ways_proposed_kr): 계획 종류(proposed=subway 등)·생애 주기 접두 태그 */
  'proposed',
  'proposed:railway',
] as const;
/** 역·시설 객체(0058)에 남기는 태그 */
const FEATURE_TAGS = [
  'building',
  'railway',
  'public_transport',
  'train',
  'subway',
  'light_rail',
  'tram',
  'monorail',
  'station',
  'name',
  'name:ko',
  'name:en',
  'name:zh',
  'name:ja',
  'old_name',
  'official_name',
  'alt_name',
  'ref',
  'railway:ref',
  'operator',
  'network',
  'landuse',
  'service',
  'usage',
  'level',
  'layer',
  'construction',
  'proposed',
  'construction:railway',
  'proposed:railway',
  'disused:railway',
  'abandoned:railway',
  'start_date',
  'opening_date',
  'wikidata',
  'wikipedia',
] as const;
const REL_TAGS = ['type', 'route', 'name', 'name:ko', 'name:en', 'ref', 'colour', 'operator', 'network', 'from', 'to'];

async function overpass(
  post: OverpassPost,
  endpoint: string,
  name: string,
  query: string,
  log: (m: string) => void,
  opts: { attempts: number; waitMs: number },
): Promise<{ json: OverpassResponse; text: string }> {
  for (let attempt = 1; attempt <= opts.attempts; attempt++) {
    const res = await post(endpoint, query);
    if (res.status === 200) {
      const json = JSON.parse(res.text) as OverpassResponse;
      log(`[${name}] ${json.elements.length} elements`);
      return { json, text: res.text };
    }
    const retryable = res.status === 429 || res.status >= 500;
    log(`[${name}] HTTP ${res.status} (시도 ${attempt})`);
    if (!retryable || attempt === opts.attempts) throw new Error(`Overpass ${name} 실패: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, opts.waitMs * attempt));
  }
  throw new Error('unreachable');
}

function waysToFile(elements: OverpassElement[], extra: Partial<OsmWaysFile>): OsmWaysFile {
  const features: OsmWayFeature[] = [];
  for (const w of elements) {
    if (w.type !== 'way' || !w.geometry || w.geometry.length < 2) continue;
    const properties: OsmWayFeature['properties'] = { osm_id: w.id };
    for (const k of WAY_TAGS) if (w.tags?.[k] !== undefined) properties[k] = w.tags[k];
    const coords = w.geometry.map((p) => [Math.round(p.lon * 1e6) / 1e6, Math.round(p.lat * 1e6) / 1e6] as Coord);
    features.push({ type: 'Feature', id: w.id, properties, geometry: { type: 'LineString', coordinates: coords } });
  }
  features.sort((a, b) => Number(a.id) - Number(b.id));
  return { features, ...extra };
}

/** Overpass 호출(OSM_QUERIES 전부, 11회) → raw 와 같은 입력 묶음 */
export async function fetchOsmLive(
  opts: {
    endpoint?: string;
    post?: OverpassPost;
    log?: (m: string) => void;
    pauseMs?: number;
    retry?: { attempts: number; waitMs: number };
  } = {},
): Promise<OsmInput> {
  const endpoint = opts.endpoint ?? OVERPASS_ENDPOINT;
  const post = opts.post ?? httpsOverpassPost;
  const log = opts.log ?? (() => {});
  const retry = opts.retry ?? { attempts: 6, waitMs: 15_000 };
  const pause = () => new Promise((r) => setTimeout(r, opts.pauseMs ?? 3000));
  const results: Partial<Record<keyof typeof OSM_QUERIES, { json: OverpassResponse; text: string }>> = {};
  const keys = Object.keys(OSM_QUERIES) as (keyof typeof OSM_QUERIES)[];
  for (const [i, k] of keys.entries()) {
    if (i) await pause();
    results[k] = await overpass(post, endpoint, k, OSM_QUERIES[k], log, retry);
  }
  const r = results as Record<keyof typeof OSM_QUERIES, { json: OverpassResponse; text: string }>;
  const fetchedAt = new Date().toISOString();
  const base = (...ks: (keyof typeof OSM_QUERIES)[]) =>
    ks
      .map((k) => r[k].json.osm3s?.timestamp_osm_base)
      .filter(Boolean)
      .sort()[0] ?? null;
  const hash = (...ks: (keyof typeof OSM_QUERIES)[]) => sha256(ks.map((k) => r[k].text).join('\n'));
  const waysMap = new Map<number, OverpassElement>();
  for (const el of [
    ...r.ways_capital.json.elements,
    ...r.ways_highspeed.json.elements,
    ...r.ways_tracks_members_kr.json.elements,
    ...r.ways_yards_kr.json.elements,
    ...r.ways_old_kr.json.elements,
    ...r.ways_proposed_kr.json.elements,
  ])
    if (el.type === 'way') waysMap.set(el.id, el);
  const rels = new Map<number, OverpassElement>();
  for (const el of [...r.routes_capital.json.elements, ...r.routes_tracks_kr.json.elements])
    if (el.type === 'relation') rels.set(el.id, el);
  // 역·시설 객체: 대표점 응답 + 닫힌 way 영역 응답을 합친다
  const areaOf = new Map<number, Coord[]>();
  for (const el of r.features_areas_kr.json.elements)
    if (el.type === 'way' && el.geometry && el.geometry.length >= 4)
      areaOf.set(
        el.id,
        el.geometry.map((p) => [Math.round(p.lon * 1e6) / 1e6, Math.round(p.lat * 1e6) / 1e6] as Coord),
      );
  const featureList: OsmFeatureInput[] = [];
  const T = (x: string) => (x === 'node' ? 'n' : x === 'way' ? 'w' : x === 'relation' ? 'r' : null);
  for (const el of [...r.features_points_kr.json.elements, ...r.stop_areas_kr.json.elements]) {
    const t = el.type === 'node' ? 'n' : el.type === 'way' ? 'w' : el.type === 'relation' ? 'r' : null;
    const pt = el.type === 'node' ? (el.lat != null && el.lon != null ? el : null) : (el.center ?? null);
    if (!t || !pt || pt.lat == null || pt.lon == null) continue;
    const tags: Record<string, string> = {};
    for (const k of FEATURE_TAGS) if (el.tags?.[k] !== undefined) tags[k] = el.tags[k];
    featureList.push({
      type: t,
      id: el.id,
      tags,
      point: [Math.round(pt.lon * 1e6) / 1e6, Math.round(pt.lat * 1e6) / 1e6],
      area: t === 'w' ? (areaOf.get(el.id) ?? null) : null,
      ...(t === 'r' && el.members?.length
        ? {
            members: el.members
              .map((m) => ({ type: T(m.type), ref: m.ref, role: m.role }))
              .filter((m): m is { type: 'n' | 'w' | 'r'; ref: number; role: string } => m.type !== null),
          }
        : {}),
    });
  }
  const routes: OsmRoute[] = [...rels.values()]
    .sort((a, b) => a.id - b.id)
    .map((rel) => {
      const tags: Record<string, string> = {};
      for (const k of REL_TAGS) if (rel.tags?.[k] !== undefined) tags[k] = rel.tags[k];
      return {
        osm_id: rel.id,
        tags,
        way_ids: (rel.members ?? [])
          .filter((x) => x.type === 'way' && !/^(stop|platform)/.test(x.role))
          .map((x) => x.ref),
        relation_ids: (rel.members ?? []).filter((x) => x.type === 'relation').map((x) => x.ref),
        // 0072: 정차 구성원(정거장 자동 대응 route_stop)
        stops: (rel.members ?? [])
          .filter((x) => /^(stop|platform)/.test(x.role))
          .map((x) => ({ type: T(x.type), ref: x.ref, role: x.role }))
          .filter((x): x is { type: 'n' | 'w' | 'r'; ref: number; role: string } => x.type !== null),
      };
    });
  return {
    ways: {
      name: 'overpass ways_capital+ways_highspeed+ways_tracks_members_kr+ways_yards_kr+ways_old_kr+ways_proposed_kr',
      data: waysToFile([...waysMap.values()], {
        extracted_at: fetchedAt,
        osm_base_timestamp: base(
          'ways_capital',
          'ways_highspeed',
          'ways_tracks_members_kr',
          'ways_yards_kr',
          'ways_old_kr',
          'ways_proposed_kr',
        ),
        query: `${OSM_QUERIES.ways_capital}\n\n${OSM_QUERIES.ways_highspeed}\n\n${OSM_QUERIES.ways_tracks_members_kr}\n\n${OSM_QUERIES.ways_yards_kr}\n\n${OSM_QUERIES.ways_old_kr}\n\n${OSM_QUERIES.ways_proposed_kr}`,
      }),
      sha256: hash(
        'ways_capital',
        'ways_highspeed',
        'ways_tracks_members_kr',
        'ways_yards_kr',
        'ways_old_kr',
        'ways_proposed_kr',
      ),
    },
    construction: {
      name: 'overpass ways_construction_kr',
      data: waysToFile(r.ways_construction_kr.json.elements, {
        extracted_at: fetchedAt,
        osm_base_timestamp: base('ways_construction_kr'),
        query: OSM_QUERIES.ways_construction_kr,
      }),
      sha256: hash('ways_construction_kr'),
    },
    routes: {
      name: 'overpass routes_capital+routes_tracks_kr',
      data: { routes, extracted_at: fetchedAt },
      sha256: hash('routes_capital', 'routes_tracks_kr'),
    },
    features: {
      name: 'overpass features_points_kr+features_areas_kr+stop_areas_kr',
      data: {
        features: featureList,
        extracted_at: fetchedAt,
        osm_base_timestamp: base('features_points_kr', 'features_areas_kr', 'stop_areas_kr'),
        query: `${OSM_QUERIES.features_points_kr}\n\n${OSM_QUERIES.features_areas_kr}\n\n${OSM_QUERIES.stop_areas_kr}`,
      },
      sha256: hash('features_points_kr', 'features_areas_kr', 'stop_areas_kr'),
    },
    manifest: {
      extracted_at: fetchedAt,
      osm_base_timestamp: base('routes_capital', 'routes_tracks_kr'),
      endpoint,
      queries: { routes_capital: OSM_QUERIES.routes_capital, routes_tracks_kr: OSM_QUERIES.routes_tracks_kr },
    },
    origin: `live ${endpoint}`,
  };
}

// ---------------------------------------------------------------- 쓰기
const BATCH = 2000;

/**
 * osm 스키마 전체 교체(한 트랜잭션). db 는 단일 연결.
 * runId 가 있으면 교체 전·후를 비교해 바뀐 점을 osm.run_change 에 남긴다(0061) — 돌려주는 값에 changes(종류별 건수)
 */
export async function replaceOsmDataset(
  db: Queryable,
  ds: OsmDataset,
  opts: { runId?: number | null } = {},
): Promise<Record<string, number | Record<string, number>> & { changes?: Record<string, number> }> {
  await db.query('BEGIN');
  try {
    if (opts.runId) await snapshotOsmState(db, 'b');
    const del = await db.query<{ ways: string; relations: string; extracts: string }>(
      `SELECT (SELECT count(*) FROM osm.way) AS ways, (SELECT count(*) FROM osm.relation) AS relations,
              (SELECT count(*) FROM osm.extract) AS extracts`,
    );
    const delF = await db.query<{ n: string }>(`SELECT count(*) AS n FROM osm.feature`);
    await db.query('DELETE FROM osm.feature');
    await db.query('DELETE FROM osm.feature_member');
    await db.query('DELETE FROM osm.route_stop');
    await db.query('DELETE FROM osm.relation_member');
    await db.query('DELETE FROM osm.relation');
    await db.query('DELETE FROM osm.way');
    await db.query('DELETE FROM osm.extract');
    const extractId = new Map<string, number>();
    for (const e of ds.extracts) {
      const r = await db.query<{ id: string }>(
        `INSERT INTO osm.extract (kind, bbox, fetched_at, overpass_query, sha256, note)
         VALUES ($1, $2::numeric[], $3, $4, $5, $6) RETURNING id`,
        [e.kind, e.bbox, e.fetched_at, e.overpass_query, e.sha256, e.note],
      );
      extractId.set(e.key, Number(r.rows[0]!.id));
    }
    for (let i = 0; i < ds.ways.length; i += BATCH) {
      const chunk = ds.ways.slice(i, i + BATCH);
      await db.query(
        `INSERT INTO osm.way (id, extract_id, tags, is_construction, geom)
         SELECT u.id, u.extract_id, u.tags, u.is_construction, ST_SetSRID(ST_GeomFromGeoJSON(u.geom), 4326)
           FROM unnest($1::bigint[], $2::bigint[], $3::jsonb[], $4::boolean[], $5::text[])
                AS u(id, extract_id, tags, is_construction, geom)`,
        [
          chunk.map((w) => w.id),
          chunk.map((w) => extractId.get(w.extract)!),
          chunk.map((w) => JSON.stringify(w.tags)),
          chunk.map((w) => w.is_construction),
          chunk.map((w) => JSON.stringify({ type: 'LineString', coordinates: w.coords })),
        ],
      );
    }
    const relExtract = extractId.get('routes')!;
    for (let i = 0; i < ds.relations.length; i += BATCH) {
      const chunk = ds.relations.slice(i, i + BATCH);
      await db.query(
        `INSERT INTO osm.relation (id, extract_id, tags)
         SELECT u.id, $3, u.tags FROM unnest($1::bigint[], $2::jsonb[]) AS u(id, tags)`,
        [chunk.map((r) => r.id), chunk.map((r) => JSON.stringify(r.tags)), relExtract],
      );
    }
    for (let i = 0; i < ds.members.length; i += BATCH * 5) {
      const chunk = ds.members.slice(i, i + BATCH * 5);
      await db.query(
        `INSERT INTO osm.relation_member (relation_id, way_id, role, seq)
         SELECT * FROM unnest($1::bigint[], $2::bigint[], $3::text[], $4::int[])`,
        [
          chunk.map((m) => m.relation_id),
          chunk.map((m) => m.way_id),
          chunk.map((m) => m.role),
          chunk.map((m) => m.seq),
        ],
      );
    }
    // 0072: 노선 relation 정차 구성원·역 묶음 구성원
    for (let i = 0; i < ds.routeStops.length; i += BATCH * 5) {
      const chunk = ds.routeStops.slice(i, i + BATCH * 5);
      await db.query(
        `INSERT INTO osm.route_stop (relation_id, seq, osm_type, osm_id, role)
         SELECT * FROM unnest($1::bigint[], $2::int[], $3::text[], $4::bigint[], $5::text[])`,
        [
          chunk.map((m) => m.relation_id),
          chunk.map((m) => m.seq),
          chunk.map((m) => m.osm_type),
          chunk.map((m) => m.osm_id),
          chunk.map((m) => m.role),
        ],
      );
    }
    for (let i = 0; i < ds.featureMembers.length; i += BATCH * 5) {
      const chunk = ds.featureMembers.slice(i, i + BATCH * 5);
      await db.query(
        `INSERT INTO osm.feature_member (parent_type, parent_id, seq, member_type, member_id, role)
         SELECT * FROM unnest($1::text[], $2::bigint[], $3::int[], $4::text[], $5::bigint[], $6::text[])`,
        [
          chunk.map((m) => m.parent_type),
          chunk.map((m) => m.parent_id),
          chunk.map((m) => m.seq),
          chunk.map((m) => m.member_type),
          chunk.map((m) => m.member_id),
          chunk.map((m) => m.role),
        ],
      );
    }
    const featExtract = extractId.get('features') ?? null;
    for (let i = 0; i < ds.features.length; i += BATCH) {
      const chunk = ds.features.slice(i, i + BATCH);
      await db.query(
        `INSERT INTO osm.feature (osm_type, osm_id, extract_id, kind, tags, geom, area)
         SELECT u.t, u.id, $7, u.kind, u.tags, ST_SetSRID(ST_MakePoint(u.x, u.y), 4326),
                CASE WHEN u.area IS NULL THEN NULL
                     ELSE ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(u.area), 4326)), 3)) END
           FROM unnest($1::text[], $2::bigint[], $3::text[], $4::jsonb[], $5::float8[], $6::float8[], $8::text[])
                AS u(t, id, kind, tags, x, y, area)`,
        [
          chunk.map((f) => f.type),
          chunk.map((f) => f.id),
          chunk.map((f) => f.kind),
          chunk.map((f) => JSON.stringify(f.tags)),
          chunk.map((f) => f.point[0]),
          chunk.map((f) => f.point[1]),
          featExtract,
          chunk.map((f) => (f.area ? JSON.stringify({ type: 'Polygon', coordinates: [f.area] }) : null)),
        ],
      );
    }
    let changes: Record<string, number> | undefined;
    if (opts.runId) {
      await snapshotOsmState(db, 'a');
      changes = await writeOsmChanges(db, opts.runId);
    }
    await db.query('COMMIT');
    const d = del.rows[0]!;
    return {
      deleted_ways: Number(d.ways),
      deleted_relations: Number(d.relations),
      deleted_extracts: Number(d.extracts),
      deleted_features: Number(delF.rows[0]!.n),
      inserted_features: ds.features.length,
      ...(changes ? { changes } : {}),
      inserted_ways: ds.ways.length,
      inserted_relations: ds.relations.length,
      inserted_members: ds.members.length,
    };
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

/** 교체 뒤 배정 결과 요약(리포트용) */
export async function osmCoverage(db: Queryable): Promise<Record<string, number>> {
  const r = await db.query<Record<string, string>>(
    `SELECT (SELECT count(DISTINCT line_id) FROM osm.v_line_geometry) AS lines_with_geometry,
            (SELECT count(*) FROM line_osm_map) AS lines_mapped,
            (SELECT count(*) FROM osm.v_line_way) AS ways_assigned,
            (SELECT count(*) FROM mv_map_line) AS map_line_rows,
            (SELECT count(*) FROM mv_map_station WHERE snapped) AS stations_snapped,
            (SELECT count(*) FROM v_plan_shape WHERE quality = 'osm_construction') AS plans_osm_construction,
            (SELECT count(DISTINCT station_id) FROM osm.v_station_feature) AS stations_with_osm,
            (SELECT count(DISTINCT facility_id) FROM osm.v_facility_feature) AS facilities_with_osm`,
  );
  return Object.fromEntries(Object.entries(r.rows[0]!).map(([k, v]) => [k, Number(v)]));
}

/** 실행 중 진행 상황(관리 앱 [OSM 수집] 화면) — ingest.run.stats.progress. 끝나면 finishRun 이 stats 를 덮어쓴다 */
async function setProgress(db: Queryable, runId: number, progress: Record<string, unknown>): Promise<void> {
  if (!runId) return;
  await db
    .query(
      `UPDATE ingest.run SET stats = jsonb_build_object('progress', $2::jsonb) WHERE id = $1 AND status = 'running'`,
      [runId, JSON.stringify(progress)],
    )
    .catch(() => {});
}

/** Overpass 질의 로그("[이름] N elements" · "HTTP 502 (시도 n)")를 진행 상황으로도 남긴다 */
function progressLog(db: Queryable, runId: number, log: (m: string) => void): (m: string) => void {
  const total = Object.keys(OSM_QUERIES).length;
  let done = 0;
  void setProgress(db, runId, { phase: 'fetch', done, total, message: 'Overpass 질의 시작' });
  return (m: string) => {
    log(m);
    if (/ elements$/.test(m)) done++;
    void setProgress(db, runId, { phase: 'fetch', done, total, message: m });
  };
}

export interface OsmRunOptions {
  fromRaw?: string;
  live?: boolean;
  endpoint?: string;
  dryRun?: boolean;
  trigger?: RunTrigger;
  log?: (m: string) => void;
  /** 시험용 */
  post?: OverpassPost;
  pauseMs?: number;
  /** 교체 뒤 refresh_derived() (기본 true) */
  refresh?: boolean;
}

export async function runOsmRail(
  db: Queryable,
  opts: OsmRunOptions = {},
): Promise<{ runId: number | null; stats: Record<string, unknown>; log: string[] }> {
  const log = opts.log ?? (() => {});
  const dir = opts.live ? null : (opts.fromRaw ?? defaultOsmDir());
  const params = {
    from_raw: dir,
    live: !!opts.live,
    endpoint: opts.live ? (opts.endpoint ?? OVERPASS_ENDPOINT) : null,
  };
  return withRun(db, OSM_TASK, { trigger: opts.trigger, params, dryRun: opts.dryRun }, async (run) => {
    const input = opts.live
      ? await fetchOsmLive({
          endpoint: opts.endpoint,
          post: opts.post,
          log: progressLog(db, run.id, log),
          pauseMs: opts.pauseMs,
        })
      : readOsmRaw(dir!);
    const ds = buildOsmDataset(input);
    const stats: Record<string, unknown> = { ...ds.stats, extracts: ds.extracts.length, dry_run: !!opts.dryRun };
    run.log.push(
      `# osm-rail (${input.origin})`,
      '',
      `- way ${ds.stats.ways}(공사 중 ${ds.stats.ways_construction}, 공사 중 파일에서 더함 ${ds.stats.ways_from_construction_file}, 건너뜀 ${ds.stats.ways_skipped})`,
      `- railway 별: ${Object.entries(ds.stats.ways_by_railway)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}`,
      `- relation ${ds.stats.relations}, member way ${ds.stats.relation_members}(추출 밖 way ${ds.stats.members_missing_way}, 하위 relation 구성원 생략 ${ds.stats.sub_relation_members_skipped})`,
      `- 역·시설 객체 ${ds.stats.features}: ${Object.entries(ds.stats.features_by_kind)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}`,
      ...ds.extracts.map((e) => `- extract ${e.kind}: ${e.fetched_at} sha256 ${e.sha256.slice(0, 12)}…`),
    );
    if (opts.dryRun) return { stats };
    await setProgress(db, run.id, { phase: 'replace', message: 'osm 스키마 교체·바뀐 점 비교 중' });
    const rep = await replaceOsmDataset(db, ds, { runId: run.id || null });
    Object.assign(stats, rep);
    if (rep.changes)
      run.log.push(
        `- 바뀐 점: ${
          Object.entries(rep.changes)
            .map(([k, v]) => `${k} ${v}`)
            .join(', ') || '없음'
        }`,
      );
    if (opts.refresh !== false) {
      await db.query('SELECT refresh_derived()');
      const cov = await osmCoverage(db);
      Object.assign(stats, cov);
      run.log.push(
        `- 배정: 노선 ${cov.lines_mapped} 중 선형 있음 ${cov.lines_with_geometry}, way ${cov.ways_assigned}, mv_map_line ${cov.map_line_rows}행`,
        `- 근사 좌표 역 선형 스냅 ${cov.stations_snapped}, 계획 osm_construction ${cov.plans_osm_construction}`,
        `- OSM 대응: 역 그룹 ${cov.stations_with_osm}, 시설 ${cov.facilities_with_osm}`,
      );
    }
    return { stats };
  });
}
