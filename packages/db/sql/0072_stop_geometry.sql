-- 0072 역 그룹 = 논리 계층, 정거장 = 물리 계층(2026-12-01 사용자 결정, docs/03-data-model.md 4-6-1절).
-- 좌표·좌표 출처·근거·메모·주소·OSM 대응을 역 그룹(station)에서 정거장(line_station)으로 옮긴다. 역 그룹의 대표점·주소는 뷰(v_station_point).
-- 이관은 구조 옮김(사실 변경 아님) — 0050 주소 나누기처럼 이 마이그레이션이 기계적으로 옮긴다:
--   역 그룹 값 → 대표 정거장(규칙), 같은 역 그룹의 나머지 정거장은 대표 정거장을 빌림(coord_same_as_id, 같은 역 그룹 안에서만 — V-H23).
-- OSM 수집 확장(승강장·정차 위치·역 묶음·역사 건물·노선 relation 정차 구성원)의 표도 여기서 만든다(osm 스키마에만, C-5).

-- ---------------------------------------------------------------- 1) 정거장 위치·주소 칸
ALTER TABLE line_station
  ADD COLUMN coord_source text,
  ADD COLUMN coord_basis text,
  ADD COLUMN coord_query text,
  ADD COLUMN coord_same_as_id text REFERENCES line_station(id) ON UPDATE CASCADE,
  ADD COLUMN coord_note text,
  ADD COLUMN address_road text,
  ADD COLUMN address_jibun text;
ALTER TABLE line_station
  ADD CONSTRAINT line_station_coord_source_chk CHECK (coord_source IN ('official', 'manual', 'derived')),
  ADD CONSTRAINT line_station_coord_basis_chk CHECK (coord_basis IN ('parcel', 'district', 'township', 'existing_station')),
  ADD CONSTRAINT line_station_geom_source_chk CHECK ((geom IS NULL) = (coord_source IS NULL)),
  ADD CONSTRAINT line_station_coord_basis_chk2 CHECK (coord_basis IS NULL OR coord_source = 'derived'),
  -- 빌리면 자기 좌표를 두지 않는다
  ADD CONSTRAINT line_station_same_as_geom_chk CHECK (coord_same_as_id IS NULL OR geom IS NULL),
  ADD CONSTRAINT line_station_same_as_self_chk CHECK (coord_same_as_id <> id),
  ADD CONSTRAINT line_station_geom_bbox_chk CHECK (geom IS NULL OR (ST_Y(geom::geometry) BETWEEN 33 AND 39
                                                                     AND ST_X(geom::geometry) BETWEEN 124 AND 132));
CREATE INDEX line_station_geom_idx ON line_station USING gist (geom);
CREATE INDEX line_station_same_as_idx ON line_station (coord_same_as_id) WHERE coord_same_as_id IS NOT NULL;

-- 역 그룹 대표 정거장 수동 지정(비우면 규칙, V-H24)
ALTER TABLE station ADD COLUMN rep_line_station_id text REFERENCES line_station(id) ON UPDATE CASCADE;

-- ---------------------------------------------------------------- 2) 정거장 OSM 대응(옛 station_osm_map 과 같은 칸)
CREATE TABLE line_station_osm_map (
  line_station_id text PRIMARY KEY REFERENCES line_station(id) ON DELETE CASCADE ON UPDATE CASCADE,
  feature_refs text[] NOT NULL DEFAULT '{}' CHECK (osm.is_ref_array(feature_refs)),
  names text[] NOT NULL DEFAULT '{}',
  exclude_refs text[] NOT NULL DEFAULT '{}' CHECK (osm.is_ref_array(exclude_refs)),
  radius_m integer CHECK (radius_m >= 0 AND radius_m <= 10000),
  auto boolean NOT NULL DEFAULT true,
  note text
);

-- ---------------------------------------------------------------- 3) 순위 함수(대표 정거장 규칙)
-- 상태: 운영 > 휴업 > 공사 > 계획 > 폐지·폐기
CREATE FUNCTION stop_status_rank(status text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE status WHEN 'operating' THEN 0 WHEN 'suspended' THEN 1 WHEN 'under_construction' THEN 2
                     WHEN 'planned' THEN 3 WHEN 'closed' THEN 4 ELSE 5 END
$$;
-- 노선 법적 분류: 고속철도 > 일반철도 > 도시철도 > 미상
CREATE FUNCTION rail_class_rank(rail_class text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE rail_class WHEN 'high_speed' THEN 0 WHEN 'conventional' THEN 1 WHEN 'urban' THEN 2 ELSE 3 END
$$;

-- ---------------------------------------------------------------- 4) 이관(역 그룹 → 대표 정거장)
CREATE TEMP TABLE _rep ON COMMIT DROP AS
SELECT DISTINCT ON (x.station_id) x.station_id, x.id AS line_station_id
  FROM line_station x JOIN line l ON l.id = x.line_id
 ORDER BY x.station_id, (x.deleted_at IS NULL) DESC, stop_status_rank(x.status),
          (x.korail_class IN ('yard', 'signal_station', 'signal_post')) IS TRUE, rail_class_rank(l.rail_class), x.id;

-- 정거장 없이 좌표·주소가 있는 (삭제 안 된) 역 그룹이 남으면 이관을 멈춘다 — 먼저 정거장을 만든다
DO $$
DECLARE orphan text[];
BEGIN
  SELECT array_agg(s.id) INTO orphan FROM station s
   WHERE s.deleted_at IS NULL AND (s.geom IS NOT NULL OR s.address_road IS NOT NULL OR s.address_jibun IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM _rep r WHERE r.station_id = s.id);
  IF orphan IS NOT NULL THEN
    RAISE EXCEPTION '0072: 정거장이 없는 역 그룹의 좌표·주소를 옮길 곳이 없음: %', orphan;
  END IF;
END $$;

-- 대표 정거장: 역 그룹 값 그대로. 다른 역 그룹 좌표를 빌리던 역 그룹은 값을 복사해 추정 + 기존 역 좌표(빌리기는 같은 역 그룹 안에서만)
UPDATE line_station x
   SET geom = s.geom,
       coord_source = CASE WHEN s.geom IS NULL THEN NULL WHEN s.coord_same_as_id IS NOT NULL THEN 'derived' ELSE s.coord_source END,
       coord_basis = CASE WHEN s.geom IS NULL THEN NULL WHEN s.coord_same_as_id IS NOT NULL THEN 'existing_station' ELSE s.coord_basis END,
       coord_query = s.coord_query,
       coord_note = CASE WHEN s.coord_same_as_id IS NOT NULL AND s.geom IS NOT NULL
                         THEN concat_ws(' ', s.coord_note, '(역 그룹 ' || s.coord_same_as_id || ' 의 좌표를 복사 — 0072)')
                         ELSE s.coord_note END,
       address_road = s.address_road,
       address_jibun = s.address_jibun
  FROM _rep r JOIN station s ON s.id = r.station_id
 WHERE x.id = r.line_station_id;

-- 나머지 정거장: 대표 정거장의 좌표를 빌림(같은 시설인지는 미확인 — 품질 X-stop-coord-borrowed 로 보강)
UPDATE line_station x
   SET coord_same_as_id = r.line_station_id
  FROM _rep r JOIN station s ON s.id = r.station_id
 WHERE x.station_id = r.station_id AND x.id <> r.line_station_id AND s.geom IS NOT NULL;

-- 좌표·주소의 필드 출처도 대표 정거장으로
UPDATE record_source rs
   SET entity_id = r.line_station_id
  FROM _rep r
 WHERE rs.entity_id = r.station_id
   AND rs.field IN ('geom', 'coord_source', 'coord_basis', 'coord_query', 'coord_note', 'address_road', 'address_jibun');

-- OSM 대응도 대표 정거장으로
INSERT INTO line_station_osm_map (line_station_id, feature_refs, names, exclude_refs, radius_m, auto, note)
SELECT r.line_station_id, m.feature_refs, m.names, m.exclude_refs, m.radius_m, m.auto, m.note
  FROM station_osm_map m JOIN _rep r ON r.station_id = m.station_id;

-- ---------------------------------------------------------------- 5) OSM 수집 확장 표(osm 스키마에만)
-- 역 묶음 relation(public_transport=stop_area) 등 객체의 구성원
CREATE TABLE osm.feature_member (
  parent_type char(1) NOT NULL CHECK (parent_type IN ('n', 'w', 'r')),
  parent_id bigint NOT NULL,
  seq int NOT NULL,
  member_type char(1) NOT NULL CHECK (member_type IN ('n', 'w', 'r')),
  member_id bigint NOT NULL,
  role text,
  PRIMARY KEY (parent_type, parent_id, seq)
);
CREATE INDEX feature_member_member_idx ON osm.feature_member (member_type, member_id);
-- 노선 relation 의 정차 구성원(role stop*·platform*)
CREATE TABLE osm.route_stop (
  relation_id bigint NOT NULL REFERENCES osm.relation(id) ON DELETE CASCADE,
  seq int NOT NULL,
  osm_type char(1) NOT NULL CHECK (osm_type IN ('n', 'w', 'r')),
  osm_id bigint NOT NULL,
  role text,
  PRIMARY KEY (relation_id, seq)
);
CREATE INDEX route_stop_ref_idx ON osm.route_stop (osm_type, osm_id);

