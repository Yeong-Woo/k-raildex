-- 0068 LG 마무리(docs/11-implementation-plan.md 8-2절 운영 반영 ⑤): 옛 계획 지도 데이터 표와 옛 계산 뷰를 지운다.
-- 운영 이관(변경 묶음 cs-2026-11-30-3daca335)과 공사 선로 수동 분리(cs-2026-11-30-afdbc957)를 적용·확인한 뒤(2026-11-30).
-- 계획은 지도 선형·OSM 대응·역 목록을 갖지 않는다 — 노선 선형(line_geometry)·노선 OSM 대응(line_osm_map)·노선 정거장(line_station)에서
-- 계산한다(0066 v_plan_shape·v_plan_station). 지우는 내용은 이관 변경 묶음과 배포 전 백업(pg_dump)에 남아 있다.

-- 옛 계획 선형 계산(0049~0060 → 0066 에서 v_plan_shape_legacy 로 이름만 남겨 두었던 것)
DROP VIEW v_plan_shape_legacy;
DROP VIEW v_plan_shape_base;
DROP VIEW v_plan_own_gap;
DROP MATERIALIZED VIEW mv_plan_own_gap;
DROP VIEW v_plan_osm_construction;
DROP VIEW v_plan_own_geometry;
DROP VIEW osm.v_plan_proposed_way;

-- 옛 표(LG-5·LG-8)
DROP TABLE plan_geometry;
DROP TABLE plan_osm_map;
DROP TABLE plan_station;
DROP FUNCTION plan_geometry_guard();
