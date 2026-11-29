-- 0051 출처 두 계층(2026-11-29 사용자 지시)
--   상위 계층 = 출처 계열 source_group(id sg-): 발행 기관(또는 언론 기사·위키 같은 매체 묶음). 등급(법령·고시 > 공식 기관 >
--     언론·학술 > 보조, C-1 우선순위)·기본 라이선스·출처 표시를 가진다. 출처 연결(record_source)을 요구하지 않는다.
--   하위 계층 = 출처 source: 어떤 자료인지(제목·자료 종류 type·고시 번호·발행일·주소). group_id 로 계열을 가리키고,
--     지방자치단체 계열이면 region_code(시·도)를 적는다(품질 V-S17).
--   자료 종류에 보고서·환경영향평가·예비타당성조사·회의록·지도 데이터·개인 블로그를 더한다 — 환경영향평가·예비타당성조사는
--     계열이 아니라 하위 계층 자료 종류다(발행 기관 = 계열).
ALTER TABLE change_op DROP CONSTRAINT change_op_entity_type_chk;
ALTER TABLE change_op ADD CONSTRAINT change_op_entity_type_chk CHECK (entity_type IN ('source', 'operator', 'station', 'line_station', 'line', 'train_class', 'service', 'plan_program', 'plan', 'event', 'train_number_range', 'rolling_stock_range', 'transfer_center', 'route_map', 'glossary_term', 'facility', 'source_group'));
ALTER TABLE entity DROP CONSTRAINT entity_type_chk;
ALTER TABLE entity ADD CONSTRAINT entity_type_chk CHECK (type IN ('source', 'operator', 'station', 'line_station', 'line', 'train_class', 'service', 'plan_program', 'plan', 'event', 'train_number_range', 'rolling_stock_range', 'transfer_center', 'route_map', 'glossary_term', 'facility', 'source_group'));
ALTER TABLE ref_external_system DROP CONSTRAINT ref_external_system_entity_type_chk;
ALTER TABLE ref_external_system ADD CONSTRAINT ref_external_system_entity_type_chk CHECK (entity_type IN ('source', 'operator', 'station', 'line_station', 'line', 'train_class', 'service', 'plan_program', 'plan', 'event', 'train_number_range', 'rolling_stock_range', 'transfer_center', 'route_map', 'glossary_term', 'facility', 'source_group'));

CREATE TABLE source_group (
  id text PRIMARY KEY REFERENCES entity(id) ON UPDATE CASCADE,
  name_ko text NOT NULL,
  kind text NOT NULL,
  tier text NOT NULL,
  issuer text,
  operator_id text REFERENCES operator(id) ON UPDATE CASCADE,
  homepage text,
  default_license text,
  default_license_class text,
  default_attribution text,
  description text,
  ord integer NOT NULL DEFAULT 0,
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
  CONSTRAINT source_group_id_chk CHECK (id ~ '^sg-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'),
  CONSTRAINT source_group_name_ko_chk CHECK (name_ko <> ''),
  CONSTRAINT source_group_kind_chk CHECK (kind IN ('central_government', 'local_government', 'legislature', 'public_agency', 'operator', 'research', 'media', 'academic', 'community', 'internal')),
  CONSTRAINT source_group_tier_chk CHECK (tier IN ('legal', 'official', 'press', 'auxiliary')),
  CONSTRAINT source_group_license_class_chk CHECK (default_license_class IN ('public_work', 'kogl_1', 'kogl_2', 'kogl_3', 'kogl_4', 'open', 'restricted', 'unknown')),
  CONSTRAINT source_group_review_status_chk CHECK (review_status IN ('verified', 'unverified', 'flagged'))
);
CREATE UNIQUE INDEX source_group_name_uniq ON source_group (name_ko) WHERE deleted_at IS NULL;

INSERT INTO entity_table (table_name, entity_type, curated) VALUES ('source_group', 'source_group', false);
CREATE TRIGGER source_group_entity_type_guard BEFORE INSERT OR UPDATE OF id ON source_group FOR EACH ROW EXECUTE FUNCTION entity_type_guard('source_group');
CREATE TRIGGER source_group_sync_deleted AFTER UPDATE OF deleted_at ON source_group FOR EACH ROW EXECUTE FUNCTION sync_entity_deleted();
CREATE TRIGGER source_group_touch_meta BEFORE UPDATE ON source_group FOR EACH ROW EXECUTE FUNCTION touch_meta();

ALTER TABLE source ADD COLUMN group_id text REFERENCES source_group(id) ON UPDATE CASCADE;
ALTER TABLE source ADD COLUMN region_code text REFERENCES ref_region(code);
CREATE INDEX source_group_idx ON source (group_id);
ALTER TABLE source DROP CONSTRAINT source_type_chk;
ALTER TABLE source ADD CONSTRAINT source_type_chk CHECK (type IN ('dataset_file', 'dataset_api', 'notice', 'law', 'press_release', 'official_page', 'news', 'map_image', 'manual', 'wiki', 'report', 'eia', 'feasibility', 'minutes', 'map_data', 'blog'));
