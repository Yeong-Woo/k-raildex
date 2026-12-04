-- 0013: 계획 사업 단계·추진 절차 재정비 (2026-12-04 사용자 결정 — docs/design/plan-stage-procedure.md 7절)
-- 1. 단계 코드: 실시계획 승인(implementation_approved) — 실시설계(착수)와 나눔, 환경영향평가는 그 사이로.
--    민간투자: 민간제안(private_proposal, 추진 근거 자리) · 적격성조사(pfi_test, 예타 자리) · 제3자 제안공고(third_party_notice, 기본계획 자리)
--    · 협상대상자 지정(negotiator) · 실시협약 체결(concession).
-- 2. 진행도 새 번호(같은 자리는 같은 번호). 현재 단계 = 진행도가 가장 높은 도달 이력의 단계(같으면 나중 것) — 코드 순서표를 쓰지 않아 트랙별 단계가 그대로 보인다.
-- 3. 이력 종류 not_passed(미확보 — 예타·적격성조사를 받았지만 타당성 미확보: 기록은 남고 진행도에 넣지 않음) + B/C·AHP 칸.
-- 4. 계획 사업 추진 방식 delivery(public 재정 철도 · urban 도시철도 · ppp 민간투자 · mixed 혼합).
-- 5. 사업 수치 plan_metric(시점별 총사업비·공정률·사업기간 — 다시 모으면 줄이 쌓인다).
-- 6. 최초 추진 근거 v_plan_origin(반영 항목에서 계산) · 단계 계산: 이력이 없거나 구상뿐이면서 현재 반영 항목이 추가검토 아닌 것이 있으면 상위계획 반영(계산).
--    손으로 넣은 plan_listed 이력은 다음 정리(변경 묶음)에서 지우고, 그 뒤 마이그레이션에서 기록 코드에서 뺀다.

-- 1. 진행도 ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION plan_stage_progress(s text) RETURNS integer
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE s
    WHEN 'concept' THEN 0
    WHEN 'plan_listed' THEN 1 WHEN 'private_proposal' THEN 1
    WHEN 'prefeasibility' THEN 2
    WHEN 'feasibility' THEN 3 WHEN 'pfi_test' THEN 3
    WHEN 'strategic_eia' THEN 4
    WHEN 'basic_plan' THEN 5 WHEN 'third_party_notice' THEN 5
    WHEN 'negotiator' THEN 6
    WHEN 'concession' THEN 7
    WHEN 'basic_design' THEN 8
    WHEN 'detail_design' THEN 9
    WHEN 'eia' THEN 10
    WHEN 'implementation_approved' THEN 11
    WHEN 'construction' THEN 12
    WHEN 'trial_run' THEN 13
    WHEN 'opened' THEN 14
    ELSE -1 END
$$;

-- 진행도 → 대표 단계(재정 철도 트랙). 철회 이력이 앞 단계를 찾지 못할 때만 쓴다
CREATE OR REPLACE FUNCTION plan_stage_at(p integer) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT (ARRAY['concept','plan_listed','prefeasibility','feasibility','strategic_eia','basic_plan',
                'negotiator','concession','basic_design','detail_design','eia','implementation_approved',
                'construction','trial_run','opened'])[p + 1]
$$;

