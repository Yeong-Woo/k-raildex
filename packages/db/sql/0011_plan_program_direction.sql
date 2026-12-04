-- 0011: 상위 계획 추진방향·반영 항목 노선명·이월 표기 (2026-12-04 — docs/design/plan-program-page.md)
-- 1. 추진방향 plan_program_direction = 상위 계획의 하위 행(원문 번호 no 가 키). 세부추진방향은 두지 않는다(사용자 결정).
-- 2. plan_item: line_name(원문 노선명) · direction_no(→ 추진방향) · class 'carried'(원문 "*" = 앞 회차 신규사업에 기포함).
-- 3. 과제 글자 task_group → direction_no(3·4차 원문의 추진방향을 넣고 옮김), task_group 열은 없앤다.
--    호환 뷰 plan_ref 의 task_group 열은 추진방향의 과제 이름(없으면 추진방향 이름)으로 계산한다.

-- 1. 추진방향 -------------------------------------------------------------------------------
CREATE TABLE plan_program_direction (
  program_id text NOT NULL REFERENCES plan_program(id) ON UPDATE CASCADE ON DELETE CASCADE,
  no         integer NOT NULL,
  name       text NOT NULL,
  task_name  text,
  locator    text,
  note       text,
  PRIMARY KEY (program_id, no),
  CONSTRAINT plan_program_direction_no_chk CHECK (no >= 1),
  CONSTRAINT plan_program_direction_name_chk CHECK (btrim(name) <> '')
);

-- 2. 반영 항목 칸 ---------------------------------------------------------------------------
ALTER TABLE plan_item
  ADD COLUMN line_name text,
  ADD COLUMN direction_no integer,
  DROP CONSTRAINT plan_item_class_chk,
  ADD CONSTRAINT plan_item_class_chk CHECK (class IN ('new', 'carried', 'continued', 'review'));

-- 3. 3·4차 국가철도망 추진방향(원문 — 출처 src-molit-nrp3-plan·src-molit-nrp4-plan, 쪽 = 원문 쪽 번호) --------
INSERT INTO plan_program_direction (program_id, no, name, task_name, locator)
SELECT v.program_id, v.no, v.name, v.task_name, v.locator
  FROM (VALUES
    ('pp-national-rail-3', 1, '철도운영 효율성 제고', '철도운영 효율성 제고사업', 'p.40'),
    ('pp-national-rail-3', 2, '주요 거점간 고속 이동 서비스 제공', '주요 거점 간 고속연결 사업', 'p.41'),
    ('pp-national-rail-3', 3, '대도시권 교통난 해소', '대도시권 교통난 해소사업', 'p.42'),
    ('pp-national-rail-3', 4, '안전하고 이용하기 편리한 시설 조성', NULL, 'p.42'),
    ('pp-national-rail-3', 5, '철도물류 경쟁력 강화', '철도물류 활성화 사업', 'p.43'),
    ('pp-national-rail-3', 6, '통일시대를 대비한 한반도 통합철도망 구축', '한반도 통합철도망 구축사업', 'p.44'),
    ('pp-national-rail-4', 1, '철도운영 효율성 제고', '철도운영 효율성 제고사업', 'p.42'),
    ('pp-national-rail-4', 2, '주요 거점간 고속연결', '주요 거점 간 고속연결 사업', 'p.43'),
    ('pp-national-rail-4', 3, '비수도권 광역철도 확대', '비수도권 광역철도 확대', 'p.43'),
    ('pp-national-rail-4', 4, '수도권 교통혼잡 해소', '대도시권 교통난 해소사업', 'p.44'),
    ('pp-national-rail-4', 5, '산업발전 기반 조성', '산업 활동 지원, 철도산업 발전', 'p.45'),
    ('pp-national-rail-4', 6, '안전하고 편리한 이용환경 조성', NULL, 'p.45'),
    ('pp-national-rail-4', 7, '남북·대륙철도 연계 대비', '한반도 통합철도망 구축', 'p.46')
  ) AS v(program_id, no, name, task_name, locator)
  JOIN plan_program pp ON pp.id = v.program_id;

