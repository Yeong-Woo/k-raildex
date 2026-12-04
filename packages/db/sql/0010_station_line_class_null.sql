-- 0010: 역 그룹의 소속 노선 법적 분류 목록에서 빈 값(NULL)을 뺀다(2026-12-04).
-- 착공 전 노선은 법적 분류를 모르면 비워 둔다(0065). 그런 노선을 지나는 역 그룹의 line_classes 에 NULL 이 섞여
-- 공개 API 역 그룹 목록 응답이 계약(string[])과 달라 공개 사이트 정거장 목록이 500 이 났다. 열은 그대로 — 뷰 정의만.
CREATE OR REPLACE VIEW v_station_line_class AS
SELECT s.id AS station_id,
       coalesce((SELECT array_agg(DISTINCT v.rail_class ORDER BY v.rail_class) FILTER (WHERE v.rail_class IS NOT NULL)
                   FROM v_station_line v
                  WHERE v.station_id = s.id), ARRAY['conventional']) AS line_classes
  FROM station s
 WHERE s.deleted_at IS NULL;