-- ---------------------------------------------------------------- 6) 정거장 위치·역 그룹 대표점 뷰
-- 정거장 위치: 자기 값, 없으면 빌린 정거장(같은 역 그룹)의 값. 주소도 자기 값이 없으면 빌린 정거장의 값
CREATE VIEW v_line_station_point AS
SELECT x.id AS line_station_id, x.station_id, x.line_id,
       coalesce(x.geom, t.geom) AS geom,
       CASE WHEN x.geom IS NOT NULL THEN x.coord_source ELSE t.coord_source END AS coord_source,
       CASE WHEN x.geom IS NOT NULL THEN x.coord_basis ELSE t.coord_basis END AS coord_basis,
       CASE WHEN x.geom IS NULL AND t.geom IS NOT NULL THEN t.id END AS borrowed_from_id,
       coalesce(x.address_road, CASE WHEN x.coord_same_as_id IS NOT NULL THEN t.address_road END) AS address_road,
       coalesce(x.address_jibun, CASE WHEN x.coord_same_as_id IS NOT NULL THEN t.address_jibun END) AS address_jibun
  FROM line_station x
  LEFT JOIN line_station t ON t.id = x.coord_same_as_id AND t.deleted_at IS NULL
 WHERE x.deleted_at IS NULL;

-- 역 그룹 대표점: 위치 있는 정거장 중 ① 수동 지정 ② 상태 ③ 여객 정거장 ④ 자기 좌표 ⑤ 노선 분류 ⑥ id.
-- 주소는 대표 정거장의 주소, 없으면 같은 순서로 주소 있는 첫 정거장
CREATE VIEW v_station_point AS
WITH c AS (
  SELECT p.*, x.status, x.korail_class, l.rail_class, s.rep_line_station_id,
         row_number() OVER (PARTITION BY p.station_id ORDER BY
           (p.geom IS NULL), (p.line_station_id = s.rep_line_station_id) IS NOT TRUE, stop_status_rank(x.status),
           (x.korail_class IN ('yard', 'signal_station', 'signal_post')) IS TRUE, (p.borrowed_from_id IS NOT NULL),
           rail_class_rank(l.rail_class), p.line_station_id) AS rk
    FROM v_line_station_point p
    JOIN line_station x ON x.id = p.line_station_id
    JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL
    JOIN station s ON s.id = p.station_id AND s.deleted_at IS NULL
)
SELECT r.station_id, r.line_station_id, r.geom, r.coord_source, r.coord_basis,
       (r.coord_basis IS NOT NULL) AS approximate,
       coalesce(r.address_road, (SELECT a.address_road FROM c a WHERE a.station_id = r.station_id AND a.address_road IS NOT NULL
                                  ORDER BY a.rk LIMIT 1)) AS address_road,
       coalesce(r.address_jibun, (SELECT a.address_jibun FROM c a WHERE a.station_id = r.station_id AND a.address_jibun IS NOT NULL
                                   ORDER BY a.rk LIMIT 1)) AS address_jibun
  FROM c r
 WHERE r.rk = 1;

-- ---------------------------------------------------------------- 7) 지도 점: 정거장(mv_map_stop) → 역 그룹(mv_map_station)
-- 근사 좌표 정거장은 자기 노선의 OSM 선형 위로 옮겨 그린다(parcel 1km·district 3km·township 10km — 표시만, 저장 안 함 C-5)
DROP MATERIALIZED VIEW mv_service_geometry;
DROP MATERIALIZED VIEW mv_service_segment;
DROP MATERIALIZED VIEW mv_map_station;

CREATE MATERIALIZED VIEW mv_map_stop AS
SELECT p.line_station_id, p.station_id, p.line_id, x.status, p.coord_basis, s.kind,
       CASE WHEN x.korail_class IN ('yard', 'signal_station', 'signal_post') THEN x.korail_class ELSE s.kind END AS stop_class,
       (p.borrowed_from_id IS NOT NULL) AS borrowed, p.borrowed_from_id,
       snap.geom IS NOT NULL AS snapped,
       coalesce(snap.geom, p.geom::geometry)::geometry(Point, 4326) AS geom
  FROM v_line_station_point p
  JOIN line_station x ON x.id = p.line_station_id
  JOIN station s ON s.id = p.station_id AND s.deleted_at IS NULL
  LEFT JOIN LATERAL (
    SELECT ST_ClosestPoint(g.geom, p.geom::geometry) AS geom
      FROM osm.v_line_geometry g
     WHERE g.line_id = p.line_id AND p.coord_basis IN ('parcel', 'district', 'township')
       AND ST_DWithin(g.geom::geography, p.geom,
                      CASE p.coord_basis WHEN 'parcel' THEN 1000 WHEN 'district' THEN 3000 ELSE 10000 END)
     ORDER BY ST_Distance(g.geom::geography, p.geom) LIMIT 1
  ) snap ON true
 WHERE p.geom IS NOT NULL;
