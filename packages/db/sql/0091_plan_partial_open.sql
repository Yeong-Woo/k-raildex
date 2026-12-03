-- 0091: 계획의 "일부 구간 개통" 파생 값 — 2026-12-03 (품질 검토 D-15, 결정 14)
--
-- 단계 모델에서는 계획 하나가 단계 하나를 갖는다. GTX-A 운정~삼성처럼 일부 구간이 먼저 개통한 계획은 "공사 · 2028년"으로만
-- 보여 미개통으로 읽힌다. 단계 모델은 그대로 두고, 계획의 신설·연장 노선에 **이미 운영 중인 정거장과 아직 아닌 정거장이 함께**
-- 있으면 "일부 구간 개통"으로 표시한다(저장하지 않는 파생 값 — 뷰).
--  - 대상 노선: 계획의 신설·연장 노선 가운데 대표이고 탈락하지 않은 것(v_plan_station 과 같은 범위).
--  - 운영 중 = 정거장 상태 operating·suspended. 계획이 이미 개통·폐기·휴면이면 표시하지 않는다.

CREATE VIEW v_plan_partial_open AS
SELECT pl.plan_id,
       count(*) FILTER (WHERE ls.status IN ('operating', 'suspended'))::int AS open_stop_count,
       count(*)::int AS stop_count
  FROM plan_line pl
  JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
  JOIN v_plan_stage st ON st.plan_id = p.id
  JOIN line l ON l.id = pl.line_id AND l.deleted_at IS NULL
  JOIN line_station ls ON ls.line_id = pl.line_id AND ls.deleted_at IS NULL
 WHERE pl.role IN ('new', 'extends') AND pl.is_representative AND pl.dropped_precision IS NULL
   AND coalesce(st.stage, '') NOT IN ('opened', 'abandoned', 'dormant')
 GROUP BY pl.plan_id
HAVING count(*) FILTER (WHERE ls.status IN ('operating', 'suspended')) > 0
   AND count(*) FILTER (WHERE ls.status NOT IN ('operating', 'suspended') OR ls.status IS NULL) > 0;