-- 과제 글자 → 추진방향 번호. 3차 참고 표 "③ 노후시설 개량 사업"(조치원~봉양·가수원~논산)은 과제별 사업계획 본문(p.47)에서
-- "주요 거점 간 고속연결 사업" 절에 실려 있어 (2)로 둔다(4차와 같이 과제별 사업계획의 절이 기준). 4차 "철도물류"(합덕~석문산단)는 (5).
UPDATE plan_item i SET direction_no = m.no
  FROM (VALUES
    ('pp-national-rail-3', '① 운영효율성 제고사업', 1),
    ('pp-national-rail-3', '② 지역거점 간 고속연결 사업', 2),
    ('pp-national-rail-3', '③ 노후시설 개량 사업', 2),
    ('pp-national-rail-3', '④ 대도시권 교통난 해소사업', 3),
    ('pp-national-rail-3', '⑤ 철도물류 활성화 사업', 5),
    ('pp-national-rail-3', '⑥ 한반도 통합철도망 구축사업', 6),
    ('pp-national-rail-4', '① 운영효율성 제고사업', 1),
    ('pp-national-rail-4', '② 주요 거점 간 고속연결 사업', 2),
    ('pp-national-rail-4', '③ 비수도권 광역철도 확대 사업', 3),
    ('pp-national-rail-4', '④ 수도권 교통혼잡 해소 사업', 4),
    ('pp-national-rail-4', '⑤ 산업발전 기반조성 사업', 5),
    ('pp-national-rail-4', '철도물류', 5)
  ) AS m(program_id, task_group, no)
 WHERE i.program_id = m.program_id AND i.task_group = m.task_group
   AND EXISTS (SELECT 1 FROM plan_program_direction d WHERE d.program_id = m.program_id AND d.no = m.no);

-- 옮기지 못한 과제 글자는 항목 메모에 남긴다(값을 버리지 않음)
UPDATE plan_item
   SET note = concat_ws(' · ', note, '옛 과제 묶음: ' || task_group)
 WHERE task_group IS NOT NULL AND direction_no IS NULL;

-- 4. 호환 뷰 plan_ref: task_group 열 = 추진방향 과제 이름(없으면 이름). 새 열은 끝에 -------------------
CREATE OR REPLACE VIEW plan_ref AS
SELECT i.id, ip.plan_id, i.program_id, i.edition, i.timing, i.class, i.category, i.section, i.content,
       i.length_km, i.cost_100m_krw, coalesce(d.task_name, d.name) AS task_group, i.source_id, i.locator,
       (row_number() OVER (PARTITION BY ip.plan_id ORDER BY pp.ord, pp.id, i.ord, i.id))::integer AS seq,
       i.title, ip.part, i.line_name, i.direction_no, d.name AS direction_name
  FROM plan_item i
  JOIN plan_item_plan ip ON ip.item_id = i.id
  JOIN plan_program pp ON pp.id = i.program_id
  LEFT JOIN plan_program_direction d ON d.program_id = i.program_id AND d.no = i.direction_no
 WHERE i.deleted_at IS NULL;

ALTER TABLE plan_item DROP COLUMN task_group;

-- 5. 추진방향 외래 키(값을 옮긴 뒤 — 같은 트랜잭션에서 미뤄 둔 확인이 남으면 열을 지울 수 없다) ---------
-- 상위 계획 저장은 하위 행을 지우고 다시 넣는다 — 확인을 커밋 때로 미룬다(검증 V-PL04 가 먼저 알려 준다)
ALTER TABLE plan_item
  ADD CONSTRAINT plan_item_direction_fk FOREIGN KEY (program_id, direction_no)
    REFERENCES plan_program_direction (program_id, no) ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX plan_item_direction_idx ON plan_item (program_id, direction_no);