CREATE UNIQUE INDEX mv_map_stop_id_idx ON mv_map_stop (line_station_id);
CREATE INDEX mv_map_stop_station_idx ON mv_map_stop (station_id);
CREATE INDEX mv_map_stop_geom_idx ON mv_map_stop USING gist (geom);

-- 여객역 역 그룹 점 = 대표 정거장의 지도 점(열은 0048 과 같음). 근사 좌표를 대표 정거장 노선에 붙이지 못했으면
-- 같은 좌표를 쓰는(대표 정거장을 빌리는) 다른 정거장의 노선에 붙인 점을 쓴다(옛 역 그룹 규칙: 지나는 노선 중 하나에 스냅)
CREATE MATERIALIZED VIEW mv_map_station AS
SELECT s.id AS station_id, s.name_ko, s.name_en, st.status, sp.coord_basis,
       coalesce((SELECT array_agg(v.line_id ORDER BY v.line_id) FROM v_station_line v WHERE v.station_id = s.id), '{}') AS line_ids,
       lc.line_classes,
       ms.snapped,
       ms.geom
  FROM station s
  JOIN v_station_point sp ON sp.station_id = s.id
  JOIN LATERAL (SELECT m.snapped, m.geom FROM mv_map_stop m
                 WHERE m.line_station_id = sp.line_station_id OR m.borrowed_from_id = sp.line_station_id
                 ORDER BY m.snapped DESC, (m.line_station_id = sp.line_station_id) DESC, m.line_station_id LIMIT 1) ms ON true
  JOIN v_station_status st ON st.station_id = s.id
  JOIN v_station_line_class lc ON lc.station_id = s.id
 WHERE s.deleted_at IS NULL AND s.kind = 'station';
CREATE UNIQUE INDEX mv_map_station_id_idx ON mv_map_station (station_id);
CREATE INDEX mv_map_station_geom_idx ON mv_map_station USING gist (geom);

-- 여객역 아닌 역 그룹(신호장·신호소·조차장·화물역)의 점(열은 0046 과 같음)
CREATE OR REPLACE VIEW v_map_stop_point AS
SELECT s.id AS station_id, s.name_ko, s.name_en, st.status, sp.coord_basis, s.kind,
       coalesce((SELECT x.korail_class FROM line_station x
                  WHERE x.station_id = s.id AND x.deleted_at IS NULL AND x.korail_class IN ('yard', 'signal_station', 'signal_post')
                  ORDER BY (x.status = 'operating') DESC, x.id LIMIT 1), s.kind) AS stop_class,
       coalesce((SELECT array_agg(v.line_id ORDER BY v.line_id) FROM v_station_line v WHERE v.station_id = s.id), '{}') AS line_ids,
       ms.snapped,
       ms.geom
  FROM station s
  JOIN v_station_point sp ON sp.station_id = s.id
  JOIN LATERAL (SELECT m.snapped, m.geom FROM mv_map_stop m
                 WHERE m.line_station_id = sp.line_station_id OR m.borrowed_from_id = sp.line_station_id
                 ORDER BY m.snapped DESC, (m.line_station_id = sp.line_station_id) DESC, m.line_station_id LIMIT 1) ms ON true
  LEFT JOIN v_station_status st ON st.station_id = s.id
 WHERE s.deleted_at IS NULL AND s.kind <> 'station';

-- 운행 계통 구간: 이웃 정차역 사이 노선 선형(0026). 역 그룹 점 대신 **그 노선 정거장의 점**을 쓴다(환승역 건물이 노선마다 다르다)
CREATE MATERIALIZED VIEW mv_service_segment AS
WITH parts AS (
  SELECT g.line_id, (ST_Dump(g.geom)).geom AS part FROM osm.v_line_geometry g
), served AS (
  SELECT DISTINCT p.service_id, ls.line_id, ls.station_id, ls.id AS line_station_id, ls.seq, coalesce(ls.branch, '') AS br
    FROM stop_pattern p
    JOIN service sv ON sv.id = p.service_id AND sv.deleted_at IS NULL
    JOIN stop_pattern_stop x ON x.pattern_id = p.id
    JOIN line_station ls ON ls.id = x.line_station_id AND ls.deleted_at IS NULL
), ordered AS (
  SELECT s.service_id, s.line_id, s.station_id, s.line_station_id, s.seq, s.br,
         lead(s.station_id) OVER w AS next_id, lead(s.line_station_id) OVER w AS next_ls
    FROM served s
  WINDOW w AS (PARTITION BY s.service_id, s.line_id, s.br ORDER BY s.seq)
), pairs AS (
  SELECT DISTINCT ON (o.line_id, o.station_id, o.next_id) o.line_id, o.station_id AS a_id, o.next_id AS b_id, sa.geom AS a, sb.geom AS b
    FROM ordered o
    JOIN mv_map_stop sa ON sa.line_station_id = o.line_station_id
    JOIN mv_map_stop sb ON sb.line_station_id = o.next_ls
   WHERE o.next_id IS NOT NULL
   ORDER BY o.line_id, o.station_id, o.next_id, o.line_station_id
), seg AS (
  SELECT pr.line_id, pr.a_id, pr.b_id,
         CASE
           WHEN one.part IS NOT NULL THEN ST_LineSubstring(one.part, least(one.fa, one.fb), greatest(one.fa, one.fb))
           WHEN pa.part IS NOT NULL AND pb.part IS NOT NULL THEN
             ST_LineMerge(ST_Collect(ARRAY[
               ST_LineSubstring(pa.part, least(pa.f, pa.fe::float8), greatest(pa.f, pa.fe::float8)),
               ST_MakeLine(ST_LineInterpolatePoint(pa.part, pa.fe::float8), ST_LineInterpolatePoint(pb.part, pb.fe::float8)),
               ST_LineSubstring(pb.part, least(pb.f, pb.fe::float8), greatest(pb.f, pb.fe::float8))]))
           ELSE (SELECT ST_CollectionExtract(ST_Intersection(g.geom,
                          ST_Buffer(ST_MakeLine(pr.a, pr.b)::geography,
                                    greatest(1000, 0.25 * ST_Distance(pr.a::geography, pr.b::geography)))::geometry), 2)
                   FROM osm.v_line_geometry g WHERE g.line_id = pr.line_id AND NOT g.is_construction)
         END AS geom,
         one.part IS NULL AND (pa.part IS NULL OR pb.part IS NULL) AS approximate,
         ST_MakeLine(pr.a, pr.b) AS straight
    FROM pairs pr
    LEFT JOIN LATERAL (
      SELECT p.part, ST_LineLocatePoint(p.part, pr.a) AS fa, ST_LineLocatePoint(p.part, pr.b) AS fb
        FROM parts p
       WHERE p.line_id = pr.line_id AND ST_DWithin(p.part::geography, pr.a::geography, 300) AND ST_DWithin(p.part::geography, pr.b::geography, 300)
       ORDER BY ST_Distance(p.part, pr.a) + ST_Distance(p.part, pr.b) LIMIT 1
    ) one ON true
    LEFT JOIN LATERAL (
      SELECT p.part, ST_LineLocatePoint(p.part, pr.a) AS f,
             CASE WHEN ST_Distance(ST_StartPoint(p.part), pr.b) < ST_Distance(ST_EndPoint(p.part), pr.b) THEN 0 ELSE 1 END AS fe
        FROM parts p
       WHERE one.part IS NULL AND p.line_id = pr.line_id AND ST_DWithin(p.part::geography, pr.a::geography, 300)
       ORDER BY ST_Distance(p.part, pr.a) LIMIT 1
    ) pa ON true
    LEFT JOIN LATERAL (
      SELECT p.part, ST_LineLocatePoint(p.part, pr.b) AS f,
             CASE WHEN ST_Distance(ST_StartPoint(p.part), pr.a) < ST_Distance(ST_EndPoint(p.part), pr.a) THEN 0 ELSE 1 END AS fe
        FROM parts p
       WHERE one.part IS NULL AND p.line_id = pr.line_id AND ST_DWithin(p.part::geography, pr.b::geography, 300)
       ORDER BY ST_Distance(p.part, pr.b) LIMIT 1
    ) pb ON true
)
SELECT line_id, a_id, b_id,
       approximate AND (geom IS NULL OR ST_IsEmpty(geom)) AS straight_line,
       CASE WHEN geom IS NULL OR ST_IsEmpty(geom) THEN straight ELSE geom END AS geom
  FROM seg;
