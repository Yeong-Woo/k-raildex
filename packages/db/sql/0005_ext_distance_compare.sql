-- 0005: 역간거리 대조 뷰(2026-12-03, review-261203 Q169 — docs/design/external-reference-data.md 8절).
-- 자료의 거리를 묶음마다 누적해 우리 정거장 km 와 견준다.
--   묶음: 앞 역부터(prev) 자료는 (운영기관, 선명), 기준역부터(origin) 자료는 (선명, 기준역).
--   누적: prev = 자료 안 순서(ord)대로 더한 값(첫 행 값이 무엇이든 차이의 상수에 흡수된다), origin = 그대로.
--   이름: 정거장 이름(없으면 역 그룹 이름). 운영 중·운휴 정거장만 견준다.
--   철도 노선: 묶음의 역 이름이 가장 많이 맞는 우리 철도 노선 하나.
--   기준이 같다: 우리 km 가 있는 점이 5개 이상이고, (우리 km − 누적)이 중앙값에서 0.2 km 넘게 벗어나는 점이 없다.
--   채울 값(fill_km): 기준이 같은 묶음에서 우리 km 가 빈 정거장 = 누적 + 중앙값(소수 첫째 자리).

CREATE VIEW ext.v_distance_points AS
WITH d AS (
  SELECT r.dataset_id, r.record_key, r.basis, r.to_name, r.ord,
         CASE WHEN r.basis = 'origin' THEN coalesce(r.line_name, '') || '|' || coalesce(r.from_name, '')
              ELSE coalesce(r.opr_name, '') || '|' || coalesce(r.line_name, '') END AS grp,
         CASE WHEN r.basis = 'origin' THEN r.km
              ELSE sum(r.km) OVER (PARTITION BY r.dataset_id, r.opr_name, r.line_name ORDER BY r.ord) END AS cum_km
    FROM ext.distance_record r
   WHERE r.to_name IS NOT NULL AND r.km IS NOT NULL
     AND (r.basis <> 'origin' OR r.from_name IS NOT NULL)
), ls AS (
  SELECT ls.id, ls.line_id, ls.seq, ls.km, ls.status, ext.name_key(coalesce(ls.name_ko, s.name_ko)) AS name_key
    FROM public.line_station ls
    JOIN public.station s ON s.id = ls.station_id AND s.deleted_at IS NULL
    JOIN public.line l ON l.id = ls.line_id AND l.deleted_at IS NULL
   WHERE ls.deleted_at IS NULL AND ls.status IN ('operating', 'suspended')
), hit AS (
  SELECT d.dataset_id, d.grp, ls.line_id, count(DISTINCT d.to_name) AS n
    FROM d JOIN ls ON ls.name_key = ext.name_key(d.to_name)
   GROUP BY 1, 2, 3
), best AS (
  SELECT DISTINCT ON (dataset_id, grp) dataset_id, grp, line_id FROM hit ORDER BY dataset_id, grp, n DESC, line_id
)
SELECT d.dataset_id, d.grp, d.record_key, d.to_name, d.ord, d.cum_km, b.line_id, ls.id AS line_station_id, ls.status,
       ls.km AS our_km, ls.km - d.cum_km AS diff
  FROM d
  JOIN best b ON b.dataset_id = d.dataset_id AND b.grp = d.grp
  LEFT JOIN LATERAL (
    SELECT x.id, x.km, x.status FROM ls x
     WHERE x.line_id = b.line_id AND x.name_key = ext.name_key(d.to_name)
     ORDER BY x.seq LIMIT 1
  ) ls ON true;

CREATE VIEW ext.v_distance_groups AS
WITH s AS (
  SELECT dataset_id, grp, line_id, count(*) AS n_points, count(our_km) AS n_ours, count(line_station_id) AS n_matched,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY diff) AS offset_km
    FROM ext.v_distance_points GROUP BY 1, 2, 3
)
SELECT s.*,
       (SELECT max(abs(p.diff - s.offset_km)) FROM ext.v_distance_points p
         WHERE p.dataset_id = s.dataset_id AND p.grp = s.grp AND p.diff IS NOT NULL) AS spread_km,
       s.n_ours >= 5 AND (SELECT max(abs(p.diff - s.offset_km)) FROM ext.v_distance_points p
                           WHERE p.dataset_id = s.dataset_id AND p.grp = s.grp AND p.diff IS NOT NULL) <= 0.2 AS same_basis
  FROM s;

CREATE VIEW ext.v_distance_compare AS
SELECT p.*, g.offset_km, g.spread_km, g.same_basis,
       CASE WHEN g.same_basis AND p.our_km IS NULL AND p.line_station_id IS NOT NULL
            THEN round((p.cum_km + g.offset_km)::numeric, 1) END AS fill_km
  FROM ext.v_distance_points p
  JOIN ext.v_distance_groups g ON g.dataset_id = p.dataset_id AND g.grp = p.grp;
