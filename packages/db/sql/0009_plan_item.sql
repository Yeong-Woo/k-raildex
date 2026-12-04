-- 0009: 상위 계획 반영 항목·계보 재설계 PL (2026-12-04 — docs/design/plan-lineage-redesign.md, 결정 L1~L6)
-- 반영 항목 plan_item(개체, pi-) = 상위 계획 문서의 사업 한 줄. 계획 사업과 다대다(plan_item_plan).
-- 계보 간선 plan_item_link = 앞 회차 항목 → 뒤 회차 항목(서로 다른 사업 사이의 분할·통합만 저장, 같은 사업은 뷰가 계산).
-- plan_ref 표는 같은 열의 호환 뷰(읽기 전용)로 바뀐다 — 계획 목록·검색·연표 질의가 그대로 읽는다.

-- 1. 개체 종류 plan_item ------------------------------------------------------
DO $$
DECLARE
  types text := $t$'source','operator','station','line_station','line','train_class','service','plan_program','plan','event','train_number_range','rolling_stock_range','transfer_center','route_map','glossary_term','facility','source_group','rolling_stock_model','plan_item'$t$;
BEGIN
  EXECUTE 'ALTER TABLE entity DROP CONSTRAINT entity_type_chk, ADD CONSTRAINT entity_type_chk CHECK (type IN (' || types || '))';
  EXECUTE 'ALTER TABLE change_op DROP CONSTRAINT change_op_entity_type_chk, ADD CONSTRAINT change_op_entity_type_chk CHECK (entity_type IN (' || types || '))';
  EXECUTE 'ALTER TABLE ref_external_system DROP CONSTRAINT ref_external_system_entity_type_chk, ADD CONSTRAINT ref_external_system_entity_type_chk CHECK (entity_type IN (' || types || '))';
END $$;

CREATE TABLE plan_item (
  id            text PRIMARY KEY REFERENCES entity(id) ON UPDATE CASCADE,
  program_id    text NOT NULL REFERENCES plan_program(id) ON UPDATE CASCADE,
  edition       text,
  title         text,
  section       text,
  content       text,
  class         text NOT NULL,
  category      text,
  timing        text,
  task_group    text,
  length_km     numeric(8,2),
  cost_100m_krw numeric(12,1),
  source_id     text NOT NULL REFERENCES source(id) ON UPDATE CASCADE,
  locator       text,
  ord           integer NOT NULL DEFAULT 0,
  note          text,
  -- REC
  checked_at        date NOT NULL,
  provenance_note   text,
  review_status     text NOT NULL DEFAULT 'unverified',
  reviewed_at       timestamptz,
  editor_note       text,
  extra             jsonb NOT NULL DEFAULT '{}'::jsonb,
  version           integer NOT NULL DEFAULT 1,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  created_by        uuid REFERENCES app_user(id),
  updated_by        uuid REFERENCES app_user(id),
  last_changeset_id text REFERENCES changeset(id) ON UPDATE CASCADE,
  deleted_at        timestamptz,
  deleted_by        uuid REFERENCES app_user(id),
  delete_reason     text,
  CONSTRAINT plan_item_id_chk CHECK (id ~ '^pi-[a-z0-9]+(-{1,2}[a-z0-9]+)*$'),
  CONSTRAINT plan_item_class_chk CHECK (class IN ('new', 'review', 'continued')),
  CONSTRAINT plan_item_category_chk CHECK (category IN ('high_speed', 'conventional', 'wide_area', 'urban')),
  CONSTRAINT plan_item_review_status_chk CHECK (review_status IN ('unverified', 'verified', 'flagged'))
);
CREATE INDEX plan_item_program_idx ON plan_item (program_id, ord);
CREATE TRIGGER plan_item_entity_type_guard BEFORE INSERT OR UPDATE OF id ON plan_item FOR EACH ROW EXECUTE FUNCTION entity_type_guard('plan_item');
CREATE TRIGGER plan_item_sync_deleted AFTER UPDATE OF deleted_at ON plan_item FOR EACH ROW EXECUTE FUNCTION sync_entity_deleted();
CREATE TRIGGER plan_item_touch_meta BEFORE UPDATE ON plan_item FOR EACH ROW EXECUTE FUNCTION touch_meta();
-- 항목은 자기 출처 열(source_id)을 가진다 — 출처 연결(record_source) ≥1 을 요구하지 않는다(curated false)
INSERT INTO entity_table VALUES ('plan_item', 'plan_item', false);