CREATE UNIQUE INDEX mv_service_segment_idx ON mv_service_segment (line_id, a_id, b_id);

-- 운행 계통 선형(0026, 정의 그대로 — 위 구간 물리화 뷰를 다시 만들어 함께 다시 만든다)
CREATE MATERIALIZED VIEW mv_service_geometry AS
WITH served AS (
        SELECT DISTINCT p_1.service_id,
           ls.line_id,
           ls.station_id,
           ls.seq,
           COALESCE(ls.branch, ''::text) AS br
          FROM stop_pattern p_1
            JOIN stop_pattern_stop x ON x.pattern_id = p_1.id
            JOIN line_station ls ON ls.id = x.line_station_id AND ls.deleted_at IS NULL
       ), ordered AS (
        SELECT s.service_id,
           s.line_id,
           s.station_id,
           s.seq,
           s.br,
           lead(s.station_id) OVER (PARTITION BY s.service_id, s.line_id, s.br ORDER BY s.seq) AS next_id
          FROM served s
       ), parts AS (
        SELECT o.service_id,
           'operating'::text AS status,
           g.straight_line AS approximate,
           g.geom
          FROM ordered o
            JOIN mv_service_segment g ON g.line_id = o.line_id AND g.a_id = o.station_id AND g.b_id = o.next_id
       UNION ALL
        SELECT sl.service_id,
               CASE
                   WHEN g.is_construction THEN 'under_construction'::text
                   ELSE l.status
               END AS status,
           false,
           g.geom::geometry AS geom
          FROM service_line sl
            JOIN line l ON l.id = sl.line_id AND l.deleted_at IS NULL
            JOIN osm.v_line_geometry g ON g.line_id = sl.line_id
         WHERE NOT (EXISTS ( SELECT 1
                  FROM served s
                 WHERE s.service_id = sl.service_id AND s.line_id = sl.line_id))
       )
SELECT p.service_id,
   p.status,
   p.approximate,
   st_multi(st_linemerge(st_collectionextract(st_collect(p.geom), 2)))::geometry(MultiLineString,4326) AS geom
  FROM parts p
    JOIN service sv ON sv.id = p.service_id AND sv.deleted_at IS NULL
 GROUP BY p.service_id, p.status, p.approximate;

CREATE UNIQUE INDEX mv_service_geometry_idx ON mv_service_geometry (service_id, status, approximate);

-- ---------------------------------------------------------------- 8) 노선 OSM 선형: 끝 정거장 잇기(0048)는 정거장 위치로(정확 좌표만)
CREATE OR REPLACE VIEW osm.v_line_geometry AS
WITH w AS (
  SELECT v.line_id, v.is_construction, v.geom
    FROM osm.v_line_way v JOIN line l ON l.id = v.line_id AND l.deleted_at IS NULL
), term AS (
  SELECT DISTINCT x.line_id, p.geom::geometry AS pt
    FROM line_osm_map m
    JOIN LATERAL ((SELECT ls.id, ls.line_id FROM line_station ls
                    WHERE ls.line_id = m.line_id AND ls.deleted_at IS NULL AND ls.branch IS NULL ORDER BY ls.seq LIMIT 1)
                  UNION ALL
                  (SELECT ls.id, ls.line_id FROM line_station ls
                    WHERE ls.line_id = m.line_id AND ls.deleted_at IS NULL AND ls.branch IS NULL ORDER BY ls.seq DESC LIMIT 1)) x ON true
    JOIN v_line_station_point p ON p.line_station_id = x.id AND p.geom IS NOT NULL AND p.coord_basis IS NULL
   WHERE m.connect_terminals
), conn AS (
  SELECT t.line_id, c.is_construction, ST_MakeLine(t.pt, ST_ClosestPoint(c.geom, t.pt)) AS geom
    FROM term t
    CROSS JOIN LATERAL (SELECT w.is_construction, w.geom FROM w WHERE w.line_id = t.line_id ORDER BY w.geom <-> t.pt LIMIT 1) c
   WHERE ST_Distance(c.geom::geography, t.pt::geography) BETWEEN 5 AND 2000
)
SELECT line_id, is_construction, ST_Multi(ST_LineMerge(ST_Collect(geom)))::geometry(MultiLineString, 4326) AS geom
  FROM (SELECT w.line_id, w.is_construction, w.geom FROM w UNION ALL SELECT conn.line_id, conn.is_construction, conn.geom FROM conn) u
 GROUP BY line_id, is_construction;

