/**
 * 지도 편집(2026-11-28 통합, 2026-11-30 노선 지도 편집까지 합침): 지도 하나를 모든 편집 목록이 함께 쓴다.
 * 대상(역 그룹·시설·철도 노선)과 노선의 하위 탭(정거장·선형·OSM 대응)은 왼쪽 목록을 바꿀 뿐이다(사용자 지시) —
 * 지도 레이어(노선 선·시설 선로·역 그룹 점·시설 점)는 여기서 한 번만 그려 어느 대상이든 똑같다.
 * 목록은 고른 것의 표시(표식·고른 노선 강조·순서 번호·선형 초안·OSM way)만 더한다. 대상·탭을 바꿔도 지도는 다시 만들지 않는다.
 * OSM 역·시설 객체(참고, ODbL)도 여기서 그린다(OsmFeatureLayer — 켜고 끌 수 있음, 표시만).
 */
import { useRef, useState, type ReactNode } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import { useQuery } from '@tanstack/react-query';
import {
  currentLineLayers,
  currentStationLayers,
  depotLayers,
  facilityTrackLayers,
  planOnlyLineLayers,
} from '@k-raildex/map';
import { apiOptional } from '../lib/api';
import { useGeoJsonLayer, useMapLibre, type FeatureCollection } from './useMap';
import { EditMap } from './EditMap';
import { FacilityEditMap } from './FacilityEditMap';
import { LineStationsEditor } from '../editors/LineStationsEditor';
import { LineMapEditor } from './LineMapEditor';
import { LineEditProvider, useLineEdit } from './lineEdit';
import { OsmMappingCheck } from './OsmMappingCheck';
import { PlanGeometryEditor } from './PlanGeometryEditor';
import { OsmFeatureToggle, useOsmFeatureLayer, useOsmFeatureToggle } from './OsmFeatureLayer';
import type { PickKind } from './pick';

const fetchFc = (path: string) => () => apiOptional<FeatureCollection>(path);

/** 편집 목록이 받는 공용 지도 */
export interface MapPanelProps {
  map: MlMap | null;
  /** 지도 위 안내 띄움(portal 대상) */
  overlay: HTMLElement | null;
  /** 대상을 바꿔 들어왔으면 true — 이미 고른 것으로 지도를 옮기지 않는다 */
  keepView: boolean;
  /** 다른 종류 개체 팝업의 [… 편집] → 그 목록으로 */
  onPick: (kind: PickKind, id: string) => void;
}

/** 자기 지도를 만드는 화면(선형·OSM 매핑 점검)을 이 공용 지도에 끼울 때 넘기는 것 */
export type MapEmbed = Pick<MapPanelProps, 'map' | 'overlay' | 'keepView'>;

/** 노선 대상의 하위 탭: 정거장(지도에서) · 정거장 표(칸 전부) · 선형 · OSM 대응 */
export type LineMapMode = 'stops' | 'table' | 'shape' | 'osm';

const LINE_LAYERS = currentLineLayers('current-lines');
const PLAN_LINE_LAYERS = planOnlyLineLayers('plan-lines');
const TRACK_LAYERS = facilityTrackLayers('facility-tracks');
const STATION_LAYERS = currentStationLayers('current-stations');
const DEPOT_LAYERS = depotLayers('depots');

const MAP_TESTID: Record<PickKind, string> = { station: 'edit-map', facility: 'facility-map', line: 'line-map' };