CREATE TABLE plan_item_plan (
  item_id text NOT NULL REFERENCES plan_item(id) ON UPDATE CASCADE ON DELETE CASCADE,
  plan_id text NOT NULL REFERENCES plan(id) ON UPDATE CASCADE,
  part    text,
  ord     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, plan_id)
);
CREATE INDEX plan_item_plan_plan_idx ON plan_item_plan (plan_id);

CREATE TABLE plan_item_link (
  from_item_id text NOT NULL REFERENCES plan_item(id) ON UPDATE CASCADE ON DELETE CASCADE,
  to_item_id   text NOT NULL REFERENCES plan_item(id) ON UPDATE CASCADE ON DELETE CASCADE,
  note         text,
  PRIMARY KEY (from_item_id, to_item_id),
  CONSTRAINT plan_item_link_self_chk CHECK (from_item_id <> to_item_id)
);
CREATE INDEX plan_item_link_to_idx ON plan_item_link (to_item_id);

-- 2. plan_ref → 항목(행마다 항목 하나 + 사업 연결 하나) --------------------------------
-- id = pi-<상위 계획 꼬리>-<사업 꼬리>, 같은 상위 계획에 같은 사업이 둘 이상이면 -2, -3. 삭제된 사업의 행은 항목도 삭제 상태로.
CREATE TEMP TABLE _pi ON COMMIT DROP AS
SELECT r.id AS ref_id, r.plan_id, r.program_id,
       'pi-' || regexp_replace(r.program_id, '^pp-', '') || '-' || regexp_replace(r.plan_id, '^plan-', '')
         || CASE WHEN row_number() OVER (PARTITION BY r.program_id, r.plan_id ORDER BY r.seq, r.id) > 1
                 THEN '-' || row_number() OVER (PARTITION BY r.program_id, r.plan_id ORDER BY r.seq, r.id) ELSE '' END AS item_id,
       row_number() OVER (PARTITION BY r.program_id ORDER BY r.id) AS ord
  FROM plan_ref r;

INSERT INTO entity (id, type, created_at, deleted_at)
SELECT x.item_id, 'plan_item', p.created_at, p.deleted_at
  FROM _pi x JOIN plan p ON p.id = x.plan_id;

INSERT INTO plan_item (id, program_id, edition, section, content, class, category, timing, task_group, length_km, cost_100m_krw,
                       source_id, locator, ord, checked_at, review_status, reviewed_at, created_at, deleted_at, delete_reason)
SELECT x.item_id, r.program_id, r.edition, r.section, r.content, r.class, r.category, r.timing, r.task_group, r.length_km, r.cost_100m_krw,
       r.source_id, r.locator, x.ord, p.checked_at, p.review_status, p.reviewed_at, p.created_at, p.deleted_at,
       CASE WHEN p.deleted_at IS NOT NULL THEN '사업 삭제(0009 이관)' END
  FROM _pi x JOIN plan_ref r ON r.id = x.ref_id JOIN plan p ON p.id = x.plan_id;

INSERT INTO plan_item_plan (item_id, plan_id, ord)
SELECT item_id, plan_id, 0 FROM _pi;

-- 3. 사업 관계 succeeded_by·part_of → 계보 간선 ------------------------------------------------
-- 앞 사업의 마지막 항목(회차 있는 상위 계획) → 같은 종류에서 그 뒤 회차에 처음 나오는 뒤 사업 항목. 회차가 맞지 않으면 related 로 남긴다.
CREATE TEMP TABLE _rel ON COMMIT DROP AS
WITH it AS (
  SELECT i.id, ip.plan_id, pp.kind, pp.round
    FROM plan_item i JOIN plan_item_plan ip ON ip.item_id = i.id
    JOIN plan_program pp ON pp.id = i.program_id AND pp.deleted_at IS NULL
   WHERE i.deleted_at IS NULL AND pp.round IS NOT NULL
)
SELECT x.id AS rel_id, f.id AS from_item_id, t.id AS to_item_id
  FROM plan_relation x
  CROSS JOIN LATERAL (SELECT a.id, a.kind, a.round FROM it a WHERE a.plan_id = x.plan_id ORDER BY a.round DESC, a.id LIMIT 1) f
  CROSS JOIN LATERAL (SELECT b.id FROM it b WHERE b.plan_id = x.target_plan_id AND b.kind = f.kind AND b.round > f.round
                       ORDER BY b.round, b.id LIMIT 1) t
 WHERE x.relation IN ('succeeded_by', 'part_of');

INSERT INTO plan_item_link (from_item_id, to_item_id, note)
SELECT r.from_item_id, r.to_item_id,
       '사업 관계 ' || x.relation || '에서 옮김(0009)' || coalesce(' — ' || x.note, '')
  FROM _rel r JOIN plan_relation x ON x.id = r.rel_id
