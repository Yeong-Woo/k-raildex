-- 0075 운행 계통·운행구간·열차 단위 시간표 재설계(2026-12-01 사용자 결정 ST-1~ST-27, docs/design/service-timetable-redesign.md).
-- 스키마만 — 데이터(시간표 판·열차 운행)는 넣지 않는다(운행정보 반영 보류). 옛 역별 시간표(timetable_set/entry)는
-- 새 구조로 옮긴 뒤 대조 기준으로 쓰고 지운다(ST-21) — 여기서는 그대로 둔다.
--
-- 사실(도메인 적용기): 차량 형식 rolling_stock_model(rsm-) · 계통 상행 방면 정거장 · 계통 대응표 · 운행구간 이름 보정 ·
--   열차 메모·관계(운영기관 하위, 열차번호 키 — 열차는 개체가 아님, ST-14)
-- 기계적 데이터(수집기 writer, Q98 경로): 시간표 판 timetable_edition · 열차 운행 train_trip · 정차 train_trip_stop · 공휴일 holiday

-- ---------------------------------------------------------------- 1) 개체 종류 rolling_stock_model
ALTER TABLE change_op DROP CONSTRAINT change_op_entity_type_chk;
ALTER TABLE change_op ADD CONSTRAINT change_op_entity_type_chk CHECK (entity_type IN ('source', 'operator', 'station', 'line_station', 'line', 'train_class', 'service', 'plan_program', 'plan', 'event', 'train_number_range', 'rolling_stock_range', 'transfer_center', 'route_map', 'glossary_term', 'facility', 'source_group', 'rolling_stock_model'));
ALTER TABLE entity DROP CONSTRAINT entity_type_chk;
ALTER TABLE entity ADD CONSTRAINT entity_type_chk CHECK (type IN ('source', 'operator', 'station', 'line_station', 'line', 'train_class', 'service', 'plan_program', 'plan', 'event', 'train_number_range', 'rolling_stock_range', 'transfer_center', 'route_map', 'glossary_term', 'facility', 'source_group', 'rolling_stock_model'));
ALTER TABLE ref_external_system DROP CONSTRAINT ref_external_system_entity_type_chk;
ALTER TABLE ref_external_system ADD CONSTRAINT ref_external_system_entity_type_chk CHECK (entity_type IN ('source', 'operator', 'station', 'line_station', 'line', 'train_class', 'service', 'plan_program', 'plan', 'event', 'train_number_range', 'rolling_stock_range', 'transfer_center', 'route_map', 'glossary_term', 'facility', 'source_group', 'rolling_stock_model'));

-- 차량 형식(ST-8): 시간표의 "편성"(KTX-산천·KTX-청룡) — 열차 등급과 다르다(C-3)
CREATE TABLE rolling_stock_model (
  id text PRIMARY KEY REFERENCES entity(id) ON UPDATE CASCADE,
  name_ko text NOT NULL,
  name_en text,
  name_full text,
  operator_id text REFERENCES operator(id) ON UPDATE CASCADE,
  train_class_id text REFERENCES train_class(id) ON UPDATE CASCADE,   -- 주로 쓰이는 등급(참고)
  status text NOT NULL DEFAULT 'active',
  introduced_value text,
  introduced_precision text,
  introduced_from date GENERATED ALWAYS AS (fuzzy_from(introduced_value, introduced_precision)) STORED,
  introduced_to date GENERATED ALWAYS AS (fuzzy_to(introduced_value, introduced_precision)) STORED,
  max_speed_kmh integer CHECK (max_speed_kmh > 0),
  description text,
  checked_at date NOT NULL,
  provenance_note text,
  review_status text NOT NULL DEFAULT 'unverified',
  reviewed_at timestamptz,
  editor_note text,
  extra jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  updated_by uuid REFERENCES app_user(id),
  last_changeset_id text REFERENCES changeset(id) ON UPDATE CASCADE,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES app_user(id),
  delete_reason text,
  CONSTRAINT rolling_stock_model_id_chk CHECK (id ~ '^rsm-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'),
  CONSTRAINT rolling_stock_model_name_ko_chk CHECK (name_ko <> ''),
  CONSTRAINT rolling_stock_model_status_chk CHECK (status IN ('active', 'retired')),
  CONSTRAINT rolling_stock_model_introduced_fuzzy_chk CHECK (fuzzy_valid(introduced_value, introduced_precision)),
  CONSTRAINT rolling_stock_model_review_status_chk CHECK (review_status IN ('unverified', 'verified', 'flagged'))
);
INSERT INTO entity_table (table_name, entity_type, curated) VALUES ('rolling_stock_model', 'rolling_stock_model', true);
CREATE TRIGGER rolling_stock_model_entity_type_guard BEFORE INSERT OR UPDATE OF id ON rolling_stock_model FOR EACH ROW EXECUTE FUNCTION entity_type_guard('rolling_stock_model');
CREATE TRIGGER rolling_stock_model_sync_deleted AFTER UPDATE OF deleted_at ON rolling_stock_model FOR EACH ROW EXECUTE FUNCTION sync_entity_deleted();
CREATE CONSTRAINT TRIGGER rolling_stock_model_source_required AFTER INSERT OR UPDATE ON rolling_stock_model DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_record_source();
CREATE TRIGGER rolling_stock_model_touch_meta BEFORE UPDATE ON rolling_stock_model FOR EACH ROW EXECUTE FUNCTION touch_meta();

