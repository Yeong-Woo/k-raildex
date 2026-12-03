-- 0008: 개통일 판정을 좁힌다(2026-12-04 — 0007 적용 뒤 운영 자료로 확인).
-- "울산역" 연혁에는 옛 울산역(지금 태화강역, 1921 영업개시)과 KTX 울산역(2010 영업 개시)이 함께 실려, 첫 영업 시작 사건이 KTX 울산역 정거장에 붙었다.
-- 자동으로 채울 수 있는 것(ours_blank)을 "역명 변경·폐지 기록이 없고, 영업 시작 사건이 하나뿐인 역"으로 좁힌다. 나머지는 ambiguous(자료 대조 화면).
-- 열은 그대로 — 뷰 정의만 바꾼다.

CREATE OR REPLACE VIEW ext.v_compare_candidate AS
WITH sc AS (
  SELECT c.*, CASE WHEN c.entity_type = 'line_station' THEN c.entity_id ELSE sp.line_station_id END AS ls_id,
         ls.name_en AS ls_own_en
    FROM ext.v_station_compare c
    LEFT JOIN v_station_point sp ON c.entity_type = 'station' AND sp.station_id = c.entity_id
    LEFT JOIN line_station ls ON c.entity_type = 'line_station' AND ls.id = c.entity_id AND ls.deleted_at IS NULL
   WHERE c.field <> 'name' AND NOT c.o_borrowed
)
SELECT CASE WHEN field IN ('address_road', 'address_jibun') THEN 'address' WHEN field = 'geom' THEN 'coord'
            WHEN field = 'stn_no' THEN 'code' ELSE 'name' END AS kind,
       CASE WHEN field IN ('name_ja', 'name_zh_hans', 'name_zh_hant') THEN 'station'
            WHEN field = 'name_en' AND coalesce(ls_own_en, '') = '' THEN 'station'
            ELSE 'line_station' END AS target_type,
       CASE WHEN field IN ('name_ja', 'name_zh_hans', 'name_zh_hant') THEN stn_id
            WHEN field = 'name_en' AND coalesce(ls_own_en, '') = '' THEN stn_id
            ELSE ls_id END AS target_id,
       CASE WHEN field = 'stn_no' THEN 'station_code' ELSE field END AS field,
       ours, dataset_id, record_key, theirs, status, distance_m
  FROM sc
 WHERE (field <> 'stn_no' OR entity_type = 'line_station')
   AND (field NOT IN ('address_road', 'address_jibun', 'geom') OR ls_id IS NOT NULL)
UNION ALL
-- 거리: 같은 기준인 묶음(우리 km 가 있는 점 5개 이상, 80% 이상이 0.2km 안)에서 혼자 벗어난 점. 후보 = 자료 누적 + 묶음 차이(중앙값)
SELECT 'km', 'line_station', d.line_station_id, 'km', d.our_km::text, d.dataset_id, d.record_key,
       round((d.cum_km + d.offset_km)::numeric, 1)::text, 'differs', NULL::double precision
  FROM ext.v_distance_compare d
  JOIN (SELECT dataset_id, grp, count(*) FILTER (WHERE our_km IS NOT NULL) AS n,
               count(*) FILTER (WHERE our_km IS NOT NULL AND abs(diff - offset_km) <= 0.2) AS ok
          FROM ext.v_distance_compare GROUP BY 1, 2) g USING (dataset_id, grp)
 WHERE d.our_km IS NOT NULL AND d.line_station_id IS NOT NULL AND abs(d.diff - d.offset_km) > 0.2 AND g.n >= 5 AND g.ok >= 0.8 * g.n
UNION ALL
-- 개통일(2026-12-04 판정 규칙): 첫 영업 시작 사건·부활 사건은 그 역 그룹의 정거장 모두에, "○○선 개통" 사건은 사건 내용에 철도 노선 이름이 든 정거장에만.
-- 도감이 비었을 때 — 정거장 하나뿐이고 폐지 기록이 없는 역의 첫 영업 시작, 이름이 맞는 노선 개통 = ours_blank(채우기 스크립트 몫),
-- 정거장이 여럿·폐지 뒤 부활 = ambiguous(화면에서 고름). 도감 값이 있으면 그 날짜 범위(정밀도) 안이면 same.
SELECT 'opened', 'line_station', ls.id, 'opened', ls.opened_value, e.dataset_id, e.record_key, e.event_date::text,
       CASE WHEN ls.opened_value IS NULL THEN
              CASE WHEN h.has_rename OR h.has_close THEN 'ambiguous'
                   WHEN e.kind = 'line_open' THEN 'ours_blank'
                   WHEN c.n = 1 AND h.opens = 1 AND e.kind = 'open' THEN 'ours_blank'
                   ELSE 'ambiguous' END
            WHEN e.event_date BETWEEN ls.opened_from AND ls.opened_to THEN 'same'
            ELSE 'differs' END,
       NULL::double precision
  FROM ext.station_event e
  JOIN ext.match m ON m.dataset_id = e.dataset_id AND m.record_key = e.record_key
  JOIN line_station ls ON ls.deleted_at IS NULL
                      AND ((m.entity_type = 'station' AND ls.station_id = m.entity_id) OR (m.entity_type = 'line_station' AND ls.id = m.entity_id))
  JOIN line l ON l.id = ls.line_id AND l.deleted_at IS NULL
  CROSS JOIN LATERAL (SELECT count(*) AS n FROM line_station x WHERE x.station_id = ls.station_id AND x.deleted_at IS NULL) c
  CROSS JOIN LATERAL (SELECT coalesce(bool_or(y.kind = 'close'), false) AS has_close,
                             coalesce(bool_or(y.kind = 'rename'), false) AS has_rename,
                             count(*) FILTER (WHERE y.kind = 'open') AS opens,
                             min(y.seq) FILTER (WHERE y.kind = 'open') AS first_open
                        FROM ext.station_event y WHERE y.dataset_id = e.dataset_id AND y.record_key = e.record_key) h
 WHERE e.event_date IS NOT NULL
   AND ((e.kind = 'open' AND e.seq = h.first_open)
        OR e.kind = 'revive'
        OR (e.kind = 'line_open' AND length(l.name_ko) >= 2
            AND position(regexp_replace(l.name_ko, '\s', '', 'g') IN regexp_replace(e.event_raw, '\s', '', 'g')) > 0));
