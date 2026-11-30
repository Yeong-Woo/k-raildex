-- 0063 LG.2 노선·계획 선형 재설계 — 스키마(docs/03-data-model.md 4-7-1절, 결정 LG-1~9).
-- 지도 정보(자체 선형·OSM 대응)를 노선이 갖도록 새 표·열을 더한다. 이 마이그레이션은 기존 동작을 바꾸지 않는다:
-- 새 표는 비어 있고, 새 열은 기본값(대표 = true, 수동 지정 없음)이며, 기존 뷰는 그대로 plan_geometry·plan_osm_map 을 읽는다
-- (LG.3 새 뷰 → LG.4 이관 → LG.5 전환).

-- 1) 노선 자체 선형(plan_geometry 와 같은 열 — LG.4 에서 옮긴다)
CREATE TABLE line_geometry (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  line_id text NOT NULL REFERENCES line(id) ON DELETE CASCADE ON UPDATE CASCADE,
  kind text NOT NULL,
  via_station_ids text[],
  geom geometry(MultiLineString, 4326),
  accuracy_m integer CHECK (accuracy_m >= 0),
  method_note text,
  source_id text NOT NULL REFERENCES source(id) ON UPDATE CASCADE,
  note text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_by uuid REFERENCES app_user(id),
  last_changeset_id text REFERENCES changeset(id) ON UPDATE CASCADE,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES app_user(id),
  delete_reason text,
  CONSTRAINT line_geometry_kind_chk CHECK (kind IN ('schematic', 'traced', 'official')),
  CONSTRAINT line_geometry_schematic_chk CHECK (kind <> 'schematic' OR (via_station_ids IS NOT NULL AND array_length(via_station_ids, 1) >= 2)),
  CONSTRAINT line_geometry_geom_chk CHECK (kind = 'schematic' OR geom IS NOT NULL)
);
CREATE INDEX line_geometry_line_idx ON line_geometry (line_id);
CREATE INDEX line_geometry_geom_idx ON line_geometry USING gist (geom);

-- 경유역 존재·좌표 보유(V-H07), schematic geom 이 비면 경유역 직선으로 채운다 — plan_geometry_guard 와 같은 규칙
CREATE OR REPLACE FUNCTION line_geometry_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE missing text[];
BEGIN
  IF NEW.via_station_ids IS NOT NULL THEN
    SELECT array_agg(v) INTO missing FROM unnest(NEW.via_station_ids) v
     WHERE NOT EXISTS (SELECT 1 FROM station s WHERE s.id = v AND s.geom IS NOT NULL);
    IF missing IS NOT NULL THEN
      RAISE EXCEPTION 'V-H07: 노선 선형 경유역이 없거나 좌표가 없음: %', missing USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.kind = 'schematic' AND NEW.geom IS NULL THEN
    SELECT ST_Multi(ST_MakeLine(s.geom::geometry ORDER BY v.ord)) INTO NEW.geom
      FROM unnest(NEW.via_station_ids) WITH ORDINALITY AS v(id, ord)
      JOIN station s ON s.id = v.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER line_geometry_guard BEFORE INSERT OR UPDATE ON line_geometry
  FOR EACH ROW EXECUTE FUNCTION line_geometry_guard();

-- 2) 노선: 안 이름(LG-6) · 선형 출처 수동 지정(LG-9) · 착공 전 상태 NULL(LG-2 — v_line_status 가 계산)
ALTER TABLE line
  ADD COLUMN alternative_name text,
  ADD COLUMN geometry_source text,
  ADD COLUMN geometry_source_note text,
  ADD CONSTRAINT line_geometry_source_chk
    CHECK (geometry_source IS NULL OR geometry_source IN ('osm', 'osm_construction', 'official', 'traced', 'osm_proposed', 'schematic')),
  ADD CONSTRAINT line_geometry_source_note_chk
    CHECK (geometry_source IS NULL OR nullif(btrim(geometry_source_note), '') IS NOT NULL);
ALTER TABLE line ALTER COLUMN status DROP NOT NULL;

-- 3) 노선 OSM 대응: 뺄 way · 착공 전 노선의 이름 자동 대응(LG-5, plan_osm_map 에서 옮길 열)
ALTER TABLE line_osm_map
  ADD COLUMN exclude_way_ids bigint[] NOT NULL DEFAULT '{}',
  ADD COLUMN auto boolean NOT NULL DEFAULT true;

-- 4) 계획 ↔ 노선: 대표안(LG-1) · 안 탈락(LG-2, 날짜·출처 있는 사실)
ALTER TABLE plan_line
  ADD COLUMN is_representative boolean NOT NULL DEFAULT true,
  ADD COLUMN representative_source_id text REFERENCES source(id) ON UPDATE CASCADE,
  ADD COLUMN representative_note text,
  ADD COLUMN dropped_value text,
  ADD COLUMN dropped_precision text,
  ADD COLUMN dropped_from date GENERATED ALWAYS AS (fuzzy_from(dropped_value, dropped_precision)) STORED,
  ADD COLUMN dropped_to date GENERATED ALWAYS AS (fuzzy_to(dropped_value, dropped_precision)) STORED,
  ADD COLUMN dropped_source_id text REFERENCES source(id) ON UPDATE CASCADE,
  ADD CONSTRAINT plan_line_dropped_fuzzy_chk CHECK (fuzzy_valid(dropped_value, dropped_precision)),
  ADD CONSTRAINT plan_line_dropped_precision_chk
    CHECK (dropped_precision IS NULL OR dropped_precision IN ('day', 'month', 'half', 'year', 'unknown')),
  -- 탈락은 사실 — 출처 필수
  ADD CONSTRAINT plan_line_dropped_source_chk CHECK (dropped_precision IS NULL OR dropped_source_id IS NOT NULL);
