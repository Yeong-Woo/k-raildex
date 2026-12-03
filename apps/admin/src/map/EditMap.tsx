/**
 * 지도 편집(FR-ADM-070~072 → 0072 정거장 단위): 역 그룹을 고르면 그 정거장들(노선별)이 나온다. 정거장을 고르고 표식을 끌거나
 * 지도에서 찍으면 그 정거장 좌표를 저장한다(coord_source manual, 빌리기는 풀림). [같은 역 그룹 정거장 좌표 빌리기]는
 * coord_same_as_id(같은 시설 — V-H23), [다른 역 좌표 쓰기]는 다른 역 그룹 대표점 값을 복사(derived · existing_station).
 * 역 고르기 목록(ReviewPicker: 노선명 병기, 검수 태그·필터, 좌표 없음 필터). OSM 선형은 그리기만 한다(저장 안 함).
 * 고른 역 그룹에 대응한 OSM 객체는 빨강 "OSM" 표식과 거리로 보여 준다(참고 — OSM 좌표를 저장하지 않음, C-5).
 */
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Marker } from 'maplibre-gl';
import { codeLabel, isCode } from '@k-raildex/contracts';
import { CLOSED_LINE, CONSTRUCTION_LINE, PLAN_ONLY_LINE, STATUS_COLORS, STOP_KIND_STROKE } from '@k-raildex/map';
import { Button, Card } from '@k-raildex/ui';
import { Copy, Crosshair, ExternalLink, MapPin, X } from 'lucide-react';
import { api, apiOptional, errorText, qs, type EntityResponse } from '../lib/api';
import { RefInput } from '../form/widgets/RefInput';
import { round6 as round } from './geo';
import { useLayerClick, useMapBusy, useMapClickOnce, type FeatureCollection } from './useMap';
import { OsmMatchRows, useOsmMatchMarkers } from './OsmFeatureLayer';
import type { MapPanelProps } from './EditWorkspace';
import { useFeaturePopup } from './FeaturePopup';
import { BASE, useMapPick } from './pick';
import { useLineEdit } from './lineEdit';
import { ReviewIssues, ReviewPicker, ReviewTag, useReviewList } from './ReviewPicker';
import { KeepSplitButton, MergeStationButton } from '../editors/MergeStation';

interface StationData {
  id: string;
  name_ko: string;
  merge_into_id?: string | null;
}
type Pt = { lat: number; lng: number };
/** 정거장(0072 — 좌표는 정거장에) */
interface StopData {
  id: string;
  line_id: string;
  name_ko: string | null;
  geom: Pt | null;
  coord_same_as_id: string | null;
}
interface StopDerived {
  point?: Pt | null;
  coord_source?: string | null;
  coord_basis?: string | null;
  borrowed_from_id?: string | null;
}
type LngLat = { lng: number; lat: number };
/** from = 좌표를 가져온 역(있으면 "기존 역 좌표"로 저장) */
type Pending = LngLat & { from?: { id: string; name: string } };