-- ---------------------------------------------------------------- 9) 정거장 ↔ OSM 객체(0058 역 그룹 규칙을 정거장으로)
-- 근거(강한 것부터): map_ref(지정) · route_stop(그 노선 OSM relation 의 정차 구성원) · line_stop(그 노선 OSM 선로 50m 안의
-- 정차 위치·승강장) · stop_area(역 묶음) · auto_name(역 종류 객체). 지정 외에는 이름이 맞아야 한다(이름 없는 정차 위치·승강장은
-- 150m 안이면 이름 없이도). 반경 = radius_m, 없으면 정확 좌표 500m·근사 3000m
CREATE VIEW osm.v_line_station_feature_calc AS
WITH st AS (
  SELECT x.id AS line_station_id, x.station_id, x.line_id, p.geom, p.coord_basis,
         coalesce(m.feature_refs, '{}') AS feature_refs, coalesce(m.exclude_refs, '{}') AS exclude_refs,
         coalesce(m.auto, true) AS auto,
         coalesce(m.radius_m, CASE WHEN p.coord_basis IS NULL THEN 500 ELSE 3000 END) AS radius_m, m.names
    FROM line_station x
    JOIN v_line_station_point p ON p.line_station_id = x.id
    JOIN station s ON s.id = x.station_id AND s.deleted_at IS NULL
    LEFT JOIN line_station_osm_map m ON m.line_station_id = x.id
   WHERE x.deleted_at IS NULL
), nm AS (
  SELECT DISTINCT st.line_station_id, osm.norm_station_name(n) AS n FROM st CROSS JOIN LATERAL (
    SELECT s.name_ko FROM station s WHERE s.id = st.station_id
    UNION SELECT x.name_ko FROM line_station x WHERE x.id = st.line_station_id AND x.name_ko IS NOT NULL
    UNION SELECT e.name FROM entity_name e WHERE e.entity_id IN (st.station_id, st.line_station_id) AND e.lang = 'ko'
    UNION SELECT unnest(coalesce(st.names, '{}'))) AS x(n)
), fn AS (   -- 객체 이름(정규화)
  SELECT f.osm_type, f.osm_id, f.kind, f.geom,
         ARRAY[osm.norm_station_name(f.tags->>'name'), osm.norm_station_name(f.tags->>'name:ko'),
               osm.norm_station_name(f.tags->>'old_name')] AS names,
         (f.tags->>'name') IS NULL AND (f.tags->>'name:ko') IS NULL AS nameless
    FROM osm.feature f
), cand AS (
  SELECT st.line_station_id, f.osm_type, f.osm_id, 'map_ref'::text AS source, 1 AS rk
    FROM st JOIN osm.feature f ON osm.feature_ref(f.osm_type, f.osm_id) = ANY (st.feature_refs)
  UNION ALL
  -- 그 노선 OSM relation 의 정차 구성원
  SELECT st.line_station_id, f.osm_type, f.osm_id, 'route_stop', 2
    FROM st
    JOIN line_osm_map lm ON lm.line_id = st.line_id
    JOIN osm.route_stop rs ON rs.relation_id = ANY (lm.relation_ids)
    JOIN fn f ON f.osm_type = rs.osm_type AND f.osm_id = rs.osm_id
   WHERE st.auto AND st.geom IS NOT NULL AND ST_DWithin(f.geom::geography, st.geom, st.radius_m)
     AND (EXISTS (SELECT 1 FROM nm WHERE nm.line_station_id = st.line_station_id AND nm.n IS NOT NULL AND nm.n = ANY (f.names))
          OR (f.nameless AND ST_DWithin(f.geom::geography, st.geom, least(st.radius_m, 150))))
  UNION ALL
  -- 그 노선에 배정된 OSM 선로 가까이의 정차 위치·승강장
  SELECT st.line_station_id, f.osm_type, f.osm_id, 'line_stop', 3
    FROM st
    JOIN fn f ON f.kind IN ('stop_position', 'platform') AND st.geom IS NOT NULL
             AND ST_DWithin(f.geom::geography, st.geom, st.radius_m)
   WHERE st.auto
     AND (EXISTS (SELECT 1 FROM nm WHERE nm.line_station_id = st.line_station_id AND nm.n IS NOT NULL AND nm.n = ANY (f.names))
          OR (f.nameless AND ST_DWithin(f.geom::geography, st.geom, least(st.radius_m, 150))))
     AND EXISTS (SELECT 1 FROM osm.v_line_way w WHERE w.line_id = st.line_id AND ST_DWithin(w.geom::geography, f.geom::geography, 50))
  UNION ALL
  -- 역 묶음·역 종류 객체(이름·반경)
  SELECT st.line_station_id, f.osm_type, f.osm_id, CASE WHEN f.kind = 'stop_area' THEN 'stop_area' ELSE 'auto_name' END,
         CASE WHEN f.kind = 'stop_area' THEN 4 ELSE 5 END
    FROM st
    JOIN fn f ON f.kind IN ('station', 'halt', 'tram_stop', 'station_construction', 'station_proposed', 'station_disused', 'stop_area')
             AND st.geom IS NOT NULL AND ST_DWithin(f.geom::geography, st.geom, st.radius_m)
   WHERE st.auto
     AND EXISTS (SELECT 1 FROM nm WHERE nm.line_station_id = st.line_station_id AND nm.n IS NOT NULL AND nm.n = ANY (f.names))
)
SELECT DISTINCT ON (c.line_station_id, c.osm_type, c.osm_id)
       c.line_station_id, st.station_id, c.osm_type, c.osm_id, osm.feature_ref(c.osm_type, c.osm_id) AS ref, c.source, f.kind,
       coalesce(f.tags->>'name', f.tags->>'name:ko') AS name,
       CASE WHEN st.geom IS NULL THEN NULL ELSE round(ST_Distance(f.geom::geography, st.geom))::int END AS distance_m,
       f.geom
  FROM cand c
  JOIN st ON st.line_station_id = c.line_station_id
  JOIN osm.feature f ON f.osm_type = c.osm_type AND f.osm_id = c.osm_id
 WHERE NOT (osm.feature_ref(c.osm_type, c.osm_id) = ANY (st.exclude_refs))
 ORDER BY c.line_station_id, c.osm_type, c.osm_id, c.rk;

CREATE MATERIALIZED VIEW osm.mv_line_station_feature AS SELECT * FROM osm.v_line_station_feature_calc;
CREATE UNIQUE INDEX mv_line_station_feature_pk ON osm.mv_line_station_feature (line_station_id, osm_type, osm_id);
CREATE INDEX mv_line_station_feature_station_idx ON osm.mv_line_station_feature (station_id);
CREATE INDEX mv_line_station_feature_ref_idx ON osm.mv_line_station_feature (osm_type, osm_id);
CREATE VIEW osm.v_line_station_feature AS SELECT * FROM osm.mv_line_station_feature;