ON CONFLICT DO NOTHING;
DELETE FROM plan_relation WHERE id IN (SELECT rel_id FROM _rel);
UPDATE plan_relation
   SET note = '옛 관계 ' || relation || ' — 회차가 맞는 항목이 없어 간선으로 옮기지 못함(0009)' || coalesce('. ' || note, ''),
       relation = 'related'
 WHERE relation IN ('succeeded_by', 'part_of')
   AND NOT EXISTS (SELECT 1 FROM plan_relation y WHERE y.plan_id = plan_relation.plan_id
                     AND y.target_plan_id = plan_relation.target_plan_id AND y.relation = 'related');
DELETE FROM plan_relation WHERE relation IN ('succeeded_by', 'part_of');
ALTER TABLE plan_relation DROP CONSTRAINT plan_relation_relation_chk,
  ADD CONSTRAINT plan_relation_relation_chk CHECK (relation IN ('same_corridor', 'related'));

-- 4. plan_ref 표 → 호환 뷰 -----------------------------------------------------------------
-- 의존 뷰(v_plan_area·v_event_derived·mv_search)는 정의를 그대로 다시 만들어 새 뷰를 읽게 한다.
ALTER TABLE plan_ref RENAME TO plan_ref_legacy;

CREATE VIEW plan_ref AS
SELECT i.id, ip.plan_id, i.program_id, i.edition, i.timing, i.class, i.category, i.section, i.content,
       i.length_km, i.cost_100m_krw, i.task_group, i.source_id, i.locator,
       (row_number() OVER (PARTITION BY ip.plan_id ORDER BY pp.ord, pp.id, i.ord, i.id))::integer AS seq,
       i.title, ip.part
  FROM plan_item i
  JOIN plan_item_plan ip ON ip.item_id = i.id
  JOIN plan_program pp ON pp.id = i.program_id
 WHERE i.deleted_at IS NULL;

DO $$
DECLARE
  v text;
  def text;
  idx text[];
  ix text;
BEGIN
  FOREACH v IN ARRAY ARRAY['v_plan_area', 'v_event_derived'] LOOP
    def := replace(pg_get_viewdef(('public.' || v)::regclass, true), 'plan_ref_legacy', 'plan_ref');
    EXECUTE format('CREATE OR REPLACE VIEW public.%I AS %s', v, def);
  END LOOP;
  def := replace(pg_get_viewdef('public.mv_search'::regclass, true), 'plan_ref_legacy', 'plan_ref');
  SELECT array_agg(indexdef) INTO idx FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'mv_search';
  DROP MATERIALIZED VIEW public.mv_search;
  EXECUTE 'CREATE MATERIALIZED VIEW public.mv_search AS ' || rtrim(def, '; ');
  FOREACH ix IN ARRAY coalesce(idx, '{}') LOOP
    EXECUTE ix;
  END LOOP;
END $$;

DROP TABLE plan_ref_legacy;

-- 5. 계보 뷰 --------------------------------------------------------------------------------
-- 간선: 저장(stored) ∪ 같은 사업(same_plan — 사업의 회차 r 항목 → 그 사업이 다음으로 나오는 회차의 항목 전부). 같은 종류 상위 계획 안에서만.
CREATE VIEW v_plan_item_node AS
SELECT i.id AS item_id, i.program_id, pp.kind, pp.round, i.class, ip.plan_id
  FROM plan_item i
  JOIN plan_program pp ON pp.id = i.program_id AND pp.deleted_at IS NULL
  JOIN plan_item_plan ip ON ip.item_id = i.id
  JOIN plan p ON p.id = ip.plan_id AND p.deleted_at IS NULL
 WHERE i.deleted_at IS NULL AND pp.round IS NOT NULL;

CREATE VIEW v_plan_item_edge AS
WITH nxt AS (
  SELECT a.item_id, a.plan_id, a.kind, min(b.round) AS next_round
    FROM v_plan_item_node a JOIN v_plan_item_node b ON b.plan_id = a.plan_id AND b.kind = a.kind AND b.round > a.round
   GROUP BY a.item_id, a.plan_id, a.kind
), same AS (
  SELECT n.item_id AS from_item_id, b.item_id AS to_item_id, min(n.plan_id) AS via_plan_id
    FROM nxt n JOIN v_plan_item_node b ON b.plan_id = n.plan_id AND b.kind = n.kind AND b.round = n.next_round
   GROUP BY n.item_id, b.item_id
)
SELECT from_item_id, to_item_id, 'same_plan'::text AS basis, via_plan_id, NULL::text AS note FROM same
UNION ALL
SELECT l.from_item_id, l.to_item_id, 'stored', NULL, l.note
  FROM plan_item_link l
  JOIN plan_item a ON a.id = l.from_item_id AND a.deleted_at IS NULL
  JOIN plan_item b ON b.id = l.to_item_id AND b.deleted_at IS NULL
 WHERE NOT EXISTS (SELECT 1 FROM same s WHERE s.from_item_id = l.from_item_id AND s.to_item_id = l.to_item_id);

