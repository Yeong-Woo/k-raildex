-- 0012: 계산 단계 "추가검토"(review_listed) — 2026-12-04 사용자 결정(docs/design/plan-program-page.md 3-6절).
-- 추가검토 사업은 민간자본이 아니면 시행이 쉽지 않아 신규·이월(상위계획 반영)과 따로 보인다.
-- 저장하지 않는다(단계 이력·수동 지정·기대 일정에는 쓸 수 없음 — 그 표의 CHECK 는 그대로). v_plan_stage 가 계산한다:
--   수동 지정이 없고, 단계 이력으로 계산한 단계가 없거나 구상·상위계획 반영이며,
--   사업의 "현재" 반영 항목이 모두 추가검토일 때 — 현재 = 회차 있는 상위 계획 종류마다 그 사업이 실린 마지막 회차의 항목, 회차 없는 상위 계획의 항목은 모두.
-- 진행도는 -1(진행 띠 밖 — 폐기·휴면과 같이 띠에 넣지 않는다).

CREATE OR REPLACE FUNCTION plan_stage_progress(s text) RETURNS integer
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE s
    WHEN 'concept' THEN 0 WHEN 'plan_listed' THEN 1 WHEN 'prefeasibility' THEN 2 WHEN 'feasibility' THEN 3
    WHEN 'strategic_eia' THEN 4 WHEN 'basic_plan' THEN 5 WHEN 'basic_design' THEN 6 WHEN 'eia' THEN 7
    WHEN 'detail_design' THEN 8 WHEN 'construction' THEN 9 WHEN 'trial_run' THEN 10 WHEN 'opened' THEN 11
    ELSE -1 END
$$;

CREATE OR REPLACE VIEW v_plan_stage AS
SELECT p.id AS plan_id,
       CASE WHEN p.stage_override IS NULL AND coalesce(s.stage, 'plan_listed') IN ('concept', 'plan_listed') AND r.review_only
            THEN 'review_listed' ELSE s.stage END AS stage
  FROM plan p
  CROSS JOIN LATERAL (SELECT plan_current_stage(p.id) AS stage) s
  LEFT JOIN LATERAL (
    SELECT count(*) > 0 AND bool_and(it.class = 'review') AS review_only
      FROM (SELECT i.class, pp.round, max(pp.round) OVER (PARTITION BY pp.kind) AS max_round
              FROM plan_item_plan ip
              JOIN plan_item i ON i.id = ip.item_id AND i.deleted_at IS NULL
              JOIN plan_program pp ON pp.id = i.program_id AND pp.deleted_at IS NULL
             WHERE ip.plan_id = p.id) it
     WHERE it.round IS NULL OR it.round = it.max_round
  ) r ON true
 WHERE p.deleted_at IS NULL;