-- 차량번호대 → 차량 형식(옛 문자열 model 은 원문으로 남긴다)
ALTER TABLE rolling_stock_range ADD COLUMN model_id text REFERENCES rolling_stock_model(id) ON UPDATE CASCADE;

-- ---------------------------------------------------------------- 2) 운행 계통: 상행 방면·대응표·운행구간 이름
-- 상행 방면 정거장(ST-16·ST-26): 이 계통에서 "상행"이 향하는 끝(1호선 = 연천). 비면 자료의 방향을 쓴다
ALTER TABLE service ADD COLUMN up_line_station_id text REFERENCES line_station(id) ON UPDATE CASCADE;

-- 계통 대응표(ST-15): 자료의 노선코드·시트 → 이 계통. 수집기가 열차 운행을 계통에 배정할 때 쓴다
CREATE TABLE service_source_route (
  service_id  text NOT NULL REFERENCES service(id) ON DELETE CASCADE ON UPDATE CASCADE,
  dataset_key text NOT NULL,          -- 자료 종류(source.dataset_key — korail_metro_ops·korail_ktx_timetable·seoul_metro_timetable …)
  source_code text NOT NULL,          -- 자료 안의 노선코드·시트 이름·호선(I4106, "경부선", "1")
  label       text,                   -- 자료의 원문 이름("일산선")
  note        text,
  ord         integer NOT NULL DEFAULT 0,
  PRIMARY KEY (service_id, dataset_key, source_code)
);
CREATE UNIQUE INDEX service_source_route_key ON service_source_route (dataset_key, source_code);

-- 운행구간 이름·순서 보정(ST-2·ST-16): 계산 운행구간(v_service_route)의 키에 붙는다
CREATE TABLE service_route_label (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service_id        text NOT NULL REFERENCES service(id) ON DELETE CASCADE ON UPDATE CASCADE,
  direction         text NOT NULL,     -- up|down|inner|outer|unknown
  origin_station_id text NOT NULL REFERENCES station(id) ON UPDATE CASCADE,
  dest_station_id   text NOT NULL REFERENCES station(id) ON UPDATE CASCADE,
  run_type          text NOT NULL,
  path_key          text NOT NULL DEFAULT '',   -- 운행 경로 키(경로 계산 뷰가 생기면 채움, ST-5) — 빈 값 = 경로 구분 없음
  name_ko           text NOT NULL,     -- "광운대행", "동인천행 급행", "인천행(용산발)"
  name_en           text,
  ord               integer NOT NULL DEFAULT 0,
  note              text,
  CONSTRAINT service_route_label_direction_chk CHECK (direction IN ('up', 'down', 'inner', 'outer', 'unknown')),
  CONSTRAINT service_route_label_run_type_chk CHECK (run_type IN ('local', 'express', 'rapid', 'limited', 'through')),
  UNIQUE (service_id, direction, origin_station_id, dest_station_id, run_type, path_key)
);

-- 정차 패턴 유형에 직통(through)을 더한다(운행유형과 같은 목록 — ST-12)
ALTER TABLE stop_pattern DROP CONSTRAINT stop_pattern_type_chk;
ALTER TABLE stop_pattern ADD CONSTRAINT stop_pattern_type_chk CHECK (type IN ('local', 'express', 'rapid', 'limited', 'through'));

