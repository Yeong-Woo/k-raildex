-- 0001: 기준선 — 2026-12-03 까지의 마이그레이션 0001~0092 를 적용한 스키마 한 벌(품질 검토 S-7).
-- scripts/make-baseline.ts 가 만들었다(PostGIS 컨테이너에서 0001~0092 를 적용한 뒤 pg_dump). 손으로 고치지 않는다 — 새 변경은 0002~ 로.
-- 옛 파일은 git 이력에 있다. 이미 0092 까지 적용된 DB 는 러너가 이 파일을 적용된 것으로 기록만 한다(src/migrate.ts).



SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', 'public, osm', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

CREATE SCHEMA ingest;

CREATE SCHEMA osm;

CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;

COMMENT ON EXTENSION pg_stat_statements IS 'track planning and execution statistics of all SQL statements executed';

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';

CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;

COMMENT ON EXTENSION postgis IS 'PostGIS geometry and geography spatial types and functions';

CREATE FUNCTION osm.feature_ref(t character, id bigint) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT t || id::text $$;

CREATE FUNCTION osm.is_old_way(tags jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT coalesce(tags->>'railway' IN ('disused', 'abandoned', 'razed', 'dismantled'),
                  tags ? 'disused:railway' OR tags ? 'abandoned:railway')
$$;

CREATE FUNCTION osm.is_proposed_way(tags jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT coalesce(tags->>'railway' = 'proposed', tags ? 'proposed:railway')
$$;

CREATE FUNCTION osm.is_ref_array(a text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $_$ SELECT coalesce(bool_and(x ~ '^[nwr][0-9]+$'), true) FROM unnest(a) AS x $_$;

CREATE FUNCTION osm.norm_name(t text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $_$
  SELECT nullif(regexp_replace(regexp_replace(lower(t), '\s*\([^)]*\)\s*$', ''), '[[:space:]~∼〜·ㆍ-]', '', 'g'), '')
$_$;

CREATE FUNCTION osm.norm_station_name(t text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $_$ SELECT nullif(regexp_replace(osm.norm_name(t), '(역|신호장|신호소|조차장)$', ''), '') $_$;

CREATE FUNCTION public.areas_normalize(a text[], force_national boolean DEFAULT false) RETURNS text[]
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'osm', 'pg_temp'
    AS $$
  WITH x AS (SELECT DISTINCT unnest(a) AS code)
  SELECT CASE WHEN count(*) FILTER (WHERE x.code <> 'national') = 0 AND NOT force_national THEN '{}'::text[]
    ELSE (SELECT array_agg(r.code ORDER BY r.ord) FROM ref_area r
           WHERE (r.code IN (SELECT code FROM x) AND r.code <> 'national')
              OR (r.code = 'national' AND (force_national OR (SELECT count(*) FROM x WHERE code <> 'national') >= 3)))
    END
  FROM x
$$;

CREATE FUNCTION public.attachment_public_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.is_public AND NEW.document_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM document WHERE id = NEW.document_id AND publishable AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'V-H15: 공개 첨부의 문서 % 가 공개 가능(publishable)이 아님', NEW.document_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.cascade_line_deleted() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    UPDATE line_station SET deleted_at = NEW.deleted_at, deleted_by = NEW.deleted_by,
           delete_reason = coalesce(delete_reason, '노선과 함께 삭제')
     WHERE line_id = NEW.id AND deleted_at IS NULL;
  ELSIF NEW.deleted_at IS NULL AND OLD.deleted_at IS NOT NULL THEN
    UPDATE line_station SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL
     WHERE line_id = NEW.id AND deleted_at = OLD.deleted_at;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION public.display_name(base text, suffix text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $_$
  WITH o AS (
    SELECT base ~ '\s*\(구\)$' AS old, regexp_replace(base, '\s*\(구\)$', '') AS b
  ), p AS (
    SELECT o.old, o.b, coalesce(substring(o.b FROM '^(.*?)\s*\([^()]*\)$'), o.b) AS core,
           coalesce(substring(o.b FROM '(\s*\([^()]*\))$'), '') AS tail
      FROM o
  )
  SELECT CASE WHEN base IS NULL OR base = '' THEN base
              ELSE CASE WHEN p.old THEN '(구)' ELSE '' END ||
                   CASE WHEN suffix = '역' AND (right(p.core, 1) = '역' OR p.core LIKE '%정거장%' OR p.core ~ '^[A-Z]{1,3}[0-9]+$')
                        THEN p.b ELSE p.core || suffix || p.tail END END
    FROM p
$_$;

CREATE FUNCTION public.display_name_full(base text, full_name text, suffix text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT CASE WHEN full_name IS NULL THEN NULL
              WHEN base <> '' AND left(full_name, length(base)) = base
                THEN public.display_name(base, suffix) || substr(full_name, length(base) + 1)
              ELSE full_name END
$$;

CREATE FUNCTION public.document_publishable_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.publishable AND NEW.kind = 'figure_crop' AND EXISTS (
       SELECT 1 FROM document p WHERE p.id = NEW.parent_document_id AND p.license_class IN ('kogl_3', 'kogl_4')) THEN
    RAISE EXCEPTION '변경 금지 라이선스 원본에서 잘라 낸 그림은 공개할 수 없음(%)', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.publishable AND NOT NEW.publishable AND EXISTS (
       SELECT 1 FROM entity_attachment a WHERE a.document_id = NEW.id AND a.is_public AND a.deleted_at IS NULL) THEN
    RAISE EXCEPTION '공개 첨부가 쓰는 문서 % 를 비공개로 바꿀 수 없음 — 첨부를 먼저 비공개로', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.entity_type_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE t text;
BEGIN
  SELECT type INTO t FROM entity WHERE id = NEW.id;
  IF t IS DISTINCT FROM TG_ARGV[0] THEN
    RAISE EXCEPTION 'entity_type_guard: % 는 entity 유형 % 가 아님(실제 %)', NEW.id, TG_ARGV[0], coalesce(t, '없음')
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.event_slug(type text, target text, date_value text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT regexp_replace(lower('evt-' || type || '-' || regexp_replace(target, '^(line|stn|svc|plan)-', '') || '-' || coalesce(date_value, 'unknown')),
                        '[^a-z0-9-]', '-', 'g')
$$;

CREATE FUNCTION public.fuzzy_from(v text, p text) RETURNS date
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT CASE
    WHEN v IS NULL OR p IS NULL OR p = 'unknown' OR NOT fuzzy_valid(v, p) THEN NULL
    WHEN p = 'day'   THEN make_date(substr(v,1,4)::int, substr(v,6,2)::int, substr(v,9,2)::int)
    WHEN p = 'month' THEN make_date(substr(v,1,4)::int, substr(v,6,2)::int, 1)
    WHEN p = 'half'  THEN make_date(substr(v,1,4)::int, CASE WHEN right(v,1) = '1' THEN 1 ELSE 7 END, 1)
    WHEN p = 'year'  THEN make_date(v::int, 1, 1)
  END
$$;

CREATE FUNCTION public.fuzzy_to(v text, p text) RETURNS date
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT CASE
    WHEN v IS NULL OR p IS NULL OR p = 'unknown' OR NOT fuzzy_valid(v, p) THEN NULL
    WHEN p = 'day'   THEN make_date(substr(v,1,4)::int, substr(v,6,2)::int, substr(v,9,2)::int)
    WHEN p = 'month' THEN (make_date(substr(v,1,4)::int, substr(v,6,2)::int, 1) + interval '1 month - 1 day')::date
    WHEN p = 'half'  THEN CASE WHEN right(v,1) = '1' THEN make_date(substr(v,1,4)::int, 6, 30) ELSE make_date(substr(v,1,4)::int, 12, 31) END
    WHEN p = 'year'  THEN make_date(v::int, 12, 31)
  END
$$;

CREATE FUNCTION public.fuzzy_valid(v text, p text) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
    AS $_$
DECLARE y int; m int; d int;
BEGIN
  IF p IS NULL THEN RETURN v IS NULL; END IF;
  IF p = 'unknown' THEN RETURN v IS NULL; END IF;
  IF v IS NULL THEN RETURN false; END IF;
  IF p = 'day' THEN
    IF v !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN false; END IF;
    y := substr(v,1,4)::int; m := substr(v,6,2)::int; d := substr(v,9,2)::int;
    IF m < 1 OR m > 12 OR d < 1 THEN RETURN false; END IF;
    RETURN d <= extract(day FROM (make_date(y, m, 1) + interval '1 month - 1 day'))::int AND y BETWEEN 1800 AND 2200;
  ELSIF p = 'month' THEN
    IF v !~ '^\d{4}-\d{2}$' THEN RETURN false; END IF;
    m := substr(v,6,2)::int;
    RETURN m BETWEEN 1 AND 12 AND substr(v,1,4)::int BETWEEN 1800 AND 2200;
  ELSIF p = 'half' THEN
    RETURN v ~ '^\d{4}-H[12]$' AND substr(v,1,4)::int BETWEEN 1800 AND 2200;
  ELSIF p = 'year' THEN
    RETURN v ~ '^\d{4}$' AND v::int BETWEEN 1800 AND 2200;
  END IF;
  RETURN false;
END $_$;

CREATE FUNCTION public.hangul_chosung(s text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT string_agg(
    CASE WHEN ascii(c) BETWEEN 44032 AND 55203
      THEN substr('ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ', (ascii(c) - 44032) / 588 + 1, 1)
      ELSE c END, '' ORDER BY i)
  FROM unnest(regexp_split_to_array(s, '')) WITH ORDINALITY AS t(c, i)
$$;

CREATE FUNCTION public.line_geometry_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
END $$;

CREATE FUNCTION public.line_section_geom(p_line_id text, p_from text, p_to text) RETURNS TABLE(geom public.geometry, anchors integer, gaps integer)
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'osm', 'pg_temp'
    AS $$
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
$$;

CREATE FUNCTION public.map_at_line_links(y integer, stage_min text DEFAULT 'basic_plan'::text, include_undated boolean DEFAULT false) RETURNS TABLE(line_id text, plan_id text, role text, seg_from text, seg_to text, stage text, line_style text, delayed boolean, target_value text, target_precision text, target_from date)
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'osm', 'pg_temp'
    AS $$
  WITH ap AS (SELECT * FROM map_at_plans(y, stage_min, include_undated)),
  lk AS (   -- 미개통 노선(운영·휴업·폐지가 아닌 것)과 운영 중 노선의 대표·미탈락 신설·연장 연결
    SELECT pl.line_id, pl.plan_id, pl.role, pl.from_line_station_id AS f, pl.to_line_station_id AS t, s.stage
      FROM plan_line pl
      JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
      JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
      LEFT JOIN v_plan_stage s ON s.plan_id = pl.plan_id
     WHERE pl.role IN ('new', 'extends') AND pl.is_representative AND pl.dropped_precision IS NULL
  ),
  inc AS (   -- 그 시점에 반영되는 계획의 연결(map_at_plans 와 같은 조건)
    SELECT k.line_id, k.plan_id, k.role, k.f, k.t, ap.stage, ap.line_style, ap.delayed, ap.target_value, ap.target_precision, ap.target_from
      FROM lk k JOIN ap ON ap.plan_id = k.plan_id
  ),
  seg AS (   -- 구간이 지정된 연결: 구간마다 따로(ML-5)
    SELECT * FROM inc WHERE f IS NOT NULL AND t IS NOT NULL
  ),
  whole AS (   -- 구간이 없는 연결: 노선 전체를 개통 목표가 가장 이른 계획으로(ML-5)
    SELECT DISTINCT ON (i.line_id) i.*
      FROM inc i WHERE i.f IS NULL OR i.t IS NULL
     ORDER BY i.line_id, i.target_from NULLS LAST, plan_stage_progress(i.stage) DESC, i.plan_id
  ),
  nostage AS (   -- 단계가 없는 계획의 노선 · 계획에 연결되지 않은 미개통 노선: "목표 미정" 칸, 가장 낮은 단계로(ML-4)
    SELECT l.id AS line_id,
           (SELECT k.plan_id FROM lk k WHERE k.line_id = l.id AND k.stage IS NULL ORDER BY k.plan_id LIMIT 1) AS plan_id,
           (SELECT k.role FROM lk k WHERE k.line_id = l.id AND k.stage IS NULL ORDER BY k.plan_id LIMIT 1) AS role
      FROM line l
     WHERE l.deleted_at IS NULL AND l.status IS NULL
       AND include_undated AND plan_stage_progress(stage_min) <= 0
       AND NOT EXISTS (SELECT 1 FROM lk k WHERE k.line_id = l.id AND k.stage IS NOT NULL)
  )
  SELECT line_id, plan_id, role, f, t, stage, line_style, delayed, target_value, target_precision, target_from FROM seg
  UNION ALL
  SELECT line_id, plan_id, role, NULL, NULL, stage, line_style, delayed, target_value, target_precision, target_from FROM whole
  UNION ALL
  SELECT line_id, plan_id, role, NULL, NULL, NULL, 'dashed_thin', false, NULL, NULL, NULL FROM nostage
$$;

CREATE FUNCTION public.map_at_lines(y integer, stage_min text DEFAULT 'basic_plan'::text, include_undated boolean DEFAULT false) RETURNS TABLE(feature_id text, line_id text, plan_id text, name_ko text, status text, stage text, line_style text, color text, color_basis text, quality text, odbl boolean, delayed boolean, target_value text, target_precision text, passenger boolean, geom public.geometry)
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'osm', 'pg_temp'
    AS $$
  WITH ap AS (SELECT * FROM map_at_plans(y, stage_min, include_undated)),
  hidden AS (   -- 반영 계획이 대체하는 노선(구간 지정 없는 경우만 통째로 숨김)
    SELECT pl.line_id FROM plan_line pl JOIN ap ON ap.plan_id = pl.plan_id
     WHERE pl.role = 'replaces' AND pl.from_line_station_id IS NULL AND pl.to_line_station_id IS NULL
  ),
  lk AS (SELECT * FROM map_at_line_links(y, stage_min, include_undated)),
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
  future_lines AS (   -- 미개통 노선(착공 전·공사 중) 가운데 그 시점에 반영된 것: 노선 선형(구간이면 구간 선형), 선 모양은 계획 단계
    SELECT 'line:' || l.id || CASE WHEN k.seg_from IS NOT NULL THEN ':' || k.plan_id ELSE '' END AS feature_id,
           l.id AS line_id, k.plan_id, l.name_ko, 'planned'::text AS status, k.stage, k.line_style,
           coalesce(l.color, CASE WHEN k.role = 'extends' OR k.role IS NULL THEN pa.color END, p.color) AS color,
           CASE WHEN l.color IS NOT NULL THEN 'line'
                WHEN (k.role = 'extends' OR k.role IS NULL) AND pa.color IS NOT NULL THEN 'extends_line'
                WHEN p.color IS NOT NULL THEN 'official'
                ELSE 'stage' END AS color_basis,
           s.quality, s.odbl, k.delayed, k.target_value, k.target_precision, coalesce(l.passenger_service, true) AS passenger,
           CASE WHEN k.seg_from IS NOT NULL THEN (SELECT sg.geom FROM line_section_geom(l.id, k.seg_from, k.seg_to) sg)
                ELSE s.geom::geometry END AS geom
      FROM lk k
      JOIN line l ON l.id = k.line_id AND l.deleted_at IS NULL AND (l.status IS NULL OR l.status = 'under_construction')
      JOIN v_line_shape s ON s.line_id = l.id
      LEFT JOIN line pa ON pa.id = l.parent_line_id AND pa.deleted_at IS NULL
      LEFT JOIN plan p ON p.id = k.plan_id
     WHERE l.id NOT IN (SELECT line_id FROM hidden)
  ),
  construction_lines AS (
    -- 운영 중 노선의 OSM 공사 선형(일부 구간 개통 뒤 남은 구간·개량 공사): 반영된 신설·연장 계획이 있으면 그 단계 모양, 없으면 공사 중
    SELECT 'line:' || l.id || ':construction', l.id, k.plan_id, l.name_ko,
           CASE WHEN k.plan_id IS NULL THEN 'under_construction' ELSE 'planned' END,
           k.stage, coalesce(k.line_style, 'solid'), l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END,
           'osm'::text, true, coalesce(k.delayed, false), k.target_value, k.target_precision, l.passenger_service, g.geom
      FROM line l
      JOIN osm.v_line_geometry g ON g.line_id = l.id AND g.is_construction
      LEFT JOIN lk k ON k.line_id = l.id AND k.seg_from IS NULL
     WHERE l.deleted_at IS NULL AND l.status IS DISTINCT FROM 'under_construction' AND l.status IS NOT NULL
       AND l.status NOT IN ('closed', 'abandoned')
       AND l.id NOT IN (SELECT line_id FROM hidden)
    UNION ALL
    -- 공사 중 노선: 어느 시점에도 보인다(2026-11-25). 반영된 계획 선(future_lines)으로 그려지면 뺀다
    SELECT 'line:' || l.id || ':construction', l.id, NULL::text, l.name_ko, 'under_construction'::text,
           NULL::text, 'solid'::text, l.color, CASE WHEN l.color IS NULL THEN 'status' ELSE 'line' END,
           CASE WHEN s.quality = 'osm_construction' THEN 'osm' ELSE s.quality END, s.odbl, false, NULL::text, NULL::text,
           l.passenger_service, s.geom::geometry
      FROM line l JOIN v_line_shape s ON s.line_id = l.id
     WHERE l.deleted_at IS NULL AND l.status = 'under_construction'
       AND l.id NOT IN (SELECT line_id FROM hidden)
       AND NOT EXISTS (SELECT 1 FROM lk k WHERE k.line_id = l.id AND k.seg_from IS NULL)
  )
  SELECT * FROM current_lines WHERE geom IS NOT NULL
  UNION ALL
  SELECT * FROM construction_lines WHERE geom IS NOT NULL
  UNION ALL
  SELECT * FROM future_lines WHERE geom IS NOT NULL
$$;

CREATE FUNCTION public.map_at_plans(y integer, stage_min text DEFAULT 'basic_plan'::text, include_undated boolean DEFAULT false) RETURNS TABLE(plan_id text, name_ko text, stage text, line_style text, target_value text, target_precision text, target_from date, delayed boolean, undated boolean)
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'osm', 'pg_temp'
    AS $$
  SELECT p.id, p.name_ko, s.stage, map_line_style(s.stage),
         t.value, t.precision, t.date_from,
         (t.date_to IS NOT NULL AND t.date_to < current_date) AS delayed,
         (t.plan_id IS NULL OR t.date_from IS NULL) AS undated
    FROM plan p
    JOIN v_plan_stage s ON s.plan_id = p.id
    LEFT JOIN v_plan_target_open t ON t.plan_id = p.id
   WHERE p.deleted_at IS NULL
     AND s.stage IS NOT NULL
     AND s.stage NOT IN ('opened', 'abandoned', 'dormant')
     AND plan_stage_progress(s.stage) >= plan_stage_progress(stage_min)
     AND (
       -- 개통 예정 연도가 y 이하(y NULL = 전부)
       (t.date_from IS NOT NULL AND (y IS NULL OR extract(year FROM t.date_from) <= y))
       -- 예정이 지났는데 미개통(지연) → 현재 연도 이후 어느 시점에도 보인다
       OR (t.date_to IS NOT NULL AND t.date_to < current_date AND (y IS NULL OR y >= extract(year FROM current_date)))
       -- 목표 미정: 요청할 때만("목표 미정" 칸)
       OR (include_undated AND (t.plan_id IS NULL OR t.date_from IS NULL))
     )
$$;

CREATE FUNCTION public.map_at_stations(y integer, stage_min text DEFAULT 'basic_plan'::text, include_undated boolean DEFAULT false) RETURNS TABLE(station_id text, name_ko text, status text, future boolean, plan_ids text[], kind text, approximate boolean, snapped boolean, geom public.geometry)
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'osm', 'pg_temp'
    AS $$
  WITH ap AS (SELECT * FROM map_at_plans(y, stage_min, include_undated)),
  lk AS (SELECT * FROM map_at_line_links(y, stage_min, include_undated)),
  line_st AS (
    SELECT x.station_id, k.plan_id
      FROM lk k
      JOIN line l ON l.id = k.line_id AND l.deleted_at IS NULL AND (l.status IS NULL OR l.status = 'under_construction')
      JOIN line_station x ON x.line_id = k.line_id AND x.deleted_at IS NULL AND x.status IS DISTINCT FROM 'closed'
      LEFT JOIN line_station a ON a.id = k.seg_from
      LEFT JOIN line_station b ON b.id = k.seg_to
     WHERE k.seg_from IS NULL OR x.seq BETWEEN least(a.seq, b.seq) AND greatest(a.seq, b.seq)
  ),
  future_st AS (
    SELECT q.station_id, array_remove(array_agg(DISTINCT q.plan_id), NULL) AS plan_ids
      FROM (SELECT ps.station_id, ps.plan_id FROM v_plan_station ps JOIN ap ON ap.plan_id = ps.plan_id
            UNION ALL SELECT station_id, plan_id FROM line_st) q
     GROUP BY q.station_id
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
$$;

CREATE FUNCTION public.map_line_style(stage text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT CASE WHEN plan_stage_progress(stage) >= 9 THEN 'solid'          -- 착공·시운전
              WHEN plan_stage_progress(stage) >= 5 THEN 'dashed_bold'    -- 기본계획~실시설계
              ELSE 'dashed_thin' END
$$;

CREATE FUNCTION public.plan_current_stage(pid text) RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public', 'osm', 'pg_temp'
    AS $$
DECLARE e record; best integer := -1; cur text := NULL; ov text;
BEGIN
  SELECT stage_override INTO ov FROM plan WHERE id = pid;
  IF ov IS NOT NULL THEN RETURN ov; END IF;
  FOR e IN SELECT stage, kind FROM plan_stage_event WHERE plan_id = pid
            ORDER BY date_from NULLS LAST,
                     CASE WHEN kind = 'dormant' OR (kind = 'reached' AND stage IN ('abandoned', 'dormant')) THEN 1 ELSE 0 END,
                     plan_stage_progress(stage), id LOOP
    IF e.kind = 'reached' THEN
      IF e.stage = 'abandoned' THEN
        cur := 'abandoned';
      ELSIF e.stage = 'dormant' THEN
        cur := 'dormant';
      ELSE
        best := greatest(best, plan_stage_progress(e.stage));
        cur := plan_stage_at(best);
      END IF;
    ELSIF e.kind = 'withdrawn' THEN
      best := greatest(plan_stage_progress(e.stage) - 1, 0);
      cur := plan_stage_at(best);
    ELSIF e.kind = 'dormant' THEN
      cur := 'dormant';
    END IF;
  END LOOP;
  RETURN cur;
END $$;

CREATE FUNCTION public.plan_stage_at(p integer) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT (ARRAY['concept','plan_listed','prefeasibility','feasibility','strategic_eia','basic_plan',
                'basic_design','eia','detail_design','construction','trial_run','opened'])[p + 1]
$$;

CREATE FUNCTION public.plan_stage_progress(s text) RETURNS integer
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  SELECT CASE s
    WHEN 'concept' THEN 0 WHEN 'plan_listed' THEN 1 WHEN 'prefeasibility' THEN 2 WHEN 'feasibility' THEN 3
    WHEN 'strategic_eia' THEN 4 WHEN 'basic_plan' THEN 5 WHEN 'basic_design' THEN 6 WHEN 'eia' THEN 7
    WHEN 'detail_design' THEN 8 WHEN 'construction' THEN 9 WHEN 'trial_run' THEN 10 WHEN 'opened' THEN 11
    ELSE -1 END
$$;

CREATE FUNCTION public.rail_class_rank(rail_class text) RETURNS integer
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT CASE rail_class WHEN 'high_speed' THEN 0 WHEN 'conventional' THEN 1 WHEN 'urban' THEN 2 ELSE 3 END
$$;

CREATE FUNCTION public.refresh_derived() RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_search;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_stop;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_station;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_map_line;
  -- 운행 노선 선형은 정거장 점(mv_map_stop)을 쓴다 → 그 뒤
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
  -- 계획 통계(0087)
  ANALYZE mv_search, mv_map_stop, mv_map_station, mv_map_line, mv_service_segment, mv_service_geometry, osm.mv_line_station_feature, osm.mv_station_feature, mv_line_own_gap, mv_line_shape_quality, mv_plan_shape_quality, osm.mv_line_geometry_kind;
END $$;

CREATE FUNCTION public.refresh_trip_path() RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_ends;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_path;
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_trip_superseded;
  ANALYZE mv_trip_ends, mv_trip_path, mv_trip_superseded;
END $$;

CREATE FUNCTION public.stop_name_suffix(korail_class text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT CASE korail_class WHEN 'yard' THEN '조차장' WHEN 'signal_station' THEN '신호장' WHEN 'signal_post' THEN '신호소' ELSE '역' END
$$;

CREATE FUNCTION public.stop_name_suffix_rank(suffix text) RETURNS integer
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT CASE suffix WHEN '역' THEN 0 WHEN '조차장' THEN 1 WHEN '신호장' THEN 2 WHEN '신호소' THEN 3 ELSE 9 END
$$;

CREATE FUNCTION public.stop_status_rank(status text) RETURNS integer
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT CASE status WHEN 'operating' THEN 0 WHEN 'suspended' THEN 1 WHEN 'under_construction' THEN 2
                     WHEN 'planned' THEN 3 WHEN 'closed' THEN 4 ELSE 5 END
$$;

CREATE FUNCTION public.sync_entity_deleted() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    UPDATE entity SET deleted_at = NEW.deleted_at WHERE id = NEW.id;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION public.tc_plan_ref_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM plan_program WHERE id = NEW.program_id AND kind = 'transfer_center') THEN
    RAISE EXCEPTION 'V-H03: 환승센터 반영 내역의 상위 계획 % 는 kind transfer_center 가 아님', NEW.program_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.touch_meta() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END $$;

CREATE FUNCTION public.touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE FUNCTION public.trips_for_day_type(day_type text) RETURNS SETOF bigint
    LANGUAGE sql STABLE
    AS $$
  SELECT t.id FROM train_trip t
    JOIN v_trip_current c ON c.trip_id = t.id
   WHERE t.days & CASE day_type WHEN 'weekday' THEN 31 WHEN 'saturday' THEN 32 WHEN 'holiday' THEN 192 ELSE 0 END <> 0
$$;

CREATE FUNCTION public.trips_on(d date) RETURNS SETOF bigint
    LANGUAGE sql STABLE
    AS $$
  SELECT t.id FROM train_trip t
    JOIN timetable_edition e ON e.id = t.edition_id
   WHERE e.valid_from <= d AND (e.valid_to IS NULL OR e.valid_to >= d)
     AND t.days & (1 << (extract(isodow FROM d)::int - 1)) <> 0
$$;

SET default_tablespace = '';

SET default_table_access_method = heap;

CREATE TABLE ingest.api_call (
    id bigint NOT NULL,
    endpoint_id text NOT NULL,
    params jsonb NOT NULL,
    called_at timestamp with time zone DEFAULT now() NOT NULL,
    origin text NOT NULL,
    status integer,
    elapsed_ms integer,
    result_code text,
    result_message text,
    response_body bytea,
    response_sha256 text,
    snapshot_document_id uuid,
    CONSTRAINT api_call_origin_chk CHECK ((origin = ANY (ARRAY['admin'::text, 'importer'::text, 'agent'::text])))
);

ALTER TABLE ingest.api_call ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ingest.api_call_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ingest.api_endpoint (
    id text NOT NULL,
    provider text NOT NULL,
    name_ko text NOT NULL,
    method text DEFAULT 'GET'::text NOT NULL,
    base_url text NOT NULL,
    params jsonb DEFAULT '[]'::jsonb NOT NULL,
    key_param text,
    key_env text,
    response_format text NOT NULL,
    rows_path text,
    paging jsonb,
    daily_limit integer,
    external_system text,
    source_id text,
    doc_url text,
    note text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT api_endpoint_base_url_check CHECK ((base_url ~ '^https?://'::text)),
    CONSTRAINT api_endpoint_daily_limit_check CHECK ((daily_limit > 0)),
    CONSTRAINT api_endpoint_id_check CHECK ((id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text)),
    CONSTRAINT api_endpoint_method_check CHECK ((method = ANY (ARRAY['GET'::text, 'POST'::text]))),
    CONSTRAINT api_endpoint_provider_chk CHECK ((provider = ANY (ARRAY['data_go_kr'::text, 'kric'::text, 'tago'::text, 'vworld'::text, 'seoul_open'::text, 'law_go_kr'::text, 'other'::text]))),
    CONSTRAINT api_endpoint_response_format_chk CHECK ((response_format = ANY (ARRAY['xml'::text, 'json'::text])))
);

CREATE TABLE ingest.api_preset (
    id bigint NOT NULL,
    endpoint_id text NOT NULL,
    name text NOT NULL,
    params jsonb NOT NULL
);

ALTER TABLE ingest.api_preset ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ingest.api_preset_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ingest.config (
    task text NOT NULL,
    key text NOT NULL,
    value jsonb NOT NULL,
    note text
);

CREATE TABLE ingest.match_rule (
    id bigint NOT NULL,
    kind text NOT NULL,
    keys text[] NOT NULL,
    entity_id text,
    note text NOT NULL,
    CONSTRAINT match_rule_kind_check CHECK ((kind = ANY (ARRAY['merge'::text, 'no_merge'::text])))
);

ALTER TABLE ingest.match_rule ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ingest.match_rule_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ingest.run (
    id bigint NOT NULL,
    task text NOT NULL,
    trigger text NOT NULL,
    status text NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    params jsonb,
    stats jsonb,
    model text,
    prompt_version text,
    input_tokens integer,
    output_tokens integer,
    cost_usd numeric(10,4),
    log text,
    error text,
    changeset_ids text[],
    CONSTRAINT run_status_check CHECK ((status = ANY (ARRAY['running'::text, 'done'::text, 'failed'::text, 'cancelled'::text]))),
    CONSTRAINT run_trigger_check CHECK ((trigger = ANY (ARRAY['schedule'::text, 'manual'::text, 'event'::text])))
);

ALTER TABLE ingest.run ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ingest.run_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE ingest.snapshot (
    task text NOT NULL,
    external_key text NOT NULL,
    payload jsonb NOT NULL,
    sha256 text NOT NULL,
    first_seen_run bigint,
    last_seen_run bigint
);

CREATE TABLE ingest.watch (
    entity_id text NOT NULL,
    task text NOT NULL,
    next_check_at date,
    keywords text[],
    note text
);

CREATE TABLE osm."extract" (
    id bigint NOT NULL,
    kind text NOT NULL,
    bbox numeric[],
    fetched_at timestamp with time zone NOT NULL,
    overpass_query text,
    sha256 text,
    note text
);

ALTER TABLE osm."extract" ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME osm.extract_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE osm.feature (
    osm_type character(1) NOT NULL,
    osm_id bigint NOT NULL,
    extract_id bigint,
    kind text NOT NULL,
    tags jsonb NOT NULL,
    geom public.geometry(Point,4326) NOT NULL,
    area public.geometry(MultiPolygon,4326),
    CONSTRAINT feature_osm_type_check CHECK ((osm_type = ANY (ARRAY['n'::bpchar, 'w'::bpchar, 'r'::bpchar])))
);

CREATE TABLE osm.feature_member (
    parent_type character(1) NOT NULL,
    parent_id bigint NOT NULL,
    seq integer NOT NULL,
    member_type character(1) NOT NULL,
    member_id bigint NOT NULL,
    role text,
    CONSTRAINT feature_member_member_type_check CHECK ((member_type = ANY (ARRAY['n'::bpchar, 'w'::bpchar, 'r'::bpchar]))),
    CONSTRAINT feature_member_parent_type_check CHECK ((parent_type = ANY (ARRAY['n'::bpchar, 'w'::bpchar, 'r'::bpchar])))
);

CREATE TABLE osm.relation_member (
    relation_id bigint NOT NULL,
    way_id bigint NOT NULL,
    role text,
    seq integer NOT NULL
);

CREATE TABLE osm.way (
    id bigint NOT NULL,
    extract_id bigint,
    tags jsonb NOT NULL,
    is_construction boolean NOT NULL,
    geom public.geometry(LineString,4326) NOT NULL
);

CREATE TABLE public.line (
    id text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    name_hanja text,
    name_full text,
    category text,
    rail_class text,
    is_wide_area boolean,
    wide_area_note text,
    passenger_service boolean DEFAULT true NOT NULL,
    line_role text,
    status text,
    owner text,
    start_station_id text,
    end_station_id text,
    length_km numeric,
    opened_value text,
    opened_precision text,
    opened_from date GENERATED ALWAYS AS (public.fuzzy_from(opened_value, opened_precision)) STORED,
    opened_to date GENERATED ALWAYS AS (public.fuzzy_to(opened_value, opened_precision)) STORED,
    closed_value text,
    closed_precision text,
    closed_from date GENERATED ALWAYS AS (public.fuzzy_from(closed_value, closed_precision)) STORED,
    closed_to date GENERATED ALWAYS AS (public.fuzzy_to(closed_value, closed_precision)) STORED,
    track text,
    electrification text,
    gauge_mm integer,
    design_speed_kmh integer,
    color text,
    description text,
    parent_line_id text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    branch_of_id text,
    alternative_name text,
    geometry_source text,
    geometry_source_note text,
    CONSTRAINT line_branch_of_not_self_chk CHECK ((branch_of_id <> id)),
    CONSTRAINT line_category_chk CHECK ((category = ANY (ARRAY['high_speed'::text, 'conventional'::text, 'metro'::text, 'light_rail'::text, 'tram'::text, 'monorail'::text, 'maglev'::text]))),
    CONSTRAINT line_class_required_chk CHECK (((status IS NULL) OR ((category IS NOT NULL) AND (rail_class IS NOT NULL)))),
    CONSTRAINT line_closed_fuzzy_chk CHECK (public.fuzzy_valid(closed_value, closed_precision)),
    CONSTRAINT line_closed_precision_chk CHECK ((closed_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT line_color_check CHECK ((color ~ '^#[0-9A-Fa-f]{6}$'::text)),
    CONSTRAINT line_design_speed_kmh_check CHECK ((design_speed_kmh > 0)),
    CONSTRAINT line_gauge_mm_check CHECK ((gauge_mm > 0)),
    CONSTRAINT line_geometry_source_chk CHECK (((geometry_source IS NULL) OR (geometry_source = ANY (ARRAY['osm'::text, 'osm_construction'::text, 'official'::text, 'traced'::text, 'osm_proposed'::text, 'schematic'::text])))),
    CONSTRAINT line_geometry_source_note_chk CHECK (((geometry_source IS NULL) OR (NULLIF(btrim(geometry_source_note), ''::text) IS NOT NULL))),
    CONSTRAINT line_id_chk CHECK ((id ~ '^line-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT line_length_km_check CHECK ((length_km >= (0)::numeric)),
    CONSTRAINT line_line_role_chk CHECK ((line_role = ANY (ARRAY['depot_line'::text, 'connecting_line'::text, 'wye'::text]))),
    CONSTRAINT line_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT line_opened_fuzzy_chk CHECK (public.fuzzy_valid(opened_value, opened_precision)),
    CONSTRAINT line_opened_precision_chk CHECK ((opened_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT line_parent_self_chk CHECK ((parent_line_id <> id)),
    CONSTRAINT line_rail_class_chk CHECK ((rail_class = ANY (ARRAY['high_speed'::text, 'conventional'::text, 'urban'::text]))),
    CONSTRAINT line_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT line_status_chk CHECK ((status = ANY (ARRAY['operating'::text, 'suspended'::text, 'under_construction'::text, 'planned'::text, 'abandoned'::text, 'closed'::text]))),
    CONSTRAINT line_track_chk CHECK ((track = ANY (ARRAY['single'::text, 'double'::text, 'quadruple'::text, 'sextuple'::text, 'single_parallel'::text, 'partial_double'::text])))
);

CREATE TABLE public.line_osm_map (
    line_id text NOT NULL,
    relation_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    way_names text[] DEFAULT '{}'::text[] NOT NULL,
    bbox numeric[],
    priority integer DEFAULT 0 NOT NULL,
    include_construction boolean DEFAULT true NOT NULL,
    note text,
    share_with text[] DEFAULT '{}'::text[] NOT NULL,
    way_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    connect_terminals boolean DEFAULT false NOT NULL,
    exclude_way_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    auto boolean DEFAULT true NOT NULL,
    CONSTRAINT line_osm_map_bbox_check CHECK (((bbox IS NULL) OR (array_length(bbox, 1) = 4)))
);

CREATE VIEW osm.v_line_way AS
 WITH names AS (
         SELECT m.line_id,
            m.priority,
            m.bbox,
            m.include_construction,
            n.name
           FROM (public.line_osm_map m
             CROSS JOIN LATERAL unnest(m.way_names) n(name))
        ), yard AS (
         SELECT w.id
           FROM osm.way w
          WHERE (((w.tags ->> 'service'::text) = 'yard'::text) AND (NOT (EXISTS ( SELECT 1
                   FROM osm.relation_member rm
                  WHERE (rm.way_id = w.id)))))
        ), cand AS (
         SELECT m.line_id,
            m.priority,
            m.bbox,
            m.include_construction,
            rm.way_id
           FROM (public.line_osm_map m
             JOIN osm.relation_member rm ON ((rm.relation_id = ANY (m.relation_ids))))
        UNION
         SELECT n.line_id,
            n.priority,
            n.bbox,
            n.include_construction,
            w.id
           FROM (names n
             JOIN osm.way w ON (((w.tags ->> 'name'::text) = n.name)))
          WHERE (NOT (w.id IN ( SELECT yard.id
                   FROM yard)))
        UNION
         SELECT n.line_id,
            n.priority,
            n.bbox,
            n.include_construction,
            w.id
           FROM (names n
             JOIN osm.way w ON (((w.tags ->> 'name:ko'::text) = n.name)))
          WHERE (NOT (w.id IN ( SELECT yard.id
                   FROM yard)))
        UNION
         SELECT n.line_id,
            n.priority,
            n.bbox,
            n.include_construction,
            w.id
           FROM (names n
             JOIN osm.way w ON ((((w.tags ->> 'old_name'::text) = n.name) AND osm.is_old_way(w.tags))))
        UNION
         SELECT m.line_id,
            m.priority,
            m.bbox,
            m.include_construction,
            u.way_id
           FROM (public.line_osm_map m
             CROSS JOIN LATERAL unnest(m.way_ids) u(way_id))
        ), ok AS (
         SELECT c.line_id,
            c.priority,
            c.way_id,
            w.is_construction,
            w.geom
           FROM (((cand c
             JOIN osm.way w ON ((w.id = c.way_id)))
             JOIN public.line l ON ((l.id = c.line_id)))
             JOIN public.line_osm_map mm ON ((mm.line_id = c.line_id)))
          WHERE ((c.include_construction OR (NOT w.is_construction)) AND (NOT osm.is_proposed_way(w.tags)) AND (NOT (c.way_id = ANY (mm.exclude_way_ids))) AND
                CASE
                    WHEN (l.status = ANY (ARRAY['closed'::text, 'abandoned'::text])) THEN osm.is_old_way(w.tags)
                    WHEN (l.status = 'suspended'::text) THEN true
                    ELSE (NOT osm.is_old_way(w.tags))
                END AND ((c.bbox IS NULL) OR public.st_intersects(public.st_pointn(w.geom, ((public.st_npoints(w.geom) / 2) + 1)), public.st_makeenvelope((c.bbox[1])::double precision, (c.bbox[2])::double precision, (c.bbox[3])::double precision, (c.bbox[4])::double precision, 4326))))
        ), owner AS (
         SELECT DISTINCT ON (ok.way_id) ok.line_id,
            ok.way_id,
            ok.is_construction,
            ok.geom
           FROM ok
          ORDER BY ok.way_id, ok.priority, ok.line_id
        )
 SELECT owner.line_id,
    owner.way_id,
    owner.is_construction,
    owner.geom
   FROM owner
UNION ALL
 SELECT o.line_id,
    o.way_id,
    o.is_construction,
    o.geom
   FROM ((ok o
     JOIN owner ow ON (((ow.way_id = o.way_id) AND (ow.line_id <> o.line_id))))
     JOIN public.line_osm_map m ON (((m.line_id = o.line_id) AND (ow.line_id = ANY (m.share_with)))));

CREATE TABLE public.line_station (
    id text NOT NULL,
    line_id text NOT NULL,
    station_id text NOT NULL,
    seq integer NOT NULL,
    branch text,
    km numeric(7,2),
    station_code text,
    order_confirmed boolean DEFAULT true NOT NULL,
    name_ko text,
    name_en text,
    operator_id text,
    status text NOT NULL,
    opened_value text,
    opened_precision text,
    opened_from date GENERATED ALWAYS AS (public.fuzzy_from(opened_value, opened_precision)) STORED,
    opened_to date GENERATED ALWAYS AS (public.fuzzy_to(opened_value, opened_precision)) STORED,
    closed_value text,
    closed_precision text,
    closed_from date GENERATED ALWAYS AS (public.fuzzy_from(closed_value, closed_precision)) STORED,
    closed_to date GENERATED ALWAYS AS (public.fuzzy_to(closed_value, closed_precision)) STORED,
    geom public.geography(Point,4326),
    note text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    gap_confirmed_prev_id text,
    korail_class text,
    korail_mgmt_grade smallint,
    managed_by_id text,
    branch_from_id text,
    coord_source text,
    coord_basis text,
    coord_query text,
    coord_same_as_id text,
    coord_note text,
    address_road text,
    address_jibun text,
    CONSTRAINT line_station_branch_from_chk CHECK (((branch_from_id IS NULL) OR ((branch IS NOT NULL) AND (branch_from_id <> id)))),
    CONSTRAINT line_station_closed_fuzzy_chk CHECK (public.fuzzy_valid(closed_value, closed_precision)),
    CONSTRAINT line_station_closed_precision_chk CHECK ((closed_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT line_station_coord_basis_chk CHECK ((coord_basis = ANY (ARRAY['parcel'::text, 'district'::text, 'township'::text, 'existing_station'::text]))),
    CONSTRAINT line_station_coord_basis_chk2 CHECK (((coord_basis IS NULL) OR (coord_source = 'derived'::text))),
    CONSTRAINT line_station_coord_source_chk CHECK ((coord_source = ANY (ARRAY['official'::text, 'manual'::text, 'derived'::text]))),
    CONSTRAINT line_station_geom_bbox_chk CHECK (((geom IS NULL) OR (((public.st_y((geom)::public.geometry) >= (33)::double precision) AND (public.st_y((geom)::public.geometry) <= (39)::double precision)) AND ((public.st_x((geom)::public.geometry) >= (124)::double precision) AND (public.st_x((geom)::public.geometry) <= (132)::double precision))))),
    CONSTRAINT line_station_geom_source_chk CHECK (((geom IS NULL) = (coord_source IS NULL))),
    CONSTRAINT line_station_id_chk CHECK ((id ~ '^ls-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT line_station_korail_class_chk CHECK ((korail_class = ANY (ARRAY['management'::text, 'ordinary'::text, 'operating_halt'::text, 'staffed_halt'::text, 'consigned_ticket'::text, 'unstaffed_halt'::text, 'temporary_platform'::text, 'yard'::text, 'signal_station'::text, 'signal_post'::text]))),
    CONSTRAINT line_station_korail_mgmt_grade_chk CHECK (((korail_mgmt_grade IS NULL) OR (((korail_mgmt_grade >= 1) AND (korail_mgmt_grade <= 3)) AND (korail_class = 'management'::text)))),
    CONSTRAINT line_station_managed_by_not_self_chk CHECK ((managed_by_id <> id)),
    CONSTRAINT line_station_opened_fuzzy_chk CHECK (public.fuzzy_valid(opened_value, opened_precision)),
    CONSTRAINT line_station_opened_precision_chk CHECK ((opened_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT line_station_same_as_geom_chk CHECK (((coord_same_as_id IS NULL) OR (geom IS NULL))),
    CONSTRAINT line_station_same_as_self_chk CHECK ((coord_same_as_id <> id)),
    CONSTRAINT line_station_seq_check CHECK ((seq >= 1)),
    CONSTRAINT line_station_status_chk CHECK ((status = ANY (ARRAY['operating'::text, 'suspended'::text, 'under_construction'::text, 'planned'::text, 'abandoned'::text, 'closed'::text])))
);

CREATE VIEW public.v_line_station_point AS
 SELECT x.id AS line_station_id,
    x.station_id,
    x.line_id,
    COALESCE(x.geom, t.geom) AS geom,
        CASE
            WHEN (x.geom IS NOT NULL) THEN x.coord_source
            ELSE t.coord_source
        END AS coord_source,
        CASE
            WHEN (x.geom IS NOT NULL) THEN x.coord_basis
            ELSE t.coord_basis
        END AS coord_basis,
        CASE
            WHEN ((x.geom IS NULL) AND (t.geom IS NOT NULL)) THEN t.id
            ELSE NULL::text
        END AS borrowed_from_id,
    COALESCE(x.address_road,
        CASE
            WHEN (x.coord_same_as_id IS NOT NULL) THEN t.address_road
            ELSE NULL::text
        END) AS address_road,
    COALESCE(x.address_jibun,
        CASE
            WHEN (x.coord_same_as_id IS NOT NULL) THEN t.address_jibun
            ELSE NULL::text
        END) AS address_jibun
   FROM (public.line_station x
     LEFT JOIN public.line_station t ON (((t.id = x.coord_same_as_id) AND (t.deleted_at IS NULL))))
  WHERE (x.deleted_at IS NULL);

CREATE VIEW osm.v_line_geometry AS
 WITH w AS (
         SELECT v.line_id,
            v.is_construction,
            v.geom
           FROM (osm.v_line_way v
             JOIN public.line l ON (((l.id = v.line_id) AND (l.deleted_at IS NULL))))
        ), term AS (
         SELECT DISTINCT x.line_id,
            (p.geom)::public.geometry AS pt
           FROM ((public.line_osm_map m
             JOIN LATERAL (( SELECT ls.id,
                    ls.line_id
                   FROM public.line_station ls
                  WHERE ((ls.line_id = m.line_id) AND (ls.deleted_at IS NULL) AND (ls.branch IS NULL))
                  ORDER BY ls.seq
                 LIMIT 1)
                UNION ALL
                ( SELECT ls.id,
                    ls.line_id
                   FROM public.line_station ls
                  WHERE ((ls.line_id = m.line_id) AND (ls.deleted_at IS NULL) AND (ls.branch IS NULL))
                  ORDER BY ls.seq DESC
                 LIMIT 1)) x ON (true))
             JOIN public.v_line_station_point p ON (((p.line_station_id = x.id) AND (p.geom IS NOT NULL) AND (p.coord_basis IS NULL))))
          WHERE m.connect_terminals
        ), conn AS (
         SELECT t.line_id,
            c.is_construction,
            public.st_makeline(t.pt, public.st_closestpoint(c.geom, t.pt)) AS geom
           FROM (term t
             CROSS JOIN LATERAL ( SELECT w.is_construction,
                    w.geom
                   FROM w
                  WHERE (w.line_id = t.line_id)
                  ORDER BY (w.geom OPERATOR(public.<->) t.pt)
                 LIMIT 1) c)
          WHERE ((public.st_distance((c.geom)::public.geography, (t.pt)::public.geography) >= (5)::double precision) AND (public.st_distance((c.geom)::public.geography, (t.pt)::public.geography) <= (2000)::double precision))
        )
 SELECT line_id,
    is_construction,
    (public.st_multi(public.st_linemerge(public.st_collect(geom))))::public.geometry(MultiLineString,4326) AS geom
   FROM ( SELECT w.line_id,
            w.is_construction,
            w.geom
           FROM w
        UNION ALL
         SELECT conn.line_id,
            conn.is_construction,
            conn.geom
           FROM conn) u
  GROUP BY line_id, is_construction;

CREATE MATERIALIZED VIEW osm.mv_line_geometry_kind AS
 SELECT line_id,
    bool_or((NOT is_construction)) AS has_osm,
    bool_or(is_construction) AS has_construction
   FROM osm.v_line_geometry
  WHERE (line_id IS NOT NULL)
  GROUP BY line_id
  WITH NO DATA;

CREATE TABLE osm.route_stop (
    relation_id bigint NOT NULL,
    seq integer NOT NULL,
    osm_type character(1) NOT NULL,
    osm_id bigint NOT NULL,
    role text,
    CONSTRAINT route_stop_osm_type_check CHECK ((osm_type = ANY (ARRAY['n'::bpchar, 'w'::bpchar, 'r'::bpchar])))
);

CREATE TABLE public.entity_name (
    id bigint NOT NULL,
    entity_id text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    lang text DEFAULT 'ko'::text NOT NULL,
    valid_from_value text,
    valid_from_precision text,
    valid_from_from date GENERATED ALWAYS AS (public.fuzzy_from(valid_from_value, valid_from_precision)) STORED,
    valid_from_to date GENERATED ALWAYS AS (public.fuzzy_to(valid_from_value, valid_from_precision)) STORED,
    valid_to_value text,
    valid_to_precision text,
    valid_to_from date GENERATED ALWAYS AS (public.fuzzy_from(valid_to_value, valid_to_precision)) STORED,
    valid_to_to date GENERATED ALWAYS AS (public.fuzzy_to(valid_to_value, valid_to_precision)) STORED,
    source_id text,
    note text,
    ord integer DEFAULT 0 NOT NULL,
    CONSTRAINT entity_name_kind_chk CHECK ((kind = ANY (ARRAY['alias'::text, 'former'::text, 'sub'::text, 'internal'::text, 'abbr'::text, 'legal'::text, 'source_raw'::text, 'translation'::text]))),
    CONSTRAINT entity_name_lang_chk CHECK ((lang = ANY (ARRAY['ko'::text, 'en'::text, 'hanja'::text, 'ja'::text, 'zh-Hans'::text, 'zh-Hant'::text]))),
    CONSTRAINT entity_name_translation_lang_chk CHECK (((kind = 'translation'::text) = (lang = ANY (ARRAY['ja'::text, 'zh-Hans'::text, 'zh-Hant'::text])))),
    CONSTRAINT entity_name_valid_from_fuzzy_chk CHECK (public.fuzzy_valid(valid_from_value, valid_from_precision)),
    CONSTRAINT entity_name_valid_from_precision_chk CHECK ((valid_from_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT entity_name_valid_to_fuzzy_chk CHECK (public.fuzzy_valid(valid_to_value, valid_to_precision)),
    CONSTRAINT entity_name_valid_to_precision_chk CHECK ((valid_to_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text])))
);

CREATE TABLE public.line_station_osm_map (
    line_station_id text NOT NULL,
    feature_refs text[] DEFAULT '{}'::text[] NOT NULL,
    names text[] DEFAULT '{}'::text[] NOT NULL,
    exclude_refs text[] DEFAULT '{}'::text[] NOT NULL,
    radius_m integer,
    auto boolean DEFAULT true NOT NULL,
    note text,
    CONSTRAINT line_station_osm_map_exclude_refs_check CHECK (osm.is_ref_array(exclude_refs)),
    CONSTRAINT line_station_osm_map_feature_refs_check CHECK (osm.is_ref_array(feature_refs)),
    CONSTRAINT line_station_osm_map_radius_m_check CHECK (((radius_m >= 0) AND (radius_m <= 10000)))
);

CREATE TABLE public.station (
    id text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    name_hanja text,
    name_full text,
    kind text DEFAULT 'station'::text NOT NULL,
    region_code text,
    region_basis text,
    grade text,
    history_text text,
    intro_text text,
    merge_into_id text,
    own_status text,
    own_opened_value text,
    own_opened_precision text,
    own_opened_from date GENERATED ALWAYS AS (public.fuzzy_from(own_opened_value, own_opened_precision)) STORED,
    own_opened_to date GENERATED ALWAYS AS (public.fuzzy_to(own_opened_value, own_opened_precision)) STORED,
    own_closed_value text,
    own_closed_precision text,
    own_closed_from date GENERATED ALWAYS AS (public.fuzzy_from(own_closed_value, own_closed_precision)) STORED,
    own_closed_to date GENERATED ALWAYS AS (public.fuzzy_to(own_closed_value, own_closed_precision)) STORED,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    rep_line_station_id text,
    CONSTRAINT station_id_chk CHECK ((id ~ '^stn-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT station_kind_chk CHECK (((deleted_at IS NOT NULL) OR (kind = ANY (ARRAY['station'::text, 'freight'::text, 'operational'::text])))),
    CONSTRAINT station_merge_self_chk CHECK ((merge_into_id <> id)),
    CONSTRAINT station_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT station_own_closed_fuzzy_chk CHECK (public.fuzzy_valid(own_closed_value, own_closed_precision)),
    CONSTRAINT station_own_closed_precision_chk CHECK ((own_closed_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT station_own_opened_fuzzy_chk CHECK (public.fuzzy_valid(own_opened_value, own_opened_precision)),
    CONSTRAINT station_own_opened_precision_chk CHECK ((own_opened_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT station_own_status_chk CHECK ((own_status = ANY (ARRAY['operating'::text, 'suspended'::text, 'under_construction'::text, 'planned'::text, 'abandoned'::text, 'closed'::text]))),
    CONSTRAINT station_region_basis_chk CHECK ((region_basis = ANY (ARRAY['address'::text, 'interpolated'::text, 'manual'::text]))),
    CONSTRAINT station_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text])))
);

CREATE VIEW osm.v_line_station_feature_calc AS
 WITH st AS (
         SELECT x.id AS line_station_id,
            x.station_id,
            x.line_id,
            p.geom,
            p.coord_basis,
            COALESCE(m.feature_refs, '{}'::text[]) AS feature_refs,
            COALESCE(m.exclude_refs, '{}'::text[]) AS exclude_refs,
            COALESCE(m.auto, true) AS auto,
            COALESCE(m.radius_m,
                CASE
                    WHEN (p.coord_basis IS NULL) THEN 500
                    ELSE 3000
                END) AS radius_m,
            m.names,
            public.st_expand((p.geom)::public.geometry, (((COALESCE(m.radius_m,
                CASE
                    WHEN (p.coord_basis IS NULL) THEN 500
                    ELSE 3000
                END))::numeric / 80000.0))::double precision) AS bbox
           FROM (((public.line_station x
             JOIN public.v_line_station_point p ON ((p.line_station_id = x.id)))
             JOIN public.station s ON (((s.id = x.station_id) AND (s.deleted_at IS NULL))))
             LEFT JOIN public.line_station_osm_map m ON ((m.line_station_id = x.id)))
          WHERE (x.deleted_at IS NULL)
        ), nm AS (
         SELECT DISTINCT st_1.line_station_id,
            osm.norm_station_name(x.n) AS n
           FROM (st st_1
             CROSS JOIN LATERAL ( SELECT s.name_ko
                   FROM public.station s
                  WHERE (s.id = st_1.station_id)
                UNION
                 SELECT x_1.name_ko
                   FROM public.line_station x_1
                  WHERE ((x_1.id = st_1.line_station_id) AND (x_1.name_ko IS NOT NULL))
                UNION
                 SELECT e.name
                   FROM public.entity_name e
                  WHERE ((e.entity_id = ANY (ARRAY[st_1.station_id, st_1.line_station_id])) AND (e.lang = 'ko'::text))
                UNION
                 SELECT unnest(COALESCE(st_1.names, '{}'::text[])) AS unnest) x(n))
        ), fn AS NOT MATERIALIZED (
         SELECT f_1.osm_type,
            f_1.osm_id,
            f_1.kind,
            f_1.geom,
            ARRAY[osm.norm_station_name((f_1.tags ->> 'name'::text)), osm.norm_station_name((f_1.tags ->> 'name:ko'::text)), osm.norm_station_name((f_1.tags ->> 'old_name'::text))] AS names,
            (((f_1.tags ->> 'name'::text) IS NULL) AND ((f_1.tags ->> 'name:ko'::text) IS NULL)) AS nameless
           FROM osm.feature f_1
        ), cand AS (
         SELECT st_1.line_station_id,
            f_1.osm_type,
            f_1.osm_id,
            'map_ref'::text AS source,
            1 AS rk
           FROM ((st st_1
             CROSS JOIN LATERAL unnest(st_1.feature_refs) r(ref))
             JOIN osm.feature f_1 ON (((f_1.osm_type = ("left"(r.ref, 1))::character(1)) AND (f_1.osm_id = (substr(r.ref, 2))::bigint))))
        UNION ALL
         SELECT st_1.line_station_id,
            f_1.osm_type,
            f_1.osm_id,
            'route_stop'::text,
            2
           FROM (((st st_1
             JOIN public.line_osm_map lm ON ((lm.line_id = st_1.line_id)))
             JOIN osm.route_stop rs ON ((rs.relation_id = ANY (lm.relation_ids))))
             JOIN fn f_1 ON (((f_1.osm_type = rs.osm_type) AND (f_1.osm_id = rs.osm_id))))
          WHERE (st_1.auto AND (st_1.geom IS NOT NULL) AND (f_1.geom OPERATOR(public.&&) st_1.bbox) AND public.st_dwithin((f_1.geom)::public.geography, st_1.geom, (st_1.radius_m)::double precision) AND ((EXISTS ( SELECT 1
                   FROM nm
                  WHERE ((nm.line_station_id = st_1.line_station_id) AND (nm.n IS NOT NULL) AND (nm.n = ANY (f_1.names))))) OR (f_1.nameless AND public.st_dwithin((f_1.geom)::public.geography, st_1.geom, (LEAST(st_1.radius_m, 150))::double precision))))
        UNION ALL
         SELECT st_1.line_station_id,
            f_1.osm_type,
            f_1.osm_id,
            'line_stop'::text,
            3
           FROM (st st_1
             JOIN fn f_1 ON (((f_1.kind = ANY (ARRAY['stop_position'::text, 'platform'::text])) AND (st_1.geom IS NOT NULL) AND (f_1.geom OPERATOR(public.&&) st_1.bbox) AND public.st_dwithin((f_1.geom)::public.geography, st_1.geom, (st_1.radius_m)::double precision))))
          WHERE (st_1.auto AND ((EXISTS ( SELECT 1
                   FROM nm
                  WHERE ((nm.line_station_id = st_1.line_station_id) AND (nm.n IS NOT NULL) AND (nm.n = ANY (f_1.names))))) OR (f_1.nameless AND public.st_dwithin((f_1.geom)::public.geography, st_1.geom, (LEAST(st_1.radius_m, 150))::double precision))) AND (EXISTS ( SELECT 1
                   FROM osm.v_line_way w
                  WHERE ((w.line_id = st_1.line_id) AND (w.geom OPERATOR(public.&&) public.st_expand(f_1.geom, (((50)::numeric / 80000.0))::double precision)) AND public.st_dwithin((w.geom)::public.geography, (f_1.geom)::public.geography, (50)::double precision)))))
        UNION ALL
         SELECT st_1.line_station_id,
            f_1.osm_type,
            f_1.osm_id,
                CASE
                    WHEN (f_1.kind = 'stop_area'::text) THEN 'stop_area'::text
                    ELSE 'auto_name'::text
                END AS "case",
                CASE
                    WHEN (f_1.kind = 'stop_area'::text) THEN 4
                    ELSE 5
                END AS "case"
           FROM (st st_1
             JOIN fn f_1 ON (((f_1.kind = ANY (ARRAY['station'::text, 'halt'::text, 'tram_stop'::text, 'station_construction'::text, 'station_proposed'::text, 'station_disused'::text, 'stop_area'::text])) AND (st_1.geom IS NOT NULL) AND (f_1.geom OPERATOR(public.&&) st_1.bbox) AND public.st_dwithin((f_1.geom)::public.geography, st_1.geom, (st_1.radius_m)::double precision))))
          WHERE (st_1.auto AND (EXISTS ( SELECT 1
                   FROM nm
                  WHERE ((nm.line_station_id = st_1.line_station_id) AND (nm.n IS NOT NULL) AND (nm.n = ANY (f_1.names))))))
        )
 SELECT DISTINCT ON (c.line_station_id, c.osm_type, c.osm_id) c.line_station_id,
    st.station_id,
    c.osm_type,
    c.osm_id,
    osm.feature_ref(c.osm_type, c.osm_id) AS ref,
    c.source,
    f.kind,
    COALESCE((f.tags ->> 'name'::text), (f.tags ->> 'name:ko'::text)) AS name,
        CASE
            WHEN (st.geom IS NULL) THEN NULL::integer
            ELSE (round(public.st_distance((f.geom)::public.geography, st.geom)))::integer
        END AS distance_m,
    f.geom
   FROM ((cand c
     JOIN st ON ((st.line_station_id = c.line_station_id)))
     JOIN osm.feature f ON (((f.osm_type = c.osm_type) AND (f.osm_id = c.osm_id))))
  WHERE (NOT (osm.feature_ref(c.osm_type, c.osm_id) = ANY (st.exclude_refs)))
  ORDER BY c.line_station_id, c.osm_type, c.osm_id, c.rk;

CREATE MATERIALIZED VIEW osm.mv_line_station_feature AS
 SELECT line_station_id,
    station_id,
    osm_type,
    osm_id,
    ref,
    source,
    kind,
    name,
    distance_m,
    geom
   FROM osm.v_line_station_feature_calc
  WITH NO DATA;

CREATE VIEW public.v_station_point AS
 WITH c AS (
         SELECT p.line_station_id,
            p.station_id,
            p.line_id,
            p.geom,
            p.coord_source,
            p.coord_basis,
            p.borrowed_from_id,
            p.address_road,
            p.address_jibun,
            x.status,
            x.korail_class,
            l.rail_class,
            s.rep_line_station_id,
            row_number() OVER (PARTITION BY p.station_id ORDER BY (p.geom IS NULL), ((p.line_station_id = s.rep_line_station_id) IS NOT TRUE), (public.stop_status_rank(x.status)), ((x.korail_class = ANY (ARRAY['yard'::text, 'signal_station'::text, 'signal_post'::text])) IS TRUE), (p.borrowed_from_id IS NOT NULL), (public.rail_class_rank(l.rail_class)), p.line_station_id) AS rk
           FROM (((public.v_line_station_point p
             JOIN public.line_station x ON ((x.id = p.line_station_id)))
             JOIN public.line l ON (((l.id = x.line_id) AND (l.deleted_at IS NULL))))
             JOIN public.station s ON (((s.id = p.station_id) AND (s.deleted_at IS NULL))))
        )
 SELECT station_id,
    line_station_id,
    geom,
    coord_source,
    coord_basis,
    (coord_basis IS NOT NULL) AS approximate,
    COALESCE(address_road, ( SELECT a.address_road
           FROM c a
          WHERE ((a.station_id = r.station_id) AND (a.address_road IS NOT NULL))
          ORDER BY a.rk
         LIMIT 1)) AS address_road,
    COALESCE(address_jibun, ( SELECT a.address_jibun
           FROM c a
          WHERE ((a.station_id = r.station_id) AND (a.address_jibun IS NOT NULL))
          ORDER BY a.rk
         LIMIT 1)) AS address_jibun
   FROM c r
  WHERE (rk = 1);

CREATE VIEW osm.v_station_feature_calc AS
 SELECT DISTINCT ON (m.station_id, m.osm_type, m.osm_id) m.station_id,
    m.osm_type,
    m.osm_id,
    m.ref,
    m.source,
    m.kind,
    m.name,
        CASE
            WHEN (sp.geom IS NULL) THEN NULL::integer
            ELSE (round(public.st_distance((m.geom)::public.geography, sp.geom)))::integer
        END AS distance_m,
    m.geom
   FROM (osm.mv_line_station_feature m
     LEFT JOIN public.v_station_point sp ON ((sp.station_id = m.station_id)))
  ORDER BY m.station_id, m.osm_type, m.osm_id,
        CASE m.source
            WHEN 'map_ref'::text THEN 1
            WHEN 'route_stop'::text THEN 2
            WHEN 'line_stop'::text THEN 3
            WHEN 'stop_area'::text THEN 4
            ELSE 5
        END;

CREATE MATERIALIZED VIEW osm.mv_station_feature AS
 SELECT station_id,
    osm_type,
    osm_id,
    ref,
    source,
    kind,
    name,
    distance_m,
    geom
   FROM osm.v_station_feature_calc
  WITH NO DATA;

CREATE TABLE osm.relation (
    id bigint NOT NULL,
    extract_id bigint,
    tags jsonb NOT NULL
);

CREATE TABLE osm.run_change (
    id bigint NOT NULL,
    run_id bigint NOT NULL,
    kind text NOT NULL,
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    geom_before public.geometry(Geometry,4326),
    geom_after public.geometry(Geometry,4326)
);

ALTER TABLE osm.run_change ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME osm.run_change_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.facility (
    id text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    name_full text,
    kind text DEFAULT 'depot'::text NOT NULL,
    functions text[] DEFAULT '{}'::text[] NOT NULL,
    operator_id text,
    status text DEFAULT 'operating'::text NOT NULL,
    opened_value text,
    opened_precision text,
    opened_from date GENERATED ALWAYS AS (public.fuzzy_from(opened_value, opened_precision)) STORED,
    opened_to date GENERATED ALWAYS AS (public.fuzzy_to(opened_value, opened_precision)) STORED,
    closed_value text,
    closed_precision text,
    closed_from date GENERATED ALWAYS AS (public.fuzzy_from(closed_value, closed_precision)) STORED,
    closed_to date GENERATED ALWAYS AS (public.fuzzy_to(closed_value, closed_precision)) STORED,
    region_code text,
    geom public.geography(Point,4326),
    coord_source text,
    coord_basis text,
    coord_query text,
    coord_note text,
    description text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    address_road text,
    address_jibun text,
    CONSTRAINT facility_check CHECK (((geom IS NULL) = (coord_source IS NULL))),
    CONSTRAINT facility_check1 CHECK (((coord_basis IS NULL) OR (coord_source = 'derived'::text))),
    CONSTRAINT facility_closed_fuzzy_chk CHECK (public.fuzzy_valid(closed_value, closed_precision)),
    CONSTRAINT facility_coord_basis_chk CHECK ((coord_basis = ANY (ARRAY['parcel'::text, 'district'::text, 'township'::text, 'existing_station'::text]))),
    CONSTRAINT facility_coord_source_chk CHECK ((coord_source = ANY (ARRAY['official'::text, 'manual'::text, 'derived'::text]))),
    CONSTRAINT facility_functions_chk CHECK ((functions <@ ARRAY['stabling'::text, 'inspection'::text, 'light_maintenance'::text, 'heavy_maintenance'::text, 'track_maintenance'::text])),
    CONSTRAINT facility_id_chk CHECK ((id ~ '^fac-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT facility_kind_chk CHECK (((deleted_at IS NOT NULL) OR (kind = ANY (ARRAY['depot'::text, 'test_track'::text])))),
    CONSTRAINT facility_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT facility_opened_fuzzy_chk CHECK (public.fuzzy_valid(opened_value, opened_precision)),
    CONSTRAINT facility_review_status_chk CHECK ((review_status = ANY (ARRAY['unverified'::text, 'verified'::text, 'flagged'::text]))),
    CONSTRAINT facility_status_chk CHECK ((status = ANY (ARRAY['operating'::text, 'suspended'::text, 'under_construction'::text, 'planned'::text, 'abandoned'::text, 'closed'::text])))
);

CREATE TABLE public.facility_osm_map (
    facility_id text NOT NULL,
    way_names text[] DEFAULT '{}'::text[] NOT NULL,
    way_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    radius_m integer DEFAULT 800 NOT NULL,
    note text,
    feature_refs text[] DEFAULT '{}'::text[] NOT NULL,
    exclude_refs text[] DEFAULT '{}'::text[] NOT NULL,
    feature_auto boolean DEFAULT true NOT NULL,
    CONSTRAINT facility_osm_map_exclude_refs_check CHECK (osm.is_ref_array(exclude_refs)),
    CONSTRAINT facility_osm_map_feature_refs_check CHECK (osm.is_ref_array(feature_refs)),
    CONSTRAINT facility_osm_map_radius_m_check CHECK (((radius_m >= 0) AND (radius_m <= 5000)))
);

CREATE VIEW osm.v_facility_feature AS
 WITH fa AS (
         SELECT f_1.id,
            f_1.name_ko,
            f_1.geom,
            COALESCE(m.radius_m, 800) AS radius_m,
            COALESCE(m.feature_refs, '{}'::text[]) AS feature_refs,
            COALESCE(m.exclude_refs, '{}'::text[]) AS exclude_refs,
            COALESCE(m.feature_auto, true) AS auto
           FROM (public.facility f_1
             LEFT JOIN public.facility_osm_map m ON ((m.facility_id = f_1.id)))
          WHERE (f_1.deleted_at IS NULL)
        ), nm AS (
         SELECT fa_1.id,
            osm.norm_name(x.n) AS n
           FROM (fa fa_1
             CROSS JOIN LATERAL ( SELECT fa_1.name_ko
                UNION
                 SELECT e.name
                   FROM public.entity_name e
                  WHERE ((e.entity_id = fa_1.id) AND (e.lang = 'ko'::text))) x(n))
        ), cand AS (
         SELECT fa_1.id AS facility_id,
            o_1.osm_type,
            o_1.osm_id,
            'map_ref'::text AS source,
            1 AS rk
           FROM (fa fa_1
             JOIN osm.feature o_1 ON ((osm.feature_ref(o_1.osm_type, o_1.osm_id) = ANY (fa_1.feature_refs))))
        UNION ALL
         SELECT fa_1.id,
            o_1.osm_type,
            o_1.osm_id,
            'auto_area'::text,
            2
           FROM (fa fa_1
             JOIN osm.feature o_1 ON (((o_1.kind = ANY (ARRAY['rail_area'::text, 'yard'::text])) AND fa_1.auto AND (fa_1.geom IS NOT NULL) AND (o_1.area IS NOT NULL) AND public.st_intersects(o_1.area, (fa_1.geom)::public.geometry))))
        UNION ALL
         SELECT fa_1.id,
            o_1.osm_type,
            o_1.osm_id,
            'auto_name'::text,
            3
           FROM (fa fa_1
             JOIN osm.feature o_1 ON (((o_1.kind = ANY (ARRAY['rail_area'::text, 'yard'::text, 'signal_box'::text, 'other'::text])) AND fa_1.auto AND (fa_1.geom IS NOT NULL) AND public.st_dwithin((o_1.geom)::public.geography, fa_1.geom, (GREATEST(fa_1.radius_m, 800))::double precision))))
          WHERE (EXISTS ( SELECT 1
                   FROM nm
                  WHERE ((nm.id = fa_1.id) AND (nm.n IS NOT NULL) AND (nm.n = ANY (ARRAY[osm.norm_name((o_1.tags ->> 'name'::text)), osm.norm_name((o_1.tags ->> 'name:ko'::text))])))))
        )
 SELECT DISTINCT ON (c.facility_id, c.osm_type, c.osm_id) c.facility_id,
    c.osm_type,
    c.osm_id,
    osm.feature_ref(c.osm_type, c.osm_id) AS ref,
    c.source,
    o.kind,
    COALESCE((o.tags ->> 'name'::text), (o.tags ->> 'name:ko'::text)) AS name,
        CASE
            WHEN (f.geom IS NULL) THEN NULL::integer
            ELSE (round(public.st_distance((o.geom)::public.geography, f.geom)))::integer
        END AS distance_m,
    o.geom,
    o.area
   FROM (((cand c
     JOIN osm.feature o ON (((o.osm_type = c.osm_type) AND (o.osm_id = c.osm_id))))
     JOIN public.facility f ON ((f.id = c.facility_id)))
     JOIN fa ON ((fa.id = c.facility_id)))
  WHERE (NOT (osm.feature_ref(c.osm_type, c.osm_id) = ANY (fa.exclude_refs)))
  ORDER BY c.facility_id, c.osm_type, c.osm_id, c.rk;

CREATE TABLE public.facility_line (
    facility_id text NOT NULL,
    line_id text NOT NULL,
    role text DEFAULT 'serves'::text NOT NULL,
    note text,
    ord integer DEFAULT 0 NOT NULL,
    CONSTRAINT facility_line_role_chk CHECK ((role = ANY (ARRAY['serves'::text, 'connects'::text])))
);

CREATE VIEW osm.v_facility_way AS
 SELECT DISTINCT ON (facility_id, way_id) facility_id,
    way_id,
    source,
    geom
   FROM ( SELECT m.facility_id,
            w.id AS way_id,
            'names'::text AS source,
            w.geom,
            1 AS rk
           FROM ((public.facility_osm_map m
             JOIN public.facility f ON (((f.id = m.facility_id) AND (f.deleted_at IS NULL))))
             JOIN osm.way w ON (((((w.tags ->> 'name'::text) = ANY (m.way_names)) OR ((w.tags ->> 'name:ko'::text) = ANY (m.way_names))) AND (NOT osm.is_old_way(w.tags)) AND (NOT osm.is_proposed_way(w.tags)))))
        UNION ALL
         SELECT m.facility_id,
            w.id,
            'ways'::text,
            w.geom,
            2
           FROM ((public.facility_osm_map m
             JOIN public.facility f ON (((f.id = m.facility_id) AND (f.deleted_at IS NULL))))
             JOIN osm.way w ON ((w.id = ANY (m.way_ids))))
        UNION ALL
         SELECT f.id,
            w.id,
            'yard'::text,
            w.geom,
            3
           FROM ((public.facility f
             LEFT JOIN public.facility_osm_map m ON ((m.facility_id = f.id)))
             JOIN osm.way w ON ((((w.tags ->> 'service'::text) = 'yard'::text) AND (NOT osm.is_old_way(w.tags)) AND (NOT osm.is_proposed_way(w.tags)) AND public.st_dwithin((w.geom)::public.geography, f.geom, (COALESCE(m.radius_m, 800))::double precision))))
          WHERE ((f.deleted_at IS NULL) AND (f.geom IS NOT NULL) AND (COALESCE(m.radius_m, 800) > 0))
        UNION ALL
         SELECT fl.facility_id,
            v.way_id,
            'depot_line'::text,
            v.geom,
            4
           FROM (((public.facility_line fl
             JOIN public.facility f ON (((f.id = fl.facility_id) AND (f.deleted_at IS NULL))))
             JOIN public.line l ON (((l.id = fl.line_id) AND (l.deleted_at IS NULL) AND (l.line_role = 'depot_line'::text))))
             JOIN osm.v_line_way v ON ((v.line_id = l.id)))
          WHERE (fl.role = 'connects'::text)) q
  ORDER BY facility_id, way_id, rk;

CREATE VIEW osm.v_line_proposed_way AS
 WITH pw AS (
         SELECT w.id,
            w.geom,
            (w.tags ->> 'name'::text) AS name,
            (w.tags ->> 'name:ko'::text) AS name_ko,
            osm.norm_name((w.tags ->> 'name'::text)) AS n1,
            osm.norm_name((w.tags ->> 'name:ko'::text)) AS n2
           FROM osm.way w
          WHERE osm.is_proposed_way(w.tags)
        ), pre AS (
         SELECT l.id,
            l.name_ko
           FROM public.line l
          WHERE ((l.deleted_at IS NULL) AND ((l.status IS NULL) OR (l.status = 'under_construction'::text)))
        ), m AS (
         SELECT m.line_id,
            m.relation_ids,
            m.way_names,
            m.bbox,
            m.priority,
            m.include_construction,
            m.note,
            m.share_with,
            m.way_ids,
            m.connect_terminals,
            m.exclude_way_ids,
            m.auto
           FROM (public.line_osm_map m
             JOIN pre ON ((pre.id = m.line_id)))
        ), cand AS (
         SELECT m.line_id,
            w.id AS way_id,
            'map_relation'::text AS source,
            w.geom,
            m.bbox,
            m.exclude_way_ids,
            1 AS rk
           FROM ((m
             JOIN osm.relation_member rm ON ((rm.relation_id = ANY (m.relation_ids))))
             JOIN pw w ON ((w.id = rm.way_id)))
        UNION ALL
         SELECT m.line_id,
            w.id,
            'map_name'::text,
            w.geom,
            m.bbox,
            m.exclude_way_ids,
            2
           FROM (m
             JOIN pw w ON (((w.name = ANY (m.way_names)) OR (w.name_ko = ANY (m.way_names)))))
        UNION ALL
         SELECT m.line_id,
            w.id,
            'map_way'::text,
            w.geom,
            NULL::numeric[] AS "numeric",
            m.exclude_way_ids,
            3
           FROM (m
             JOIN pw w ON ((w.id = ANY (m.way_ids))))
        UNION ALL
         SELECT pre.id,
            w.id,
            'auto_name'::text,
            w.geom,
            om.bbox,
            om.exclude_way_ids,
            4
           FROM ((pre
             LEFT JOIN public.line_osm_map om ON ((om.line_id = pre.id)))
             JOIN pw w ON (((osm.norm_name(pre.name_ko) = w.n1) OR (osm.norm_name(pre.name_ko) = w.n2))))
          WHERE COALESCE(om.auto, true)
        )
 SELECT DISTINCT ON (line_id, way_id) line_id,
    way_id,
    source,
    geom
   FROM cand
  WHERE ((NOT (way_id = ANY (COALESCE(exclude_way_ids, '{}'::bigint[])))) AND ((bbox IS NULL) OR public.st_intersects(public.st_pointn(geom, ((public.st_npoints(geom) / 2) + 1)), public.st_makeenvelope((bbox[1])::double precision, (bbox[2])::double precision, (bbox[3])::double precision, (bbox[4])::double precision, 4326))))
  ORDER BY line_id, way_id, rk;

CREATE VIEW osm.v_line_station_feature AS
 SELECT line_station_id,
    station_id,
    osm_type,
    osm_id,
    ref,
    source,
    kind,
    name,
    distance_m,
    geom
   FROM osm.mv_line_station_feature;

CREATE VIEW osm.v_station_feature AS
 SELECT station_id,
    osm_type,
    osm_id,
    ref,
    source,
    kind,
    name,
    distance_m,
    geom
   FROM osm.mv_station_feature;

CREATE TABLE public.api_token (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    token_hash text NOT NULL,
    scopes text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    CONSTRAINT api_token_scopes_chk CHECK ((scopes <@ ARRAY['public:read'::text, 'admin:read'::text, 'admin:write'::text, 'proposal:write'::text, 'system:write'::text]))
);

CREATE TABLE public.app_setting (
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.app_user (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    email text,
    display_name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone,
    CONSTRAINT app_user_kind_chk CHECK ((kind = ANY (ARRAY['admin'::text, 'system'::text, 'agent'::text, 'web'::text])))
);

CREATE TABLE public.change_evidence (
    id bigint NOT NULL,
    changeset_id text NOT NULL,
    op_seq integer,
    document_id uuid,
    url text,
    quote text NOT NULL,
    locator text,
    confidence numeric(3,2),
    note text,
    CONSTRAINT change_evidence_confidence_check CHECK (((confidence >= (0)::numeric) AND (confidence <= (1)::numeric)))
);

ALTER TABLE public.change_evidence ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.change_evidence_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.change_op (
    id bigint NOT NULL,
    changeset_id text NOT NULL,
    seq integer NOT NULL,
    op text NOT NULL,
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    payload jsonb NOT NULL,
    before jsonb,
    after jsonb,
    CONSTRAINT change_op_entity_type_chk CHECK ((entity_type = ANY (ARRAY['source'::text, 'operator'::text, 'station'::text, 'line_station'::text, 'line'::text, 'train_class'::text, 'service'::text, 'plan_program'::text, 'plan'::text, 'event'::text, 'train_number_range'::text, 'rolling_stock_range'::text, 'transfer_center'::text, 'route_map'::text, 'glossary_term'::text, 'facility'::text, 'source_group'::text, 'rolling_stock_model'::text]))),
    CONSTRAINT change_op_op_chk CHECK ((op = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text, 'restore'::text, 'purge'::text, 'merge_station'::text, 'merge_line'::text, 'merge_service'::text, 'rename_id'::text, 'replace_children'::text])))
);

ALTER TABLE public.change_op ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.change_op_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.changeset (
    id text NOT NULL,
    title text NOT NULL,
    rationale text,
    origin text NOT NULL,
    status text NOT NULL,
    author_id uuid NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    applied_at timestamp with time zone,
    review_comment text,
    error text,
    base_data_version bigint,
    reverts_changeset_id text,
    body json,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT changeset_id_chk CHECK ((id ~ '^cs-[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9-]+$'::text)),
    CONSTRAINT changeset_origin_chk CHECK ((origin = ANY (ARRAY['admin_edit'::text, 'bulk_import'::text, 'importer'::text, 'agent'::text, 'legacy_migration'::text, 'revert'::text]))),
    CONSTRAINT changeset_status_chk CHECK ((status = ANY (ARRAY['draft'::text, 'applying'::text, 'applied'::text, 'failed'::text, 'rejected'::text, 'superseded'::text])))
);

CREATE TABLE public.data_version (
    version bigint NOT NULL,
    changeset_id text,
    committed_at timestamp with time zone DEFAULT now() NOT NULL,
    entity_ids text[] NOT NULL
);

ALTER TABLE public.data_version ALTER COLUMN version ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.data_version_version_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.document (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    storage_key text NOT NULL,
    filename text NOT NULL,
    mime text NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 text NOT NULL,
    origin_url text,
    retrieved_at timestamp with time zone,
    kind text NOT NULL,
    parent_document_id uuid,
    page integer,
    bbox numeric[],
    license_class text NOT NULL,
    publishable boolean DEFAULT false NOT NULL,
    text_content text,
    text_tsv tsvector,
    pages integer,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    deleted_at timestamp with time zone,
    CONSTRAINT document_bbox_check CHECK (((bbox IS NULL) OR (array_length(bbox, 1) = 4))),
    CONSTRAINT document_derived_chk CHECK (((kind <> ALL (ARRAY['text_extract'::text, 'page_image'::text, 'figure_crop'::text])) OR (parent_document_id IS NOT NULL))),
    CONSTRAINT document_kind_chk CHECK ((kind = ANY (ARRAY['original'::text, 'text_extract'::text, 'snapshot'::text, 'page_image'::text, 'figure_crop'::text, 'upload'::text]))),
    CONSTRAINT document_license_class_chk CHECK ((license_class = ANY (ARRAY['public_work'::text, 'kogl_1'::text, 'kogl_2'::text, 'kogl_3'::text, 'kogl_4'::text, 'open'::text, 'restricted'::text, 'unknown'::text]))),
    CONSTRAINT document_page_check CHECK ((page >= 1)),
    CONSTRAINT document_publishable_chk CHECK (((NOT publishable) OR (license_class = ANY (ARRAY['public_work'::text, 'kogl_1'::text, 'kogl_2'::text, 'kogl_3'::text, 'kogl_4'::text, 'open'::text])))),
    CONSTRAINT document_sha256_check CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT document_size_bytes_check CHECK ((size_bytes >= 0))
);

CREATE TABLE public.entity (
    id text NOT NULL,
    type text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT entity_type_chk CHECK ((type = ANY (ARRAY['source'::text, 'operator'::text, 'station'::text, 'line_station'::text, 'line'::text, 'train_class'::text, 'service'::text, 'plan_program'::text, 'plan'::text, 'event'::text, 'train_number_range'::text, 'rolling_stock_range'::text, 'transfer_center'::text, 'route_map'::text, 'glossary_term'::text, 'facility'::text, 'source_group'::text, 'rolling_stock_model'::text])))
);

CREATE TABLE public.entity_attachment (
    id bigint NOT NULL,
    entity_id text NOT NULL,
    kind text NOT NULL,
    title text,
    quote text,
    url text,
    document_id uuid,
    page integer,
    source_id text,
    is_public boolean DEFAULT false NOT NULL,
    origin text DEFAULT 'manual'::text NOT NULL,
    ord integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT entity_attachment_doc_chk CHECK (((kind <> ALL (ARRAY['image'::text, 'document'::text])) OR (document_id IS NOT NULL))),
    CONSTRAINT entity_attachment_kind_chk CHECK ((kind = ANY (ARRAY['quote'::text, 'link'::text, 'image'::text, 'document'::text]))),
    CONSTRAINT entity_attachment_link_chk CHECK (((kind <> 'link'::text) OR (url IS NOT NULL))),
    CONSTRAINT entity_attachment_origin_chk CHECK ((origin = ANY (ARRAY['manual'::text, 'agent'::text]))),
    CONSTRAINT entity_attachment_page_check CHECK ((page >= 1)),
    CONSTRAINT entity_attachment_quote_chk CHECK (((kind <> 'quote'::text) OR (quote IS NOT NULL)))
);

ALTER TABLE public.entity_attachment ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.entity_attachment_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE public.entity_name ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.entity_name_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.entity_table (
    table_name text NOT NULL,
    entity_type text NOT NULL,
    curated boolean NOT NULL
);

CREATE TABLE public.event (
    id text NOT NULL,
    type text NOT NULL,
    date_value text,
    date_precision text NOT NULL,
    date_from date GENERATED ALWAYS AS (public.fuzzy_from(date_value, date_precision)) STORED,
    date_to date GENERATED ALWAYS AS (public.fuzzy_to(date_value, date_precision)) STORED,
    title text NOT NULL,
    note text,
    origin text NOT NULL,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT event_date_fuzzy_chk CHECK (public.fuzzy_valid(date_value, date_precision)),
    CONSTRAINT event_date_precision_chk CHECK ((date_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT event_id_chk CHECK ((id ~ '^evt-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT event_origin_chk CHECK ((origin = ANY (ARRAY['manual'::text, 'chronology'::text, 'agent'::text]))),
    CONSTRAINT event_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT event_type_chk CHECK ((type = ANY (ARRAY['opened'::text, 'closed'::text, 'suspended'::text, 'resumed'::text, 'renamed'::text, 'transfer_opened'::text, 'service_started'::text, 'service_ended'::text, 'stage_changed'::text, 'plan_listed'::text, 'other'::text])))
);

CREATE TABLE public.event_area (
    event_id text NOT NULL,
    area_code text NOT NULL
);

CREATE TABLE public.event_target (
    event_id text NOT NULL,
    entity_id text NOT NULL,
    role text DEFAULT 'subject'::text NOT NULL,
    CONSTRAINT event_target_role_check CHECK ((role = ANY (ARRAY['subject'::text, 'related'::text])))
);

CREATE TABLE public.external_ref (
    id bigint NOT NULL,
    entity_id text NOT NULL,
    system text NOT NULL,
    code text NOT NULL,
    label text,
    is_primary boolean DEFAULT false NOT NULL,
    source_id text,
    note text
);

ALTER TABLE public.external_ref ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.external_ref_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.glossary_term (
    id text NOT NULL,
    term_ko text NOT NULL,
    term_en text,
    section text NOT NULL,
    definition text NOT NULL,
    basis text,
    example text,
    caution text,
    ord integer NOT NULL,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT glossary_term_id_chk CHECK ((id ~ '^term-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT glossary_term_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text])))
);

CREATE TABLE public.id_redirect (
    old_id text NOT NULL,
    new_id text NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    reason text
);

CREATE TABLE public.line_geometry (
    id bigint NOT NULL,
    line_id text NOT NULL,
    kind text NOT NULL,
    via_station_ids text[],
    geom public.geometry(MultiLineString,4326),
    accuracy_m integer,
    method_note text,
    source_id text NOT NULL,
    note text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT line_geometry_accuracy_m_check CHECK ((accuracy_m >= 0)),
    CONSTRAINT line_geometry_geom_chk CHECK (((kind = 'schematic'::text) OR (geom IS NOT NULL))),
    CONSTRAINT line_geometry_kind_chk CHECK ((kind = ANY (ARRAY['schematic'::text, 'traced'::text, 'official'::text]))),
    CONSTRAINT line_geometry_schematic_chk CHECK (((kind <> 'schematic'::text) OR ((via_station_ids IS NOT NULL) AND (array_length(via_station_ids, 1) >= 2))))
);

ALTER TABLE public.line_geometry ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.line_geometry_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.line_operator (
    line_id text NOT NULL,
    operator_id text NOT NULL,
    role text DEFAULT 'operator'::text NOT NULL,
    ord integer DEFAULT 0 NOT NULL,
    note text
);

CREATE TABLE public.line_region (
    line_id text NOT NULL,
    region_code text NOT NULL
);

CREATE TABLE public.plan (
    id text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    name_full text,
    scope text DEFAULT 'line'::text NOT NULL,
    opened_value text,
    opened_precision text,
    opened_from date GENERATED ALWAYS AS (public.fuzzy_from(opened_value, opened_precision)) STORED,
    opened_to date GENERATED ALWAYS AS (public.fuzzy_to(opened_value, opened_precision)) STORED,
    operator_text text,
    description text,
    is_national boolean DEFAULT false NOT NULL,
    stage_override text,
    color text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT plan_color_check CHECK ((color ~ '^#[0-9A-Fa-f]{6}$'::text)),
    CONSTRAINT plan_id_chk CHECK ((id ~ '^plan-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT plan_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT plan_opened_fuzzy_chk CHECK (public.fuzzy_valid(opened_value, opened_precision)),
    CONSTRAINT plan_opened_precision_chk CHECK ((opened_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT plan_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT plan_scope_chk CHECK ((scope = ANY (ARRAY['line'::text, 'station'::text, 'facility'::text]))),
    CONSTRAINT plan_stage_override_chk CHECK ((stage_override = ANY (ARRAY['concept'::text, 'plan_listed'::text, 'prefeasibility'::text, 'feasibility'::text, 'strategic_eia'::text, 'basic_plan'::text, 'basic_design'::text, 'eia'::text, 'detail_design'::text, 'construction'::text, 'trial_run'::text, 'opened'::text, 'abandoned'::text, 'dormant'::text])))
);

CREATE TABLE public.plan_line (
    plan_id text NOT NULL,
    line_id text NOT NULL,
    role text DEFAULT 'new'::text NOT NULL,
    from_line_station_id text,
    to_line_station_id text,
    note text,
    is_representative boolean DEFAULT true NOT NULL,
    representative_source_id text,
    representative_note text,
    dropped_value text,
    dropped_precision text,
    dropped_from date GENERATED ALWAYS AS (public.fuzzy_from(dropped_value, dropped_precision)) STORED,
    dropped_to date GENERATED ALWAYS AS (public.fuzzy_to(dropped_value, dropped_precision)) STORED,
    dropped_source_id text,
    CONSTRAINT plan_line_dropped_fuzzy_chk CHECK (public.fuzzy_valid(dropped_value, dropped_precision)),
    CONSTRAINT plan_line_dropped_precision_chk CHECK (((dropped_precision IS NULL) OR (dropped_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text])))),
    CONSTRAINT plan_line_dropped_source_chk CHECK (((dropped_precision IS NULL) OR (dropped_source_id IS NOT NULL))),
    CONSTRAINT plan_line_role_chk CHECK ((role = ANY (ARRAY['new'::text, 'extends'::text, 'upgrades'::text, 'shares'::text, 'replaces'::text])))
);

CREATE VIEW public.v_line_own_geometry AS
 SELECT g.line_id,
    g.kind,
    (public.st_multi(public.st_collectionextract(public.st_collect(g.geom ORDER BY g.id), 2)))::public.geometry(MultiLineString,4326) AS geom,
    min(g.accuracy_m) AS accuracy_m,
    (array_agg(g.source_id ORDER BY g.id DESC))[1] AS source_id
   FROM (public.line_geometry g
     JOIN public.line l ON (((l.id = g.line_id) AND (l.deleted_at IS NULL))))
  WHERE ((g.deleted_at IS NULL) AND (g.geom IS NOT NULL))
  GROUP BY g.line_id, g.kind;

CREATE VIEW public.v_plan_line_section AS
 SELECT pl.plan_id,
    pl.line_id,
    pl.role,
    pl.from_line_station_id,
    pl.to_line_station_id,
    s.geom,
    s.anchors,
    s.gaps,
    round(((public.st_length((s.geom)::public.geography) / (1000)::double precision))::numeric, 2) AS length_km
   FROM (((public.plan_line pl
     JOIN public.plan p ON (((p.id = pl.plan_id) AND (p.deleted_at IS NULL))))
     JOIN public.line l ON (((l.id = pl.line_id) AND (l.deleted_at IS NULL))))
     CROSS JOIN LATERAL public.line_section_geom(pl.line_id, pl.from_line_station_id, pl.to_line_station_id) s(geom, anchors, gaps))
  WHERE ((pl.role = ANY (ARRAY['upgrades'::text, 'shares'::text])) AND (pl.from_line_station_id IS NOT NULL) AND (pl.to_line_station_id IS NOT NULL) AND (s.geom IS NOT NULL));

CREATE MATERIALIZED VIEW public.mv_line_own_gap AS
 WITH osm_pre AS (
         SELECT g.line_id,
            public.st_collect(g.geom) AS geom
           FROM (osm.v_line_geometry g
             JOIN public.line l ON (((l.id = g.line_id) AND (l.deleted_at IS NULL))))
          WHERE ((l.status IS NULL) OR (l.status = 'under_construction'::text))
          GROUP BY g.line_id
        ), sec AS (
         SELECT pl.line_id,
            public.st_collect(v.geom) AS geom
           FROM (public.plan_line pl
             JOIN public.v_plan_line_section v ON ((v.plan_id = pl.plan_id)))
          WHERE ((pl.role = ANY (ARRAY['new'::text, 'extends'::text])) AND pl.is_representative AND (pl.dropped_precision IS NULL))
          GROUP BY pl.line_id
        ), own AS (
         SELECT DISTINCT ON (o.line_id) o.line_id,
            o.kind,
            o.geom
           FROM public.v_line_own_geometry o
          WHERE (o.kind = ANY (ARRAY['official'::text, 'traced'::text]))
          ORDER BY o.line_id,
                CASE o.kind
                    WHEN 'official'::text THEN 0
                    ELSE 1
                END
        ), d AS (
         SELECT own.line_id,
            own.kind,
            public.st_difference(public.st_difference(own.geom, (public.st_buffer((public.st_clipbybox2d(o.geom, (public.st_expand(own.geom, (0.01)::double precision))::public.box2d))::public.geography, (300)::double precision))::public.geometry), COALESCE((public.st_buffer((public.st_clipbybox2d(sec.geom, (public.st_expand(own.geom, (0.01)::double precision))::public.box2d))::public.geography, (300)::double precision))::public.geometry, public.st_setsrid('010700000000000000'::public.geometry, 4326))) AS geom
           FROM ((own
             JOIN osm_pre o ON ((o.line_id = own.line_id)))
             LEFT JOIN sec ON ((sec.line_id = own.line_id)))
        ), pieces AS (
         SELECT d.line_id,
            d.kind,
            (public.st_dump(public.st_collectionextract(d.geom, 2))).geom AS geom
           FROM d
        )
 SELECT line_id,
    kind,
    (public.st_multi(public.st_collect(geom)))::public.geometry(MultiLineString,4326) AS geom
   FROM pieces
  WHERE (public.st_length((geom)::public.geography) >= (500)::double precision)
  GROUP BY line_id, kind
  WITH NO DATA;

CREATE VIEW public.v_line_shape AS
 WITH l AS (
         SELECT l.id,
            l.status,
            l.geometry_source
           FROM public.line l
          WHERE (l.deleted_at IS NULL)
        ), cand AS (
         SELECT g.line_id,
            'osm'::text AS source,
            g.geom,
            true AS odbl,
            NULL::integer AS accuracy_m,
            NULL::text AS source_id
           FROM (osm.v_line_geometry g
             JOIN l ON ((l.id = g.line_id)))
          WHERE ((NOT g.is_construction) AND (l.status = ANY (ARRAY['operating'::text, 'suspended'::text, 'closed'::text])))
        UNION ALL
         SELECT g.line_id,
            'osm_construction'::text,
            public.st_multi(public.st_collectionextract(public.st_collect(g.geom), 2)) AS st_multi,
            true,
            NULL::integer,
            NULL::text
           FROM (osm.v_line_geometry g
             JOIN l ON ((l.id = g.line_id)))
          WHERE ((l.status IS NULL) OR (l.status = 'under_construction'::text))
          GROUP BY g.line_id
        UNION ALL
         SELECT o.line_id,
            o.kind,
            o.geom,
            false,
            o.accuracy_m,
            o.source_id
           FROM public.v_line_own_geometry o
        UNION ALL
         SELECT p_1.line_id,
            'osm_proposed'::text,
            public.st_multi(public.st_collectionextract(public.st_collect(p_1.geom), 2)) AS st_multi,
            true,
            NULL::integer,
            NULL::text
           FROM osm.v_line_proposed_way p_1
          GROUP BY p_1.line_id
        ), pick AS (
         SELECT DISTINCT ON (c.line_id) c.line_id,
            c.source,
            c.geom,
            c.odbl,
            c.accuracy_m,
            c.source_id,
            ((l.geometry_source IS NOT NULL) AND (l.geometry_source = c.source)) AS manual
           FROM (cand c
             JOIN l ON ((l.id = c.line_id)))
          ORDER BY c.line_id, ((l.geometry_source IS NOT NULL) AND (l.geometry_source = c.source)) DESC, (array_position(ARRAY['osm'::text, 'osm_construction'::text, 'official'::text, 'traced'::text, 'osm_proposed'::text, 'schematic'::text], c.source))
        )
 SELECT p.line_id,
    p.source AS quality,
    p.manual,
    (
        CASE
            WHEN ((p.source = 'osm_construction'::text) AND (gap.line_id IS NOT NULL)) THEN public.st_multi(public.st_collectionextract(public.st_collect(p.geom, gap.geom), 2))
            ELSE p.geom
        END)::public.geometry(MultiLineString,4326) AS geom,
    p.odbl,
    p.accuracy_m,
    p.source_id
   FROM (pick p
     LEFT JOIN public.mv_line_own_gap gap ON ((gap.line_id = p.line_id)));

CREATE MATERIALIZED VIEW public.mv_line_shape_quality AS
 SELECT line_id,
    quality,
    manual,
    odbl
   FROM public.v_line_shape
  WITH NO DATA;

CREATE MATERIALIZED VIEW public.mv_map_line AS
 SELECT row_number() OVER (ORDER BY g.line_id, g.is_construction) AS row_id,
    g.line_id,
    l.name_ko,
    l.status,
    l.rail_class,
    l.category,
    l.is_wide_area,
    l.passenger_service,
    l.color,
    g.is_construction,
    g.geom
   FROM (osm.v_line_geometry g
     JOIN public.line l ON (((l.id = g.line_id) AND (l.deleted_at IS NULL))))
  WITH NO DATA;

CREATE MATERIALIZED VIEW public.mv_map_stop AS
 SELECT p.line_station_id,
    p.station_id,
    p.line_id,
    x.status,
    p.coord_basis,
    s.kind,
        CASE
            WHEN (x.korail_class = ANY (ARRAY['yard'::text, 'signal_station'::text, 'signal_post'::text])) THEN x.korail_class
            ELSE s.kind
        END AS stop_class,
    (p.borrowed_from_id IS NOT NULL) AS borrowed,
    p.borrowed_from_id,
    (snap.geom IS NOT NULL) AS snapped,
    (COALESCE(snap.geom, (p.geom)::public.geometry))::public.geometry(Point,4326) AS geom
   FROM (((public.v_line_station_point p
     JOIN public.line_station x ON ((x.id = p.line_station_id)))
     JOIN public.station s ON (((s.id = p.station_id) AND (s.deleted_at IS NULL))))
     LEFT JOIN LATERAL ( SELECT public.st_closestpoint(g.geom, (p.geom)::public.geometry) AS geom
           FROM osm.v_line_geometry g
          WHERE ((g.line_id = p.line_id) AND (p.coord_basis = ANY (ARRAY['parcel'::text, 'district'::text, 'township'::text])) AND public.st_dwithin((g.geom)::public.geography, p.geom, (
                CASE p.coord_basis
                    WHEN 'parcel'::text THEN 1000
                    WHEN 'district'::text THEN 3000
                    ELSE 10000
                END)::double precision))
          ORDER BY (public.st_distance((g.geom)::public.geography, p.geom))
         LIMIT 1) snap ON (true))
  WHERE (p.geom IS NOT NULL)
  WITH NO DATA;

CREATE TABLE public.operator (
    id text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    name_full text,
    short_ko text,
    kind text NOT NULL,
    status text NOT NULL,
    merged_into_id text,
    founded_value text,
    founded_precision text,
    founded_from date GENERATED ALWAYS AS (public.fuzzy_from(founded_value, founded_precision)) STORED,
    founded_to date GENERATED ALWAYS AS (public.fuzzy_to(founded_value, founded_precision)) STORED,
    ended_value text,
    ended_precision text,
    ended_from date GENERATED ALWAYS AS (public.fuzzy_from(ended_value, ended_precision)) STORED,
    ended_to date GENERATED ALWAYS AS (public.fuzzy_to(ended_value, ended_precision)) STORED,
    homepage text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT operator_ended_fuzzy_chk CHECK (public.fuzzy_valid(ended_value, ended_precision)),
    CONSTRAINT operator_ended_precision_chk CHECK ((ended_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT operator_founded_fuzzy_chk CHECK (public.fuzzy_valid(founded_value, founded_precision)),
    CONSTRAINT operator_founded_precision_chk CHECK ((founded_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT operator_id_chk CHECK ((id ~ '^op-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT operator_kind_chk CHECK ((kind = ANY (ARRAY['national_corp'::text, 'local_corp'::text, 'private'::text, 'government'::text, 'other'::text]))),
    CONSTRAINT operator_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT operator_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT operator_status_chk CHECK ((status = ANY (ARRAY['active'::text, 'merged'::text, 'dissolved'::text])))
);

CREATE VIEW public.v_line_station_operator AS
 WITH lo AS (
         SELECT lo.line_id,
                CASE
                    WHEN ((o.status = 'merged'::text) AND (o.merged_into_id IS NOT NULL)) THEN o.merged_into_id
                    ELSE o.id
                END AS operator_id
           FROM (public.line_operator lo
             JOIN public.operator o ON (((o.id = lo.operator_id) AND (o.deleted_at IS NULL))))
          WHERE (lo.role = 'operator'::text)
        ), one AS (
         SELECT lo.line_id,
            min(lo.operator_id) AS operator_id,
            (count(DISTINCT lo.operator_id))::integer AS n
           FROM lo
          GROUP BY lo.line_id
        )
 SELECT x.id AS line_station_id,
    x.line_id,
    x.station_id,
        CASE
            WHEN (x.operator_id IS NOT NULL) THEN ( SELECT
                    CASE
                        WHEN ((o.status = 'merged'::text) AND (o.merged_into_id IS NOT NULL)) THEN o.merged_into_id
                        ELSE o.id
                    END AS id
               FROM public.operator o
              WHERE (o.id = x.operator_id))
            WHEN (one.n = 1) THEN one.operator_id
            ELSE NULL::text
        END AS operator_id,
        CASE
            WHEN (x.operator_id IS NOT NULL) THEN 'line_station'::text
            WHEN (one.n = 1) THEN 'line'::text
            WHEN (one.n > 1) THEN 'ambiguous'::text
            ELSE 'none'::text
        END AS basis
   FROM (public.line_station x
     LEFT JOIN one ON ((one.line_id = x.line_id)))
  WHERE (x.deleted_at IS NULL);

CREATE VIEW public.v_station_line AS
 SELECT x.station_id,
    x.line_id,
    x.id AS line_station_id,
    x.seq,
    x.km,
    x.branch,
    x.station_code,
    x.order_confirmed,
    COALESCE(x.name_ko, s.name_ko) AS name_ko,
    COALESCE(x.name_en, s.name_en) AS name_en,
    x.status,
    x.opened_value,
    x.opened_precision,
    x.closed_value,
    x.closed_precision,
    ( SELECT vo.operator_id
           FROM public.v_line_station_operator vo
          WHERE (vo.line_station_id = x.id)) AS operator_id,
    l.rail_class,
    l.category
   FROM ((public.line_station x
     JOIN public.station s ON (((s.id = x.station_id) AND (s.deleted_at IS NULL))))
     JOIN public.line l ON (((l.id = x.line_id) AND (l.deleted_at IS NULL))))
  WHERE (x.deleted_at IS NULL);

CREATE VIEW public.v_station_line_class AS
 SELECT id AS station_id,
    COALESCE(( SELECT array_agg(DISTINCT v.rail_class ORDER BY v.rail_class) AS array_agg
           FROM public.v_station_line v
          WHERE (v.station_id = s.id)), ARRAY['conventional'::text]) AS line_classes
   FROM public.station s
  WHERE (deleted_at IS NULL);

CREATE VIEW public.v_station_status AS
 SELECT s.id AS station_id,
        CASE
            WHEN (ls.n = 0) THEN s.own_status
            ELSE ls.status
        END AS status,
        CASE
            WHEN (ls.n = 0) THEN s.own_opened_value
            ELSE ls.opened_value
        END AS opened_value,
        CASE
            WHEN (ls.n = 0) THEN s.own_opened_precision
            ELSE ls.opened_precision
        END AS opened_precision,
        CASE
            WHEN (ls.n = 0) THEN s.own_closed_value
            ELSE ls.closed_value
        END AS closed_value,
        CASE
            WHEN (ls.n = 0) THEN s.own_closed_precision
            ELSE ls.closed_precision
        END AS closed_precision,
    ls.n AS line_count
   FROM (public.station s
     CROSS JOIN LATERAL ( SELECT (count(*))::integer AS n,
                CASE
                    WHEN bool_or((x.status = 'operating'::text)) THEN 'operating'::text
                    WHEN bool_or((x.status = 'suspended'::text)) THEN 'suspended'::text
                    WHEN bool_or((x.status = 'under_construction'::text)) THEN 'under_construction'::text
                    WHEN bool_or((x.status = 'planned'::text)) THEN 'planned'::text
                    WHEN bool_or((x.status = 'closed'::text)) THEN 'closed'::text
                    ELSE 'abandoned'::text
                END AS status,
            (array_agg(x.opened_value ORDER BY x.opened_from, x.opened_precision) FILTER (WHERE (x.opened_precision IS NOT NULL)))[1] AS opened_value,
            (array_agg(x.opened_precision ORDER BY x.opened_from, x.opened_precision) FILTER (WHERE (x.opened_precision IS NOT NULL)))[1] AS opened_precision,
                CASE
                    WHEN bool_and((x.status = ANY (ARRAY['closed'::text, 'abandoned'::text]))) THEN (array_agg(x.closed_value ORDER BY x.closed_to DESC NULLS LAST) FILTER (WHERE (x.closed_precision IS NOT NULL)))[1]
                    ELSE NULL::text
                END AS closed_value,
                CASE
                    WHEN bool_and((x.status = ANY (ARRAY['closed'::text, 'abandoned'::text]))) THEN (array_agg(x.closed_precision ORDER BY x.closed_to DESC NULLS LAST) FILTER (WHERE (x.closed_precision IS NOT NULL)))[1]
                    ELSE NULL::text
                END AS closed_precision
           FROM (public.line_station x
             JOIN public.line l ON (((l.id = x.line_id) AND (l.deleted_at IS NULL))))
          WHERE ((x.station_id = s.id) AND (x.deleted_at IS NULL))) ls)
  WHERE (s.deleted_at IS NULL);

CREATE MATERIALIZED VIEW public.mv_map_station AS
 SELECT s.id AS station_id,
    s.name_ko,
    s.name_en,
    st.status,
    sp.coord_basis,
    COALESCE(( SELECT array_agg(v.line_id ORDER BY v.line_id) AS array_agg
           FROM public.v_station_line v
          WHERE (v.station_id = s.id)), '{}'::text[]) AS line_ids,
    lc.line_classes,
    ms.snapped,
    ms.geom
   FROM ((((public.station s
     JOIN public.v_station_point sp ON ((sp.station_id = s.id)))
     JOIN LATERAL ( SELECT m.snapped,
            m.geom
           FROM public.mv_map_stop m
          WHERE ((m.line_station_id = sp.line_station_id) OR (m.borrowed_from_id = sp.line_station_id))
          ORDER BY m.snapped DESC, (m.line_station_id = sp.line_station_id) DESC, m.line_station_id
         LIMIT 1) ms ON (true))
     JOIN public.v_station_status st ON ((st.station_id = s.id)))
     JOIN public.v_station_line_class lc ON ((lc.station_id = s.id)))
  WHERE ((s.deleted_at IS NULL) AND (s.kind = 'station'::text))
  WITH NO DATA;

CREATE VIEW public.v_plan_stage AS
 SELECT id AS plan_id,
    public.plan_current_stage(id) AS stage
   FROM public.plan p
  WHERE (deleted_at IS NULL);

CREATE VIEW public.v_plan_shape AS
 WITH q(quality, rk) AS (
         VALUES ('schematic'::text,1), ('osm_proposed'::text,2), ('traced'::text,3), ('official'::text,4), ('osm_construction'::text,5), ('osm'::text,6)
        ), link AS (
         SELECT pl.plan_id,
            pl.line_id,
            (COALESCE((l.status = ANY (ARRAY['operating'::text, 'suspended'::text])), false) AND (st.stage IS DISTINCT FROM 'opened'::text)) AS open_line
           FROM (((public.plan_line pl
             JOIN public.plan p_1 ON (((p_1.id = pl.plan_id) AND (p_1.deleted_at IS NULL))))
             JOIN public.line l ON (((l.id = pl.line_id) AND (l.deleted_at IS NULL))))
             LEFT JOIN public.v_plan_stage st ON ((st.plan_id = pl.plan_id)))
          WHERE ((pl.role = ANY (ARRAY['new'::text, 'extends'::text])) AND pl.is_representative AND (pl.dropped_precision IS NULL))
        ), own AS (
         SELECT k.plan_id,
            s_1.geom,
            s_1.odbl,
            q.rk
           FROM ((link k
             JOIN public.v_line_shape s_1 ON ((s_1.line_id = k.line_id)))
             JOIN q ON ((q.quality = s_1.quality)))
          WHERE (NOT k.open_line)
        UNION ALL
         SELECT k.plan_id,
            g.geom,
            true,
            5
           FROM (link k
             JOIN osm.v_line_geometry g ON (((g.line_id = k.line_id) AND g.is_construction)))
          WHERE k.open_line
        ), own_agg AS (
         SELECT own.plan_id,
            min(own.rk) AS rk,
            bool_or(own.odbl) AS odbl,
            public.st_collect(own.geom) AS geom
           FROM own
          GROUP BY own.plan_id
        ), upg AS (
         SELECT pl.plan_id,
            public.st_collect(g.geom) AS geom
           FROM ((public.plan_line pl
             JOIN public.line l ON (((l.id = pl.line_id) AND (l.deleted_at IS NULL))))
             JOIN osm.v_line_geometry g ON (((g.line_id = pl.line_id) AND g.is_construction)))
          WHERE ((pl.role = 'upgrades'::text) AND (EXISTS ( SELECT 1
                   FROM public.v_plan_stage st
                  WHERE ((st.plan_id = pl.plan_id) AND (st.stage = 'construction'::text)))))
          GROUP BY pl.plan_id
        ), sec AS (
         SELECT v_plan_line_section.plan_id,
            public.st_collect(v_plan_line_section.geom) AS geom
           FROM public.v_plan_line_section
          GROUP BY v_plan_line_section.plan_id
        )
 SELECT p.id AS plan_id,
        CASE
            WHEN (a.plan_id IS NOT NULL) THEN ( SELECT q.quality
               FROM q
              WHERE (q.rk = a.rk))
            WHEN (u.plan_id IS NOT NULL) THEN 'osm_construction'::text
            ELSE 'osm_existing'::text
        END AS quality,
    (public.st_multi(public.st_collectionextract(public.st_collect(ARRAY[a.geom, u.geom, s.geom]), 2)))::public.geometry(MultiLineString,4326) AS geom,
    (COALESCE(a.odbl, false) OR (u.plan_id IS NOT NULL) OR (s.plan_id IS NOT NULL)) AS odbl
   FROM (((public.plan p
     LEFT JOIN own_agg a ON ((a.plan_id = p.id)))
     LEFT JOIN upg u ON ((u.plan_id = p.id)))
     LEFT JOIN sec s ON ((s.plan_id = p.id)))
  WHERE ((p.deleted_at IS NULL) AND ((a.plan_id IS NOT NULL) OR (u.plan_id IS NOT NULL) OR (s.plan_id IS NOT NULL)));

CREATE MATERIALIZED VIEW public.mv_plan_shape_quality AS
 SELECT plan_id,
    quality,
    odbl
   FROM public.v_plan_shape
  WITH NO DATA;

CREATE TABLE public.plan_ref (
    id bigint NOT NULL,
    plan_id text NOT NULL,
    program_id text NOT NULL,
    edition text,
    timing text,
    class text NOT NULL,
    category text,
    section text,
    content text,
    length_km numeric(8,2),
    cost_100m_krw numeric(12,1),
    task_group text,
    source_id text NOT NULL,
    locator text,
    seq integer NOT NULL,
    CONSTRAINT plan_ref_category_chk CHECK ((category = ANY (ARRAY['high_speed'::text, 'conventional'::text, 'wide_area'::text, 'urban'::text]))),
    CONSTRAINT plan_ref_class_chk CHECK ((class = ANY (ARRAY['new'::text, 'review'::text, 'continued'::text])))
);

CREATE TABLE public.plan_region (
    plan_id text NOT NULL,
    region_code text NOT NULL
);

CREATE TABLE public.ref_area (
    code text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    ord integer NOT NULL,
    CONSTRAINT ref_area_code_chk CHECK ((code = ANY (ARRAY['capital'::text, 'southeast'::text, 'daegyeong'::text, 'chungcheong'::text, 'honam'::text, 'gangwon'::text, 'jeju'::text, 'national'::text])))
);

CREATE TABLE public.ref_region (
    code text NOT NULL,
    name_ko text NOT NULL,
    short_ko text NOT NULL,
    slug text NOT NULL,
    area_code text NOT NULL,
    ord integer NOT NULL,
    CONSTRAINT ref_region_code_chk CHECK ((code ~ '^[0-9]{2}$'::text))
);

CREATE TABLE public.service (
    id text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    name_hanja text,
    name_full text,
    kind text NOT NULL,
    train_class_id text,
    status text NOT NULL,
    color text,
    opened_value text,
    opened_precision text,
    opened_from date GENERATED ALWAYS AS (public.fuzzy_from(opened_value, opened_precision)) STORED,
    opened_to date GENERATED ALWAYS AS (public.fuzzy_to(opened_value, opened_precision)) STORED,
    closed_value text,
    closed_precision text,
    closed_from date GENERATED ALWAYS AS (public.fuzzy_from(closed_value, closed_precision)) STORED,
    closed_to date GENERATED ALWAYS AS (public.fuzzy_to(closed_value, closed_precision)) STORED,
    successor_id text,
    description text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    up_line_station_id text,
    first_opened_value text,
    first_opened_precision text,
    first_opened_from date GENERATED ALWAYS AS (public.fuzzy_from(first_opened_value, first_opened_precision)) STORED,
    first_opened_to date GENERATED ALWAYS AS (public.fuzzy_to(first_opened_value, first_opened_precision)) STORED,
    CONSTRAINT service_closed_fuzzy_chk CHECK (public.fuzzy_valid(closed_value, closed_precision)),
    CONSTRAINT service_closed_precision_chk CHECK ((closed_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT service_color_check CHECK ((color ~ '^#[0-9A-Fa-f]{6}$'::text)),
    CONSTRAINT service_first_opened_fuzzy_chk CHECK (public.fuzzy_valid(first_opened_value, first_opened_precision)),
    CONSTRAINT service_first_opened_precision_chk CHECK ((first_opened_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT service_id_chk CHECK ((id ~ '^svc-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT service_kind_chk CHECK ((kind = ANY (ARRAY['high_speed'::text, 'intercity'::text, 'wide_area'::text, 'metro'::text, 'tourist'::text]))),
    CONSTRAINT service_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT service_opened_fuzzy_chk CHECK (public.fuzzy_valid(opened_value, opened_precision)),
    CONSTRAINT service_opened_precision_chk CHECK ((opened_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT service_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT service_status_chk CHECK ((status = ANY (ARRAY['operating'::text, 'suspended'::text, 'under_construction'::text, 'planned'::text, 'abandoned'::text, 'closed'::text])))
);

CREATE TABLE public.service_line (
    service_id text NOT NULL,
    line_id text NOT NULL,
    seq integer NOT NULL,
    CONSTRAINT service_line_seq_check CHECK ((seq >= 1))
);

CREATE TABLE public.stop_pattern (
    id bigint NOT NULL,
    service_id text NOT NULL,
    code text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    type text NOT NULL,
    seq integer NOT NULL,
    note text,
    CONSTRAINT stop_pattern_type_chk CHECK ((type = ANY (ARRAY['local'::text, 'express'::text, 'rapid'::text, 'limited'::text, 'through'::text])))
);

CREATE TABLE public.stop_pattern_stop (
    pattern_id bigint NOT NULL,
    seq integer NOT NULL,
    line_station_id text NOT NULL,
    CONSTRAINT stop_pattern_stop_seq_check CHECK ((seq >= 1))
);

CREATE VIEW public.v_line_area AS
 SELECT id AS line_id,
    public.areas_normalize(COALESCE(( SELECT array_agg(r.area_code) AS array_agg
           FROM (public.line_region lr
             JOIN public.ref_region r ON ((r.code = lr.region_code)))
          WHERE (lr.line_id = l.id)), '{}'::text[])) AS areas
   FROM public.line l
  WHERE (deleted_at IS NULL);

CREATE VIEW public.v_station_display AS
 WITH g AS (
         SELECT DISTINCT ON (x.station_id) x.station_id,
            public.stop_name_suffix(x.korail_class) AS suffix
           FROM public.line_station x
          WHERE ((x.deleted_at IS NULL) AND (x.korail_class IS NOT NULL))
          ORDER BY x.station_id, (x.status = ANY (ARRAY['operating'::text, 'suspended'::text, 'under_construction'::text, 'planned'::text])) DESC, (public.stop_name_suffix_rank(public.stop_name_suffix(x.korail_class)))
        )
 SELECT s.id AS station_id,
    COALESCE(g.suffix, '역'::text) AS suffix,
    public.display_name(s.name_ko, COALESCE(g.suffix, '역'::text)) AS display_name,
    public.display_name_full(s.name_ko, s.name_full, COALESCE(g.suffix, '역'::text)) AS display_name_full
   FROM (public.station s
     LEFT JOIN g ON ((g.station_id = s.id)))
  WHERE (s.deleted_at IS NULL);

CREATE VIEW public.v_line_station_display AS
 SELECT x.id AS line_station_id,
    x.station_id,
    COALESCE(x.name_ko, s.name_ko) AS name_ko,
        CASE
            WHEN (x.korail_class IS NOT NULL) THEN public.stop_name_suffix(x.korail_class)
            ELSE d.suffix
        END AS suffix,
    public.display_name(COALESCE(x.name_ko, s.name_ko),
        CASE
            WHEN (x.korail_class IS NOT NULL) THEN public.stop_name_suffix(x.korail_class)
            ELSE d.suffix
        END) AS display_name
   FROM ((public.line_station x
     JOIN public.station s ON (((s.id = x.station_id) AND (s.deleted_at IS NULL))))
     JOIN public.v_station_display d ON ((d.station_id = s.id)))
  WHERE (x.deleted_at IS NULL);

CREATE VIEW public.v_plan_area AS
 SELECT id AS plan_id,
    public.areas_normalize(COALESCE(( SELECT array_agg(r.area_code) AS array_agg
           FROM (public.plan_region pr
             JOIN public.ref_region r ON ((r.code = pr.region_code)))
          WHERE (pr.plan_id = p.id)), '{}'::text[]), (is_national OR (EXISTS ( SELECT 1
           FROM public.plan_ref f
          WHERE ((f.plan_id = p.id) AND (f.category = 'high_speed'::text)))))) AS areas
   FROM public.plan p
  WHERE (deleted_at IS NULL);

CREATE VIEW public.v_station_area AS
 SELECT id AS station_id,
        CASE
            WHEN (region_code IS NOT NULL) THEN ARRAY[( SELECT r.area_code
               FROM public.ref_region r
              WHERE (r.code = s.region_code))]
            ELSE COALESCE(( SELECT array_agg(ra.code ORDER BY ra.ord) AS array_agg
               FROM public.ref_area ra
              WHERE ((ra.code <> 'national'::text) AND (ra.code IN ( SELECT a.a
                       FROM (public.v_station_line v
                         JOIN public.v_line_area la ON ((la.line_id = v.line_id))),
                        LATERAL unnest(la.areas) a(a)
                      WHERE (v.station_id = s.id))))), '{}'::text[])
        END AS areas
   FROM public.station s
  WHERE (deleted_at IS NULL);

CREATE VIEW public.v_service_area AS
 SELECT id AS service_id,
    public.areas_normalize(
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM public.stop_pattern p
              WHERE (p.service_id = sv.id))) THEN COALESCE(( SELECT array_agg(a.a) AS array_agg
               FROM (((public.stop_pattern p
                 JOIN public.stop_pattern_stop ps ON ((ps.pattern_id = p.id)))
                 JOIN public.line_station x ON ((x.id = ps.line_station_id)))
                 JOIN public.v_station_area sa ON ((sa.station_id = x.station_id))),
                LATERAL unnest(sa.areas) a(a)
              WHERE ((p.service_id = sv.id) AND (a.a <> 'national'::text))), '{}'::text[])
            ELSE COALESCE(( SELECT array_agg(a.a) AS array_agg
               FROM (public.service_line sl
                 JOIN public.v_line_area la ON ((la.line_id = sl.line_id))),
                LATERAL unnest(la.areas) a(a)
              WHERE ((sl.service_id = sv.id) AND (a.a <> 'national'::text))), '{}'::text[])
        END) AS areas
   FROM public.service sv
  WHERE (deleted_at IS NULL);

CREATE MATERIALIZED VIEW public.mv_search AS
 WITH names AS (
         SELECT s.id AS entity_id,
            'station'::text AS type,
            d.display_name AS name,
            'name'::text AS name_kind,
                CASE
                    WHEN (s.kind = 'station'::text) THEN 10
                    ELSE 8
                END AS rank_boost
           FROM (public.station s
             JOIN public.v_station_display d ON ((d.station_id = s.id)))
          WHERE (s.deleted_at IS NULL)
        UNION ALL
         SELECT s.id,
            'station'::text,
            s.name_en,
            'name_en'::text,
                CASE
                    WHEN (s.kind = 'station'::text) THEN 5
                    ELSE 3
                END AS "case"
           FROM public.station s
          WHERE ((s.deleted_at IS NULL) AND (s.name_en IS NOT NULL))
        UNION ALL
         SELECT s.id,
            'station'::text,
            d.display_name_full,
            'name_full'::text,
                CASE
                    WHEN (s.kind = 'station'::text) THEN 5
                    ELSE 3
                END AS "case"
           FROM (public.station s
             JOIN public.v_station_display d ON ((d.station_id = s.id)))
          WHERE ((s.deleted_at IS NULL) AND (s.name_full IS NOT NULL))
        UNION ALL
         SELECT x.station_id,
            'station'::text,
            d.display_name,
            'line_name'::text,
                CASE
                    WHEN (s.kind = 'station'::text) THEN 6
                    ELSE 4
                END AS "case"
           FROM ((public.line_station x
             JOIN public.station s ON ((s.id = x.station_id)))
             JOIN public.v_line_station_display d ON ((d.line_station_id = x.id)))
          WHERE ((x.deleted_at IS NULL) AND (s.deleted_at IS NULL) AND (x.name_ko IS NOT NULL))
        UNION ALL
         SELECT l.id,
            'line'::text,
            l.name_ko,
            'name'::text,
            8
           FROM public.line l
          WHERE (l.deleted_at IS NULL)
        UNION ALL
         SELECT l.id,
            'line'::text,
            l.name_full,
            'name_full'::text,
            5
           FROM public.line l
          WHERE ((l.deleted_at IS NULL) AND (l.name_full IS NOT NULL))
        UNION ALL
         SELECT sv.id,
            'service'::text,
            sv.name_ko,
            'name'::text,
            7
           FROM public.service sv
          WHERE (sv.deleted_at IS NULL)
        UNION ALL
         SELECT p.id,
            'plan'::text,
            p.name_ko,
            'name'::text,
            6
           FROM public.plan p
          WHERE (p.deleted_at IS NULL)
        UNION ALL
         SELECT p.id,
            'plan'::text,
            p.name_full,
            'name_full'::text,
            4
           FROM public.plan p
          WHERE ((p.deleted_at IS NULL) AND (p.name_full IS NOT NULL))
        UNION ALL
         SELECT f.plan_id,
            'plan'::text,
            f.section,
            'section'::text,
            2
           FROM (public.plan_ref f
             JOIN public.plan p ON ((p.id = f.plan_id)))
          WHERE ((p.deleted_at IS NULL) AND (f.section IS NOT NULL))
        UNION ALL
         SELECT g.id,
            'glossary_term'::text,
            g.term_ko,
            'name'::text,
            3
           FROM public.glossary_term g
          WHERE (g.deleted_at IS NULL)
        UNION ALL
         SELECT
                CASE
                    WHEN (e.type = 'line_station'::text) THEN ( SELECT x.station_id
                       FROM public.line_station x
                      WHERE (x.id = en.entity_id))
                    ELSE en.entity_id
                END AS entity_id,
                CASE
                    WHEN (e.type = 'line_station'::text) THEN 'station'::text
                    ELSE e.type
                END AS type,
            en.name,
            ('alias_'::text || en.kind),
            3
           FROM (public.entity_name en
             JOIN public.entity e ON (((e.id = en.entity_id) AND (e.deleted_at IS NULL))))
          WHERE (e.type = ANY (ARRAY['station'::text, 'line_station'::text, 'line'::text, 'service'::text, 'plan'::text, 'glossary_term'::text]))
        ), codes AS (
         SELECT x.station_id AS entity_id,
            string_agg(DISTINCT x.station_code, ' '::text) AS code
           FROM public.line_station x
          WHERE ((x.deleted_at IS NULL) AND (x.station_code IS NOT NULL))
          GROUP BY x.station_id
        )
 SELECT row_number() OVER () AS row_id,
    n.entity_id,
    n.type,
    n.name,
    n.name_kind,
    public.hangul_chosung(n.name) AS chosung,
    c.code,
    n.rank_boost,
        CASE n.type
            WHEN 'station'::text THEN sa.areas
            WHEN 'line'::text THEN la.areas
            WHEN 'service'::text THEN va.areas
            WHEN 'plan'::text THEN pa.areas
            ELSE '{}'::text[]
        END AS area_codes,
        CASE n.type
            WHEN 'station'::text THEN (('/stations/'::text || n.entity_id) || '/'::text)
            WHEN 'line'::text THEN (('/lines/'::text || n.entity_id) || '/'::text)
            WHEN 'service'::text THEN (('/services/'::text || n.entity_id) || '/'::text)
            WHEN 'plan'::text THEN (('/plans/'::text || n.entity_id) || '/'::text)
            WHEN 'glossary_term'::text THEN ('/terms/#'::text || n.entity_id)
            ELSE NULL::text
        END AS url_path
   FROM (((((names n
     LEFT JOIN codes c ON (((c.entity_id = n.entity_id) AND (n.type = 'station'::text))))
     LEFT JOIN public.v_station_area sa ON ((sa.station_id = n.entity_id)))
     LEFT JOIN public.v_line_area la ON ((la.line_id = n.entity_id)))
     LEFT JOIN public.v_service_area va ON ((va.service_id = n.entity_id)))
     LEFT JOIN public.v_plan_area pa ON ((pa.plan_id = n.entity_id)))
  WHERE ((n.entity_id IS NOT NULL) AND (n.name IS NOT NULL) AND (n.name <> ''::text))
  WITH NO DATA;

CREATE MATERIALIZED VIEW public.mv_service_segment AS
 WITH parts AS (
         SELECT g.line_id,
            (public.st_dump(g.geom)).geom AS part
           FROM osm.v_line_geometry g
        ), served AS (
         SELECT DISTINCT p.service_id,
            ls.line_id,
            ls.station_id,
            ls.id AS line_station_id,
            ls.seq,
            COALESCE(ls.branch, ''::text) AS br
           FROM (((public.stop_pattern p
             JOIN public.service sv ON (((sv.id = p.service_id) AND (sv.deleted_at IS NULL))))
             JOIN public.stop_pattern_stop x ON ((x.pattern_id = p.id)))
             JOIN public.line_station ls ON (((ls.id = x.line_station_id) AND (ls.deleted_at IS NULL))))
        ), ordered AS (
         SELECT s.service_id,
            s.line_id,
            s.station_id,
            s.line_station_id,
            s.seq,
            s.br,
            lead(s.station_id) OVER w AS next_id,
            lead(s.line_station_id) OVER w AS next_ls
           FROM served s
          WINDOW w AS (PARTITION BY s.service_id, s.line_id, s.br ORDER BY s.seq)
        ), pairs AS (
         SELECT DISTINCT ON (o.line_id, o.station_id, o.next_id) o.line_id,
            o.station_id AS a_id,
            o.next_id AS b_id,
            sa.geom AS a,
            sb.geom AS b
           FROM ((ordered o
             JOIN public.mv_map_stop sa ON ((sa.line_station_id = o.line_station_id)))
             JOIN public.mv_map_stop sb ON ((sb.line_station_id = o.next_ls)))
          WHERE (o.next_id IS NOT NULL)
          ORDER BY o.line_id, o.station_id, o.next_id, o.line_station_id
        ), seg AS (
         SELECT pr.line_id,
            pr.a_id,
            pr.b_id,
                CASE
                    WHEN (one.part IS NOT NULL) THEN public.st_linesubstring(one.part, LEAST(one.fa, one.fb), GREATEST(one.fa, one.fb))
                    WHEN ((pa.part IS NOT NULL) AND (pb.part IS NOT NULL)) THEN public.st_linemerge(public.st_collect(ARRAY[public.st_linesubstring(pa.part, LEAST(pa.f, (pa.fe)::double precision), GREATEST(pa.f, (pa.fe)::double precision)), public.st_makeline(public.st_lineinterpolatepoint(pa.part, (pa.fe)::double precision), public.st_lineinterpolatepoint(pb.part, (pb.fe)::double precision)), public.st_linesubstring(pb.part, LEAST(pb.f, (pb.fe)::double precision), GREATEST(pb.f, (pb.fe)::double precision))]))
                    ELSE ( SELECT public.st_collectionextract(public.st_intersection(g.geom, (public.st_buffer((public.st_makeline(pr.a, pr.b))::public.geography, GREATEST((1000)::double precision, ((0.25)::double precision * public.st_distance((pr.a)::public.geography, (pr.b)::public.geography)))))::public.geometry), 2) AS st_collectionextract
                       FROM osm.v_line_geometry g
                      WHERE ((g.line_id = pr.line_id) AND (NOT g.is_construction)))
                END AS geom,
            ((one.part IS NULL) AND ((pa.part IS NULL) OR (pb.part IS NULL))) AS approximate,
            public.st_makeline(pr.a, pr.b) AS straight
           FROM (((pairs pr
             LEFT JOIN LATERAL ( SELECT p.part,
                    public.st_linelocatepoint(p.part, pr.a) AS fa,
                    public.st_linelocatepoint(p.part, pr.b) AS fb
                   FROM parts p
                  WHERE ((p.line_id = pr.line_id) AND public.st_dwithin((p.part)::public.geography, (pr.a)::public.geography, (300)::double precision) AND public.st_dwithin((p.part)::public.geography, (pr.b)::public.geography, (300)::double precision))
                  ORDER BY (public.st_distance(p.part, pr.a) + public.st_distance(p.part, pr.b))
                 LIMIT 1) one ON (true))
             LEFT JOIN LATERAL ( SELECT p.part,
                    public.st_linelocatepoint(p.part, pr.a) AS f,
                        CASE
                            WHEN (public.st_distance(public.st_startpoint(p.part), pr.b) < public.st_distance(public.st_endpoint(p.part), pr.b)) THEN 0
                            ELSE 1
                        END AS fe
                   FROM parts p
                  WHERE ((one.part IS NULL) AND (p.line_id = pr.line_id) AND public.st_dwithin((p.part)::public.geography, (pr.a)::public.geography, (300)::double precision))
                  ORDER BY (public.st_distance(p.part, pr.a))
                 LIMIT 1) pa ON (true))
             LEFT JOIN LATERAL ( SELECT p.part,
                    public.st_linelocatepoint(p.part, pr.b) AS f,
                        CASE
                            WHEN (public.st_distance(public.st_startpoint(p.part), pr.a) < public.st_distance(public.st_endpoint(p.part), pr.a)) THEN 0
                            ELSE 1
                        END AS fe
                   FROM parts p
                  WHERE ((one.part IS NULL) AND (p.line_id = pr.line_id) AND public.st_dwithin((p.part)::public.geography, (pr.b)::public.geography, (300)::double precision))
                  ORDER BY (public.st_distance(p.part, pr.b))
                 LIMIT 1) pb ON (true))
        )
 SELECT line_id,
    a_id,
    b_id,
    (approximate AND ((geom IS NULL) OR public.st_isempty(geom))) AS straight_line,
        CASE
            WHEN ((geom IS NULL) OR public.st_isempty(geom)) THEN straight
            ELSE geom
        END AS geom
   FROM seg
  WITH NO DATA;

CREATE MATERIALIZED VIEW public.mv_service_geometry AS
 WITH served AS (
         SELECT DISTINCT p_1.service_id,
            ls.line_id,
            ls.station_id,
            ls.seq,
            COALESCE(ls.branch, ''::text) AS br
           FROM ((public.stop_pattern p_1
             JOIN public.stop_pattern_stop x ON ((x.pattern_id = p_1.id)))
             JOIN public.line_station ls ON (((ls.id = x.line_station_id) AND (ls.deleted_at IS NULL))))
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
           FROM (ordered o
             JOIN public.mv_service_segment g ON (((g.line_id = o.line_id) AND (g.a_id = o.station_id) AND (g.b_id = o.next_id))))
        UNION ALL
         SELECT sl.service_id,
                CASE
                    WHEN g.is_construction THEN 'under_construction'::text
                    ELSE l.status
                END AS status,
            false,
            (g.geom)::public.geometry AS geom
           FROM ((public.service_line sl
             JOIN public.line l ON (((l.id = sl.line_id) AND (l.deleted_at IS NULL))))
             JOIN osm.v_line_geometry g ON ((g.line_id = sl.line_id)))
          WHERE ((NOT (EXISTS ( SELECT 1
                   FROM served s
                  WHERE ((s.service_id = sl.service_id) AND (s.line_id = sl.line_id))))) AND ((NOT (EXISTS ( SELECT 1
                   FROM served s
                  WHERE (s.service_id = sl.service_id)))) OR (l.status IS DISTINCT FROM 'operating'::text) OR (public.st_length((g.geom)::public.geography) <= (30000)::double precision)))
        )
 SELECT p.service_id,
    p.status,
    p.approximate,
    (public.st_multi(public.st_linemerge(public.st_collectionextract(public.st_collect(p.geom), 2))))::public.geometry(MultiLineString,4326) AS geom
   FROM (parts p
     JOIN public.service sv ON (((sv.id = p.service_id) AND (sv.deleted_at IS NULL))))
  GROUP BY p.service_id, p.status, p.approximate
  WITH NO DATA;

CREATE TABLE public.train_trip_stop (
    trip_id bigint NOT NULL,
    seq integer NOT NULL,
    line_station_id text,
    raw_name text NOT NULL,
    arr_sec integer,
    dep_sec integer,
    stops boolean DEFAULT true NOT NULL,
    CONSTRAINT train_trip_stop_arr_sec_check CHECK (((arr_sec >= 0) AND (arr_sec <= 172799))),
    CONSTRAINT train_trip_stop_check CHECK (((arr_sec IS NOT NULL) OR (dep_sec IS NOT NULL))),
    CONSTRAINT train_trip_stop_check1 CHECK (((arr_sec IS NULL) OR (dep_sec IS NULL) OR (dep_sec >= arr_sec))),
    CONSTRAINT train_trip_stop_dep_sec_check CHECK (((dep_sec >= 0) AND (dep_sec <= 172799))),
    CONSTRAINT train_trip_stop_seq_check CHECK ((seq >= 1))
);

CREATE MATERIALIZED VIEW public.mv_trip_ends AS
 SELECT trip_id,
    (array_agg(line_station_id ORDER BY seq) FILTER (WHERE stops))[1] AS first_ls,
    (array_agg(line_station_id ORDER BY seq DESC) FILTER (WHERE stops))[1] AS last_ls,
    min(COALESCE(dep_sec, arr_sec)) AS first_sec,
    max(COALESCE(arr_sec, dep_sec)) AS last_sec,
    count(*) FILTER (WHERE stops) AS stop_count,
    array_agg(line_station_id ORDER BY seq) FILTER (WHERE stops) AS stop_ls_ids
   FROM public.train_trip_stop s
  GROUP BY trip_id
  WITH NO DATA;

CREATE MATERIALIZED VIEW public.mv_trip_path AS
 WITH st AS (
         SELECT s.trip_id,
            s.seq,
            l.line_id,
            l.station_id,
            lag(l.line_id) OVER w AS prev_line,
            lag(l.station_id) OVER w AS prev_station
           FROM (public.train_trip_stop s
             JOIN public.line_station l ON ((l.id = s.line_station_id)))
          WHERE (s.line_station_id IS NOT NULL)
          WINDOW w AS (PARTITION BY s.trip_id ORDER BY s.seq)
        ), first_line AS (
         SELECT DISTINCT ON (st.trip_id) st.trip_id,
            st.line_id
           FROM st
          ORDER BY st.trip_id, st.seq
        )
 SELECT f.trip_id,
    (f.line_id || COALESCE(string_agg(('>'::text || c.line_id), ''::text ORDER BY c.seq), ''::text)) AS path_key,
    (ARRAY[f.line_id] || COALESCE(array_agg(c.line_id ORDER BY c.seq) FILTER (WHERE (c.line_id IS NOT NULL)), '{}'::text[])) AS line_ids,
    COALESCE(array_agg(c.prev_station ORDER BY c.seq) FILTER (WHERE (c.line_id IS NOT NULL)), '{}'::text[]) AS change_from_station_ids,
    COALESCE(array_agg(c.station_id ORDER BY c.seq) FILTER (WHERE (c.line_id IS NOT NULL)), '{}'::text[]) AS change_to_station_ids
   FROM (first_line f
     LEFT JOIN st c ON (((c.trip_id = f.trip_id) AND (c.prev_line IS NOT NULL) AND (c.prev_line <> c.line_id))))
  GROUP BY f.trip_id, f.line_id
  WITH NO DATA;

CREATE TABLE public.timetable_edition (
    id text NOT NULL,
    operator_id text NOT NULL,
    scope text NOT NULL,
    valid_from date NOT NULL,
    valid_basis text NOT NULL,
    valid_to date,
    data_as_of date,
    title text NOT NULL,
    source_id text NOT NULL,
    import_run_id bigint,
    note text,
    CONSTRAINT timetable_edition_check CHECK (((valid_to IS NULL) OR (valid_to >= valid_from))),
    CONSTRAINT timetable_edition_id_check CHECK ((id ~ '^tte-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT timetable_edition_scope_check CHECK ((scope ~ '^[a-z0-9_]+$'::text)),
    CONSTRAINT timetable_edition_valid_basis_chk CHECK ((valid_basis = ANY (ARRAY['revision'::text, 'data_as_of'::text])))
);

CREATE TABLE public.train_trip (
    id bigint NOT NULL,
    edition_id text NOT NULL,
    operator_id text NOT NULL,
    train_no text NOT NULL,
    service_id text,
    via_service_ids text[] DEFAULT '{}'::text[] NOT NULL,
    train_class_id text,
    rolling_stock_model_id text,
    run_type text DEFAULT 'local'::text NOT NULL,
    direction text,
    days smallint NOT NULL,
    special_days text[] DEFAULT '{}'::text[] NOT NULL,
    days_raw text NOT NULL,
    origin_raw text,
    dest_raw text,
    note text,
    source_ref text,
    CONSTRAINT train_trip_days_check CHECK (((days >= 0) AND (days <= 255))),
    CONSTRAINT train_trip_direction_chk CHECK ((direction = ANY (ARRAY['up'::text, 'down'::text, 'inner'::text, 'outer'::text, 'unknown'::text]))),
    CONSTRAINT train_trip_run_type_chk CHECK ((run_type = ANY (ARRAY['local'::text, 'express'::text, 'rapid'::text, 'limited'::text, 'through'::text]))),
    CONSTRAINT train_trip_special_days_chk CHECK ((special_days <@ ARRAY['festival'::text])),
    CONSTRAINT train_trip_train_no_check CHECK ((train_no <> ''::text))
);

COMMENT ON COLUMN public.train_trip.days IS '운행일 비트: 월 1 화 2 수 4 목 8 금 16 토 32 일 64 공휴일 128(0077)';

CREATE MATERIALIZED VIEW public.mv_trip_superseded AS
 WITH ed AS (
         SELECT e.id,
            e.operator_id AS publisher,
            e.valid_from,
            e.valid_to,
            COALESCE(e.data_as_of, e.valid_from) AS as_of
           FROM public.timetable_edition e
        ), pair AS (
         SELECT a.id AS a_id,
            b.id AS b_id,
            (a.publisher = b.publisher) AS same_publisher,
            (ROW(b.as_of, b.id) > ROW(a.as_of, a.id)) AS b_newer
           FROM (ed a
             JOIN ed b ON (((b.id <> a.id) AND ((a.valid_to IS NULL) OR (a.valid_to >= b.valid_from)) AND ((b.valid_to IS NULL) OR (b.valid_to >= a.valid_from)))))
        ), svc AS (
         SELECT DISTINCT train_trip.edition_id,
            train_trip.service_id
           FROM public.train_trip
          WHERE (train_trip.service_id IS NOT NULL)
        ), n AS (
         SELECT train_trip_stop.trip_id,
            (count(*))::integer AS stops
           FROM public.train_trip_stop
          GROUP BY train_trip_stop.trip_id
        ), tt AS (
         SELECT t.id,
            t.edition_id,
            t.operator_id,
            t.train_no,
            t.days,
            t.service_id,
            COALESCE(n.stops, 0) AS stops
           FROM (public.train_trip t
             LEFT JOIN n ON ((n.trip_id = t.id)))
        )
 SELECT t.id AS trip_id
   FROM ((tt t
     JOIN pair p ON (((p.a_id = t.edition_id) AND p.same_publisher AND p.b_newer)))
     JOIN svc s ON (((s.edition_id = p.b_id) AND (s.service_id = t.service_id))))
UNION
 SELECT t.id AS trip_id
   FROM ((tt t
     JOIN tt b ON (((b.operator_id = t.operator_id) AND (b.train_no = t.train_no) AND (b.edition_id <> t.edition_id) AND ((b.days & t.days) <> 0))))
     JOIN pair p ON (((p.a_id = t.edition_id) AND (p.b_id = b.edition_id))))
  WHERE
        CASE
            WHEN p.same_publisher THEN p.b_newer
            WHEN (b.stops <> t.stops) THEN (b.stops > t.stops)
            ELSE p.b_newer
        END
  WITH NO DATA;

CREATE TABLE public.operator_train_note (
    id bigint NOT NULL,
    operator_id text NOT NULL,
    train_no text NOT NULL,
    kind text DEFAULT 'note'::text NOT NULL,
    date_value text,
    date_precision text,
    date_from date GENERATED ALWAYS AS (public.fuzzy_from(date_value, date_precision)) STORED,
    date_to date GENERATED ALWAYS AS (public.fuzzy_to(date_value, date_precision)) STORED,
    text text NOT NULL,
    source_id text NOT NULL,
    ord integer DEFAULT 0 NOT NULL,
    CONSTRAINT operator_train_note_date_fuzzy_chk CHECK (public.fuzzy_valid(date_value, date_precision)),
    CONSTRAINT operator_train_note_kind_chk CHECK ((kind = ANY (ARRAY['note'::text, 'first_run'::text, 'last_run'::text]))),
    CONSTRAINT operator_train_note_train_no_check CHECK ((train_no <> ''::text))
);

ALTER TABLE public.operator_train_note ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.operator_train_note_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.operator_train_relation (
    id bigint NOT NULL,
    operator_id text NOT NULL,
    train_no text NOT NULL,
    related_train_no text NOT NULL,
    kind text NOT NULL,
    valid_from_value text,
    valid_from_precision text,
    valid_from_from date GENERATED ALWAYS AS (public.fuzzy_from(valid_from_value, valid_from_precision)) STORED,
    valid_from_to date GENERATED ALWAYS AS (public.fuzzy_to(valid_from_value, valid_from_precision)) STORED,
    valid_to_value text,
    valid_to_precision text,
    valid_to_from date GENERATED ALWAYS AS (public.fuzzy_from(valid_to_value, valid_to_precision)) STORED,
    valid_to_to date GENERATED ALWAYS AS (public.fuzzy_to(valid_to_value, valid_to_precision)) STORED,
    source_id text NOT NULL,
    note text,
    ord integer DEFAULT 0 NOT NULL,
    CONSTRAINT operator_train_relation_check CHECK ((train_no <> related_train_no)),
    CONSTRAINT operator_train_relation_kind_chk CHECK ((kind = ANY (ARRAY['coupled'::text, 'split'::text, 'merge'::text]))),
    CONSTRAINT operator_train_relation_related_train_no_check CHECK ((related_train_no <> ''::text)),
    CONSTRAINT operator_train_relation_train_no_check CHECK ((train_no <> ''::text)),
    CONSTRAINT operator_train_relation_valid_from_fuzzy_chk CHECK (public.fuzzy_valid(valid_from_value, valid_from_precision)),
    CONSTRAINT operator_train_relation_valid_to_fuzzy_chk CHECK (public.fuzzy_valid(valid_to_value, valid_to_precision))
);

ALTER TABLE public.operator_train_relation ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.operator_train_relation_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.plan_milestone (
    id bigint NOT NULL,
    plan_id text NOT NULL,
    stage text NOT NULL,
    expected_value text,
    expected_precision text NOT NULL,
    expected_from date GENERATED ALWAYS AS (public.fuzzy_from(expected_value, expected_precision)) STORED,
    expected_to date GENERATED ALWAYS AS (public.fuzzy_to(expected_value, expected_precision)) STORED,
    basis text NOT NULL,
    as_of_value text,
    as_of_precision text,
    as_of_from date GENERATED ALWAYS AS (public.fuzzy_from(as_of_value, as_of_precision)) STORED,
    as_of_to date GENERATED ALWAYS AS (public.fuzzy_to(as_of_value, as_of_precision)) STORED,
    source_id text,
    note text,
    CONSTRAINT plan_milestone_as_of_fuzzy_chk CHECK (public.fuzzy_valid(as_of_value, as_of_precision)),
    CONSTRAINT plan_milestone_as_of_precision_chk CHECK ((as_of_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT plan_milestone_basis_chk CHECK ((basis = ANY (ARRAY['official'::text, 'press'::text, 'estimate'::text]))),
    CONSTRAINT plan_milestone_basis_source_chk CHECK (((basis <> 'estimate'::text) AND (source_id IS NOT NULL))),
    CONSTRAINT plan_milestone_expected_fuzzy_chk CHECK (public.fuzzy_valid(expected_value, expected_precision)),
    CONSTRAINT plan_milestone_expected_precision_chk CHECK ((expected_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT plan_milestone_stage_chk CHECK ((stage = ANY (ARRAY['concept'::text, 'plan_listed'::text, 'prefeasibility'::text, 'feasibility'::text, 'strategic_eia'::text, 'basic_plan'::text, 'basic_design'::text, 'eia'::text, 'detail_design'::text, 'construction'::text, 'trial_run'::text, 'opened'::text, 'abandoned'::text, 'dormant'::text])))
);

ALTER TABLE public.plan_milestone ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.plan_milestone_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.plan_program (
    id text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    name_full text,
    kind text NOT NULL,
    short text NOT NULL,
    round integer,
    region_code text,
    period_from integer,
    period_to integer,
    issuer text,
    legal_basis text,
    status text NOT NULL,
    parent_id text,
    summary text,
    document_note text,
    ord integer NOT NULL,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT plan_program_id_chk CHECK ((id ~ '^pp-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT plan_program_kind_chk CHECK ((kind = ANY (ARRAY['territorial'::text, 'national_rail'::text, 'metro_network'::text, 'wide_area_transport'::text, 'wide_area_improvement'::text, 'transfer_center'::text, 'other'::text]))),
    CONSTRAINT plan_program_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT plan_program_period_chk CHECK (((period_from IS NULL) OR (period_to IS NULL) OR (period_to >= period_from))),
    CONSTRAINT plan_program_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT plan_program_round_check CHECK ((round >= 1)),
    CONSTRAINT plan_program_status_chk CHECK ((status = ANY (ARRAY['current'::text, 'superseded'::text, 'draft'::text])))
);

CREATE TABLE public.plan_program_figure (
    program_id text NOT NULL,
    seq integer NOT NULL,
    label text NOT NULL,
    value text NOT NULL,
    source_id text
);

CREATE TABLE public.plan_program_notice (
    id bigint NOT NULL,
    program_id text NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    number text,
    date_value text,
    date_precision text NOT NULL,
    date_from date GENERATED ALWAYS AS (public.fuzzy_from(date_value, date_precision)) STORED,
    date_to date GENERATED ALWAYS AS (public.fuzzy_to(date_value, date_precision)) STORED,
    note text,
    source_id text NOT NULL,
    seq integer NOT NULL,
    CONSTRAINT plan_program_notice_date_fuzzy_chk CHECK (public.fuzzy_valid(date_value, date_precision)),
    CONSTRAINT plan_program_notice_date_precision_chk CHECK ((date_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT plan_program_notice_kind_chk CHECK ((kind = ANY (ARRAY['approval'::text, 'amendment'::text, 'correction'::text, 'submission'::text, 'other'::text])))
);

ALTER TABLE public.plan_program_notice ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.plan_program_notice_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.plan_program_point (
    program_id text NOT NULL,
    seq integer NOT NULL,
    text text NOT NULL
);

ALTER TABLE public.plan_ref ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.plan_ref_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.plan_relation (
    id bigint NOT NULL,
    plan_id text NOT NULL,
    target_plan_id text NOT NULL,
    relation text NOT NULL,
    note text,
    source_id text NOT NULL,
    CONSTRAINT plan_relation_relation_chk CHECK ((relation = ANY (ARRAY['succeeded_by'::text, 'part_of'::text, 'same_corridor'::text, 'related'::text]))),
    CONSTRAINT plan_relation_self_chk CHECK ((plan_id <> target_plan_id))
);

ALTER TABLE public.plan_relation ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.plan_relation_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.plan_stage_event (
    id bigint NOT NULL,
    plan_id text NOT NULL,
    stage text NOT NULL,
    kind text DEFAULT 'reached'::text NOT NULL,
    date_value text,
    date_precision text NOT NULL,
    date_from date GENERATED ALWAYS AS (public.fuzzy_from(date_value, date_precision)) STORED,
    date_to date GENERATED ALWAYS AS (public.fuzzy_to(date_value, date_precision)) STORED,
    note text,
    source_id text NOT NULL,
    origin text DEFAULT 'manual'::text NOT NULL,
    CONSTRAINT plan_stage_event_date_fuzzy_chk CHECK (public.fuzzy_valid(date_value, date_precision)),
    CONSTRAINT plan_stage_event_date_precision_chk CHECK ((date_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT plan_stage_event_kind_chk CHECK ((kind = ANY (ARRAY['reached'::text, 'withdrawn'::text, 'dormant'::text]))),
    CONSTRAINT plan_stage_event_origin_chk CHECK ((origin = ANY (ARRAY['manual'::text, 'gazette_auto'::text, 'agent'::text]))),
    CONSTRAINT plan_stage_event_stage_chk CHECK ((stage = ANY (ARRAY['concept'::text, 'plan_listed'::text, 'prefeasibility'::text, 'feasibility'::text, 'strategic_eia'::text, 'basic_plan'::text, 'basic_design'::text, 'eia'::text, 'detail_design'::text, 'construction'::text, 'trial_run'::text, 'opened'::text, 'abandoned'::text, 'dormant'::text])))
);

ALTER TABLE public.plan_stage_event ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.plan_stage_event_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.plan_watch_keyword (
    plan_id text NOT NULL,
    keyword text NOT NULL
);

CREATE TABLE public.record_source (
    id bigint NOT NULL,
    entity_id text NOT NULL,
    source_id text NOT NULL,
    field text,
    locator text,
    note text,
    ord integer DEFAULT 0 NOT NULL
);

ALTER TABLE public.record_source ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.record_source_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.ref_external_system (
    code text NOT NULL,
    name_ko text NOT NULL,
    source_id text,
    entity_type text,
    multi_per_entity boolean DEFAULT true NOT NULL,
    multi_entity_per_code boolean DEFAULT false NOT NULL,
    note text,
    code_role text,
    CONSTRAINT ref_external_system_code_role_chk CHECK ((code_role = ANY (ARRAY['line_no'::text, 'line_code'::text, 'stn_code'::text]))),
    CONSTRAINT ref_external_system_entity_type_chk CHECK ((entity_type = ANY (ARRAY['source'::text, 'operator'::text, 'station'::text, 'line_station'::text, 'line'::text, 'train_class'::text, 'service'::text, 'plan_program'::text, 'plan'::text, 'event'::text, 'train_number_range'::text, 'rolling_stock_range'::text, 'transfer_center'::text, 'route_map'::text, 'glossary_term'::text, 'facility'::text, 'source_group'::text, 'rolling_stock_model'::text])))
);

CREATE TABLE public.rolling_stock_model (
    id text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    name_full text,
    operator_id text,
    train_class_id text,
    status text DEFAULT 'active'::text NOT NULL,
    introduced_value text,
    introduced_precision text,
    introduced_from date GENERATED ALWAYS AS (public.fuzzy_from(introduced_value, introduced_precision)) STORED,
    introduced_to date GENERATED ALWAYS AS (public.fuzzy_to(introduced_value, introduced_precision)) STORED,
    max_speed_kmh integer,
    description text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT rolling_stock_model_id_chk CHECK ((id ~ '^rsm-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT rolling_stock_model_introduced_fuzzy_chk CHECK (public.fuzzy_valid(introduced_value, introduced_precision)),
    CONSTRAINT rolling_stock_model_max_speed_kmh_check CHECK ((max_speed_kmh > 0)),
    CONSTRAINT rolling_stock_model_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT rolling_stock_model_review_status_chk CHECK ((review_status = ANY (ARRAY['unverified'::text, 'verified'::text, 'flagged'::text]))),
    CONSTRAINT rolling_stock_model_status_chk CHECK ((status = ANY (ARRAY['active'::text, 'retired'::text])))
);

CREATE TABLE public.rolling_stock_range (
    id text NOT NULL,
    operator_id text NOT NULL,
    series text NOT NULL,
    number_prefix text,
    number_from integer NOT NULL,
    number_to integer NOT NULL,
    digits integer NOT NULL,
    "group" text NOT NULL,
    model text,
    train_class_id text,
    number_rule text,
    status text NOT NULL,
    introduced_value text,
    introduced_precision text,
    introduced_from date GENERATED ALWAYS AS (public.fuzzy_from(introduced_value, introduced_precision)) STORED,
    introduced_to date GENERATED ALWAYS AS (public.fuzzy_to(introduced_value, introduced_precision)) STORED,
    retired_value text,
    retired_precision text,
    retired_from date GENERATED ALWAYS AS (public.fuzzy_from(retired_value, retired_precision)) STORED,
    retired_to date GENERATED ALWAYS AS (public.fuzzy_to(retired_value, retired_precision)) STORED,
    owner_note text,
    formation_label text,
    formation_from text,
    formation_to text,
    formation_count integer,
    formation_cars integer,
    formation_code_prefix text,
    formation_note text,
    note text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    model_id text,
    CONSTRAINT rolling_stock_range_digits_check CHECK ((digits > 0)),
    CONSTRAINT rolling_stock_range_group_chk CHECK (("group" = ANY (ARRAY['high_speed'::text, 'intercity'::text, 'wide_area'::text, 'metro'::text, 'locomotive'::text, 'coach'::text, 'freight'::text, 'other'::text]))),
    CONSTRAINT rolling_stock_range_id_chk CHECK ((id ~ '^rsn-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT rolling_stock_range_introduced_fuzzy_chk CHECK (public.fuzzy_valid(introduced_value, introduced_precision)),
    CONSTRAINT rolling_stock_range_introduced_precision_chk CHECK ((introduced_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT rolling_stock_range_range_chk CHECK ((number_to >= number_from)),
    CONSTRAINT rolling_stock_range_retired_fuzzy_chk CHECK (public.fuzzy_valid(retired_value, retired_precision)),
    CONSTRAINT rolling_stock_range_retired_precision_chk CHECK ((retired_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT rolling_stock_range_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT rolling_stock_range_status_chk CHECK ((status = ANY (ARRAY['operating'::text, 'planned'::text, 'closed'::text])))
);

CREATE TABLE public.rolling_stock_range_line (
    range_id text NOT NULL,
    line_id text NOT NULL
);

CREATE TABLE public.rolling_stock_range_service (
    range_id text NOT NULL,
    service_id text NOT NULL
);

CREATE TABLE public.route_map (
    id text NOT NULL,
    title_ko text NOT NULL,
    title_en text,
    publisher text NOT NULL,
    region text,
    mode text NOT NULL,
    document_id uuid,
    url text NOT NULL,
    license text NOT NULL,
    attribution text NOT NULL,
    as_of text,
    width integer,
    height integer,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT route_map_embed_chk CHECK (((mode <> 'embed'::text) OR (document_id IS NOT NULL))),
    CONSTRAINT route_map_id_chk CHECK ((id ~ '^map-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT route_map_mode_chk CHECK ((mode = ANY (ARRAY['embed'::text, 'link'::text]))),
    CONSTRAINT route_map_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text])))
);

CREATE TABLE public.service_route_label (
    id bigint NOT NULL,
    service_id text NOT NULL,
    direction text NOT NULL,
    origin_station_id text NOT NULL,
    dest_station_id text NOT NULL,
    run_type text NOT NULL,
    path_key text DEFAULT ''::text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    ord integer DEFAULT 0 NOT NULL,
    note text,
    CONSTRAINT service_route_label_direction_chk CHECK ((direction = ANY (ARRAY['up'::text, 'down'::text, 'inner'::text, 'outer'::text, 'unknown'::text]))),
    CONSTRAINT service_route_label_run_type_chk CHECK ((run_type = ANY (ARRAY['local'::text, 'express'::text, 'rapid'::text, 'limited'::text, 'through'::text])))
);

ALTER TABLE public.service_route_label ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.service_route_label_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.service_source_route (
    service_id text NOT NULL,
    dataset_key text NOT NULL,
    source_code text NOT NULL,
    label text,
    note text,
    ord integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.source (
    id text NOT NULL,
    title text NOT NULL,
    publisher text NOT NULL,
    type text NOT NULL,
    url text,
    license text NOT NULL,
    license_class text NOT NULL,
    attribution text,
    published_value text,
    published_precision text,
    published_from date GENERATED ALWAYS AS (public.fuzzy_from(published_value, published_precision)) STORED,
    published_to date GENERATED ALWAYS AS (public.fuzzy_to(published_value, published_precision)) STORED,
    published_raw text,
    data_as_of text,
    retrieved_at date NOT NULL,
    refresh text,
    notice_number text,
    dataset_key text,
    download jsonb,
    note text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    group_id text,
    region_code text,
    CONSTRAINT source_id_chk CHECK ((id ~ '^src-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT source_license_class_chk CHECK ((license_class = ANY (ARRAY['public_work'::text, 'kogl_1'::text, 'kogl_2'::text, 'kogl_3'::text, 'kogl_4'::text, 'open'::text, 'restricted'::text, 'unknown'::text]))),
    CONSTRAINT source_published_fuzzy_chk CHECK (public.fuzzy_valid(published_value, published_precision)),
    CONSTRAINT source_published_precision_chk CHECK ((published_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT source_refresh_chk CHECK ((refresh = ANY (ARRAY['yearly'::text, 'quarterly'::text, 'monthly'::text, 'on_event'::text, 'once'::text]))),
    CONSTRAINT source_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT source_type_chk CHECK ((type = ANY (ARRAY['dataset_file'::text, 'dataset_api'::text, 'notice'::text, 'law'::text, 'press_release'::text, 'official_page'::text, 'news'::text, 'map_image'::text, 'manual'::text, 'wiki'::text, 'report'::text, 'eia'::text, 'feasibility'::text, 'minutes'::text, 'map_data'::text, 'blog'::text])))
);

CREATE TABLE public.source_document (
    source_id text NOT NULL,
    document_id uuid NOT NULL,
    role text NOT NULL,
    CONSTRAINT source_document_role_chk CHECK ((role = ANY (ARRAY['original'::text, 'text_extract'::text, 'snapshot'::text, 'attachment'::text])))
);

CREATE TABLE public.source_group (
    id text NOT NULL,
    name_ko text NOT NULL,
    kind text NOT NULL,
    tier text NOT NULL,
    issuer text,
    operator_id text,
    homepage text,
    default_license text,
    default_license_class text,
    default_attribution text,
    description text,
    ord integer DEFAULT 0 NOT NULL,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT source_group_id_chk CHECK ((id ~ '^sg-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT source_group_kind_chk CHECK ((kind = ANY (ARRAY['central_government'::text, 'local_government'::text, 'legislature'::text, 'public_agency'::text, 'operator'::text, 'research'::text, 'media'::text, 'academic'::text, 'community'::text, 'internal'::text]))),
    CONSTRAINT source_group_license_class_chk CHECK ((default_license_class = ANY (ARRAY['public_work'::text, 'kogl_1'::text, 'kogl_2'::text, 'kogl_3'::text, 'kogl_4'::text, 'open'::text, 'restricted'::text, 'unknown'::text]))),
    CONSTRAINT source_group_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT source_group_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT source_group_tier_chk CHECK ((tier = ANY (ARRAY['legal'::text, 'official'::text, 'press'::text, 'auxiliary'::text])))
);

ALTER TABLE public.stop_pattern ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.stop_pattern_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.train_class (
    id text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    name_hanja text,
    name_full text,
    tier text,
    status text DEFAULT 'active'::text NOT NULL,
    successor_id text,
    max_speed_kmh integer,
    started_value text,
    started_precision text,
    started_from date GENERATED ALWAYS AS (public.fuzzy_from(started_value, started_precision)) STORED,
    started_to date GENERATED ALWAYS AS (public.fuzzy_to(started_value, started_precision)) STORED,
    ended_value text,
    ended_precision text,
    ended_from date GENERATED ALWAYS AS (public.fuzzy_from(ended_value, ended_precision)) STORED,
    ended_to date GENERATED ALWAYS AS (public.fuzzy_to(ended_value, ended_precision)) STORED,
    description text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT train_class_ended_fuzzy_chk CHECK (public.fuzzy_valid(ended_value, ended_precision)),
    CONSTRAINT train_class_ended_precision_chk CHECK ((ended_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT train_class_id_chk CHECK ((id ~ '^tc-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT train_class_max_speed_kmh_check CHECK ((max_speed_kmh > 0)),
    CONSTRAINT train_class_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT train_class_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT train_class_started_fuzzy_chk CHECK (public.fuzzy_valid(started_value, started_precision)),
    CONSTRAINT train_class_started_precision_chk CHECK ((started_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT train_class_status_chk CHECK ((status = ANY (ARRAY['active'::text, 'retired'::text]))),
    CONSTRAINT train_class_tier_chk CHECK ((tier = ANY (ARRAY['high_speed'::text, 'semi_high_speed'::text, 'express'::text, 'local'::text, 'commuter'::text])))
);

CREATE TABLE public.train_number_range (
    id text NOT NULL,
    operator_id text NOT NULL,
    code_prefix text,
    range_from integer NOT NULL,
    range_to integer NOT NULL,
    "group" text NOT NULL,
    train_class_id text,
    route_text text,
    parity_rule text,
    valid_from_value text,
    valid_from_precision text,
    valid_from_from date GENERATED ALWAYS AS (public.fuzzy_from(valid_from_value, valid_from_precision)) STORED,
    valid_from_to date GENERATED ALWAYS AS (public.fuzzy_to(valid_from_value, valid_from_precision)) STORED,
    valid_to_value text,
    valid_to_precision text,
    valid_to_from date GENERATED ALWAYS AS (public.fuzzy_from(valid_to_value, valid_to_precision)) STORED,
    valid_to_to date GENERATED ALWAYS AS (public.fuzzy_to(valid_to_value, valid_to_precision)) STORED,
    note text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT train_number_range_group_chk CHECK (("group" = ANY (ARRAY['high_speed'::text, 'intercity'::text, 'wide_area'::text, 'metro'::text, 'freight'::text, 'non_revenue'::text, 'other'::text]))),
    CONSTRAINT train_number_range_id_chk CHECK ((id ~ '^tnr-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT train_number_range_parity_rule_chk CHECK ((parity_rule = ANY (ARRAY['odd_down_even_up'::text, 'odd_up_even_down'::text, 'none'::text]))),
    CONSTRAINT train_number_range_range_chk CHECK ((range_to >= range_from)),
    CONSTRAINT train_number_range_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT train_number_range_valid_from_fuzzy_chk CHECK (public.fuzzy_valid(valid_from_value, valid_from_precision)),
    CONSTRAINT train_number_range_valid_from_precision_chk CHECK ((valid_from_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT train_number_range_valid_to_fuzzy_chk CHECK (public.fuzzy_valid(valid_to_value, valid_to_precision)),
    CONSTRAINT train_number_range_valid_to_precision_chk CHECK ((valid_to_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text])))
);

CREATE TABLE public.train_number_range_line (
    range_id text NOT NULL,
    line_id text NOT NULL
);

CREATE TABLE public.train_number_range_service (
    range_id text NOT NULL,
    service_id text NOT NULL
);

ALTER TABLE public.train_trip ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.train_trip_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.transfer_center (
    id text NOT NULL,
    name_ko text NOT NULL,
    name_en text,
    name_full text,
    kind text NOT NULL,
    region_code text,
    area_code text,
    status text NOT NULL,
    status_as_of_value text,
    status_as_of_precision text,
    status_as_of_from date GENERATED ALWAYS AS (public.fuzzy_from(status_as_of_value, status_as_of_precision)) STORED,
    status_as_of_to date GENERATED ALWAYS AS (public.fuzzy_to(status_as_of_value, status_as_of_precision)) STORED,
    status_source_id text NOT NULL,
    description text,
    checked_at date NOT NULL,
    provenance_note text,
    review_status text DEFAULT 'unverified'::text NOT NULL,
    reviewed_at timestamp with time zone,
    editor_note text,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    last_changeset_id text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    delete_reason text,
    CONSTRAINT transfer_center_id_chk CHECK ((id ~ '^xc-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'::text)),
    CONSTRAINT transfer_center_kind_chk CHECK ((kind = ANY (ARRAY['complex'::text, 'transfer'::text]))),
    CONSTRAINT transfer_center_name_ko_chk CHECK ((name_ko <> ''::text)),
    CONSTRAINT transfer_center_review_status_chk CHECK ((review_status = ANY (ARRAY['verified'::text, 'unverified'::text, 'flagged'::text]))),
    CONSTRAINT transfer_center_status_as_of_fuzzy_chk CHECK (public.fuzzy_valid(status_as_of_value, status_as_of_precision)),
    CONSTRAINT transfer_center_status_as_of_precision_chk CHECK ((status_as_of_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT transfer_center_status_chk CHECK ((status = ANY (ARRAY['planned'::text, 'design'::text, 'construction'::text, 'completed'::text, 'withdrawn'::text, 'unknown'::text])))
);

CREATE TABLE public.transfer_center_plan (
    center_id text NOT NULL,
    plan_id text NOT NULL
);

CREATE TABLE public.transfer_center_plan_ref (
    id bigint NOT NULL,
    center_id text NOT NULL,
    program_id text NOT NULL,
    class text NOT NULL,
    name_raw text NOT NULL,
    cost_100m_krw numeric(12,1),
    rail_now text,
    rail_future text,
    page text,
    note text,
    source_id text NOT NULL,
    seq integer NOT NULL,
    CONSTRAINT transfer_center_plan_ref_class_chk CHECK ((class = ANY (ARRAY['pilot'::text, 'candidate'::text, 'new'::text, 'continued'::text, 'review'::text])))
);

ALTER TABLE public.transfer_center_plan_ref ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.transfer_center_plan_ref_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.transfer_center_station (
    center_id text NOT NULL,
    station_id text NOT NULL
);

CREATE TABLE public.transfer_center_status_event (
    id bigint NOT NULL,
    center_id text NOT NULL,
    status text NOT NULL,
    date_value text,
    date_precision text NOT NULL,
    date_from date GENERATED ALWAYS AS (public.fuzzy_from(date_value, date_precision)) STORED,
    date_to date GENERATED ALWAYS AS (public.fuzzy_to(date_value, date_precision)) STORED,
    note text,
    source_id text NOT NULL,
    CONSTRAINT transfer_center_status_event_date_fuzzy_chk CHECK (public.fuzzy_valid(date_value, date_precision)),
    CONSTRAINT transfer_center_status_event_date_precision_chk CHECK ((date_precision = ANY (ARRAY['day'::text, 'month'::text, 'half'::text, 'year'::text, 'unknown'::text]))),
    CONSTRAINT transfer_center_status_event_status_chk CHECK ((status = ANY (ARRAY['planned'::text, 'design'::text, 'construction'::text, 'completed'::text, 'withdrawn'::text, 'unknown'::text])))
);

ALTER TABLE public.transfer_center_status_event ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.transfer_center_status_event_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE VIEW public.v_entity_code AS
 SELECT e.entity_id,
    r.code_role,
    e.code,
    e.system,
    e.is_primary
   FROM (public.external_ref e
     JOIN public.ref_external_system r ON ((r.code = e.system)))
  WHERE (r.code_role IS NOT NULL);

CREATE VIEW public.v_plan_station AS
 SELECT DISTINCT ON (x.plan_id, x.station_id) x.plan_id,
    x.station_id,
        CASE
            WHEN (vs.status = ANY (ARRAY['operating'::text, 'suspended'::text])) THEN 'existing'::text
            ELSE 'new'::text
        END AS role
   FROM (((( SELECT pl.plan_id,
            ls.station_id
           FROM (public.plan_line pl
             JOIN public.line_station ls ON (((ls.line_id = pl.line_id) AND (ls.deleted_at IS NULL))))
          WHERE ((pl.role = ANY (ARRAY['new'::text, 'extends'::text])) AND pl.is_representative AND (pl.dropped_precision IS NULL))
        UNION
         SELECT pl.plan_id,
            ls.station_id
           FROM (public.plan_line pl
             JOIN public.line_station ls ON (((ls.id = pl.from_line_station_id) AND (ls.deleted_at IS NULL))))
          WHERE ((pl.role = 'upgrades'::text) AND (pl.from_line_station_id = pl.to_line_station_id))) x
     JOIN public.plan p ON (((p.id = x.plan_id) AND (p.deleted_at IS NULL))))
     JOIN public.station s ON (((s.id = x.station_id) AND (s.deleted_at IS NULL))))
     LEFT JOIN public.v_station_status vs ON ((vs.station_id = x.station_id)))
  ORDER BY x.plan_id, x.station_id;

CREATE VIEW public.v_event_derived AS
 WITH raw AS (
         SELECT 1 AS grp,
            l.id AS target,
            'opened'::text AS type,
            l.opened_value AS dv,
            l.opened_precision AS dp,
            (l.name_ko || ' 개통'::text) AS title,
            NULL::text AS note,
            ARRAY[l.id] AS targets
           FROM public.line l
          WHERE ((l.deleted_at IS NULL) AND (l.opened_precision IS NOT NULL) AND (l.opened_precision <> 'unknown'::text) AND (public.fuzzy_from(l.opened_value, l.opened_precision) <= CURRENT_DATE))
        UNION ALL
         SELECT 1,
            l.id,
            'closed'::text,
            l.closed_value,
            l.closed_precision,
            (l.name_ko || ' 폐지'::text),
            NULL::text,
            ARRAY[l.id] AS "array"
           FROM public.line l
          WHERE ((l.deleted_at IS NULL) AND (l.closed_precision IS NOT NULL))
        UNION ALL
         SELECT 2,
            s.id,
            'opened'::text,
            st.opened_value,
            st.opened_precision,
            (s.name_ko || '역 개통'::text),
            NULL::text,
            (ARRAY[s.id] || COALESCE(( SELECT array_agg(v.line_id) AS array_agg
                   FROM public.v_station_line v
                  WHERE (v.station_id = s.id)), '{}'::text[]))
           FROM (public.station s
             JOIN public.v_station_status st ON ((st.station_id = s.id)))
          WHERE ((st.status = 'operating'::text) AND (st.opened_precision IS NOT NULL) AND (st.opened_precision <> 'unknown'::text) AND (public.fuzzy_from(st.opened_value, st.opened_precision) <= CURRENT_DATE))
        UNION ALL
         SELECT 2,
            s.id,
            'closed'::text,
            st.closed_value,
            st.closed_precision,
            (s.name_ko || '역 폐지'::text),
            NULL::text,
            (ARRAY[s.id] || COALESCE(( SELECT array_agg(v.line_id) AS array_agg
                   FROM public.v_station_line v
                  WHERE (v.station_id = s.id)), '{}'::text[]))
           FROM (public.station s
             JOIN public.v_station_status st ON ((st.station_id = s.id)))
          WHERE ((st.status = 'closed'::text) AND (st.closed_precision IS NOT NULL))
        UNION ALL
         SELECT 3,
            sv.id,
            'service_started'::text,
            sv.opened_value,
            sv.opened_precision,
            (sv.name_ko || ' 운행 개시'::text),
            NULL::text,
            (ARRAY[sv.id] || COALESCE(( SELECT array_agg(sl.line_id ORDER BY sl.seq) AS array_agg
                   FROM public.service_line sl
                  WHERE (sl.service_id = sv.id)), '{}'::text[]))
           FROM public.service sv
          WHERE ((sv.deleted_at IS NULL) AND (sv.opened_precision IS NOT NULL) AND (sv.opened_precision <> 'unknown'::text) AND (public.fuzzy_from(sv.opened_value, sv.opened_precision) <= CURRENT_DATE))
        UNION ALL
         SELECT 3,
            sv.id,
            'service_ended'::text,
            sv.closed_value,
            sv.closed_precision,
            (sv.name_ko || ' 운행 종료'::text),
            NULL::text,
            (ARRAY[sv.id] || COALESCE(( SELECT array_agg(sl.line_id ORDER BY sl.seq) AS array_agg
                   FROM public.service_line sl
                  WHERE (sl.service_id = sv.id)), '{}'::text[]))
           FROM public.service sv
          WHERE ((sv.deleted_at IS NULL) AND (sv.closed_precision IS NOT NULL))
        UNION ALL
         SELECT 4,
            p.id,
                CASE e.stage
                    WHEN 'plan_listed'::text THEN 'plan_listed'::text
                    WHEN 'opened'::text THEN 'opened'::text
                    ELSE 'stage_changed'::text
                END AS "case",
            e.date_value,
            e.date_precision,
            (((((p.name_ko || '('::text) || COALESCE(( SELECT f.section
                   FROM public.plan_ref f
                  WHERE (f.plan_id = p.id)
                  ORDER BY f.seq
                 LIMIT 1), ''::text)) || ') '::text) ||
                CASE e.stage
                    WHEN 'concept'::text THEN '구상'::text
                    WHEN 'plan_listed'::text THEN '상위 계획 반영'::text
                    WHEN 'prefeasibility'::text THEN '사전타당성조사'::text
                    WHEN 'feasibility'::text THEN '예비타당성조사'::text
                    WHEN 'strategic_eia'::text THEN '전략환경영향평가'::text
                    WHEN 'basic_plan'::text THEN '기본계획'::text
                    WHEN 'basic_design'::text THEN '기본설계'::text
                    WHEN 'eia'::text THEN '환경영향평가'::text
                    WHEN 'detail_design'::text THEN '실시설계·실시계획 승인'::text
                    WHEN 'construction'::text THEN '착공'::text
                    WHEN 'trial_run'::text THEN '시운전'::text
                    WHEN 'opened'::text THEN '개통'::text
                    WHEN 'abandoned'::text THEN '폐기'::text
                    WHEN 'dormant'::text THEN '휴면'::text
                    ELSE e.stage
                END) ||
                CASE e.kind
                    WHEN 'withdrawn'::text THEN ' 철회'::text
                    ELSE ''::text
                END),
            e.note,
            ((ARRAY[p.id] || COALESCE(( SELECT array_agg(pl.line_id) AS array_agg
                   FROM public.plan_line pl
                  WHERE (pl.plan_id = p.id)), '{}'::text[])) || COALESCE(( SELECT array_agg(ps.station_id) AS array_agg
                   FROM public.v_plan_station ps
                  WHERE (ps.plan_id = p.id)), '{}'::text[]))
           FROM (public.plan p
             JOIN public.plan_stage_event e ON ((e.plan_id = p.id)))
          WHERE (p.deleted_at IS NULL)
        ), numbered AS (
         SELECT r.grp,
            r.target,
            r.type,
            r.dv,
            r.dp,
            r.title,
            r.note,
            r.targets,
            public.event_slug(r.type, r.target, r.dv) AS base,
            row_number() OVER (PARTITION BY (public.event_slug(r.type, r.target, r.dv)) ORDER BY r.grp, r.target, (public.fuzzy_from(r.dv, r.dp)), r.title) AS n
           FROM raw r
        )
 SELECT
        CASE
            WHEN (n = 1) THEN base
            ELSE ((base || '-'::text) || n)
        END AS id,
    type,
    dv AS date_value,
    dp AS date_precision,
    title,
    note,
    targets,
    target AS subject_id
   FROM numbered;

CREATE VIEW public.v_event_all AS
 SELECT e.id,
    e.type,
    e.date_value,
    e.date_precision,
    e.title,
    e.note,
    e.origin,
    COALESCE(( SELECT array_agg(t.entity_id ORDER BY t.role DESC, t.entity_id) AS array_agg
           FROM public.event_target t
          WHERE (t.event_id = e.id)), '{}'::text[]) AS targets,
    false AS derived
   FROM public.event e
  WHERE (e.deleted_at IS NULL)
UNION ALL
 SELECT d.id,
    d.type,
    d.date_value,
    d.date_precision,
    d.title,
    d.note,
    'derived'::text AS origin,
    d.targets,
    true AS derived
   FROM public.v_event_derived d
  WHERE (NOT (EXISTS ( SELECT 1
           FROM public.event e
          WHERE (e.id = d.id))));

CREATE VIEW public.v_line_branch AS
 SELECT DISTINCT ON (l.id) l.id AS line_id,
    e.code AS line_no,
    COALESCE(p.id, m.id) AS branch_of_line_id,
        CASE
            WHEN (p.id IS NOT NULL) THEN pe.code
            ELSE ( SELECT me.code
               FROM public.external_ref me
              WHERE ((me.entity_id = m.id) AND (me.system = 'molit_line_no'::text) AND (length(me.code) = 3))
              ORDER BY me.is_primary DESC, me.code
             LIMIT 1)
        END AS branch_of_line_no,
        CASE
            WHEN (p.id IS NOT NULL) THEN 'line_no'::text
            WHEN (m.id IS NOT NULL) THEN 'manual'::text
            ELSE NULL::text
        END AS basis
   FROM ((((public.line l
     LEFT JOIN public.external_ref e ON (((e.entity_id = l.id) AND (e.system = 'molit_line_no'::text) AND (length(e.code) = 5))))
     LEFT JOIN public.external_ref pe ON (((pe.system = 'molit_line_no'::text) AND (pe.code = "left"(e.code, 3)))))
     LEFT JOIN public.line p ON (((p.id = pe.entity_id) AND (p.deleted_at IS NULL))))
     LEFT JOIN public.line m ON (((m.id = l.branch_of_id) AND (m.deleted_at IS NULL))))
  WHERE ((l.deleted_at IS NULL) AND ((e.code IS NOT NULL) OR (l.branch_of_id IS NOT NULL)))
  ORDER BY l.id, e.is_primary DESC NULLS LAST, p.id, e.code;

CREATE VIEW public.v_plan_target_open AS
 SELECT DISTINCT ON (m.plan_id) m.plan_id,
    m.expected_value AS value,
    m.expected_precision AS "precision",
    m.expected_from AS date_from,
    m.expected_to AS date_to,
    m.basis,
    m.source_id,
    m.as_of_value,
    m.as_of_precision
   FROM (public.plan_milestone m
     JOIN public.plan p ON (((p.id = m.plan_id) AND (p.deleted_at IS NULL))))
  WHERE (m.stage = 'opened'::text)
  ORDER BY m.plan_id, m.as_of_from DESC NULLS LAST, m.id DESC;

CREATE VIEW public.v_line_plan_summary AS
 SELECT pl.line_id,
    array_agg(pl.plan_id ORDER BY pl.plan_id) AS plan_ids,
    json_agg(json_build_object('plan_id', pl.plan_id, 'name_ko', p.name_ko, 'role', pl.role, 'stage', s.stage, 'target_value', t.value, 'target_precision', t."precision", 'delayed', ((t.date_to IS NOT NULL) AND (t.date_to < CURRENT_DATE) AND (s.stage IS DISTINCT FROM 'opened'::text))) ORDER BY (pl.role = ANY (ARRAY['new'::text, 'extends'::text])) DESC, t.date_from, pl.plan_id) AS plans
   FROM (((( SELECT DISTINCT plan_line.line_id,
            plan_line.plan_id,
            plan_line.role
           FROM public.plan_line
          WHERE (plan_line.dropped_precision IS NULL)) pl
     JOIN public.plan p ON (((p.id = pl.plan_id) AND (p.deleted_at IS NULL))))
     LEFT JOIN public.v_plan_stage s ON ((s.plan_id = pl.plan_id)))
     LEFT JOIN public.v_plan_target_open t ON ((t.plan_id = pl.plan_id)))
  WHERE ((s.stage IS DISTINCT FROM 'abandoned'::text) AND (s.stage IS DISTINCT FROM 'dormant'::text))
  GROUP BY pl.line_id;

CREATE VIEW public.v_line_station_transfer AS
 SELECT DISTINCT a.line_id,
    a.station_id,
    b.line_id AS transfer_line_id
   FROM ((((public.line_station a
     JOIN public.line_station b ON (((b.station_id = a.station_id) AND (b.line_id <> a.line_id) AND (b.deleted_at IS NULL))))
     JOIN public.station s ON (((s.id = a.station_id) AND (s.deleted_at IS NULL) AND (s.kind = 'station'::text))))
     JOIN public.line la ON (((la.id = a.line_id) AND (la.deleted_at IS NULL) AND la.passenger_service)))
     JOIN public.line lb ON (((lb.id = b.line_id) AND (lb.deleted_at IS NULL) AND lb.passenger_service)))
  WHERE ((a.deleted_at IS NULL) AND (COALESCE(a.korail_class, ''::text) <> ALL (ARRAY['yard'::text, 'signal_station'::text, 'signal_post'::text])) AND (COALESCE(b.korail_class, ''::text) <> ALL (ARRAY['yard'::text, 'signal_station'::text, 'signal_post'::text])));

CREATE VIEW public.v_line_status AS
 SELECT id AS line_id,
    COALESCE(status,
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM ((public.plan_line pl
                 JOIN public.plan p ON (((p.id = pl.plan_id) AND (p.deleted_at IS NULL))))
                 LEFT JOIN public.v_plan_stage st ON ((st.plan_id = p.id)))
              WHERE ((pl.line_id = l.id) AND (pl.role = ANY (ARRAY['new'::text, 'extends'::text])) AND (pl.dropped_precision IS NULL) AND (st.stage IS DISTINCT FROM 'abandoned'::text)))) THEN 'planned'::text
            ELSE 'abandoned'::text
        END) AS status,
        CASE
            WHEN (status IS NULL) THEN 'plan'::text
            ELSE 'stored'::text
        END AS basis
   FROM public.line l
  WHERE (deleted_at IS NULL);

CREATE VIEW public.v_line_stop AS
 SELECT x.line_id,
    x.branch,
    x.id AS line_station_id,
    x.station_id,
    COALESCE(x.name_ko, s.name_ko) AS name_ko,
        CASE
            WHEN (x.korail_class = ANY (ARRAY['yard'::text, 'signal_station'::text, 'signal_post'::text])) THEN x.korail_class
            ELSE s.kind
        END AS stop_class,
    x.km,
    x.status,
    (row_number() OVER (PARTITION BY x.line_id, COALESCE(x.branch, ''::text) ORDER BY x.seq))::integer AS pos
   FROM ((public.line_station x
     JOIN public.station s ON (((s.id = x.station_id) AND (s.deleted_at IS NULL))))
     JOIN public.line l ON (((l.id = x.line_id) AND (l.deleted_at IS NULL))))
  WHERE (x.deleted_at IS NULL);

CREATE VIEW public.v_line_stop_link AS
 WITH junction AS (
         SELECT DISTINCT ON (x.line_id, x.branch) x.line_id,
            x.branch,
            j.id AS from_ls
           FROM (public.line_station x
             JOIN public.line_station j ON (((j.id = x.branch_from_id) AND (j.deleted_at IS NULL) AND (j.line_id = x.line_id))))
          WHERE ((x.deleted_at IS NULL) AND (x.branch IS NOT NULL))
          ORDER BY x.line_id, x.branch, x.seq
        )
 SELECT a.line_id,
    a.branch,
    a.line_station_id AS from_ls,
    a.station_id AS from_id,
    a.name_ko AS from_name,
    b.line_station_id AS to_ls,
    b.station_id AS to_id,
    b.name_ko AS to_name,
        CASE
            WHEN ((a.km IS NOT NULL) AND (b.km IS NOT NULL)) THEN abs((b.km - a.km))
            ELSE NULL::numeric
        END AS distance_km,
    'sequence'::text AS basis
   FROM (public.v_line_stop a
     JOIN public.v_line_stop b ON (((b.line_id = a.line_id) AND (COALESCE(b.branch, ''::text) = COALESCE(a.branch, ''::text)) AND (b.pos = (a.pos + 1)))))
UNION ALL
 SELECT b.line_id,
    b.branch,
    a.line_station_id AS from_ls,
    a.station_id AS from_id,
    a.name_ko AS from_name,
    b.line_station_id AS to_ls,
    b.station_id AS to_id,
    b.name_ko AS to_name,
        CASE
            WHEN ((a.km IS NOT NULL) AND (b.km IS NOT NULL)) THEN abs((b.km - a.km))
            ELSE NULL::numeric
        END AS distance_km,
    'branch'::text AS basis
   FROM ((junction jn
     JOIN public.v_line_stop a ON ((a.line_station_id = jn.from_ls)))
     JOIN public.v_line_stop b ON (((b.line_id = jn.line_id) AND (b.branch = jn.branch) AND (b.pos = 1))));

CREATE VIEW public.v_map_stop_point AS
 SELECT s.id AS station_id,
    s.name_ko,
    s.name_en,
    st.status,
    sp.coord_basis,
    s.kind,
    COALESCE(( SELECT x.korail_class
           FROM public.line_station x
          WHERE ((x.station_id = s.id) AND (x.deleted_at IS NULL) AND (x.korail_class = ANY (ARRAY['yard'::text, 'signal_station'::text, 'signal_post'::text])))
          ORDER BY (x.status = 'operating'::text) DESC, x.id
         LIMIT 1), s.kind) AS stop_class,
    COALESCE(( SELECT array_agg(v.line_id ORDER BY v.line_id) AS array_agg
           FROM public.v_station_line v
          WHERE (v.station_id = s.id)), '{}'::text[]) AS line_ids,
    ms.snapped,
    ms.geom
   FROM (((public.station s
     JOIN public.v_station_point sp ON ((sp.station_id = s.id)))
     JOIN LATERAL ( SELECT m.snapped,
            m.geom
           FROM public.mv_map_stop m
          WHERE ((m.line_station_id = sp.line_station_id) OR (m.borrowed_from_id = sp.line_station_id))
          ORDER BY m.snapped DESC, (m.line_station_id = sp.line_station_id) DESC, m.line_station_id
         LIMIT 1) ms ON (true))
     LEFT JOIN public.v_station_status st ON ((st.station_id = s.id)))
  WHERE ((s.deleted_at IS NULL) AND (s.kind <> 'station'::text));

CREATE VIEW public.v_plan_partial_open AS
 SELECT pl.plan_id,
    (count(*) FILTER (WHERE (ls.status = ANY (ARRAY['operating'::text, 'suspended'::text]))))::integer AS open_stop_count,
    (count(*))::integer AS stop_count
   FROM ((((public.plan_line pl
     JOIN public.plan p ON (((p.id = pl.plan_id) AND (p.deleted_at IS NULL))))
     JOIN public.v_plan_stage st ON ((st.plan_id = p.id)))
     JOIN public.line l ON (((l.id = pl.line_id) AND (l.deleted_at IS NULL))))
     JOIN public.line_station ls ON (((ls.line_id = pl.line_id) AND (ls.deleted_at IS NULL))))
  WHERE ((pl.role = ANY (ARRAY['new'::text, 'extends'::text])) AND pl.is_representative AND (pl.dropped_precision IS NULL) AND (COALESCE(st.stage, ''::text) <> ALL (ARRAY['opened'::text, 'abandoned'::text, 'dormant'::text])))
  GROUP BY pl.plan_id
 HAVING ((count(*) FILTER (WHERE (ls.status = ANY (ARRAY['operating'::text, 'suspended'::text]))) > 0) AND (count(*) FILTER (WHERE ((ls.status <> ALL (ARRAY['operating'::text, 'suspended'::text])) OR (ls.status IS NULL))) > 0));

CREATE VIEW public.v_public_line AS
 SELECT l.id AS line_id,
    COALESCE(l.status, vs.status) AS status,
    ((l.parent_line_id IS NOT NULL) AND ((l.status IS NULL) OR (l.status = 'under_construction'::text))) AS is_segment
   FROM (public.line l
     JOIN public.v_line_status vs ON ((vs.line_id = l.id)))
  WHERE ((l.deleted_at IS NULL) AND ((l.status IS NOT NULL) OR (EXISTS ( SELECT 1
           FROM (public.plan_line pl
             JOIN public.plan p ON (((p.id = pl.plan_id) AND (p.deleted_at IS NULL))))
          WHERE ((pl.line_id = l.id) AND (pl.role = ANY (ARRAY['new'::text, 'extends'::text])) AND pl.is_representative AND (pl.dropped_precision IS NULL))))));

CREATE VIEW public.v_public_station AS
 SELECT id AS station_id
   FROM public.station s
  WHERE ((deleted_at IS NULL) AND ((NOT (EXISTS ( SELECT 1
           FROM (public.line_station x
             JOIN public.line l ON (((l.id = x.line_id) AND (l.deleted_at IS NULL))))
          WHERE ((x.station_id = s.id) AND (x.deleted_at IS NULL))))) OR (EXISTS ( SELECT 1
           FROM (public.line_station x
             JOIN public.v_public_line pv ON ((pv.line_id = x.line_id)))
          WHERE ((x.station_id = s.id) AND (x.deleted_at IS NULL))))));

CREATE VIEW public.v_service_color AS
 SELECT s.id AS service_id,
    COALESCE(s.color, lc.color) AS color,
        CASE
            WHEN (s.color IS NOT NULL) THEN 'service'::text
            WHEN (lc.color IS NOT NULL) THEN 'line'::text
            ELSE NULL::text
        END AS color_basis,
        CASE
            WHEN (s.color IS NULL) THEN lc.line_id
            ELSE NULL::text
        END AS color_line_id
   FROM (public.service s
     LEFT JOIN LATERAL ( SELECT l.id AS line_id,
            l.color
           FROM (public.service_line sl
             JOIN public.line l ON (((l.id = sl.line_id) AND (l.deleted_at IS NULL))))
          WHERE ((sl.service_id = s.id) AND (l.color IS NOT NULL))
          ORDER BY sl.seq
         LIMIT 1) lc ON (true))
  WHERE (s.deleted_at IS NULL);

CREATE VIEW public.v_timetable_edition_current AS
 SELECT DISTINCT ON (operator_id, scope) id,
    operator_id,
    scope,
    valid_from,
    valid_basis,
    valid_to,
    data_as_of,
    title,
    source_id,
    import_run_id,
    note
   FROM public.timetable_edition e
  WHERE ((valid_from <= ((now() AT TIME ZONE 'Asia/Seoul'::text))::date) AND ((valid_to IS NULL) OR (valid_to >= ((now() AT TIME ZONE 'Asia/Seoul'::text))::date)))
  ORDER BY operator_id, scope, valid_from DESC;

CREATE VIEW public.v_train_trip AS
 SELECT t.id AS trip_id,
    t.edition_id,
    t.operator_id,
    t.train_no,
    t.service_id,
    t.via_service_ids,
    t.train_class_id,
    t.rolling_stock_model_id,
    t.run_type,
    t.days,
    t.special_days,
    t.days_raw,
    e.first_ls AS origin_line_station_id,
    e.last_ls AS dest_line_station_id,
    fo.station_id AS origin_station_id,
    fd.station_id AS dest_station_id,
    e.first_sec,
    e.last_sec,
    e.stop_count,
    e.stop_ls_ids,
        CASE
            WHEN ((up.station_id IS NOT NULL) AND (up.station_id = fd.station_id)) THEN 'up'::text
            WHEN ((up.station_id IS NOT NULL) AND (up.station_id = fo.station_id)) THEN 'down'::text
            ELSE COALESCE(t.direction, 'unknown'::text)
        END AS service_direction
   FROM (((((public.train_trip t
     LEFT JOIN public.mv_trip_ends e ON ((e.trip_id = t.id)))
     LEFT JOIN public.line_station fo ON ((fo.id = e.first_ls)))
     LEFT JOIN public.line_station fd ON ((fd.id = e.last_ls)))
     LEFT JOIN public.service sv ON ((sv.id = t.service_id)))
     LEFT JOIN public.line_station up ON ((up.id = sv.up_line_station_id)));

CREATE VIEW public.v_trip_current AS
 SELECT t.id AS trip_id,
    t.edition_id
   FROM (public.train_trip t
     JOIN public.v_timetable_edition_current ce ON ((ce.id = t.edition_id)))
  WHERE (NOT (EXISTS ( SELECT 1
           FROM public.mv_trip_superseded x
          WHERE (x.trip_id = t.id))));

CREATE VIEW public.v_service_route AS
 WITH cur AS (
         SELECT v.trip_id,
            v.edition_id,
            v.operator_id,
            v.train_no,
            v.service_id,
            v.via_service_ids,
            v.train_class_id,
            v.rolling_stock_model_id,
            v.run_type,
            v.days,
            v.special_days,
            v.days_raw,
            v.origin_line_station_id,
            v.dest_line_station_id,
            v.origin_station_id,
            v.dest_station_id,
            v.first_sec,
            v.last_sec,
            v.stop_count,
            v.stop_ls_ids,
            v.service_direction,
            COALESCE(p.path_key, ''::text) AS path_key,
            COALESCE(p.line_ids, '{}'::text[]) AS line_ids
           FROM ((public.v_train_trip v
             JOIN public.v_trip_current ce ON ((ce.trip_id = v.trip_id)))
             LEFT JOIN public.mv_trip_path p ON ((p.trip_id = v.trip_id)))
          WHERE ((v.service_id IS NOT NULL) AND (v.origin_station_id IS NOT NULL) AND (v.dest_station_id IS NOT NULL))
        ), r AS (
         SELECT c.service_id,
            c.service_direction AS direction,
            c.origin_station_id,
            c.dest_station_id,
            c.run_type,
            c.path_key,
            (count(*))::integer AS trip_count,
            (count(*) FILTER (WHERE (((c.days)::integer & 31) <> 0)))::integer AS weekday_trip_count,
            (count(*) FILTER (WHERE (((c.days)::integer & 32) <> 0)))::integer AS saturday_trip_count,
            (count(*) FILTER (WHERE (((c.days)::integer & 192) <> 0)))::integer AS holiday_trip_count,
            min(c.first_sec) AS first_sec,
            max(c.first_sec) AS last_sec,
            array_agg(DISTINCT c.train_class_id) FILTER (WHERE (c.train_class_id IS NOT NULL)) AS train_class_ids,
            min(c.trip_id) AS rep_trip_id
           FROM cur c
          GROUP BY c.service_id, c.service_direction, c.origin_station_id, c.dest_station_id, c.run_type, c.path_key
        ), major AS (
         SELECT DISTINCT ON (r_1.service_id, r_1.direction, r_1.origin_station_id, r_1.dest_station_id, r_1.run_type) r_1.service_id,
            r_1.direction,
            r_1.origin_station_id,
            r_1.dest_station_id,
            r_1.run_type,
            r_1.path_key,
            r_1.rep_trip_id
           FROM r r_1
          ORDER BY r_1.service_id, r_1.direction, r_1.origin_station_id, r_1.dest_station_id, r_1.run_type, r_1.trip_count DESC, r_1.path_key
        ), major_stations AS (
         SELECT m_1.service_id,
            m_1.direction,
            m_1.origin_station_id,
            m_1.dest_station_id,
            m_1.run_type,
            array_agg(DISTINCT ls.station_id) AS station_ids
           FROM (((major m_1
             JOIN cur c ON (((c.service_id = m_1.service_id) AND (c.service_direction = m_1.direction) AND (c.origin_station_id = m_1.origin_station_id) AND (c.dest_station_id = m_1.dest_station_id) AND (c.run_type = m_1.run_type) AND (c.path_key = m_1.path_key))))
             CROSS JOIN LATERAL unnest(c.stop_ls_ids) u(ls_id))
             JOIN public.line_station ls ON ((ls.id = u.ls_id)))
          GROUP BY m_1.service_id, m_1.direction, m_1.origin_station_id, m_1.dest_station_id, m_1.run_type
        )
 SELECT r.service_id,
    r.direction,
    r.origin_station_id,
    r.dest_station_id,
    r.run_type,
    r.path_key,
    r.trip_count,
    r.weekday_trip_count,
    r.saturday_trip_count,
    r.holiday_trip_count,
    r.first_sec,
    r.last_sec,
    r.train_class_ids,
    COALESCE(rp.line_ids, '{}'::text[]) AS line_ids,
    r.rep_trip_id,
    (r.path_key = m.path_key) AS is_major_path,
    so.name_ko AS origin_name,
    sd.name_ko AS dest_name,
    (( SELECT count(DISTINCT x.origin_station_id) AS count
           FROM r x
          WHERE ((x.service_id = r.service_id) AND (x.direction = r.direction) AND (x.dest_station_id = r.dest_station_id) AND (x.run_type = r.run_type))) > 1) AS origin_qualify,
        CASE
            WHEN (r.path_key = m.path_key) THEN NULL::text
            ELSE COALESCE(( SELECT st.name_ko
               FROM ((public.train_trip_stop x
                 JOIN public.line_station xl ON ((xl.id = x.line_station_id)))
                 JOIN public.station st ON ((st.id = xl.station_id)))
              WHERE ((x.trip_id = r.rep_trip_id) AND x.stops AND (NOT (xl.station_id = ANY (ms.station_ids))))
              ORDER BY x.seq
             LIMIT 1), ( SELECT l_1.name_ko
               FROM (unnest(rp.line_ids) WITH ORDINALITY u(line_id, n)
                 JOIN public.line l_1 ON ((l_1.id = u.line_id)))
              WHERE (NOT (u.line_id = ANY (COALESCE(mp.line_ids, '{}'::text[]))))
              ORDER BY u.n
             LIMIT 1))
        END AS via_name,
        CASE
            WHEN (r.path_key = m.path_key) THEN NULL::text
            WHEN (EXISTS ( SELECT 1
               FROM (public.train_trip_stop x
                 JOIN public.line_station xl ON ((xl.id = x.line_station_id)))
              WHERE ((x.trip_id = r.rep_trip_id) AND x.stops AND (NOT (xl.station_id = ANY (ms.station_ids)))))) THEN 'station'::text
            ELSE 'line'::text
        END AS via_kind,
    l.name_ko AS label_ko,
    l.name_en AS label_en,
    l.ord AS label_ord
   FROM (((((((r
     JOIN major m ON (((m.service_id = r.service_id) AND (m.direction = r.direction) AND (m.origin_station_id = r.origin_station_id) AND (m.dest_station_id = r.dest_station_id) AND (m.run_type = r.run_type))))
     LEFT JOIN major_stations ms ON (((ms.service_id = r.service_id) AND (ms.direction = r.direction) AND (ms.origin_station_id = r.origin_station_id) AND (ms.dest_station_id = r.dest_station_id) AND (ms.run_type = r.run_type))))
     LEFT JOIN public.mv_trip_path rp ON ((rp.trip_id = r.rep_trip_id)))
     LEFT JOIN public.mv_trip_path mp ON ((mp.trip_id = m.rep_trip_id)))
     JOIN public.station so ON ((so.id = r.origin_station_id)))
     JOIN public.station sd ON ((sd.id = r.dest_station_id)))
     LEFT JOIN LATERAL ( SELECT x.name_ko,
            x.name_en,
            x.ord
           FROM public.service_route_label x
          WHERE ((x.service_id = r.service_id) AND (x.direction = r.direction) AND (x.origin_station_id = r.origin_station_id) AND (x.dest_station_id = r.dest_station_id) AND (x.run_type = r.run_type) AND ((x.path_key = r.path_key) OR ((x.path_key = ''::text) AND (r.path_key = m.path_key))))
          ORDER BY (x.path_key = r.path_key) DESC
         LIMIT 1) l ON (true));

CREATE VIEW public.v_station_review AS
 SELECT id AS station_id,
        CASE
            WHEN (review_status = 'flagged'::text) THEN 'flagged'::text
            WHEN ((review_status = 'verified'::text) OR (EXISTS ( SELECT 1
               FROM (public.v_station_line v
                 JOIN public.line l ON ((l.id = v.line_id)))
              WHERE ((v.station_id = s.id) AND (l.review_status = 'verified'::text))))) THEN 'verified'::text
            ELSE 'unverified'::text
        END AS review_status
   FROM public.station s
  WHERE (deleted_at IS NULL);

CREATE VIEW public.v_station_service AS
 SELECT DISTINCT x.station_id,
    sv.id AS service_id,
    sv.kind,
    false AS assumed
   FROM (((public.service sv
     JOIN public.stop_pattern p ON ((p.service_id = sv.id)))
     JOIN public.stop_pattern_stop ps ON ((ps.pattern_id = p.id)))
     JOIN public.line_station x ON (((x.id = ps.line_station_id) AND (x.deleted_at IS NULL))))
  WHERE (sv.deleted_at IS NULL)
UNION
 SELECT DISTINCT x.station_id,
    sv.id AS service_id,
    sv.kind,
    true AS assumed
   FROM ((public.service sv
     JOIN public.service_line sl ON ((sl.service_id = sv.id)))
     JOIN public.line_station x ON (((x.line_id = sl.line_id) AND (x.deleted_at IS NULL))))
  WHERE ((sv.deleted_at IS NULL) AND (NOT (EXISTS ( SELECT 1
           FROM public.stop_pattern p
          WHERE (p.service_id = sv.id)))));

CREATE VIEW public.v_stop_neighbor AS
 SELECT v_line_stop_link.from_id AS station_id,
    v_line_stop_link.from_ls AS line_station_id,
    v_line_stop_link.line_id,
    v_line_stop_link.branch,
    'next'::text AS direction,
    v_line_stop_link.to_id AS neighbor_station_id,
    v_line_stop_link.to_ls AS neighbor_line_station_id,
    v_line_stop_link.to_name AS neighbor_name,
    v_line_stop_link.distance_km,
    v_line_stop_link.basis
   FROM public.v_line_stop_link
UNION ALL
 SELECT v_line_stop_link.to_id AS station_id,
    v_line_stop_link.to_ls AS line_station_id,
    v_line_stop_link.line_id,
    v_line_stop_link.branch,
    'prev'::text AS direction,
    v_line_stop_link.from_id AS neighbor_station_id,
    v_line_stop_link.from_ls AS neighbor_line_station_id,
    v_line_stop_link.from_name AS neighbor_name,
    v_line_stop_link.distance_km,
    v_line_stop_link.basis
   FROM public.v_line_stop_link;

CREATE VIEW public.v_trip_coupling_candidate AS
 WITH sig AS (
         SELECT s.trip_id,
            string_agg(((((COALESCE(s.line_station_id, s.raw_name) || '@'::text) || COALESCE(s.arr_sec, '-1'::integer)) || '/'::text) || COALESCE(s.dep_sec, '-1'::integer)), ','::text ORDER BY s.seq) AS sig
           FROM public.train_trip_stop s
          GROUP BY s.trip_id
        )
 SELECT a.edition_id,
    a.operator_id,
    a.train_no,
    b.train_no AS other_train_no,
    a.days_raw
   FROM (((public.train_trip a
     JOIN sig sa ON ((sa.trip_id = a.id)))
     JOIN public.train_trip b ON (((b.edition_id = a.edition_id) AND (b.operator_id = a.operator_id) AND (b.train_no > a.train_no))))
     JOIN sig sb ON (((sb.trip_id = b.id) AND (sb.sig = sa.sig))));

CREATE VIEW public.v_trip_number_range AS
 SELECT t.id AS trip_id,
    r.id AS range_id
   FROM (public.train_trip t
     JOIN public.train_number_range r ON (((r.operator_id = t.operator_id) AND (r.deleted_at IS NULL) AND (COALESCE(r.code_prefix, ''::text) = COALESCE("substring"(t.train_no, '^([A-Za-z]+)'::text), ''::text)) AND ((("substring"(t.train_no, '([0-9]+)$'::text))::integer >= r.range_from) AND (("substring"(t.train_no, '([0-9]+)$'::text))::integer <= r.range_to)))))
  WHERE (t.train_no ~ '[0-9]+$'::text);

CREATE VIEW public.v_unopened_target AS
 WITH open_plans AS (
         SELECT t.plan_id,
            t.value,
            t."precision",
            t.date_from,
            t.date_to,
            t.basis,
            t.source_id,
            t.as_of_value,
            t.as_of_precision
           FROM (public.v_plan_target_open t
             JOIN public.v_plan_stage s ON ((s.plan_id = t.plan_id)))
          WHERE ((s.stage IS DISTINCT FROM 'opened'::text) AND (s.stage IS DISTINCT FROM 'abandoned'::text))
        )
 SELECT 'station'::text AS entity_type,
    st.station_id AS entity_id,
    COALESCE(( SELECT o.value
           FROM (public.v_plan_station ps
             JOIN open_plans o ON ((o.plan_id = ps.plan_id)))
          WHERE (ps.station_id = st.station_id)
          ORDER BY o.date_from
         LIMIT 1), st.opened_value) AS value,
    COALESCE(( SELECT o."precision"
           FROM (public.v_plan_station ps
             JOIN open_plans o ON ((o.plan_id = ps.plan_id)))
          WHERE (ps.station_id = st.station_id)
          ORDER BY o.date_from
         LIMIT 1), st.opened_precision) AS "precision"
   FROM public.v_station_status st
  WHERE (st.status = ANY (ARRAY['under_construction'::text, 'planned'::text]))
UNION ALL
 SELECT 'line'::text AS entity_type,
    l.id AS entity_id,
    COALESCE(( SELECT o.value
           FROM (public.plan_line pl
             JOIN open_plans o ON ((o.plan_id = pl.plan_id)))
          WHERE ((pl.line_id = l.id) AND (pl.role = ANY (ARRAY['new'::text, 'extends'::text])))
          ORDER BY o.date_from
         LIMIT 1), l.opened_value) AS value,
    COALESCE(( SELECT o."precision"
           FROM (public.plan_line pl
             JOIN open_plans o ON ((o.plan_id = pl.plan_id)))
          WHERE ((pl.line_id = l.id) AND (pl.role = ANY (ARRAY['new'::text, 'extends'::text])))
          ORDER BY o.date_from
         LIMIT 1), l.opened_precision) AS "precision"
   FROM (public.line l
     JOIN public.v_line_status vs ON ((vs.line_id = l.id)))
  WHERE ((l.deleted_at IS NULL) AND (vs.status = ANY (ARRAY['under_construction'::text, 'planned'::text])));

ALTER TABLE ONLY ingest.api_call
    ADD CONSTRAINT api_call_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ingest.api_endpoint
    ADD CONSTRAINT api_endpoint_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ingest.api_preset
    ADD CONSTRAINT api_preset_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ingest.config
    ADD CONSTRAINT config_pkey PRIMARY KEY (task, key);

ALTER TABLE ONLY ingest.match_rule
    ADD CONSTRAINT match_rule_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ingest.run
    ADD CONSTRAINT run_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ingest.snapshot
    ADD CONSTRAINT snapshot_pkey PRIMARY KEY (task, external_key);

ALTER TABLE ONLY ingest.watch
    ADD CONSTRAINT watch_pkey PRIMARY KEY (entity_id, task);

ALTER TABLE ONLY osm."extract"
    ADD CONSTRAINT extract_pkey PRIMARY KEY (id);

ALTER TABLE ONLY osm.feature_member
    ADD CONSTRAINT feature_member_pkey PRIMARY KEY (parent_type, parent_id, seq);

ALTER TABLE ONLY osm.feature
    ADD CONSTRAINT feature_pkey PRIMARY KEY (osm_type, osm_id);

ALTER TABLE ONLY osm.relation_member
    ADD CONSTRAINT relation_member_pkey PRIMARY KEY (relation_id, seq);

ALTER TABLE ONLY osm.relation
    ADD CONSTRAINT relation_pkey PRIMARY KEY (id);

ALTER TABLE ONLY osm.route_stop
    ADD CONSTRAINT route_stop_pkey PRIMARY KEY (relation_id, seq);

ALTER TABLE ONLY osm.run_change
    ADD CONSTRAINT run_change_pkey PRIMARY KEY (id);

ALTER TABLE ONLY osm.way
    ADD CONSTRAINT way_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.api_token
    ADD CONSTRAINT api_token_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.api_token
    ADD CONSTRAINT api_token_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY public.app_setting
    ADD CONSTRAINT app_setting_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.app_user
    ADD CONSTRAINT app_user_email_key UNIQUE (email);

ALTER TABLE ONLY public.app_user
    ADD CONSTRAINT app_user_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.change_evidence
    ADD CONSTRAINT change_evidence_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.change_op
    ADD CONSTRAINT change_op_changeset_id_seq_key UNIQUE (changeset_id, seq);

ALTER TABLE ONLY public.change_op
    ADD CONSTRAINT change_op_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.changeset
    ADD CONSTRAINT changeset_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.data_version
    ADD CONSTRAINT data_version_pkey PRIMARY KEY (version);

ALTER TABLE ONLY public.document
    ADD CONSTRAINT document_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.document
    ADD CONSTRAINT document_storage_key_key UNIQUE (storage_key);

ALTER TABLE ONLY public.entity_attachment
    ADD CONSTRAINT entity_attachment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.entity_name
    ADD CONSTRAINT entity_name_entity_id_name_kind_lang_key UNIQUE (entity_id, name, kind, lang);

ALTER TABLE ONLY public.entity_name
    ADD CONSTRAINT entity_name_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.entity
    ADD CONSTRAINT entity_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.entity_table
    ADD CONSTRAINT entity_table_entity_type_key UNIQUE (entity_type);

ALTER TABLE ONLY public.entity_table
    ADD CONSTRAINT entity_table_pkey PRIMARY KEY (table_name);

ALTER TABLE ONLY public.event_area
    ADD CONSTRAINT event_area_pkey PRIMARY KEY (event_id, area_code);

ALTER TABLE ONLY public.event
    ADD CONSTRAINT event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.event_target
    ADD CONSTRAINT event_target_pkey PRIMARY KEY (event_id, entity_id);

ALTER TABLE ONLY public.external_ref
    ADD CONSTRAINT external_ref_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.external_ref
    ADD CONSTRAINT external_ref_system_code_entity_id_key UNIQUE (system, code, entity_id);

ALTER TABLE ONLY public.facility_line
    ADD CONSTRAINT facility_line_pkey PRIMARY KEY (facility_id, line_id, role);

ALTER TABLE ONLY public.facility_osm_map
    ADD CONSTRAINT facility_osm_map_pkey PRIMARY KEY (facility_id);

ALTER TABLE ONLY public.facility
    ADD CONSTRAINT facility_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.glossary_term
    ADD CONSTRAINT glossary_term_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.id_redirect
    ADD CONSTRAINT id_redirect_pkey PRIMARY KEY (old_id);

ALTER TABLE ONLY public.line_geometry
    ADD CONSTRAINT line_geometry_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.line_operator
    ADD CONSTRAINT line_operator_pkey PRIMARY KEY (line_id, operator_id, role);

ALTER TABLE ONLY public.line_osm_map
    ADD CONSTRAINT line_osm_map_pkey PRIMARY KEY (line_id);

ALTER TABLE ONLY public.line
    ADD CONSTRAINT line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.line_region
    ADD CONSTRAINT line_region_pkey PRIMARY KEY (line_id, region_code);

ALTER TABLE ONLY public.line_station_osm_map
    ADD CONSTRAINT line_station_osm_map_pkey PRIMARY KEY (line_station_id);

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_seq_uniq UNIQUE (line_id, seq) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY public.operator
    ADD CONSTRAINT operator_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.operator_train_note
    ADD CONSTRAINT operator_train_note_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.operator_train_relation
    ADD CONSTRAINT operator_train_relation_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.plan_line
    ADD CONSTRAINT plan_line_pkey PRIMARY KEY (plan_id, line_id, role);

ALTER TABLE ONLY public.plan_milestone
    ADD CONSTRAINT plan_milestone_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.plan
    ADD CONSTRAINT plan_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.plan_program_figure
    ADD CONSTRAINT plan_program_figure_pkey PRIMARY KEY (program_id, seq);

ALTER TABLE ONLY public.plan_program_notice
    ADD CONSTRAINT plan_program_notice_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.plan_program
    ADD CONSTRAINT plan_program_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.plan_program_point
    ADD CONSTRAINT plan_program_point_pkey PRIMARY KEY (program_id, seq);

ALTER TABLE ONLY public.plan_ref
    ADD CONSTRAINT plan_ref_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.plan_region
    ADD CONSTRAINT plan_region_pkey PRIMARY KEY (plan_id, region_code);

ALTER TABLE ONLY public.plan_relation
    ADD CONSTRAINT plan_relation_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.plan_relation
    ADD CONSTRAINT plan_relation_plan_id_target_plan_id_relation_key UNIQUE (plan_id, target_plan_id, relation);

ALTER TABLE ONLY public.plan_stage_event
    ADD CONSTRAINT plan_stage_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.plan_watch_keyword
    ADD CONSTRAINT plan_watch_keyword_pkey PRIMARY KEY (plan_id, keyword);

ALTER TABLE ONLY public.record_source
    ADD CONSTRAINT record_source_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ref_area
    ADD CONSTRAINT ref_area_pkey PRIMARY KEY (code);

ALTER TABLE ONLY public.ref_external_system
    ADD CONSTRAINT ref_external_system_pkey PRIMARY KEY (code);

ALTER TABLE ONLY public.ref_region
    ADD CONSTRAINT ref_region_name_ko_key UNIQUE (name_ko);

ALTER TABLE ONLY public.ref_region
    ADD CONSTRAINT ref_region_pkey PRIMARY KEY (code);

ALTER TABLE ONLY public.ref_region
    ADD CONSTRAINT ref_region_slug_key UNIQUE (slug);

ALTER TABLE ONLY public.rolling_stock_model
    ADD CONSTRAINT rolling_stock_model_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rolling_stock_range_line
    ADD CONSTRAINT rolling_stock_range_line_pkey PRIMARY KEY (range_id, line_id);

ALTER TABLE ONLY public.rolling_stock_range
    ADD CONSTRAINT rolling_stock_range_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rolling_stock_range_service
    ADD CONSTRAINT rolling_stock_range_service_pkey PRIMARY KEY (range_id, service_id);

ALTER TABLE ONLY public.route_map
    ADD CONSTRAINT route_map_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.service_line
    ADD CONSTRAINT service_line_pkey PRIMARY KEY (service_id, line_id);

ALTER TABLE ONLY public.service_line
    ADD CONSTRAINT service_line_seq_uniq UNIQUE (service_id, seq) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY public.service
    ADD CONSTRAINT service_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.service_route_label
    ADD CONSTRAINT service_route_label_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.service_route_label
    ADD CONSTRAINT service_route_label_service_id_direction_origin_station_id__key UNIQUE (service_id, direction, origin_station_id, dest_station_id, run_type, path_key);

ALTER TABLE ONLY public.service_source_route
    ADD CONSTRAINT service_source_route_pkey PRIMARY KEY (service_id, dataset_key, source_code);

ALTER TABLE ONLY public.source_document
    ADD CONSTRAINT source_document_pkey PRIMARY KEY (source_id, document_id);

ALTER TABLE ONLY public.source_group
    ADD CONSTRAINT source_group_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.source
    ADD CONSTRAINT source_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.station
    ADD CONSTRAINT station_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stop_pattern
    ADD CONSTRAINT stop_pattern_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stop_pattern
    ADD CONSTRAINT stop_pattern_service_id_code_key UNIQUE (service_id, code);

ALTER TABLE ONLY public.stop_pattern_stop
    ADD CONSTRAINT stop_pattern_stop_pkey PRIMARY KEY (pattern_id, seq);

ALTER TABLE ONLY public.timetable_edition
    ADD CONSTRAINT timetable_edition_operator_id_scope_valid_from_key UNIQUE (operator_id, scope, valid_from);

ALTER TABLE ONLY public.timetable_edition
    ADD CONSTRAINT timetable_edition_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.train_class
    ADD CONSTRAINT train_class_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.train_number_range_line
    ADD CONSTRAINT train_number_range_line_pkey PRIMARY KEY (range_id, line_id);

ALTER TABLE ONLY public.train_number_range
    ADD CONSTRAINT train_number_range_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.train_number_range_service
    ADD CONSTRAINT train_number_range_service_pkey PRIMARY KEY (range_id, service_id);

ALTER TABLE ONLY public.train_trip
    ADD CONSTRAINT train_trip_edition_id_operator_id_train_no_days_raw_key UNIQUE (edition_id, operator_id, train_no, days_raw);

ALTER TABLE ONLY public.train_trip
    ADD CONSTRAINT train_trip_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.train_trip_stop
    ADD CONSTRAINT train_trip_stop_pkey PRIMARY KEY (trip_id, seq);

ALTER TABLE ONLY public.transfer_center
    ADD CONSTRAINT transfer_center_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.transfer_center_plan
    ADD CONSTRAINT transfer_center_plan_pkey PRIMARY KEY (center_id, plan_id);

ALTER TABLE ONLY public.transfer_center_plan_ref
    ADD CONSTRAINT transfer_center_plan_ref_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.transfer_center_station
    ADD CONSTRAINT transfer_center_station_pkey PRIMARY KEY (center_id, station_id);

ALTER TABLE ONLY public.transfer_center_status_event
    ADD CONSTRAINT transfer_center_status_event_pkey PRIMARY KEY (id);

CREATE INDEX api_call_endpoint_idx ON ingest.api_call USING btree (endpoint_id, called_at);

CREATE INDEX feature_member_member_idx ON osm.feature_member USING btree (member_type, member_id);

CREATE UNIQUE INDEX mv_line_geometry_kind_pk ON osm.mv_line_geometry_kind USING btree (line_id);

CREATE UNIQUE INDEX mv_line_station_feature_pk ON osm.mv_line_station_feature USING btree (line_station_id, osm_type, osm_id);

CREATE INDEX mv_line_station_feature_ref_idx ON osm.mv_line_station_feature USING btree (osm_type, osm_id);

CREATE INDEX mv_line_station_feature_station_idx ON osm.mv_line_station_feature USING btree (station_id);

CREATE UNIQUE INDEX mv_station_feature_pk ON osm.mv_station_feature USING btree (station_id, osm_type, osm_id);

CREATE INDEX mv_station_feature_ref_idx ON osm.mv_station_feature USING btree (osm_type, osm_id);

CREATE INDEX osm_feature_area_idx ON osm.feature USING gist (area);

CREATE INDEX osm_feature_geom_idx ON osm.feature USING gist (geom);

CREATE INDEX osm_feature_kind_idx ON osm.feature USING btree (kind);

CREATE INDEX osm_run_change_run_idx ON osm.run_change USING btree (run_id, kind);

CREATE INDEX route_stop_ref_idx ON osm.route_stop USING btree (osm_type, osm_id);

CREATE INDEX way_geom_idx ON osm.way USING gist (geom);

CREATE INDEX change_op_entity_idx ON public.change_op USING btree (entity_id);

CREATE INDEX changeset_status_idx ON public.changeset USING btree (status, submitted_at);

CREATE INDEX document_parent_idx ON public.document USING btree (parent_document_id);

CREATE INDEX document_sha_idx ON public.document USING btree (sha256);

CREATE INDEX document_tsv_idx ON public.document USING gin (text_tsv);

CREATE INDEX entity_attachment_entity_idx ON public.entity_attachment USING btree (entity_id, ord);

CREATE INDEX entity_name_trgm_idx ON public.entity_name USING gin (name public.gin_trgm_ops);

CREATE INDEX event_date_idx ON public.event USING btree (date_from);

CREATE INDEX event_target_entity_idx ON public.event_target USING btree (entity_id);

CREATE INDEX external_ref_entity_idx ON public.external_ref USING btree (entity_id);

CREATE INDEX facility_geom_idx ON public.facility USING gist (geom);

CREATE INDEX facility_line_line_idx ON public.facility_line USING btree (line_id);

CREATE INDEX line_geometry_geom_idx ON public.line_geometry USING gist (geom);

CREATE INDEX line_geometry_line_idx ON public.line_geometry USING btree (line_id);

CREATE INDEX line_name_trgm_idx ON public.line USING gin (name_ko public.gin_trgm_ops);

CREATE INDEX line_station_code_idx ON public.line_station USING btree (station_code);

CREATE INDEX line_station_geom_idx ON public.line_station USING gist (geom);

CREATE INDEX line_station_managed_by_idx ON public.line_station USING btree (managed_by_id) WHERE (managed_by_id IS NOT NULL);

CREATE INDEX line_station_same_as_idx ON public.line_station USING btree (coord_same_as_id) WHERE (coord_same_as_id IS NOT NULL);

CREATE INDEX line_station_station_idx ON public.line_station USING btree (station_id);

CREATE UNIQUE INDEX mv_line_own_gap_pk ON public.mv_line_own_gap USING btree (line_id);

CREATE UNIQUE INDEX mv_line_shape_quality_pk ON public.mv_line_shape_quality USING btree (line_id);

CREATE INDEX mv_map_line_geom_idx ON public.mv_map_line USING gist (geom);

CREATE UNIQUE INDEX mv_map_line_row_idx ON public.mv_map_line USING btree (row_id);

CREATE INDEX mv_map_station_geom_idx ON public.mv_map_station USING gist (geom);

CREATE UNIQUE INDEX mv_map_station_id_idx ON public.mv_map_station USING btree (station_id);

CREATE INDEX mv_map_stop_geom_idx ON public.mv_map_stop USING gist (geom);

CREATE UNIQUE INDEX mv_map_stop_id_idx ON public.mv_map_stop USING btree (line_station_id);

CREATE INDEX mv_map_stop_station_idx ON public.mv_map_stop USING btree (station_id);

CREATE UNIQUE INDEX mv_plan_shape_quality_pk ON public.mv_plan_shape_quality USING btree (plan_id);

CREATE INDEX mv_search_chosung_trgm_idx ON public.mv_search USING gin (chosung public.gin_trgm_ops);

CREATE INDEX mv_search_code_idx ON public.mv_search USING gin (code public.gin_trgm_ops);

CREATE INDEX mv_search_name_trgm_idx ON public.mv_search USING gin (name public.gin_trgm_ops);

CREATE UNIQUE INDEX mv_search_row_idx ON public.mv_search USING btree (row_id);

CREATE UNIQUE INDEX mv_service_geometry_idx ON public.mv_service_geometry USING btree (service_id, status, approximate);

CREATE UNIQUE INDEX mv_service_segment_idx ON public.mv_service_segment USING btree (line_id, a_id, b_id);

CREATE UNIQUE INDEX mv_trip_ends_pk ON public.mv_trip_ends USING btree (trip_id);

CREATE UNIQUE INDEX mv_trip_path_pk ON public.mv_trip_path USING btree (trip_id);

CREATE UNIQUE INDEX mv_trip_superseded_pk ON public.mv_trip_superseded USING btree (trip_id);

CREATE INDEX operator_train_note_key ON public.operator_train_note USING btree (operator_id, train_no);

CREATE INDEX operator_train_relation_key ON public.operator_train_relation USING btree (operator_id, train_no);

CREATE INDEX plan_line_line_idx ON public.plan_line USING btree (line_id);

CREATE INDEX plan_milestone_plan_idx ON public.plan_milestone USING btree (plan_id, stage);

CREATE INDEX plan_name_trgm_idx ON public.plan USING gin (name_ko public.gin_trgm_ops);

CREATE INDEX plan_ref_plan_idx ON public.plan_ref USING btree (plan_id, seq);

CREATE INDEX plan_ref_program_idx ON public.plan_ref USING btree (program_id);

CREATE INDEX plan_stage_event_plan_idx ON public.plan_stage_event USING btree (plan_id);

CREATE INDEX record_source_source_idx ON public.record_source USING btree (source_id);

CREATE UNIQUE INDEX record_source_uniq ON public.record_source USING btree (entity_id, source_id, COALESCE(field, ''::text));

CREATE INDEX service_source_route_key ON public.service_source_route USING btree (dataset_key, source_code);

CREATE INDEX source_group_idx ON public.source USING btree (group_id);

CREATE UNIQUE INDEX source_group_name_uniq ON public.source_group USING btree (name_ko) WHERE (deleted_at IS NULL);

CREATE INDEX source_title_trgm_idx ON public.source USING gin (title public.gin_trgm_ops);

CREATE INDEX station_name_trgm_idx ON public.station USING gin (name_ko public.gin_trgm_ops);

CREATE INDEX station_region_idx ON public.station USING btree (region_code);

CREATE INDEX stop_pattern_stop_ls_idx ON public.stop_pattern_stop USING btree (line_station_id);

CREATE INDEX train_number_range_range_idx ON public.train_number_range USING gist (int4range(range_from, range_to, '[]'::text));

CREATE INDEX train_trip_no_idx ON public.train_trip USING btree (operator_id, train_no);

CREATE INDEX train_trip_service_idx ON public.train_trip USING btree (service_id);

CREATE INDEX train_trip_stop_ls_idx ON public.train_trip_stop USING btree (line_station_id);

CREATE TRIGGER api_endpoint_touch_meta BEFORE UPDATE ON ingest.api_endpoint FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER data_version_touch_meta BEFORE UPDATE ON public.data_version FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER document_publishable_guard BEFORE INSERT OR UPDATE ON public.document FOR EACH ROW EXECUTE FUNCTION public.document_publishable_guard();

CREATE TRIGGER entity_attachment_public_guard BEFORE INSERT OR UPDATE ON public.entity_attachment FOR EACH ROW EXECUTE FUNCTION public.attachment_public_guard();

CREATE TRIGGER entity_attachment_touch_meta BEFORE UPDATE ON public.entity_attachment FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER event_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.event FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('event');

CREATE TRIGGER event_sync_deleted AFTER UPDATE OF deleted_at ON public.event FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER event_touch_meta BEFORE UPDATE ON public.event FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER facility_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.facility FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('facility');

CREATE TRIGGER facility_sync_deleted AFTER UPDATE OF deleted_at ON public.facility FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER facility_touch_meta BEFORE UPDATE ON public.facility FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER glossary_term_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.glossary_term FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('glossary_term');

CREATE TRIGGER glossary_term_sync_deleted AFTER UPDATE OF deleted_at ON public.glossary_term FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER glossary_term_touch_meta BEFORE UPDATE ON public.glossary_term FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER line_cascade_deleted AFTER UPDATE OF deleted_at ON public.line FOR EACH ROW EXECUTE FUNCTION public.cascade_line_deleted();

CREATE TRIGGER line_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.line FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('line');

CREATE TRIGGER line_geometry_guard BEFORE INSERT OR UPDATE ON public.line_geometry FOR EACH ROW EXECUTE FUNCTION public.line_geometry_guard();

CREATE TRIGGER line_station_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.line_station FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('line_station');

CREATE TRIGGER line_station_sync_deleted AFTER UPDATE OF deleted_at ON public.line_station FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER line_station_touch_meta BEFORE UPDATE ON public.line_station FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER line_sync_deleted AFTER UPDATE OF deleted_at ON public.line FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER line_touch_meta BEFORE UPDATE ON public.line FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER operator_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.operator FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('operator');

CREATE TRIGGER operator_sync_deleted AFTER UPDATE OF deleted_at ON public.operator FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER operator_touch_meta BEFORE UPDATE ON public.operator FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER plan_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.plan FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('plan');

CREATE TRIGGER plan_program_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.plan_program FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('plan_program');

CREATE TRIGGER plan_program_sync_deleted AFTER UPDATE OF deleted_at ON public.plan_program FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER plan_program_touch_meta BEFORE UPDATE ON public.plan_program FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER plan_sync_deleted AFTER UPDATE OF deleted_at ON public.plan FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER plan_touch_meta BEFORE UPDATE ON public.plan FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER rolling_stock_model_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.rolling_stock_model FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('rolling_stock_model');

CREATE TRIGGER rolling_stock_model_sync_deleted AFTER UPDATE OF deleted_at ON public.rolling_stock_model FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER rolling_stock_model_touch_meta BEFORE UPDATE ON public.rolling_stock_model FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER rolling_stock_range_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.rolling_stock_range FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('rolling_stock_range');

CREATE TRIGGER rolling_stock_range_sync_deleted AFTER UPDATE OF deleted_at ON public.rolling_stock_range FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER rolling_stock_range_touch_meta BEFORE UPDATE ON public.rolling_stock_range FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER route_map_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.route_map FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('route_map');

CREATE TRIGGER route_map_sync_deleted AFTER UPDATE OF deleted_at ON public.route_map FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER route_map_touch_meta BEFORE UPDATE ON public.route_map FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER service_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.service FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('service');

CREATE TRIGGER service_sync_deleted AFTER UPDATE OF deleted_at ON public.service FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER service_touch_meta BEFORE UPDATE ON public.service FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER source_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.source FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('source');

CREATE TRIGGER source_group_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.source_group FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('source_group');

CREATE TRIGGER source_group_sync_deleted AFTER UPDATE OF deleted_at ON public.source_group FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER source_group_touch_meta BEFORE UPDATE ON public.source_group FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER source_sync_deleted AFTER UPDATE OF deleted_at ON public.source FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER source_touch_meta BEFORE UPDATE ON public.source FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER station_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.station FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('station');

CREATE TRIGGER station_sync_deleted AFTER UPDATE OF deleted_at ON public.station FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER station_touch_meta BEFORE UPDATE ON public.station FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER train_class_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.train_class FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('train_class');

CREATE TRIGGER train_class_sync_deleted AFTER UPDATE OF deleted_at ON public.train_class FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER train_class_touch_meta BEFORE UPDATE ON public.train_class FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER train_number_range_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.train_number_range FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('train_number_range');

CREATE TRIGGER train_number_range_sync_deleted AFTER UPDATE OF deleted_at ON public.train_number_range FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER train_number_range_touch_meta BEFORE UPDATE ON public.train_number_range FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

CREATE TRIGGER transfer_center_entity_type_guard BEFORE INSERT OR UPDATE OF id ON public.transfer_center FOR EACH ROW EXECUTE FUNCTION public.entity_type_guard('transfer_center');

CREATE TRIGGER transfer_center_plan_ref_guard BEFORE INSERT OR UPDATE ON public.transfer_center_plan_ref FOR EACH ROW EXECUTE FUNCTION public.tc_plan_ref_guard();

CREATE TRIGGER transfer_center_sync_deleted AFTER UPDATE OF deleted_at ON public.transfer_center FOR EACH ROW EXECUTE FUNCTION public.sync_entity_deleted();

CREATE TRIGGER transfer_center_touch_meta BEFORE UPDATE ON public.transfer_center FOR EACH ROW EXECUTE FUNCTION public.touch_meta();

ALTER TABLE ONLY ingest.api_call
    ADD CONSTRAINT api_call_endpoint_id_fkey FOREIGN KEY (endpoint_id) REFERENCES ingest.api_endpoint(id) ON UPDATE CASCADE;

ALTER TABLE ONLY ingest.api_call
    ADD CONSTRAINT api_call_snapshot_document_id_fkey FOREIGN KEY (snapshot_document_id) REFERENCES public.document(id);

ALTER TABLE ONLY ingest.api_endpoint
    ADD CONSTRAINT api_endpoint_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY ingest.api_endpoint
    ADD CONSTRAINT api_endpoint_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY ingest.api_endpoint
    ADD CONSTRAINT api_endpoint_external_system_fkey FOREIGN KEY (external_system) REFERENCES public.ref_external_system(code) ON UPDATE CASCADE;

ALTER TABLE ONLY ingest.api_endpoint
    ADD CONSTRAINT api_endpoint_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY ingest.api_endpoint
    ADD CONSTRAINT api_endpoint_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY ingest.api_endpoint
    ADD CONSTRAINT api_endpoint_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY ingest.api_preset
    ADD CONSTRAINT api_preset_endpoint_id_fkey FOREIGN KEY (endpoint_id) REFERENCES ingest.api_endpoint(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY ingest.match_rule
    ADD CONSTRAINT match_rule_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY ingest.watch
    ADD CONSTRAINT watch_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.entity(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY osm.feature
    ADD CONSTRAINT feature_extract_id_fkey FOREIGN KEY (extract_id) REFERENCES osm."extract"(id);

ALTER TABLE ONLY osm.relation
    ADD CONSTRAINT relation_extract_id_fkey FOREIGN KEY (extract_id) REFERENCES osm."extract"(id);

ALTER TABLE ONLY osm.relation_member
    ADD CONSTRAINT relation_member_relation_id_fkey FOREIGN KEY (relation_id) REFERENCES osm.relation(id) ON DELETE CASCADE;

ALTER TABLE ONLY osm.route_stop
    ADD CONSTRAINT route_stop_relation_id_fkey FOREIGN KEY (relation_id) REFERENCES osm.relation(id) ON DELETE CASCADE;

ALTER TABLE ONLY osm.run_change
    ADD CONSTRAINT run_change_run_id_fkey FOREIGN KEY (run_id) REFERENCES ingest.run(id) ON DELETE CASCADE;

ALTER TABLE ONLY osm.way
    ADD CONSTRAINT way_extract_id_fkey FOREIGN KEY (extract_id) REFERENCES osm."extract"(id);

ALTER TABLE ONLY public.api_token
    ADD CONSTRAINT api_token_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.change_evidence
    ADD CONSTRAINT change_evidence_changeset_id_fkey FOREIGN KEY (changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.change_evidence
    ADD CONSTRAINT change_evidence_document_fk FOREIGN KEY (document_id) REFERENCES public.document(id);

ALTER TABLE ONLY public.change_op
    ADD CONSTRAINT change_op_changeset_id_fkey FOREIGN KEY (changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.changeset
    ADD CONSTRAINT changeset_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.changeset
    ADD CONSTRAINT changeset_reverts_changeset_id_fkey FOREIGN KEY (reverts_changeset_id) REFERENCES public.changeset(id);

ALTER TABLE ONLY public.data_version
    ADD CONSTRAINT data_version_changeset_id_fkey FOREIGN KEY (changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.document
    ADD CONSTRAINT document_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.document
    ADD CONSTRAINT document_parent_document_id_fkey FOREIGN KEY (parent_document_id) REFERENCES public.document(id);

ALTER TABLE ONLY public.entity_attachment
    ADD CONSTRAINT entity_attachment_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.entity_attachment
    ADD CONSTRAINT entity_attachment_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.entity_attachment
    ADD CONSTRAINT entity_attachment_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.document(id);

ALTER TABLE ONLY public.entity_attachment
    ADD CONSTRAINT entity_attachment_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.entity(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.entity_attachment
    ADD CONSTRAINT entity_attachment_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.entity_attachment
    ADD CONSTRAINT entity_attachment_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.entity_attachment
    ADD CONSTRAINT entity_attachment_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.entity_name
    ADD CONSTRAINT entity_name_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.entity(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.entity_name
    ADD CONSTRAINT entity_name_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.event_area
    ADD CONSTRAINT event_area_area_code_fkey FOREIGN KEY (area_code) REFERENCES public.ref_area(code);

ALTER TABLE ONLY public.event_area
    ADD CONSTRAINT event_area_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.event(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.event
    ADD CONSTRAINT event_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.event
    ADD CONSTRAINT event_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.event
    ADD CONSTRAINT event_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.event
    ADD CONSTRAINT event_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.event_target
    ADD CONSTRAINT event_target_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.event_target
    ADD CONSTRAINT event_target_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.event(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.event
    ADD CONSTRAINT event_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.external_ref
    ADD CONSTRAINT external_ref_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.entity(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.external_ref
    ADD CONSTRAINT external_ref_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.external_ref
    ADD CONSTRAINT external_ref_system_fkey FOREIGN KEY (system) REFERENCES public.ref_external_system(code) ON UPDATE CASCADE;

ALTER TABLE ONLY public.facility
    ADD CONSTRAINT facility_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.facility
    ADD CONSTRAINT facility_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.facility
    ADD CONSTRAINT facility_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.facility
    ADD CONSTRAINT facility_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.facility_line
    ADD CONSTRAINT facility_line_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.facility(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.facility_line
    ADD CONSTRAINT facility_line_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.line(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.facility
    ADD CONSTRAINT facility_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.facility_osm_map
    ADD CONSTRAINT facility_osm_map_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.facility(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.facility
    ADD CONSTRAINT facility_region_code_fkey FOREIGN KEY (region_code) REFERENCES public.ref_region(code);

ALTER TABLE ONLY public.facility
    ADD CONSTRAINT facility_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.glossary_term
    ADD CONSTRAINT glossary_term_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.glossary_term
    ADD CONSTRAINT glossary_term_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.glossary_term
    ADD CONSTRAINT glossary_term_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.glossary_term
    ADD CONSTRAINT glossary_term_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.glossary_term
    ADD CONSTRAINT glossary_term_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.id_redirect
    ADD CONSTRAINT id_redirect_new_id_fkey FOREIGN KEY (new_id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line
    ADD CONSTRAINT line_branch_of_id_fkey FOREIGN KEY (branch_of_id) REFERENCES public.line(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line
    ADD CONSTRAINT line_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.line
    ADD CONSTRAINT line_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.line
    ADD CONSTRAINT line_end_station_id_fkey FOREIGN KEY (end_station_id) REFERENCES public.station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_geometry
    ADD CONSTRAINT line_geometry_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.line_geometry
    ADD CONSTRAINT line_geometry_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.line_geometry
    ADD CONSTRAINT line_geometry_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_geometry
    ADD CONSTRAINT line_geometry_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.line(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.line_geometry
    ADD CONSTRAINT line_geometry_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_geometry
    ADD CONSTRAINT line_geometry_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.line
    ADD CONSTRAINT line_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line
    ADD CONSTRAINT line_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_operator
    ADD CONSTRAINT line_operator_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.line(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.line_operator
    ADD CONSTRAINT line_operator_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_osm_map
    ADD CONSTRAINT line_osm_map_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.line(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.line
    ADD CONSTRAINT line_parent_line_id_fkey FOREIGN KEY (parent_line_id) REFERENCES public.line(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_region
    ADD CONSTRAINT line_region_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.line(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.line_region
    ADD CONSTRAINT line_region_region_code_fkey FOREIGN KEY (region_code) REFERENCES public.ref_region(code);

ALTER TABLE ONLY public.line
    ADD CONSTRAINT line_start_station_id_fkey FOREIGN KEY (start_station_id) REFERENCES public.station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_branch_from_id_fkey FOREIGN KEY (branch_from_id) REFERENCES public.line_station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_coord_same_as_id_fkey FOREIGN KEY (coord_same_as_id) REFERENCES public.line_station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.line(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_managed_by_id_fkey FOREIGN KEY (managed_by_id) REFERENCES public.line_station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_station_osm_map
    ADD CONSTRAINT line_station_osm_map_line_station_id_fkey FOREIGN KEY (line_station_id) REFERENCES public.line_station(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.line_station
    ADD CONSTRAINT line_station_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.line
    ADD CONSTRAINT line_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.operator
    ADD CONSTRAINT operator_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.operator
    ADD CONSTRAINT operator_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.operator
    ADD CONSTRAINT operator_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.operator
    ADD CONSTRAINT operator_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.operator
    ADD CONSTRAINT operator_merged_into_id_fkey FOREIGN KEY (merged_into_id) REFERENCES public.operator(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.operator_train_note
    ADD CONSTRAINT operator_train_note_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.operator_train_note
    ADD CONSTRAINT operator_train_note_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.operator_train_relation
    ADD CONSTRAINT operator_train_relation_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.operator_train_relation
    ADD CONSTRAINT operator_train_relation_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.operator
    ADD CONSTRAINT operator_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.plan
    ADD CONSTRAINT plan_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.plan
    ADD CONSTRAINT plan_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.plan
    ADD CONSTRAINT plan_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan
    ADD CONSTRAINT plan_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_line
    ADD CONSTRAINT plan_line_dropped_source_id_fkey FOREIGN KEY (dropped_source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_line
    ADD CONSTRAINT plan_line_from_line_station_id_fkey FOREIGN KEY (from_line_station_id) REFERENCES public.line_station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_line
    ADD CONSTRAINT plan_line_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.line(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_line
    ADD CONSTRAINT plan_line_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plan(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plan_line
    ADD CONSTRAINT plan_line_representative_source_id_fkey FOREIGN KEY (representative_source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_line
    ADD CONSTRAINT plan_line_to_line_station_id_fkey FOREIGN KEY (to_line_station_id) REFERENCES public.line_station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_milestone
    ADD CONSTRAINT plan_milestone_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plan(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plan_milestone
    ADD CONSTRAINT plan_milestone_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_program
    ADD CONSTRAINT plan_program_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.plan_program
    ADD CONSTRAINT plan_program_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.plan_program_figure
    ADD CONSTRAINT plan_program_figure_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.plan_program(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plan_program_figure
    ADD CONSTRAINT plan_program_figure_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_program
    ADD CONSTRAINT plan_program_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_program
    ADD CONSTRAINT plan_program_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_program_notice
    ADD CONSTRAINT plan_program_notice_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.plan_program(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plan_program_notice
    ADD CONSTRAINT plan_program_notice_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_program
    ADD CONSTRAINT plan_program_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.plan_program(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_program_point
    ADD CONSTRAINT plan_program_point_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.plan_program(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plan_program
    ADD CONSTRAINT plan_program_region_code_fkey FOREIGN KEY (region_code) REFERENCES public.ref_region(code);

ALTER TABLE ONLY public.plan_program
    ADD CONSTRAINT plan_program_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.plan_ref
    ADD CONSTRAINT plan_ref_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plan(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plan_ref
    ADD CONSTRAINT plan_ref_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.plan_program(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_ref
    ADD CONSTRAINT plan_ref_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_region
    ADD CONSTRAINT plan_region_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plan(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plan_region
    ADD CONSTRAINT plan_region_region_code_fkey FOREIGN KEY (region_code) REFERENCES public.ref_region(code);

ALTER TABLE ONLY public.plan_relation
    ADD CONSTRAINT plan_relation_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plan(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plan_relation
    ADD CONSTRAINT plan_relation_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_relation
    ADD CONSTRAINT plan_relation_target_plan_id_fkey FOREIGN KEY (target_plan_id) REFERENCES public.plan(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_stage_event
    ADD CONSTRAINT plan_stage_event_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plan(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plan_stage_event
    ADD CONSTRAINT plan_stage_event_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan
    ADD CONSTRAINT plan_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.plan_watch_keyword
    ADD CONSTRAINT plan_watch_keyword_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plan(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.record_source
    ADD CONSTRAINT record_source_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.entity(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.record_source
    ADD CONSTRAINT record_source_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.ref_external_system
    ADD CONSTRAINT ref_external_system_source_fk FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.ref_region
    ADD CONSTRAINT ref_region_area_code_fkey FOREIGN KEY (area_code) REFERENCES public.ref_area(code);

ALTER TABLE ONLY public.rolling_stock_model
    ADD CONSTRAINT rolling_stock_model_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.rolling_stock_model
    ADD CONSTRAINT rolling_stock_model_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.rolling_stock_model
    ADD CONSTRAINT rolling_stock_model_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_model
    ADD CONSTRAINT rolling_stock_model_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_model
    ADD CONSTRAINT rolling_stock_model_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_model
    ADD CONSTRAINT rolling_stock_model_train_class_id_fkey FOREIGN KEY (train_class_id) REFERENCES public.train_class(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_model
    ADD CONSTRAINT rolling_stock_model_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.rolling_stock_range
    ADD CONSTRAINT rolling_stock_range_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.rolling_stock_range
    ADD CONSTRAINT rolling_stock_range_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.rolling_stock_range
    ADD CONSTRAINT rolling_stock_range_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_range
    ADD CONSTRAINT rolling_stock_range_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_range_line
    ADD CONSTRAINT rolling_stock_range_line_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.line(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_range_line
    ADD CONSTRAINT rolling_stock_range_line_range_id_fkey FOREIGN KEY (range_id) REFERENCES public.rolling_stock_range(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.rolling_stock_range
    ADD CONSTRAINT rolling_stock_range_model_id_fkey FOREIGN KEY (model_id) REFERENCES public.rolling_stock_model(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_range
    ADD CONSTRAINT rolling_stock_range_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_range_service
    ADD CONSTRAINT rolling_stock_range_service_range_id_fkey FOREIGN KEY (range_id) REFERENCES public.rolling_stock_range(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.rolling_stock_range_service
    ADD CONSTRAINT rolling_stock_range_service_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.service(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_range
    ADD CONSTRAINT rolling_stock_range_train_class_id_fkey FOREIGN KEY (train_class_id) REFERENCES public.train_class(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rolling_stock_range
    ADD CONSTRAINT rolling_stock_range_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.route_map
    ADD CONSTRAINT route_map_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.route_map
    ADD CONSTRAINT route_map_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.route_map
    ADD CONSTRAINT route_map_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.document(id);

ALTER TABLE ONLY public.route_map
    ADD CONSTRAINT route_map_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.route_map
    ADD CONSTRAINT route_map_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.route_map
    ADD CONSTRAINT route_map_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.service
    ADD CONSTRAINT service_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.service
    ADD CONSTRAINT service_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.service
    ADD CONSTRAINT service_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.service
    ADD CONSTRAINT service_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.service_line
    ADD CONSTRAINT service_line_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.line(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.service_line
    ADD CONSTRAINT service_line_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.service(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.service_route_label
    ADD CONSTRAINT service_route_label_dest_station_id_fkey FOREIGN KEY (dest_station_id) REFERENCES public.station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.service_route_label
    ADD CONSTRAINT service_route_label_origin_station_id_fkey FOREIGN KEY (origin_station_id) REFERENCES public.station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.service_route_label
    ADD CONSTRAINT service_route_label_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.service(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.service_source_route
    ADD CONSTRAINT service_source_route_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.service(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.service
    ADD CONSTRAINT service_successor_id_fkey FOREIGN KEY (successor_id) REFERENCES public.service(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.service
    ADD CONSTRAINT service_train_class_id_fkey FOREIGN KEY (train_class_id) REFERENCES public.train_class(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.service
    ADD CONSTRAINT service_up_line_station_id_fkey FOREIGN KEY (up_line_station_id) REFERENCES public.line_station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.service
    ADD CONSTRAINT service_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.source
    ADD CONSTRAINT source_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.source
    ADD CONSTRAINT source_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.source_document
    ADD CONSTRAINT source_document_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.document(id);

ALTER TABLE ONLY public.source_document
    ADD CONSTRAINT source_document_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.source_group
    ADD CONSTRAINT source_group_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.source_group
    ADD CONSTRAINT source_group_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.source_group
    ADD CONSTRAINT source_group_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.source
    ADD CONSTRAINT source_group_id_fkey1 FOREIGN KEY (group_id) REFERENCES public.source_group(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.source_group
    ADD CONSTRAINT source_group_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.source_group
    ADD CONSTRAINT source_group_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.source_group
    ADD CONSTRAINT source_group_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.source
    ADD CONSTRAINT source_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.source
    ADD CONSTRAINT source_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.source
    ADD CONSTRAINT source_region_code_fkey FOREIGN KEY (region_code) REFERENCES public.ref_region(code);

ALTER TABLE ONLY public.source
    ADD CONSTRAINT source_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.station
    ADD CONSTRAINT station_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.station
    ADD CONSTRAINT station_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.station
    ADD CONSTRAINT station_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.station
    ADD CONSTRAINT station_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.station
    ADD CONSTRAINT station_merge_into_id_fkey FOREIGN KEY (merge_into_id) REFERENCES public.station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.station
    ADD CONSTRAINT station_region_code_fkey FOREIGN KEY (region_code) REFERENCES public.ref_region(code);

ALTER TABLE ONLY public.station
    ADD CONSTRAINT station_rep_line_station_id_fkey FOREIGN KEY (rep_line_station_id) REFERENCES public.line_station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.station
    ADD CONSTRAINT station_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.stop_pattern
    ADD CONSTRAINT stop_pattern_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.service(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.stop_pattern_stop
    ADD CONSTRAINT stop_pattern_stop_line_station_id_fkey FOREIGN KEY (line_station_id) REFERENCES public.line_station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.stop_pattern_stop
    ADD CONSTRAINT stop_pattern_stop_pattern_id_fkey FOREIGN KEY (pattern_id) REFERENCES public.stop_pattern(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.timetable_edition
    ADD CONSTRAINT timetable_edition_import_run_id_fkey FOREIGN KEY (import_run_id) REFERENCES ingest.run(id);

ALTER TABLE ONLY public.timetable_edition
    ADD CONSTRAINT timetable_edition_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.timetable_edition
    ADD CONSTRAINT timetable_edition_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_class
    ADD CONSTRAINT train_class_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.train_class
    ADD CONSTRAINT train_class_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.train_class
    ADD CONSTRAINT train_class_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_class
    ADD CONSTRAINT train_class_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_class
    ADD CONSTRAINT train_class_successor_id_fkey FOREIGN KEY (successor_id) REFERENCES public.train_class(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_class
    ADD CONSTRAINT train_class_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.train_number_range
    ADD CONSTRAINT train_number_range_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.train_number_range
    ADD CONSTRAINT train_number_range_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.train_number_range
    ADD CONSTRAINT train_number_range_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_number_range
    ADD CONSTRAINT train_number_range_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_number_range_line
    ADD CONSTRAINT train_number_range_line_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.line(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_number_range_line
    ADD CONSTRAINT train_number_range_line_range_id_fkey FOREIGN KEY (range_id) REFERENCES public.train_number_range(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.train_number_range
    ADD CONSTRAINT train_number_range_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_number_range_service
    ADD CONSTRAINT train_number_range_service_range_id_fkey FOREIGN KEY (range_id) REFERENCES public.train_number_range(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.train_number_range_service
    ADD CONSTRAINT train_number_range_service_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.service(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_number_range
    ADD CONSTRAINT train_number_range_train_class_id_fkey FOREIGN KEY (train_class_id) REFERENCES public.train_class(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_number_range
    ADD CONSTRAINT train_number_range_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.train_trip
    ADD CONSTRAINT train_trip_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES public.timetable_edition(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.train_trip
    ADD CONSTRAINT train_trip_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.operator(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_trip
    ADD CONSTRAINT train_trip_rolling_stock_model_id_fkey FOREIGN KEY (rolling_stock_model_id) REFERENCES public.rolling_stock_model(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_trip
    ADD CONSTRAINT train_trip_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.service(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_trip_stop
    ADD CONSTRAINT train_trip_stop_line_station_id_fkey FOREIGN KEY (line_station_id) REFERENCES public.line_station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.train_trip_stop
    ADD CONSTRAINT train_trip_stop_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.train_trip(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.train_trip
    ADD CONSTRAINT train_trip_train_class_id_fkey FOREIGN KEY (train_class_id) REFERENCES public.train_class(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.transfer_center
    ADD CONSTRAINT transfer_center_area_code_fkey FOREIGN KEY (area_code) REFERENCES public.ref_area(code);

ALTER TABLE ONLY public.transfer_center
    ADD CONSTRAINT transfer_center_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.transfer_center
    ADD CONSTRAINT transfer_center_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.app_user(id);

ALTER TABLE ONLY public.transfer_center
    ADD CONSTRAINT transfer_center_id_fkey FOREIGN KEY (id) REFERENCES public.entity(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.transfer_center
    ADD CONSTRAINT transfer_center_last_changeset_id_fkey FOREIGN KEY (last_changeset_id) REFERENCES public.changeset(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.transfer_center_plan
    ADD CONSTRAINT transfer_center_plan_center_id_fkey FOREIGN KEY (center_id) REFERENCES public.transfer_center(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.transfer_center_plan
    ADD CONSTRAINT transfer_center_plan_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plan(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.transfer_center_plan_ref
    ADD CONSTRAINT transfer_center_plan_ref_center_id_fkey FOREIGN KEY (center_id) REFERENCES public.transfer_center(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.transfer_center_plan_ref
    ADD CONSTRAINT transfer_center_plan_ref_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.plan_program(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.transfer_center_plan_ref
    ADD CONSTRAINT transfer_center_plan_ref_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.transfer_center
    ADD CONSTRAINT transfer_center_region_code_fkey FOREIGN KEY (region_code) REFERENCES public.ref_region(code);

ALTER TABLE ONLY public.transfer_center_station
    ADD CONSTRAINT transfer_center_station_center_id_fkey FOREIGN KEY (center_id) REFERENCES public.transfer_center(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.transfer_center_station
    ADD CONSTRAINT transfer_center_station_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.station(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.transfer_center_status_event
    ADD CONSTRAINT transfer_center_status_event_center_id_fkey FOREIGN KEY (center_id) REFERENCES public.transfer_center(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.transfer_center_status_event
    ADD CONSTRAINT transfer_center_status_event_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.transfer_center
    ADD CONSTRAINT transfer_center_status_source_id_fkey FOREIGN KEY (status_source_id) REFERENCES public.source(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.transfer_center
    ADD CONSTRAINT transfer_center_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.app_user(id);



-- 마이그레이션이 넣은 자료. CHECK·생성 열이 부르는 함수(fuzzy_valid 등)가 이름을 스키마 없이 쓰므로 search_path 를 되돌려 놓고 넣는다
RESET search_path;


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

INSERT INTO public.entity_table VALUES ('source', 'source', false);
INSERT INTO public.entity_table VALUES ('operator', 'operator', true);
INSERT INTO public.entity_table VALUES ('station', 'station', true);
INSERT INTO public.entity_table VALUES ('line_station', 'line_station', false);
INSERT INTO public.entity_table VALUES ('line', 'line', true);
INSERT INTO public.entity_table VALUES ('train_class', 'train_class', true);
INSERT INTO public.entity_table VALUES ('service', 'service', true);
INSERT INTO public.entity_table VALUES ('plan_program', 'plan_program', true);
INSERT INTO public.entity_table VALUES ('plan', 'plan', true);
INSERT INTO public.entity_table VALUES ('event', 'event', true);
INSERT INTO public.entity_table VALUES ('train_number_range', 'train_number_range', true);
INSERT INTO public.entity_table VALUES ('rolling_stock_range', 'rolling_stock_range', true);
INSERT INTO public.entity_table VALUES ('transfer_center', 'transfer_center', true);
INSERT INTO public.entity_table VALUES ('route_map', 'route_map', true);
INSERT INTO public.entity_table VALUES ('glossary_term', 'glossary_term', true);
INSERT INTO public.entity_table VALUES ('facility', 'facility', true);
INSERT INTO public.entity_table VALUES ('source_group', 'source_group', false);
INSERT INTO public.entity_table VALUES ('rolling_stock_model', 'rolling_stock_model', true);

SELECT pg_catalog.setval('ingest.api_call_id_seq', 1, false);

SELECT pg_catalog.setval('ingest.api_preset_id_seq', 1, false);

SELECT pg_catalog.setval('ingest.match_rule_id_seq', 1, false);

SELECT pg_catalog.setval('ingest.run_id_seq', 1, false);

SELECT pg_catalog.setval('osm.extract_id_seq', 1, false);

SELECT pg_catalog.setval('osm.run_change_id_seq', 1, false);

SELECT pg_catalog.setval('public.change_evidence_id_seq', 1, false);

SELECT pg_catalog.setval('public.change_op_id_seq', 1, false);

SELECT pg_catalog.setval('public.data_version_version_seq', 1, false);

SELECT pg_catalog.setval('public.entity_attachment_id_seq', 1, false);

SELECT pg_catalog.setval('public.entity_name_id_seq', 1, false);

SELECT pg_catalog.setval('public.external_ref_id_seq', 1, false);

SELECT pg_catalog.setval('public.line_geometry_id_seq', 1, false);

SELECT pg_catalog.setval('public.operator_train_note_id_seq', 1, false);

SELECT pg_catalog.setval('public.operator_train_relation_id_seq', 1, false);

SELECT pg_catalog.setval('public.plan_milestone_id_seq', 1, false);

SELECT pg_catalog.setval('public.plan_program_notice_id_seq', 1, false);

SELECT pg_catalog.setval('public.plan_ref_id_seq', 1, false);

SELECT pg_catalog.setval('public.plan_relation_id_seq', 1, false);

SELECT pg_catalog.setval('public.plan_stage_event_id_seq', 1, false);

SELECT pg_catalog.setval('public.record_source_id_seq', 1, false);

SELECT pg_catalog.setval('public.service_route_label_id_seq', 1, false);

SELECT pg_catalog.setval('public.stop_pattern_id_seq', 1, false);

SELECT pg_catalog.setval('public.train_trip_id_seq', 1, false);

SELECT pg_catalog.setval('public.transfer_center_plan_ref_id_seq', 1, false);

SELECT pg_catalog.setval('public.transfer_center_status_event_id_seq', 1, false);



-- 구체화 뷰 채우기(만든 순서 = 의존 순서)
REFRESH MATERIALIZED VIEW osm.mv_line_geometry_kind;
REFRESH MATERIALIZED VIEW osm.mv_line_station_feature;
REFRESH MATERIALIZED VIEW osm.mv_station_feature;
REFRESH MATERIALIZED VIEW public.mv_line_own_gap;
REFRESH MATERIALIZED VIEW public.mv_line_shape_quality;
REFRESH MATERIALIZED VIEW public.mv_map_line;
REFRESH MATERIALIZED VIEW public.mv_map_stop;
REFRESH MATERIALIZED VIEW public.mv_map_station;
REFRESH MATERIALIZED VIEW public.mv_plan_shape_quality;
REFRESH MATERIALIZED VIEW public.mv_search;
REFRESH MATERIALIZED VIEW public.mv_service_segment;
REFRESH MATERIALIZED VIEW public.mv_service_geometry;
REFRESH MATERIALIZED VIEW public.mv_trip_ends;
REFRESH MATERIALIZED VIEW public.mv_trip_path;
REFRESH MATERIALIZED VIEW public.mv_trip_superseded;

-- pg_dump 가 비운 search_path 를 되돌린다(같은 연결에서 다음 마이그레이션·시드가 이어서 돈다)
RESET search_path;