CREATE OR REPLACE FUNCTION map_line_style(stage text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN plan_stage_progress(stage) >= plan_stage_progress('construction') THEN 'solid'           -- 착공·시운전
              WHEN plan_stage_progress(stage) >= plan_stage_progress('basic_plan') THEN 'dashed_bold'      -- 기본계획~실시계획 승인
              ELSE 'dashed_thin' END
$$;

-- 2. 단계 이력: 코드·종류·B/C·AHP ---------------------------------------------------------
ALTER TABLE plan_stage_event
  ADD COLUMN bc numeric(6,2),
  ADD COLUMN ahp numeric(5,3),
  DROP CONSTRAINT plan_stage_event_kind_chk,
  ADD CONSTRAINT plan_stage_event_kind_chk CHECK (kind IN ('reached', 'not_passed', 'withdrawn', 'dormant')),
  DROP CONSTRAINT plan_stage_event_stage_chk,
  ADD CONSTRAINT plan_stage_event_stage_chk CHECK (stage IN ('concept', 'plan_listed', 'private_proposal', 'prefeasibility', 'feasibility',
    'pfi_test', 'strategic_eia', 'basic_plan', 'third_party_notice', 'negotiator', 'concession', 'basic_design', 'detail_design', 'eia',
    'implementation_approved', 'construction', 'trial_run', 'opened', 'abandoned', 'dormant')),
  ADD CONSTRAINT plan_stage_event_result_chk CHECK ((bc IS NULL AND ahp IS NULL) OR stage IN ('prefeasibility', 'feasibility', 'pfi_test')),
  ADD CONSTRAINT plan_stage_event_not_passed_chk CHECK (kind <> 'not_passed' OR stage IN ('prefeasibility', 'feasibility', 'pfi_test'));

ALTER TABLE plan_milestone
  DROP CONSTRAINT plan_milestone_stage_chk,
  ADD CONSTRAINT plan_milestone_stage_chk CHECK (stage IN ('concept', 'plan_listed', 'private_proposal', 'prefeasibility', 'feasibility',
    'pfi_test', 'strategic_eia', 'basic_plan', 'third_party_notice', 'negotiator', 'concession', 'basic_design', 'detail_design', 'eia',
    'implementation_approved', 'construction', 'trial_run', 'opened', 'abandoned', 'dormant'));

-- 3. 계획 사업: 수동 지정 코드·추진 방식 ---------------------------------------------------
ALTER TABLE plan
  DROP CONSTRAINT plan_stage_override_chk,
  ADD CONSTRAINT plan_stage_override_chk CHECK (stage_override IN ('concept', 'plan_listed', 'private_proposal', 'prefeasibility', 'feasibility',
    'pfi_test', 'strategic_eia', 'basic_plan', 'third_party_notice', 'negotiator', 'concession', 'basic_design', 'detail_design', 'eia',
    'implementation_approved', 'construction', 'trial_run', 'opened', 'abandoned', 'dormant')),
  ADD COLUMN delivery text,
  ADD CONSTRAINT plan_delivery_chk CHECK (delivery IN ('public', 'urban', 'ppp', 'mixed'));

-- 4. 현재 단계 함수: 진행도 최고 도달 이력의 단계, 미확보는 건너뜀, 철회 = 그 앞의 가장 높은 도달 단계 ---------
CREATE OR REPLACE FUNCTION plan_current_stage(pid text) RETURNS text
  LANGUAGE plpgsql STABLE SET search_path TO 'public', 'osm', 'pg_temp' AS $$
DECLARE e record; best integer := -1; cur text := NULL; ov text; p integer;
        rs text[] := '{}'; rp integer[] := '{}'; ks text[]; kp integer[]; i integer; found_i integer;
BEGIN
  SELECT stage_override INTO ov FROM plan WHERE id = pid;
  IF ov IS NOT NULL THEN RETURN ov; END IF;
  FOR e IN SELECT stage, kind FROM plan_stage_event WHERE plan_id = pid
            ORDER BY date_from NULLS LAST,
                     CASE WHEN kind = 'dormant' OR (kind = 'reached' AND stage IN ('abandoned', 'dormant')) THEN 1 ELSE 0 END,
                     plan_stage_progress(stage), id LOOP
    p := plan_stage_progress(e.stage);
    IF e.kind = 'reached' THEN
      IF e.stage = 'abandoned' THEN
        cur := 'abandoned';
      ELSIF e.stage = 'dormant' THEN
        cur := 'dormant';
      ELSE
        rs := rs || e.stage; rp := rp || p;
        IF p >= best THEN best := p; cur := e.stage; END IF;
      END IF;
    ELSIF e.kind = 'withdrawn' THEN
      -- 철회: 그 단계보다 앞선 도달 이력 가운데 가장 높은 것(같으면 나중 것)으로 돌아간다
      found_i := NULL;
      FOR i IN REVERSE coalesce(array_length(rp, 1), 0) .. 1 LOOP
        IF rp[i] < p AND (found_i IS NULL OR rp[i] > rp[found_i]) THEN found_i := i; END IF;
      END LOOP;
      IF found_i IS NULL THEN best := 0; cur := 'concept'; ELSE best := rp[found_i]; cur := rs[found_i]; END IF;
      ks := '{}'; kp := '{}';
      FOR i IN 1 .. coalesce(array_length(rp, 1), 0) LOOP
        IF rp[i] < p THEN ks := ks || rs[i]; kp := kp || rp[i]; END IF;
      END LOOP;
      rs := ks; rp := kp;
    ELSIF e.kind = 'dormant' THEN
      cur := 'dormant';
    END IF;
    -- not_passed(미확보): 기록만 — 진행도에 넣지 않는다
  END LOOP;
  RETURN cur;
END $$;

-- 5. 사업 수치 -----------------------------------------------------------------------------
CREATE TABLE plan_metric (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id        text NOT NULL REFERENCES plan(id) ON UPDATE CASCADE ON DELETE CASCADE,
  kind           text NOT NULL,
  value          numeric(14,2) NOT NULL,
  as_of_value    text,
  as_of_precision text NOT NULL,
  as_of_from     date GENERATED ALWAYS AS (fuzzy_from(as_of_value, as_of_precision)) STORED,
  as_of_to       date GENERATED ALWAYS AS (fuzzy_to(as_of_value, as_of_precision)) STORED,
  raw            text,
  source_id      text NOT NULL REFERENCES source(id) ON UPDATE CASCADE,
  locator        text,
  note           text,
  CONSTRAINT plan_metric_kind_chk CHECK (kind IN ('total_cost', 'progress', 'period_start', 'period_end')),
  CONSTRAINT plan_metric_as_of_fuzzy_chk CHECK (fuzzy_valid(as_of_value, as_of_precision)),
  CONSTRAINT plan_metric_as_of_precision_chk CHECK (as_of_precision IN ('day', 'month', 'half', 'year', 'unknown')),
  CONSTRAINT plan_metric_progress_chk CHECK (kind <> 'progress' OR value BETWEEN 0 AND 100),
  CONSTRAINT plan_metric_year_chk CHECK (kind NOT IN ('period_start', 'period_end') OR value BETWEEN 1890 AND 2100)
);
CREATE INDEX plan_metric_plan_idx ON plan_metric (plan_id, kind, as_of_from);

-- 6. 최초 추진 근거: 반영 항목 가운데 상위 계획 고시가 가장 이른 것(확정·고시 → 제출안 → 기간 시작 연) ------------
CREATE VIEW v_plan_origin AS
SELECT DISTINCT ON (ip.plan_id)
       ip.plan_id, i.id AS item_id, i.program_id, pp.name_ko AS program_name_ko, pp.short AS program_short, i.class,
       coalesce(i.title, nullif(concat_ws(' ', i.line_name, i.section, i.content), '')) AS item_label,
       n.number AS notice_number, n.date_value AS notice_date_value, n.date_precision AS notice_date_precision,
       coalesce(n.date_from, make_date(pp.period_from, 1, 1)) AS origin_from
  FROM plan_item_plan ip
  JOIN plan_item i ON i.id = ip.item_id AND i.deleted_at IS NULL
  JOIN plan_program pp ON pp.id = i.program_id AND pp.deleted_at IS NULL
  LEFT JOIN LATERAL (
    SELECT x.number, x.date_value, x.date_precision, x.date_from FROM plan_program_notice x
     WHERE x.program_id = pp.id AND x.kind IN ('approval', 'submission')
     ORDER BY CASE x.kind WHEN 'approval' THEN 0 ELSE 1 END, x.date_from NULLS LAST, x.seq LIMIT 1
  ) n ON true
 ORDER BY ip.plan_id, coalesce(n.date_from, make_date(pp.period_from, 1, 1)) NULLS LAST, pp.ord, i.ord, i.id;

-- 7. 현재 단계 뷰: 상위계획 반영(계산) · 추가검토(0012) -------------------------------------------
CREATE OR REPLACE VIEW v_plan_stage AS
SELECT p.id AS plan_id,
       CASE WHEN p.stage_override IS NOT NULL THEN s.stage
            WHEN coalesce(s.stage, 'plan_listed') IN ('concept', 'plan_listed') AND r.review_only THEN 'review_listed'
            WHEN coalesce(s.stage, 'concept') = 'concept' AND r.listed THEN 'plan_listed'
            ELSE s.stage END AS stage
  FROM plan p
  CROSS JOIN LATERAL (SELECT plan_current_stage(p.id) AS stage) s
  LEFT JOIN LATERAL (
    SELECT count(*) > 0 AND bool_and(it.class = 'review') AS review_only,
           coalesce(bool_or(it.class <> 'review'), false) AS listed
      FROM (SELECT i.class, pp.round, max(pp.round) OVER (PARTITION BY pp.kind) AS max_round
              FROM plan_item_plan ip
              JOIN plan_item i ON i.id = ip.item_id AND i.deleted_at IS NULL
              JOIN plan_program pp ON pp.id = i.program_id AND pp.deleted_at IS NULL
             WHERE ip.plan_id = p.id) it
     WHERE it.round IS NULL OR it.round = it.max_round
  ) r ON true
 WHERE p.deleted_at IS NULL;