-- ---------------------------------------------------------------- 3) 열차 메모·관계(운영기관 하위, 열차번호 키 — ST-9·ST-14)
CREATE TABLE operator_train_note (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operator_id text NOT NULL REFERENCES operator(id) ON DELETE CASCADE ON UPDATE CASCADE,
  train_no    text NOT NULL CHECK (train_no <> ''),
  kind        text NOT NULL DEFAULT 'note',
  date_value text, date_precision text,
  date_from date GENERATED ALWAYS AS (fuzzy_from(date_value, date_precision)) STORED,
  date_to   date GENERATED ALWAYS AS (fuzzy_to(date_value, date_precision)) STORED,
  text        text NOT NULL,
  source_id   text NOT NULL REFERENCES source(id) ON UPDATE CASCADE,
  ord         integer NOT NULL DEFAULT 0,
  CONSTRAINT operator_train_note_kind_chk CHECK (kind IN ('note', 'first_run', 'last_run')),
  CONSTRAINT operator_train_note_date_fuzzy_chk CHECK (fuzzy_valid(date_value, date_precision))
);
CREATE INDEX operator_train_note_key ON operator_train_note (operator_id, train_no);

CREATE TABLE operator_train_relation (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operator_id      text NOT NULL REFERENCES operator(id) ON DELETE CASCADE ON UPDATE CASCADE,
  train_no         text NOT NULL CHECK (train_no <> ''),
  related_train_no text NOT NULL CHECK (related_train_no <> ''),
  kind             text NOT NULL,
  valid_from_value text, valid_from_precision text,
  valid_from_from date GENERATED ALWAYS AS (fuzzy_from(valid_from_value, valid_from_precision)) STORED,
  valid_from_to   date GENERATED ALWAYS AS (fuzzy_to(valid_from_value, valid_from_precision)) STORED,
  valid_to_value text, valid_to_precision text,
  valid_to_from date GENERATED ALWAYS AS (fuzzy_from(valid_to_value, valid_to_precision)) STORED,
  valid_to_to   date GENERATED ALWAYS AS (fuzzy_to(valid_to_value, valid_to_precision)) STORED,
  source_id        text NOT NULL REFERENCES source(id) ON UPDATE CASCADE,
  note             text,
  ord              integer NOT NULL DEFAULT 0,
  CONSTRAINT operator_train_relation_kind_chk CHECK (kind IN ('coupled', 'split', 'merge')),
  CONSTRAINT operator_train_relation_valid_from_fuzzy_chk CHECK (fuzzy_valid(valid_from_value, valid_from_precision)),
  CONSTRAINT operator_train_relation_valid_to_fuzzy_chk CHECK (fuzzy_valid(valid_to_value, valid_to_precision)),
  CHECK (train_no <> related_train_no)
);
CREATE INDEX operator_train_relation_key ON operator_train_relation (operator_id, train_no);

-- ---------------------------------------------------------------- 4) 기계적 데이터: 판·열차 운행·정차·공휴일
-- 시간표 판(ST-6·ST-19·ST-27): 자료 하나 = 판. 새 판은 같은 범위의 열차 운행을 통째로 바꾸고 지난 판은 남긴다
CREATE TABLE timetable_edition (
  id            text PRIMARY KEY CHECK (id ~ '^tte-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'),
  operator_id   text NOT NULL REFERENCES operator(id) ON UPDATE CASCADE,
  scope         text NOT NULL CHECK (scope ~ '^[a-z0-9_]+$'),   -- korail_ktx · korail_intercity · korail_metro · korail_itx_cheongchun · korail_tourist · seoul_metro …
  valid_from    date NOT NULL,          -- 개정일, 없으면 데이터 기준일(valid_basis)
  valid_basis   text NOT NULL,          -- revision(개정일) | data_as_of(기준일 기준)
  valid_to      date,                   -- 다음 판 시작 전날(수집기가 채움). NULL = 열린 판
  data_as_of    date,
  title         text NOT NULL,          -- "KTX 시간표 2026.11.1 개정"
  source_id     text NOT NULL REFERENCES source(id) ON UPDATE CASCADE,
  import_run_id bigint REFERENCES ingest.run(id),
  note          text,
  CONSTRAINT timetable_edition_valid_basis_chk CHECK (valid_basis IN ('revision', 'data_as_of')),
  CHECK (valid_to IS NULL OR valid_to >= valid_from),
  UNIQUE (operator_id, scope, valid_from)
);