-- 역 그룹 대응 = 정거장 대응을 모은 것(같은 객체는 가장 강한 근거 하나, 거리는 역 그룹 대표점에서). 열은 0058 과 같음
CREATE OR REPLACE VIEW osm.v_station_feature_calc AS
SELECT DISTINCT ON (m.station_id, m.osm_type, m.osm_id)
       m.station_id, m.osm_type, m.osm_id, m.ref, m.source, m.kind, m.name,
       CASE WHEN sp.geom IS NULL THEN NULL ELSE round(ST_Distance(m.geom::geography, sp.geom))::int END AS distance_m,
       m.geom
  FROM osm.mv_line_station_feature m
  LEFT JOIN v_station_point sp ON sp.station_id = m.station_id
 ORDER BY m.station_id, m.osm_type, m.osm_id,
          CASE m.source WHEN 'map_ref' THEN 1 WHEN 'route_stop' THEN 2 WHEN 'line_stop' THEN 3 WHEN 'stop_area' THEN 4 ELSE 5 END;

-- ---------------------------------------------------------------- 10) 함수: 역 좌표 → 정거장 위치·역 그룹 대표점
-- 시점별 지도 역 점(0066): 역 그룹 대표점
CREATE OR REPLACE FUNCTION map_at_stations(y integer, stage_min text DEFAULT 'basic_plan', include_undated boolean DEFAULT false)
RETURNS TABLE(station_id text, name_ko text, status text, future boolean, plan_ids text[], kind text, approximate boolean, snapped boolean, geom geometry)
LANGUAGE sql STABLE SET search_path TO 'public', 'osm', 'pg_temp' AS $function$
  WITH ap AS (SELECT * FROM map_at_plans(y, stage_min, include_undated)),
  future_st AS (
    SELECT ps.station_id, array_agg(DISTINCT ps.plan_id) AS plan_ids
      FROM v_plan_station ps JOIN ap ON ap.plan_id = ps.plan_id
     GROUP BY ps.station_id
  )
  SELECT s.id, s.name_ko, st.status,
         (st.status NOT IN ('operating', 'suspended')) AS future,
         coalesce(f.plan_ids, '{}'), s.kind,
         sp.approximate,
         coalesce(ms.snapped, false) AS snapped,
         coalesce(ms.geom, sp.geom::geometry) AS geom
    FROM station s
    JOIN v_station_point sp ON sp.station_id = s.id AND sp.geom IS NOT NULL
    JOIN v_station_status st ON st.station_id = s.id
    LEFT JOIN future_st f ON f.station_id = s.id
    LEFT JOIN mv_map_station ms ON ms.station_id = s.id
   WHERE s.deleted_at IS NULL AND s.kind = 'station'
     AND (st.status IN ('operating', 'suspended', 'under_construction') OR f.station_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM line_station x JOIN line l ON l.id = x.line_id AND l.deleted_at IS NULL
                      WHERE x.station_id = s.id AND x.deleted_at IS NULL AND l.status = 'under_construction'))
$function$;

-- 노선 자체 선형 경유역(via_station_ids)·개략 선형: 역 그룹 대표점(V-H07)
CREATE OR REPLACE FUNCTION line_geometry_guard() RETURNS trigger
LANGUAGE plpgsql AS $function$
DECLARE missing text[];
BEGIN
  IF NEW.via_station_ids IS NOT NULL THEN
    SELECT array_agg(v) INTO missing FROM unnest(NEW.via_station_ids) v
     WHERE NOT EXISTS (SELECT 1 FROM v_station_point p WHERE p.station_id = v AND p.geom IS NOT NULL);
    IF missing IS NOT NULL THEN
      RAISE EXCEPTION 'V-H07: 노선 선형 경유역이 없거나 좌표가 없음: %', missing USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.kind = 'schematic' AND NEW.geom IS NULL THEN
    SELECT ST_Multi(ST_MakeLine(p.geom::geometry ORDER BY v.ord)) INTO NEW.geom
      FROM unnest(NEW.via_station_ids) WITH ORDINALITY AS v(id, ord)
      JOIN v_station_point p ON p.station_id = v.id;
  END IF;
  RETURN NEW;
END $function$;