-- 항목별 계보 구분(L6): first · carried(같은 사업, 바로 앞 회차) · reappeared(같은 사업, 회차 건너뜀)
--   · split_from(다른 사업 항목 하나에서, 그 항목이 2곳 이상으로 나감) · merged_from(다른 사업 항목 2개 이상에서) · succeeded_from(1:1)
CREATE VIEW v_plan_item_lineage AS
WITH me AS (
  SELECT DISTINCT i.id AS item_id, pp.round FROM plan_item i JOIN plan_program pp ON pp.id = i.program_id WHERE i.deleted_at IS NULL
), ins AS (
  SELECT e.to_item_id, e.from_item_id, e.basis, f.round AS from_round,
         (SELECT count(*) FROM v_plan_item_edge o WHERE o.from_item_id = e.from_item_id) AS from_out
    FROM v_plan_item_edge e JOIN me f ON f.item_id = e.from_item_id
)
SELECT m.item_id,
       CASE
         WHEN NOT EXISTS (SELECT 1 FROM ins WHERE ins.to_item_id = m.item_id) THEN 'first'
         WHEN (SELECT count(*) FROM ins WHERE ins.to_item_id = m.item_id AND ins.basis = 'stored') >= 2 THEN 'merged_from'
         WHEN EXISTS (SELECT 1 FROM ins WHERE ins.to_item_id = m.item_id AND ins.basis = 'stored' AND ins.from_out >= 2) THEN 'split_from'
         WHEN EXISTS (SELECT 1 FROM ins WHERE ins.to_item_id = m.item_id AND ins.basis = 'stored') THEN 'succeeded_from'
         WHEN EXISTS (SELECT 1 FROM ins WHERE ins.to_item_id = m.item_id AND ins.from_round = m.round - 1) THEN 'carried'
         ELSE 'reappeared'
       END AS lineage,
       coalesce((SELECT array_agg(ins.from_item_id ORDER BY ins.from_round DESC, ins.from_item_id) FROM ins WHERE ins.to_item_id = m.item_id), '{}') AS from_item_ids,
       (SELECT min(ins.from_round) FROM ins WHERE ins.to_item_id = m.item_id) AS first_from_round,
       (SELECT max(ins.from_round) FROM ins WHERE ins.to_item_id = m.item_id) AS last_from_round
  FROM me m;

-- 사업 ↔ 사업 계보(저장 간선에서): 앞 사업 → 뒤 사업, 종류 = 뒤 항목의 계보 구분
CREATE VIEW v_plan_lineage AS
SELECT DISTINCT a.plan_id AS from_plan_id, b.plan_id AS to_plan_id,
       CASE l.lineage WHEN 'merged_from' THEN 'merge' WHEN 'split_from' THEN 'split' ELSE 'succession' END AS kind,
       a.kind AS program_kind, a.round AS from_round, b.round AS to_round
  FROM v_plan_item_edge e
  JOIN v_plan_item_node a ON a.item_id = e.from_item_id
  JOIN v_plan_item_node b ON b.item_id = e.to_item_id AND b.kind = a.kind
  JOIN v_plan_item_lineage l ON l.item_id = e.to_item_id
 WHERE e.basis = 'stored' AND a.plan_id <> b.plan_id;

-- 분할·통합으로 끝난 사업: 그 종류에서 마지막 항목 회차 뒤에 자기 항목이 없고, 다른 사업으로 가는 저장 간선이 있음
CREATE VIEW v_plan_end AS
WITH last AS (
  SELECT plan_id, kind, max(round) AS round FROM v_plan_item_node GROUP BY plan_id, kind
)
SELECT g.from_plan_id AS plan_id, g.program_kind,
       CASE WHEN count(DISTINCT g.to_plan_id) >= 2 THEN 'split'
            WHEN bool_or(g.kind = 'merge') THEN 'merged'
            ELSE 'succeeded' END AS ended_kind,
       min(g.to_round) AS ended_round,
       array_agg(DISTINCT g.to_plan_id ORDER BY g.to_plan_id) AS successor_plan_ids
  FROM v_plan_lineage g
  JOIN last t ON t.plan_id = g.from_plan_id AND t.kind = g.program_kind AND g.from_round = t.round
 GROUP BY g.from_plan_id, g.program_kind;