export function EditWorkspace({
  target,
  lineMode,
  facilityId,
  lineId,
  onPick,
  onFacility,
  onLine,
  onPlan,
}: {
  target: PickKind;
  /** 노선 대상의 하위 탭 */
  lineMode: LineMapMode;
  facilityId: string | null;
  lineId: string | null;
  onPick: (kind: PickKind, id: string | null) => void;
  onFacility: (id: string | null) => void;
  onLine: (id: string | null) => void;
  /** [선형] 탭에서 이 노선을 잇는 계획을 누르면 → 계획 선형 화면 */
  onPlan: (planId: string, lineId: string | null) => void;
}) {
  const { container, map } = useMapLibre();
  const [overlay, setOverlay] = useState<HTMLDivElement | null>(null);
  // 처음 연 대상·탭만 고른 것으로 지도를 옮긴다(주소로 들어온 경우). 대상·탭을 바꾼 뒤에는 지도를 그대로 둔다
  const view = target === 'line' ? `line:${lineMode}` : target;
  const first = useRef(view);
  const switched = useRef(false);
  if (view !== first.current) switched.current = true;
  const common: MapPanelProps = { map, overlay, keepView: switched.current, onPick };
  // OSM 객체 점 — 부모 효과는 자식(BaseLayers) 뒤에 돌므로 역 그룹 점 아래에 끼울 수 있다
  const [osmOn, setOsmOn] = useOsmFeatureToggle();
  const osm = useOsmFeatureLayer(map, osmOn, onPick);

  let panel: ReactNode;
  if (target === 'facility') panel = <FacilityEditMap {...common} facilityId={facilityId} onSelect={onFacility} />;
  else if (target === 'line' && lineMode === 'shape')
    panel = (
      <DiscardGuard>
        {(ok) => (
          <PlanGeometryEditor
            embed={common}
            planId={null}
            lineId={lineId}
            lineOnly
            onChange={(p) => {
              if (!ok()) return;
              if (p.plan) onPlan(p.plan, p.line ?? lineId);
              else if ('line' in p) onLine(p.line ?? null);
            }}
          />
        )}
      </DiscardGuard>
    );
  else if (target === 'line' && lineMode === 'osm')
    panel = (
      <DiscardGuard>
        {(ok) => <OsmMappingCheck embed={common} lineId={lineId} onLineChange={(id) => ok() && onLine(id)} />}
      </DiscardGuard>
    );
  else if (target === 'line' && lineMode === 'table' && lineId)
    // 정거장 표(통합 편집 2단계): 노선 상세 [정거장 순서] 탭의 표 전부. 초안은 [정거장] 탭과 같은 것
    panel = (
      <div
        className="w-[min(62vw,1000px)] shrink-0 overflow-auto border-r border-border bg-bg p-3"
        data-testid="line-table-panel"
      >
        <LineStationsEditor lineId={lineId} />
      </div>
    );
  else if (target === 'line') panel = <LineMapEditor {...common} lineId={lineId} onLineChange={onLine} />;
  else panel = <EditMap {...common} />;

  return (
    <div className="absolute inset-0 flex">
      {/* 공용 레이어가 목록보다 먼저 들어가야(효과 순서) 목록 강조를 그 아래에 끼울 수 있다 */}
      <BaseLayers map={map} />
      {/* 철도 노선: 세 탭의 초안을 한곳에 모으고 저장 단추 하나(lineEdit) — 띄움 막대는 지도 영역 위에 뜬다 */}
      <LineEditProvider lineId={lineId}>{panel}</LineEditProvider>
      <div className="relative min-w-0 flex-1">
        <div className="absolute inset-0">
          <div ref={container} className="h-full w-full" data-testid={MAP_TESTID[target]} />
        </div>
        {map ? <OsmFeatureToggle on={osmOn} onChange={setOsmOn} state={osm} /> : null}
        <div ref={setOverlay} className="contents" />
      </div>
    </div>
  );
}

/** 다른 노선으로 옮기기 전에 저장하지 않은 초안을 버릴지 묻는다 */
function DiscardGuard({ children }: { children: (ok: () => boolean) => ReactNode }) {
  const edit = useLineEdit();
  return <>{children(() => edit?.confirmDiscard() ?? true)}</>;
}

/** 어느 대상이든 같은 지도 레이어 */
function BaseLayers({ map }: { map: MlMap | null }) {
  const lines = useQuery({ queryKey: ['map', 'current-lines'], queryFn: fetchFc('/v1/admin/map/current-lines') });
  // OSM 선형이 없는 노선의 계획 선형(동탄도시철도 등) — 노선 선과 같은 층, 노선 고르기 대상
  const planLines = useQuery({ queryKey: ['map', 'plan-lines'], queryFn: fetchFc('/v1/admin/map/plan-lines') });
  const tracks = useQuery({ queryKey: ['map', 'facility-tracks'], queryFn: fetchFc('/v1/admin/map/facility-tracks') });
  const stations = useQuery({
    queryKey: ['map', 'current-stations'],
    queryFn: fetchFc('/v1/admin/map/current-stations'),
  });
  const depots = useQuery({ queryKey: ['map', 'depots'], queryFn: fetchFc('/v1/admin/map/depots') });
  // 순서: 노선 선 → 계획 선형(OSM 없음) → 시설 선로 → 역 그룹 점 → 시설 점(목록 강조는 시설 선로 아래)
  useGeoJsonLayer(map, 'current-lines', lines.data, LINE_LAYERS);
  useGeoJsonLayer(map, 'plan-lines', planLines.data, PLAN_LINE_LAYERS);
  useGeoJsonLayer(map, 'facility-tracks', tracks.data, TRACK_LAYERS);
  useGeoJsonLayer(map, 'current-stations', stations.data, STATION_LAYERS);
  useGeoJsonLayer(map, 'depots', depots.data, DEPOT_LAYERS);
  return null;
}