-- 노선 구간 선형(0052): 정거장 위치(정확 좌표만 닻)
CREATE OR REPLACE FUNCTION public.line_section_geom(p_line_id text, p_from text, p_to text)
 RETURNS TABLE(geom geometry, anchors integer, gaps integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'osm', 'pg_temp'
AS $function$
  WITH ends AS (
    SELECT least(a.seq, b.seq) AS s0, greatest(a.seq, b.seq) AS s1, a.branch AS ba, b.branch AS bb
      FROM line_station a, line_station b
     WHERE a.id = p_from AND b.id = p_to AND a.id <> b.id
       AND a.line_id = p_line_id AND b.line_id = p_line_id
       AND a.deleted_at IS NULL AND b.deleted_at IS NULL
  ),
  anchor AS (
    SELECT x.seq, p.geom::geometry AS pt
      FROM ends
      JOIN line_station x ON x.line_id = p_line_id AND x.deleted_at IS NULL AND x.seq BETWEEN ends.s0 AND ends.s1
      JOIN station s ON s.id = x.station_id AND s.deleted_at IS NULL
      JOIN v_line_station_point p ON p.line_station_id = x.id   -- 정거장 위치(0072)
     WHERE p.geom IS NOT NULL
       AND (x.id IN (p_from, p_to)
            OR (x.status IN ('operating', 'suspended')
                AND p.coord_basis IS NULL
                AND (x.branch IS NULL OR x.branch IS NOT DISTINCT FROM ends.ba OR x.branch IS NOT DISTINCT FROM ends.bb)))
  ),
  pairs AS (
    SELECT seq, pt AS a, lead(pt) OVER (ORDER BY seq) AS b FROM anchor
  ),
  -- 노선 OSM 선형은 현재 지도 물리화 뷰(mv_map_line, OSM 수집 뒤 refresh_derived 로 갱신)에서, 구간 둘레만 잘라 쓴다
  box AS (
    SELECT ST_Expand(ST_Envelope(ST_Collect(pt)), 0.02) AS b FROM anchor
  ),
  parts AS (
    SELECT (ST_Dump(ST_LineMerge(ST_ClipByBox2D(m.geom, box.b)))).geom AS p
      FROM mv_map_line m, box
     WHERE m.line_id = p_line_id AND NOT m.is_construction AND m.geom && box.b
  ),
  seg AS (
    SELECT pr.seq, pr.a, pr.b, best.piece
      FROM pairs pr
      LEFT JOIN LATERAL (
        SELECT c.piece
          FROM (SELECT ST_LineSubstring(pt.p, least(f.fa, f.fb), greatest(f.fa, f.fb)) AS piece,
                       ST_Distance(pt.p::geography, pr.a::geography) + ST_Distance(pt.p::geography, pr.b::geography) AS d
                  FROM parts pt
                  CROSS JOIN LATERAL (SELECT ST_LineLocatePoint(pt.p, pr.a) AS fa, ST_LineLocatePoint(pt.p, pr.b) AS fb) f
                 -- 먼저 경위도로 거칠게(약 650m), 다음에 미터로
                 WHERE ST_DWithin(pt.p, pr.a, 0.006) AND ST_DWithin(pt.p, pr.b, 0.006)
                   AND ST_DWithin(pt.p::geography, pr.a::geography, 500)
                   AND ST_DWithin(pt.p::geography, pr.b::geography, 500)
                   AND f.fa <> f.fb) c
         -- 되돌아 나가는 조각(한 조각이 상·하행을 이어 돈 경우)은 버린다: 직선거리의 2.5배 + 2km 이하만
         WHERE ST_Length(c.piece::geography) <= 2.5 * ST_Distance(pr.a::geography, pr.b::geography) + 2000
         ORDER BY c.d
         LIMIT 1
      ) best ON true
     WHERE pr.b IS NOT NULL
  )
  SELECT ST_Multi(ST_CollectionExtract(ST_Collect(coalesce(seg.piece, ST_MakeLine(seg.a, seg.b)) ORDER BY seg.seq), 2))
           ::geometry(MultiLineString, 4326),
         (SELECT count(*) FROM anchor)::int,
         (count(*) FILTER (WHERE seg.piece IS NULL))::int
    FROM seg
$function$;

-- 시점별 지도 노선(0066): OSM 선형이 없는 운영 노선의 정거장 순서 직선은 정거장 위치로
CREATE OR REPLACE FUNCTION public.map_at_lines(y integer, stage_min text DEFAULT 'basic_plan'::text, include_undated boolean DEFAULT false)
 RETURNS TABLE(feature_id text, line_id text, plan_id text, name_ko text, status text, stage text, line_style text, color text, color_basis text, quality text, odbl boolean, delayed boolean, target_value text, target_precision text, passenger boolean, geom geometry)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'osm', 'pg_temp'
AS $function$
  WITH ap AS (SELECT * FROM map_at_plans(y, stage_min, include_undated)),
  hidden AS (   -- 반영 계획이 대체하는 노선(구간 지정 없는 경우만 통째로 숨김)
    SELECT pl.line_id FROM plan_line pl JOIN ap ON ap.plan_id = pl.plan_id
     WHERE pl.role = 'replaces' AND pl.from_line_station_id IS NULL AND pl.to_line_station_id IS NULL
  ),
  current_lines AS (   -- 현재 운영 중(휴업 포함) 노선: OSM 선형, 없으면 역 순서 직선
    SELECT 'line:' || l.id AS feature_id, l.id AS line_id, NULL::text AS plan_id, l.name_ko, l.status,
           NULL::text AS stage, 'solid'::text AS line_style, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END AS color_basis,
           CASE WHEN g.geom IS NOT NULL THEN 'osm' ELSE 'station_sequence' END AS quality,
           (g.geom IS NOT NULL) AS odbl, false AS delayed, NULL::text AS target_value, NULL::text AS target_precision,
           l.passenger_service AS passenger,
           coalesce(g.geom, (SELECT ST_Multi(ST_MakeLine(p.geom::geometry ORDER BY x.seq))
                               FROM line_station x JOIN v_line_station_point p ON p.line_station_id = x.id
                              WHERE x.line_id = l.id AND x.deleted_at IS NULL AND x.status IN ('operating', 'suspended')
                                AND p.geom IS NOT NULL AND x.branch IS NULL)) AS geom
      FROM line l
      LEFT JOIN osm.v_line_geometry g ON g.line_id = l.id AND NOT g.is_construction
     WHERE l.deleted_at IS NULL AND l.status IN ('operating', 'suspended')
       AND l.id NOT IN (SELECT line_id FROM hidden)
  ),
  links AS (   -- 반영 계획의 대표·미탈락 신설·연장 연결. 연장 구간 노선은 합칠 노선의 이름·색(없으면 구간 노선 것)
    SELECT pl.plan_id, pl.line_id, pl.role, l.status AS line_status,
           CASE WHEN pl.role = 'extends' AND pa.id IS NOT NULL THEN pa.name_ko ELSE l.name_ko END AS name_ko,
           CASE WHEN pl.role = 'extends' THEN coalesce(l.color, pa.color) ELSE l.color END AS line_color,
           row_number() OVER (PARTITION BY pl.plan_id ORDER BY pl.role = 'extends' DESC, pl.line_id) AS link_rn
      FROM ap
      JOIN plan_line pl ON pl.plan_id = ap.plan_id AND pl.role IN ('extends', 'new')
                       AND pl.is_representative AND pl.dropped_precision IS NULL
      JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
      LEFT JOIN line pa ON pa.id = l.parent_line_id AND pa.deleted_at IS NULL
  ),
  build AS (   -- 노선 선형이 있는 개통 전(착공 전·공사 중) 노선: 노선마다 따로. 첫 노선은 'plan:<계획>', 나머지는 'plan:<계획>:<노선>'
    SELECT k.*, s.quality, s.odbl, s.geom,
           row_number() OVER (PARTITION BY k.plan_id ORDER BY k.role = 'extends' DESC, k.line_id) AS rn
      FROM links k JOIN v_line_shape s ON s.line_id = k.line_id
     WHERE k.line_status IS NULL OR k.line_status = 'under_construction'
  ),
  upg AS (   -- 공사 단계 개량 계획의 대상 노선 OSM 공사 선형(0049 — v_plan_shape 와 같은 규칙)
    SELECT pl.plan_id, ST_Multi(ST_CollectionExtract(ST_Collect(g.geom), 2)) AS geom
      FROM ap
      JOIN plan_line pl ON pl.plan_id = ap.plan_id AND pl.role = 'upgrades'
      JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
      JOIN osm.v_line_geometry g ON g.line_id = pl.line_id AND g.is_construction
     WHERE EXISTS (SELECT 1 FROM v_plan_stage st WHERE st.plan_id = pl.plan_id AND st.stage = 'construction')
     GROUP BY pl.plan_id
  ),
  plan_features AS (
    -- (가) 노선 단위
    SELECT CASE WHEN b.rn = 1 THEN 'plan:' || b.plan_id ELSE 'plan:' || b.plan_id || ':' || b.line_id END AS feature_id,
           b.line_id, b.plan_id, b.name_ko, 'planned'::text AS status, ap.stage, ap.line_style,
           coalesce(b.line_color, p.color) AS color,
           CASE WHEN b.line_color IS NOT NULL THEN CASE WHEN b.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END AS color_basis,
           b.quality, b.odbl, ap.delayed, ap.target_value, ap.target_precision, true AS passenger, b.geom::geometry AS geom
      FROM build b JOIN ap ON ap.plan_id = b.plan_id JOIN plan p ON p.id = b.plan_id
    UNION ALL
    -- (나) 노선 선형이 없는 계획: 계획 선형(v_plan_shape) 하나. 이름·색은 첫 신설·연장 노선(없으면 계획)
    SELECT 'plan:' || ap.plan_id, k.line_id, ap.plan_id, coalesce(k.name_ko, ap.name_ko), 'planned'::text, ap.stage, ap.line_style,
           coalesce(k.line_color, p.color),
           CASE WHEN k.line_color IS NOT NULL THEN CASE WHEN k.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END,
           sh.quality, coalesce(sh.odbl, false), ap.delayed, ap.target_value, ap.target_precision, true, sh.geom::geometry
      FROM ap JOIN plan p ON p.id = ap.plan_id
      LEFT JOIN links k ON k.plan_id = ap.plan_id AND k.link_rn = 1
      LEFT JOIN v_plan_shape sh ON sh.plan_id = ap.plan_id
     WHERE NOT EXISTS (SELECT 1 FROM build b WHERE b.plan_id = ap.plan_id)
    UNION ALL
    -- (다) 노선 단위로 그린 계획의 기존 노선 구간(개량·선로 공용, 0052): 이름·색·line_id 는 첫 노선(가)과 같게
    SELECT 'plan:' || ap.plan_id || ':' || sec.line_id, b.line_id, ap.plan_id, b.name_ko, 'planned'::text, ap.stage, ap.line_style,
           coalesce(b.line_color, p.color),
           CASE WHEN b.line_color IS NOT NULL THEN CASE WHEN b.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END,
           'osm_existing'::text, true, ap.delayed, ap.target_value, ap.target_precision, true, sec.geom::geometry
      FROM ap JOIN plan p ON p.id = ap.plan_id
      JOIN build b ON b.plan_id = ap.plan_id AND b.rn = 1
      JOIN v_plan_line_section sec ON sec.plan_id = ap.plan_id
    UNION ALL
    -- (마) 노선 단위로 그린 공사 단계 개량 계획의 대상 노선 공사 선형
    SELECT 'plan:' || ap.plan_id || ':upgrade', b.line_id, ap.plan_id, b.name_ko, 'planned'::text, ap.stage, ap.line_style,
           coalesce(b.line_color, p.color),
           CASE WHEN b.line_color IS NOT NULL THEN CASE WHEN b.role = 'extends' THEN 'extends_line' ELSE 'line' END
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END,
           'osm_construction'::text, true, ap.delayed, ap.target_value, ap.target_precision, true, u.geom::geometry
      FROM ap JOIN plan p ON p.id = ap.plan_id
      JOIN build b ON b.plan_id = ap.plan_id AND b.rn = 1
      JOIN upg u ON u.plan_id = ap.plan_id
  ),
  construction_lines AS (
    -- 공사 중이 아닌 노선(운영 중 노선의 개량 공사 등)의 OSM 공사 선형: 그 시점에 반영된 계획 선으로 그려지지 않으면 공사 중으로
    SELECT 'line:' || l.id || ':construction', l.id, NULL::text, l.name_ko, 'under_construction'::text,
           NULL::text, 'solid'::text, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END,
           'osm'::text, true, false, NULL::text, NULL::text, l.passenger_service, g.geom
      FROM line l
      JOIN osm.v_line_geometry g ON g.line_id = l.id AND g.is_construction
     WHERE l.deleted_at IS NULL AND l.status IS DISTINCT FROM 'under_construction'
       AND l.id NOT IN (SELECT line_id FROM hidden)
       AND NOT EXISTS (SELECT 1 FROM build b WHERE b.line_id = l.id)
       -- 반영 계획이 이 운영 노선을 신설·연장으로 가리키면 그 공사 선로는 계획 선(v_plan_shape)으로 그린다(0067 — GTX-A)
       AND NOT EXISTS (SELECT 1 FROM links k WHERE k.line_id = l.id)
    UNION ALL
    -- 공사 중 노선: 노선 선형(v_line_shape — OSM 공사 ∪ 자체 OSM 밖, 없으면 자체 선형). 반영된 계획 선으로 그려지면 뺀다
    SELECT 'line:' || l.id || ':construction', l.id,
           (SELECT pl.plan_id FROM plan_line pl JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
             WHERE pl.line_id = l.id AND pl.role IN ('new', 'extends') ORDER BY pl.plan_id LIMIT 1),
           l.name_ko, 'under_construction'::text,
           NULL::text, 'solid'::text, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END,
           CASE WHEN s.quality = 'osm_construction' THEN 'osm' ELSE s.quality END, s.odbl, false, NULL::text, NULL::text,
           l.passenger_service, s.geom::geometry
      FROM line l JOIN v_line_shape s ON s.line_id = l.id
     WHERE l.deleted_at IS NULL AND l.status = 'under_construction'
       AND l.id NOT IN (SELECT line_id FROM hidden)
       AND NOT EXISTS (SELECT 1 FROM build b WHERE b.line_id = l.id)
  )
  SELECT * FROM current_lines WHERE geom IS NOT NULL
  UNION ALL
  SELECT * FROM construction_lines WHERE geom IS NOT NULL
  UNION ALL
  SELECT * FROM plan_features WHERE geom IS NOT NULL
$function$;

-- ---------------------------------------------------------------- 11) 파생 갱신(0066): 정거장 지도 점 → 역 그룹 점 → 운행 계통, 정거장 OSM → 역 그룹 OSM
CREATE OR REPLACE FUNCTION refresh_derived() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_search;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_stop;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_station;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_line;
  -- 운행 계통 선형은 정거장 점(mv_map_stop)을 쓴다 → 그 뒤
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_service_segment;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_service_geometry;
  -- 정거장 ↔ OSM 객체(0072) → 역 그룹 대응(0059)
  REFRESH MATERIALIZED VIEW CONCURRENTLY osm.mv_line_station_feature;
  REFRESH MATERIALIZED VIEW CONCURRENTLY osm.mv_station_feature;
  -- 노선 자체 선형의 OSM 밖 부분(0064) — 기존 노선 구간(mv_map_line)을 쓴다 → 그 뒤
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_line_own_gap;
  -- 목록 요약(0062·0066): 노선 선형 → 계획 선형(노선 선형의 합)
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_line_shape_quality;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_plan_shape_quality;
  REFRESH MATERIALIZED VIEW CONCURRENTLY osm.mv_line_geometry_kind;
END $$;

-- ---------------------------------------------------------------- 12) 역 그룹의 옛 칸·표 지우기(값은 위에서 정거장으로 옮겼다)
DROP TABLE station_osm_map;
ALTER TABLE station
  DROP CONSTRAINT station_geom_source_chk,
  DROP CONSTRAINT station_coord_basis_chk2,
  DROP CONSTRAINT station_same_as_self_chk,
  DROP CONSTRAINT station_geom_bbox_chk,
  DROP COLUMN geom,
  DROP COLUMN coord_source,
  DROP COLUMN coord_basis,
  DROP COLUMN coord_query,
  DROP COLUMN coord_same_as_id,
  DROP COLUMN coord_note,
  DROP COLUMN address_road,
  DROP COLUMN address_jibun;

-- 물리화 뷰 채우기(새로 만든 것은 WITH DATA 로 이미 찼다 — 역 그룹 OSM 대응은 새 계산으로)
REFRESH MATERIALIZED VIEW osm.mv_station_feature;