-- 열차 운행(ST-3·ST-14): 한 판 안의 열차 하나. 같은 열차번호가 요일마다 시각이 다르면 운행 두 개(days_raw 로 구분)
CREATE TABLE train_trip (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  edition_id             text NOT NULL REFERENCES timetable_edition(id) ON DELETE CASCADE ON UPDATE CASCADE,
  operator_id            text NOT NULL REFERENCES operator(id) ON UPDATE CASCADE,   -- 열차를 운영하는 기관(열차번호의 주인)
  train_no               text NOT NULL CHECK (train_no <> ''),   -- 열차번호(101·K7501·S401) — 차량·편성번호 아님(C-3)
  service_id             text REFERENCES service(id) ON UPDATE CASCADE,             -- 주 계통(ST-15·ST-23). NULL = 배정 못 함(품질)
  via_service_ids        text[] NOT NULL DEFAULT '{}',                               -- 경유 계통(다른 노선축 시트에도 실림, ST-23)
  train_class_id         text REFERENCES train_class(id) ON UPDATE CASCADE,         -- 등급(ITX-새마을)
  rolling_stock_model_id text REFERENCES rolling_stock_model(id) ON UPDATE CASCADE, -- 차량 형식(원문 "편성", ST-8)
  run_type               text NOT NULL DEFAULT 'local',
  direction              text,                                    -- 자료 방향(up·down·inner·outer). 계통 기준 방향은 뷰가 계산
  days                   smallint NOT NULL CHECK (days BETWEEN 0 AND 127),   -- 요일 비트 월=1 화=2 … 일=64(ST-4)
  holiday_rule           text NOT NULL DEFAULT 'as_sunday',   -- 공휴일 판정(ST-4): as_sunday 일요일로 봄 · also 공휴일에도 운행 · skip 공휴일 운휴 · ignore 요일대로만
  special_days           text[] NOT NULL DEFAULT '{}',            -- 특수일(festival 명절)
  days_raw               text NOT NULL,                           -- 원문(평일·토요일+공휴일·금토일·DAY)
  origin_raw             text,                                    -- 자료의 운행구간 기점·종점 이름(정차 목록의 첫·끝과 다를 수 있음)
  dest_raw               text,
  note                   text,                                    -- 원문 메모("충북선 경유")
  source_ref             text,                                    -- 자료 안 위치(시트·행·열차코드)
  CONSTRAINT train_trip_run_type_chk CHECK (run_type IN ('local', 'express', 'rapid', 'limited', 'through')),
  CONSTRAINT train_trip_direction_chk CHECK (direction IN ('up', 'down', 'inner', 'outer', 'unknown')),
  CONSTRAINT train_trip_holiday_rule_chk CHECK (holiday_rule IN ('as_sunday', 'also', 'skip', 'ignore')),
  CONSTRAINT train_trip_special_days_chk CHECK (special_days <@ ARRAY['festival']::text[]),
  UNIQUE (edition_id, operator_id, train_no, days_raw)
);
CREATE INDEX train_trip_service_idx ON train_trip (service_id);
CREATE INDEX train_trip_no_idx ON train_trip (operator_id, train_no);

-- 정차(ST-17·ST-18): 서는 정거장만(시간표 표의 00:00:00 = 정차하지 않음 — 행을 만들지 않는다). 시각은 0시 기준 초
CREATE TABLE train_trip_stop (
  trip_id         bigint NOT NULL REFERENCES train_trip(id) ON DELETE CASCADE,
  seq             integer NOT NULL CHECK (seq >= 1),
  line_station_id text REFERENCES line_station(id) ON UPDATE CASCADE,   -- 해석 못 하면 NULL + raw_name(품질)
  raw_name        text NOT NULL,                                        -- 자료 역명(지하서·신인천)
  arr_sec         integer CHECK (arr_sec BETWEEN 0 AND 172799),         -- 자정 넘으면 86400+
  dep_sec         integer CHECK (dep_sec BETWEEN 0 AND 172799),
  stops           boolean NOT NULL DEFAULT true,                        -- false = 자료가 통과를 밝힌 경우만
  PRIMARY KEY (trip_id, seq),
  CHECK (arr_sec IS NOT NULL OR dep_sec IS NOT NULL),
  CHECK (arr_sec IS NULL OR dep_sec IS NULL OR dep_sec >= arr_sec)
);
CREATE INDEX train_trip_stop_ls_idx ON train_trip_stop (line_station_id);

