-- 0061 OSM 수집 바뀐 점(2026-11-30 사용자 지시 — "목적은 눈으로 확인하는 것, 지도도 같이"): osm-rail 이 osm 스키마를 교체할 때
-- 같은 트랜잭션에서 교체 전·후를 비교해 바뀐 점을 실행(ingest.run)별로 남긴다. 관리 앱 [OSM 수집] 화면이 표·지도로 보여 준다.
-- kind: line_lost(노선 OSM 선형 없어짐) · line_gained · line_changed(길이 차 ≥ max(0.5km, 5%) 또는 공사 중 여부 바뀜) ·
--       ref_missing(지정한 way·relation·객체 id 가 OSM 에 없음 — detail.new = 이번에 새로 없어짐) ·
--       plan_shape(계획 표시 선형 품질 또는 길이가 바뀜) · station_osm_lost·station_osm_gained·station_osm_changed ·
--       facility_osm_lost·facility_osm_gained·facility_osm_changed · plan_transfer(새로 노선 이관 대상, X-plan-osm-transfer)
-- geom_before·geom_after = 비교한 모양(OSM 선형·객체 점, osm 스키마 안 — C-5). 최근 20회 실행만 남긴다(수집기가 지운다).
CREATE TABLE osm.run_change (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint NOT NULL REFERENCES ingest.run(id) ON DELETE CASCADE,
  kind text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  geom_before geometry(Geometry, 4326),
  geom_after geometry(Geometry, 4326)
);
CREATE INDEX osm_run_change_run_idx ON osm.run_change (run_id, kind);
