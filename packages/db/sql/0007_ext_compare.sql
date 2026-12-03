-- 0007: 자료 대조 화면(2026-12-04, docs/design/data-compare-review.md DC-1~DC-6).
--   ext.station_event      역연혁 사건(국가철도공단 철도역 정보의 "역연혁" 칸을 날짜·내용으로 푼 것) — 기계적 쓰기 경로(ext-load)
--   ext.compare_decision   "도감 값 유지" 판정 — 판정 때 후보 값의 지문이 바뀌면 다시 목록에 오른다(DC-5)
--   ext.v_compare_item     사람이 고를 차이 목록: 한 행 = 고칠 개체 하나의 칸 하나 + 자료별 후보

CREATE TABLE ext.station_event (
  dataset_id text NOT NULL,
  record_key text NOT NULL,
  seq        integer NOT NULL,
  event_date date,                         -- 일 단위로 적힌 사건만(1999.12 같은 월 단위는 event_raw 에만)
  event_raw  text NOT NULL,                -- "1909.11.01 보통역으로 영업개시"
  kind       text NOT NULL CHECK (kind IN ('open', 'line_open', 'close', 'revive', 'rename', 'grade', 'other')),
  PRIMARY KEY (dataset_id, record_key, seq),
  FOREIGN KEY (dataset_id, record_key) REFERENCES ext.raw_record (dataset_id, record_key) ON DELETE CASCADE
);

CREATE TABLE ext.compare_decision (
  kind           text NOT NULL CHECK (kind IN ('address', 'coord', 'name', 'code', 'km', 'opened')),
  target_type    text NOT NULL CHECK (target_type IN ('station', 'line_station')),
  target_id      text NOT NULL,
  field          text NOT NULL,
  candidates_sha text NOT NULL,
  decision       text NOT NULL CHECK (decision IN ('keep_ours')),
  note           text,
  decided_by     uuid,
  decided_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, target_type, target_id, field)
);

-- 후보 한 줄: (값 종류, 고칠 개체, 칸, 도감 값, 자료, 레코드, 자료 값, 상태)
CREATE VIEW ext.v_compare_candidate AS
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
              CASE WHEN e.kind = 'line_open' THEN 'ours_blank'
                   WHEN c.n = 1 AND NOT h.has_close AND e.kind = 'open' THEN 'ours_blank'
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
                             min(y.seq) FILTER (WHERE y.kind = 'open') AS first_open
                        FROM ext.station_event y WHERE y.dataset_id = e.dataset_id AND y.record_key = e.record_key) h
 WHERE e.event_date IS NOT NULL
   AND ((e.kind = 'open' AND e.seq = h.first_open)
        OR e.kind = 'revive'
        OR (e.kind = 'line_open' AND length(l.name_ko) >= 2
            AND position(regexp_replace(l.name_ko, '\s', '', 'g') IN regexp_replace(e.event_raw, '\s', '', 'g')) > 0));

-- 고를 것: 자료 값이 도감과 다르거나(differs), 도감이 비었는데 자료끼리 값이 엇갈린 것. 판정이 있고 후보가 그대로면 뺀다
CREATE VIEW ext.v_compare_item AS
WITH g AS (
  SELECT c.kind, c.target_type, c.target_id, c.field, max(c.ours) AS ours,
         jsonb_agg(jsonb_build_object('dataset_id', c.dataset_id, 'dataset_name', d.name_ko, 'record_key', c.record_key,
                                      'value', c.theirs, 'status', c.status, 'distance_m', round(c.distance_m::numeric),
                                      'source_id', d.source_id, 'priority', d.priority)
                   ORDER BY d.priority, c.dataset_id, c.record_key) AS candidates,
         md5(string_agg(c.dataset_id || ':' || c.record_key || '=' || coalesce(c.theirs, ''), '|' ORDER BY c.dataset_id, c.record_key)) AS candidates_sha,
         bool_or(c.status = 'differs') AS any_differs,
         bool_or(c.status = 'ambiguous') AS any_ambiguous,
         count(DISTINCT c.theirs) FILTER (WHERE c.status = 'ours_blank') AS blank_values
    FROM ext.v_compare_candidate c
    JOIN ext.dataset d ON d.id = c.dataset_id
   WHERE c.theirs IS NOT NULL AND c.target_id IS NOT NULL
   GROUP BY 1, 2, 3, 4
)
SELECT g.kind, g.target_type, g.target_id, g.field, g.ours, g.candidates, g.candidates_sha,
       coalesce(ls.station_id, s.id) AS station_id, coalesce(nullif(ls.name_ko, ''), s.name_ko) AS name_ko, ls.line_id, l.name_ko AS line_name,
       s.region_code
  FROM g
  LEFT JOIN line_station ls ON g.target_type = 'line_station' AND ls.id = g.target_id AND ls.deleted_at IS NULL
  LEFT JOIN line l ON l.id = ls.line_id
  LEFT JOIN station s ON s.id = coalesce(ls.station_id, CASE WHEN g.target_type = 'station' THEN g.target_id END) AND s.deleted_at IS NULL
 WHERE (g.any_differs OR g.any_ambiguous OR g.blank_values > 1)
   AND s.id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM ext.compare_decision x
                    WHERE x.kind = g.kind AND x.target_type = g.target_type AND x.target_id = g.target_id AND x.field = g.field
                      AND x.candidates_sha = g.candidates_sha);