-- 공휴일 달력(ST-11): 한국천문연구원 특일 정보 등 기계적 수집
CREATE TABLE holiday (
  day           date PRIMARY KEY,
  name          text NOT NULL,
  kind          text NOT NULL,
  source_id     text NOT NULL REFERENCES source(id) ON UPDATE CASCADE,
  import_run_id bigint REFERENCES ingest.run(id),
  CONSTRAINT holiday_kind_chk CHECK (kind IN ('public', 'substitute', 'temporary', 'festival'))
);

-- ---------------------------------------------------------------- 5) 뷰
-- 오늘 유효한 판(범위별 하나 — 시작일이 오늘 이하인 것 중 가장 늦은 판)
CREATE VIEW v_timetable_edition_current AS
SELECT DISTINCT ON (operator_id, scope) e.*
  FROM timetable_edition e
 WHERE e.valid_from <= (now() AT TIME ZONE 'Asia/Seoul')::date
   AND (e.valid_to IS NULL OR e.valid_to >= (now() AT TIME ZONE 'Asia/Seoul')::date)
 ORDER BY operator_id, scope, valid_from DESC;

-- 열차 운행 요약: 첫·끝 정차, 역 그룹, 계통 기준 방향(상행 방면 정거장이 종점이면 up·기점이면 down, 아니면 자료 방향)
CREATE VIEW v_train_trip AS
WITH ends AS (
  SELECT s.trip_id,
         (array_agg(s.line_station_id ORDER BY s.seq) FILTER (WHERE s.stops))[1] AS first_ls,
         (array_agg(s.line_station_id ORDER BY s.seq DESC) FILTER (WHERE s.stops))[1] AS last_ls,
         min(coalesce(s.dep_sec, s.arr_sec)) AS first_sec,
         max(coalesce(s.arr_sec, s.dep_sec)) AS last_sec,
         count(*) FILTER (WHERE s.stops) AS stop_count,
         array_agg(s.line_station_id ORDER BY s.seq) FILTER (WHERE s.stops) AS stop_ls_ids
    FROM train_trip_stop s GROUP BY s.trip_id
)
SELECT t.id AS trip_id, t.edition_id, t.operator_id, t.train_no, t.service_id, t.via_service_ids, t.train_class_id,
       t.rolling_stock_model_id, t.run_type, t.days, t.holiday_rule, t.special_days, t.days_raw,
       e.first_ls AS origin_line_station_id, e.last_ls AS dest_line_station_id,
       fo.station_id AS origin_station_id, fd.station_id AS dest_station_id,
       e.first_sec, e.last_sec, e.stop_count, e.stop_ls_ids,
       CASE
         WHEN up.station_id IS NOT NULL AND up.station_id = fd.station_id THEN 'up'      -- 상행 방면 정거장(ST-26)이 종점
         WHEN up.station_id IS NOT NULL AND up.station_id = fo.station_id THEN 'down'    -- 기점
         ELSE coalesce(t.direction, 'unknown')                                          -- 자료 방향
       END AS service_direction
  FROM train_trip t
  LEFT JOIN ends e ON e.trip_id = t.id
  LEFT JOIN line_station fo ON fo.id = e.first_ls
  LEFT JOIN line_station fd ON fd.id = e.last_ls
  LEFT JOIN service sv ON sv.id = t.service_id
  LEFT JOIN line_station up ON up.id = sv.up_line_station_id;