export function EditMap({ map, overlay, keepView, onPick }: MapPanelProps) {
  const search = useSearch({ from: '/map' });
  const navigate = useNavigate({ from: '/map' });
  const qc = useQueryClient();
  // 정거장 서랍(통합 편집 3단계) — 역 그룹 대상에서도 같은 서랍을 연다
  const lineEdit = useLineEdit();
  const stationId = search.station ?? null;
  const [pending, setPending] = useState<Pending | null>(null);
  const [placing, setPlacing] = useState(false);
  // 다른 역 고르기 모드: 지도에서 역 점을 클릭하면 그 역 좌표를 새 좌표로
  const [picking, setPicking] = useState(false);
  const pickingRef = useRef(false);
  pickingRef.current = picking;
  const stationIdRef = useRef(stationId);
  stationIdRef.current = stationId;
  const marker = useRef<Marker | null>(null);
  const flyWanted = useRef(!keepView);

  const stations = useQuery({
    queryKey: ['map', 'current-stations'],
    queryFn: () => apiOptional<FeatureCollection>('/v1/admin/map/current-stations'),
  });
  const lines = useQuery({
    queryKey: ['map', 'current-lines'],
    queryFn: () => apiOptional<FeatureCollection>('/v1/admin/map/current-lines'),
  });
  const review = useReviewList('station');
  const selectedItem = stationId ? review.data?.items.find((it) => it.id === stationId) : undefined;
  const station = useQuery({
    queryKey: ['entity', 'station', stationId],
    enabled: !!stationId,
    queryFn: () => api<EntityResponse<StationData>>(`/v1/admin/station/${encodeURIComponent(stationId!)}`),
  });
  // 0072: 이 역 그룹의 정거장(노선별 위치)
  const stopList = useQuery({
    queryKey: ['list', 'line_station', { station_id: stationId }],
    enabled: !!stationId,
    queryFn: () =>
      api<{ items: { id: string; info?: { line?: { name_ko?: string } } }[] }>(
        `/v1/admin/line-station${qs({ station_id: stationId!, limit: 100 })}`,
      ),
  });
  const stopDetails = useQueries({
    queries: (stopList.data?.items ?? []).map((it) => ({
      queryKey: ['entity', 'line_station', it.id],
      queryFn: () => api<EntityResponse<StopData>>(`/v1/admin/line_station/${encodeURIComponent(it.id)}`),
    })),
  });
  const stops = (stopList.data?.items ?? []).map((it, i) => ({
    id: it.id,
    line: it.info?.line?.name_ko ?? '',
    entity: stopDetails[i]?.data,
  }));
  const repId = (station.data?.derived?.rep_line_station_id as string | null | undefined) ?? null;
  const [stopId, setStopId] = useState<string | null>(null);
  const selStop = stops.find((x) => x.id === stopId) ?? stops.find((x) => x.id === repId) ?? stops[0];
  const selDerived = (selStop?.entity?.derived ?? {}) as StopDerived;
  const selPoint: Pt | null = selDerived.point ?? null;
  const groupPoint = (station.data?.derived?.point as Pt | null | undefined) ?? null;

  // 레이어(철도 노선·역 그룹·시설)는 공용 지도(EditWorkspace)가 그린다 — 여기서는 고른 역 그룹 표식만
  // 역 클릭 → 정보 팝업 + 옆 패널 선택(좌표 찍기 중에는 끔). 철도 노선·시설 클릭 → 그 편집으로(useMapPick)
  useFeaturePopup(map, ['current-station'], !placing && !picking);
  useMapPick(map, BASE, 'station', onPick, !placing && !picking);
  // 다른 역 좌표 고르기 중에는 OSM 객체 팝업도 끈다(찍기는 useMapClickOnce 가 표시)
  useMapBusy(map, picking);

  const select = (id: string | null) => {
    flyWanted.current = true;
    setStopId(null);
    setPending(null);
    setPlacing(false);
    setPicking(false);
    void navigate({ search: (s) => ({ ...s, tab: 'edit', station: id ?? undefined }) });
  };

  // 역 점 클릭 → 선택(다른 역 좌표 쓰기 중이면 그 역 좌표 가져오기)
  useLayerClick(map, 'current-station', (e) => {
    const id = e.features?.[0]?.properties?.station_id;
    if (typeof id !== 'string') return;
    if (pickingRef.current) void takeFrom(id);
    else select(id);
  });

  // 좌표 찍기 모드: 지도 클릭 = 새 좌표
  useMapClickOnce(map, placing, (lng, lat) => {
    setPending({ lng, lat });
    setPlacing(false);
  });

  // 다른 역 그룹 대표점 값 복사(빌리기는 같은 역 그룹 안에서만 — 다른 역 그룹은 값을 복사, 0072)
  const takeFrom = async (fromId: string) => {
    setPicking(false);
    if (fromId === stationIdRef.current)
      return void toast.error('같은 역 그룹입니다 — [같은 역 그룹 정거장 좌표 빌리기]를 쓰세요');
    try {
      const r = await qc.fetchQuery({
        queryKey: ['entity', 'station', fromId],
        queryFn: () => api<EntityResponse<StationData>>(`/v1/admin/station/${encodeURIComponent(fromId)}`),
      });
      const pt = (r.derived?.point as Pt | null | undefined) ?? null;
      if (!pt) return void toast.error(`${r.data.name_ko}: 좌표가 없는 역입니다`);
      setPending({ lng: pt.lng, lat: pt.lat, from: { id: fromId, name: r.data.name_ko } });
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  // 선택한 정거장 표식(끌 수 있음)
  const data = station.data?.data;
  const osm = useOsmMatchMarkers(map, 'station', stationId, data?.id === stationId ? groupPoint : null);
  const shown: LngLat | null = pending ?? (selPoint ? { lng: selPoint.lng, lat: selPoint.lat } : null);
  useEffect(() => {
    if (!map) return;
    if (!shown || !data) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      marker.current = new Marker({ draggable: true, color: '#2563EB' }).setLngLat(shown).addTo(map);
      marker.current.on('dragend', () => {
        const p = marker.current!.getLngLat();
        setPending({ lng: round(p.lng), lat: round(p.lat) });
      });
    } else marker.current.setLngLat(shown);
  }, [map, shown?.lng, shown?.lat, data]);

  useEffect(
    () => () => {
      marker.current?.remove();
    },
    [],
  );

  // 역을 고르면 그리로 이동(좌표가 없으면 대응한 OSM 객체 쪽으로 — 찍을 자리 참고). 대상을 바꿔 들어왔으면(keepView)
  // 이 목록에서 새로 고를 때까지 지도를 옮기지 않는다
  const flown = useRef<string | null>(null);
  const osmFirst = osm.matches?.[0]?.coord ?? null;
  useEffect(() => {
    if (!map || !data || data.id !== stationId || !flyWanted.current || flown.current === data.id) return;
    const center: [number, number] | null = groupPoint ? [groupPoint.lng, groupPoint.lat] : osmFirst;
    if (!center) return;
    flown.current = data.id;
    map.flyTo({ center, zoom: Math.max(map.getZoom(), 14) });
  }, [map, data?.id, osmFirst?.[0], osmFirst?.[1]]);

  const afterWrite = async () => {
    await qc.invalidateQueries({ queryKey: ['entity', 'station', stationId] });
    await qc.invalidateQueries({ queryKey: ['entity', 'line_station'] });
    await qc.invalidateQueries({ queryKey: ['map'] });
    await qc.invalidateQueries({ queryKey: ['quality'] });
  };
  // 고른 정거장에 좌표 저장(자기 좌표 — 빌리기는 풀림). 다른 역 그룹 값 복사면 추정 · 기존 역 좌표 + 메모
  const save = useMutation({
    mutationFn: () =>
      api(`/v1/admin/line_station/${encodeURIComponent(selStop!.id)}`, {
        method: 'PATCH',
        ifMatch: selStop!.entity!.version,
        json: {
          geom: { lat: pending!.lat, lng: pending!.lng },
          coord_same_as_id: null,
          ...(pending!.from
            ? {
                coord_source: 'derived',
                coord_basis: 'existing_station',
                coord_note: `역 그룹 ${pending!.from.id}(${pending!.from.name}) 대표점 좌표를 복사`,
              }
            : { coord_source: 'manual', coord_basis: null }),
        },
      }),
    onSuccess: async () => {
      toast.success(
        pending?.from ? `좌표를 저장했습니다(${pending.from.name} 역 좌표 복사)` : '좌표를 저장했습니다(수기 확인)',
      );
      setPending(null);
      await afterWrite();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  // 같은 역 그룹 정거장 좌표 빌리기(같은 시설 — 자기 좌표는 지운다)
  const borrow = useMutation({
    mutationFn: (fromStop: string) =>
      api(`/v1/admin/line_station/${encodeURIComponent(selStop!.id)}`, {
        method: 'PATCH',
        ifMatch: selStop!.entity!.version,
        json: { geom: null, coord_source: null, coord_basis: null, coord_same_as_id: fromStop },
      }),
    onSuccess: async () => {
      toast.success('같은 역 그룹 정거장의 좌표를 빌립니다(같은 시설)');
      setPending(null);
      await afterWrite();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const lenders = stops.filter((x) => x.id !== selStop?.id && x.entity?.data.geom);

  const apiMissing = stations.data === null || lines.data === null;

  return (
    <>
      <aside className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-r border-border bg-bg-elevated p-3">
        {stationId ? (
          <Card className="p-3 text-sm" data-testid="map-selected-station">
            <div className="flex items-center gap-2">
              <MapPin className="size-4 text-[#2563EB]" />
              <strong className="min-w-0 truncate">{data?.name_ko ?? stationId}</strong>
              {selectedItem ? <ReviewTag issues={selectedItem.issues} /> : null}
              <Link
                to="/data/$type/$id"
                params={{ type: 'station', id: stationId }}
                search={{}}
                className="text-fg-muted"
                title="역 상세"
              >
                <ExternalLink className="size-3.5" />
              </Link>
              <button
                className="ml-auto text-fg-muted hover:text-fg"
                aria-label="선택 해제"
                onClick={() => select(null)}
              >
                <X className="size-4" />
              </button>
            </div>
            {selectedItem?.lines.length ? (
              <p className="mt-0.5 text-[11px] text-fg-muted">{selectedItem.lines.join(' · ')}</p>
            ) : null}
            {station.isLoading ? <p className="mt-2 text-fg-muted">불러오는 중…</p> : null}
            {stops.length ? (
              <div className="mt-2 flex flex-col gap-1" data-testid="map-station-stops">
                <span className="text-[11px] font-semibold text-fg-muted">정거장(노선별 위치)</span>
                {stops.map((x) => {
                  const d = (x.entity?.derived ?? {}) as StopDerived;
                  const on = x.id === selStop?.id;
                  return (
                    <button
                      key={x.id}
                      data-testid="map-stop-option"
                      className={`rounded border px-2 py-1 text-left text-xs ${on ? 'border-primary bg-primary/10' : 'border-border'}`}
                      onClick={() => {
                        setStopId(x.id);
                        setPending(null);
                      }}
                    >
                      <span className="font-medium">{x.line || x.id}</span>
                      {x.id === repId ? <span className="ml-1 text-fg-muted">대표</span> : null}
                      <span className="ml-1 text-fg-muted">
                        {!d.point
                          ? '좌표 없음'
                          : d.borrowed_from_id
                            ? `빌림 ← ${stops.find((o) => o.id === d.borrowed_from_id)?.line ?? d.borrowed_from_id}`
                            : d.coord_basis
                              ? '근사'
                              : '자기 좌표'}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : stationId && !stopList.isLoading ? (
              <p className="mt-2 text-xs text-warn">정거장이 없어 좌표를 둘 곳이 없습니다(좌표는 정거장에 — 0072).</p>
            ) : null}
            {data && selStop ? (
              <dl className="mt-2 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-y-0.5 text-xs">
                <dt className="text-fg-muted">좌표</dt>
                <dd>{selPoint ? `${selPoint.lat}, ${selPoint.lng}` : '없음'}</dd>
                <dt className="text-fg-muted">좌표 출처</dt>
                <dd>
                  {selDerived.coord_source && isCode('coordSource', selDerived.coord_source)
                    ? codeLabel('coordSource', selDerived.coord_source)
                    : '-'}
                  {selDerived.coord_basis && isCode('coordBasis', selDerived.coord_basis)
                    ? ` · ${codeLabel('coordBasis', selDerived.coord_basis)}(근사)`
                    : ''}
                  {selDerived.borrowed_from_id ? ' · 같은 역 그룹 정거장에서 빌림' : ''}
                </dd>
                <OsmMatchRows matches={osm.matches} loading={osm.loading} hasCoord={!!selPoint} pending={pending} />
                {pending ? (
                  <>
                    <dt className="font-semibold text-primary">새 좌표</dt>
                    <dd className="font-semibold text-primary" data-testid="pending-coord">
                      {pending.lat}, {pending.lng}
                      {pending.from ? (
                        <span className="block font-normal">← {pending.from.name} 역 좌표(기존 역 좌표)</span>
                      ) : null}
                    </dd>
                  </>
                ) : null}
              </dl>
            ) : null}
            {selectedItem ? <ReviewIssues issues={selectedItem.issues} /> : null}
            {data?.merge_into_id ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs" data-testid="map-split-actions">
                <span className="text-fg-muted">분리 정거장 → {data.merge_into_id}</span>
                <MergeStationButton fromId={data.id} intoId={data.merge_into_id} onDone={(into) => select(into)} />
                <KeepSplitButton stationId={data.id} intoId={data.merge_into_id} />
              </div>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" disabled={!pending || !selStop?.entity || save.isPending} onClick={() => save.mutate()}>
                {save.isPending ? '저장 중…' : '좌표 저장'}
              </Button>
              {pending ? (
                <Button size="sm" variant="ghost" onClick={() => setPending(null)}>
                  취소
                </Button>
              ) : null}
              <Button
                size="sm"
                variant={placing ? 'secondary' : 'outline'}
                onClick={() => {
                  setPicking(false);
                  setPlacing((p) => !p);
                }}
              >
                <Crosshair className="size-4" /> {placing ? '지도를 클릭하세요' : '지도에서 찍기'}
              </Button>
              <Button
                size="sm"
                variant={picking ? 'secondary' : 'outline'}
                onClick={() => {
                  setPlacing(false);
                  setPicking((p) => !p);
                }}
              >
                <Copy className="size-4" /> {picking ? '역 점을 클릭하세요' : '다른 역 좌표 쓰기'}
              </Button>
            </div>
            {selStop?.entity && lenders.length ? (
              <div className="mt-2 flex flex-wrap items-center gap-1 text-xs" data-testid="map-stop-borrow">
                <span className="text-fg-muted">같은 역 그룹 정거장 좌표 빌리기(같은 시설):</span>
                {lenders.map((x) => (
                  <Button
                    key={x.id}
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-xs"
                    disabled={borrow.isPending || selStop.entity?.data.coord_same_as_id === x.id}
                    onClick={() => borrow.mutate(x.id)}
                  >
                    {x.line || x.id}
                  </Button>
                ))}
              </div>
            ) : null}
            {picking ? (
              <div className="mt-2" data-testid="coord-from-station">
                <label className="mb-1 block text-xs font-semibold text-fg-muted">좌표를 가져올 역</label>
                <RefInput target="station" value={null} onChange={(id) => id && void takeFrom(id)} />
              </div>
            ) : null}
            {selStop && lineEdit ? (
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                data-testid="edit-stop-open"
                title="좌표 출처·근사 근거·빌리기·주소 변환·OSM 대응을 한곳에서(지도 편집 → 철도 노선과 같은 서랍)"
                onClick={() => lineEdit.openStop(selStop.id)}
              >
                위치·주소 서랍 열기
              </Button>
            ) : null}
            <details className="mt-2 text-[11px] text-fg-muted">
              <summary className="cursor-pointer select-none">도움말</summary>
              좌표는 정거장(노선별 건물·승강장)에 있습니다 — 위에서 정거장을 고르세요(기본 = 역 그룹 대표 정거장).
              표식을 끌거나 [지도에서 찍기] 뒤 지도를 클릭하면 그 정거장의 새 좌표가 됩니다(좌표 출처 = 수기 확인,
              빌리기는 풀림 — 이 정거장을 빌리던 정거장은 따라감). 같은 건물을 쓰면 [같은 역 그룹 정거장 좌표 빌리기].
              [다른 역 좌표 쓰기]는 다른 역 그룹 대표점 값을 복사합니다(좌표 출처 = 추정 · 기존 역 좌표). 파랑 고리 =
              저장된 우리 좌표, 빨강 = 대응한 OSM 객체(참고 — 저장하지 않음).
            </details>
          </Card>
        ) : (
          <p className="text-xs text-fg-muted">아래 목록에서 고르거나 지도에서 역 점을 클릭하세요.</p>
        )}
        {/* 목록은 남는 높이 안에서만 스크롤(범례와 겹치지 않게). 좌표 없는 역을 고르면 바로 찍기 모드 */}
        <ReviewPicker
          type="station"
          selectedId={stationId}
          className="min-h-72 flex-1"
          onSelect={(it) => {
            select(it.id);
            if (it.has_geom === false) setPlacing(true);
          }}
        />
        <section className="shrink-0 border-t border-border pt-2 text-[11px] text-fg-muted">
          <div className="mb-1 font-semibold">범례</div>
          <ul className="grid grid-cols-2 gap-x-2 gap-y-0.5">
            {Object.entries(STATUS_COLORS).map(([k, c]) => (
              <li key={k} className="flex items-center gap-1">
                <span className="inline-block size-2.5 rounded-full border border-white" style={{ background: c }} />
                {isCode('status', k) ? codeLabel('status', k) : k}
              </li>
            ))}
            <li className="col-span-2 flex items-center gap-1">
              <span className="inline-block size-2.5 rounded-full border-2 border-[#F59E0B]" /> 근사 좌표(대표점)
            </li>
            {Object.entries(STOP_KIND_STROKE).map(([k, v]) => (
              <li key={k} className="col-span-2 flex items-center gap-1">
                <span
                  className="inline-block size-2 rounded-full border-2"
                  style={{ borderColor: v.color, background: STATUS_COLORS.operating }}
                />
                {v.label}
              </li>
            ))}
            <li className="col-span-2 flex items-center gap-1">
              <span
                className="inline-block w-4 border-t-2 border-dashed"
                style={{ borderColor: CONSTRUCTION_LINE.color }}
              />
              {CONSTRUCTION_LINE.label}
            </li>
            <li className="col-span-2 flex items-center gap-1">
              <span className="inline-block w-4 border-t-2 border-dotted" style={{ borderColor: CLOSED_LINE.color }} />
              {CLOSED_LINE.label}
            </li>
            <li className="col-span-2 flex items-center gap-1">
              <span className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: '#3C79D1' }} />
              {PLAN_ONLY_LINE.label}
            </li>
          </ul>
          <p className="mt-1">배경 지도는 지도 오른쪽 위에서 고릅니다(OSM 교통 지도·OSM 표준·VWorld).</p>
          {lines.data?.attribution ? <p>{lines.data.attribution}</p> : null}
        </section>
      </aside>
      {overlay
        ? createPortal(
            <>
              {apiMissing ? (
                <div className="absolute top-3 left-3 rounded-md border border-border bg-bg-elevated/95 px-3 py-2 text-xs shadow">
                  지도 API(/v1/admin/map/current-*)가 아직 없어 배경 지도만 표시합니다.
                </div>
              ) : null}
              {placing ? (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-md bg-primary px-3 py-1.5 text-xs text-primary-fg shadow">
                  {data?.name_ko ?? stationId} — 지도를 클릭해 좌표를 찍으세요
                </div>
              ) : null}
              {picking ? (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-md bg-primary px-3 py-1.5 text-xs text-primary-fg shadow">
                  {data?.name_ko ?? stationId} — 좌표를 가져올 역 점을 클릭하세요
                </div>
              ) : null}
            </>,
            overlay,
          )
        : null}
    </>
  );
}