-- 운행구간(ST-2·ST-16): 현재 판의 열차를 (계통, 방향, 기점·종점 역 그룹, 운행유형)으로 묶는다. 경로 구분(path_key)은 경로 뷰가 생기면 더한다
CREATE VIEW v_service_route AS
SELECT v.service_id, v.service_direction AS direction, v.origin_station_id, v.dest_station_id, v.run_type, ''::text AS path_key,
       count(*)::int AS trip_count,
       count(*) FILTER (WHERE v.days & 31 <> 0)::int AS weekday_trip_count,
       count(*) FILTER (WHERE v.days & 96 <> 0 OR v.holiday_rule = 'also')::int AS weekend_trip_count,
       min(v.first_sec) AS first_sec, max(v.first_sec) AS last_sec,
       array_agg(DISTINCT v.train_class_id) FILTER (WHERE v.train_class_id IS NOT NULL) AS train_class_ids,
       l.name_ko AS label_ko, l.ord AS label_ord
  FROM v_train_trip v
  JOIN v_timetable_edition_current ce ON ce.id = v.edition_id
  LEFT JOIN service_route_label l ON l.service_id = v.service_id AND l.direction = v.service_direction
       AND l.origin_station_id = v.origin_station_id AND l.dest_station_id = v.dest_station_id
       AND l.run_type = v.run_type AND l.path_key = ''
 WHERE v.service_id IS NOT NULL AND v.origin_station_id IS NOT NULL AND v.dest_station_id IS NOT NULL
 GROUP BY v.service_id, v.service_direction, v.origin_station_id, v.dest_station_id, v.run_type, l.name_ko, l.ord;

-- 날짜 → 그날 다니는 열차 운행(요일 비트 + 공휴일 규칙 + holiday, ST-4)
CREATE FUNCTION trips_on(d date) RETURNS SETOF bigint
LANGUAGE sql STABLE AS $$
  WITH day AS (
    SELECT (1 << (extract(isodow FROM d)::int - 1)) AS bit,
           EXISTS (SELECT 1 FROM holiday h WHERE h.day = d AND h.kind <> 'festival') AS is_holiday,
           EXISTS (SELECT 1 FROM holiday h WHERE h.day = d AND h.kind = 'festival') AS is_festival
  )
  SELECT t.id FROM train_trip t
    JOIN timetable_edition e ON e.id = t.edition_id
   CROSS JOIN day
   WHERE e.valid_from <= d AND (e.valid_to IS NULL OR e.valid_to >= d)
     AND (
       (day.is_festival AND 'festival' = ANY (t.special_days))
       OR CASE
            WHEN NOT day.is_holiday THEN t.days & day.bit <> 0
            WHEN t.holiday_rule = 'as_sunday' THEN t.days & 64 <> 0     -- 공휴일 = 일요일
            WHEN t.holiday_rule = 'also' THEN true                       -- 토요일+공휴일 등
            WHEN t.holiday_rule = 'skip' THEN false
            ELSE t.days & day.bit <> 0                                   -- ignore
          END
     )
$$;

-- 열차번호 → 열차번호대(번호 끝 숫자가 범위 안, 접두가 같음). 맞는 번호대가 없으면 품질
CREATE VIEW v_trip_number_range AS
SELECT t.id AS trip_id, r.id AS range_id
  FROM train_trip t
  JOIN train_number_range r ON r.operator_id = t.operator_id AND r.deleted_at IS NULL
   AND coalesce(r.code_prefix, '') = coalesce(substring(t.train_no FROM '^([A-Za-z]+)'), '')
   AND substring(t.train_no FROM '([0-9]+)$')::int BETWEEN r.range_from AND r.range_to
 WHERE t.train_no ~ '[0-9]+$';

-- 중련 후보(ST-9 — 품질 목록만): 같은 판·같은 요일 원문에서 정차 정거장과 시각이 모두 같은 열차 쌍
CREATE VIEW v_trip_coupling_candidate AS
WITH sig AS (
  SELECT s.trip_id, string_agg(coalesce(s.line_station_id, s.raw_name) || '@' || coalesce(s.arr_sec, -1) || '/' || coalesce(s.dep_sec, -1), ',' ORDER BY s.seq) AS sig
    FROM train_trip_stop s GROUP BY s.trip_id
)
SELECT a.edition_id, a.operator_id, a.train_no, b.train_no AS other_train_no, a.days_raw
  FROM train_trip a JOIN sig sa ON sa.trip_id = a.id
  JOIN train_trip b ON b.edition_id = a.edition_id AND b.operator_id = a.operator_id AND b.train_no > a.train_no
  JOIN sig sb ON sb.trip_id = b.id AND sb.sig = sa.sig;
