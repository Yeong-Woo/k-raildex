-- 0065 LG.4 준비: 착공 전 노선(상태 비움)은 범주·법적 분류를 모를 수 있다 — 추측으로 채우지 않고 비운다(C-1 "미확인").
-- 구상 단계 계획 58건은 상위 계획 분류도 없다. 착공 이후(상태를 저장하는) 노선은 지금처럼 필수.
ALTER TABLE line ALTER COLUMN category DROP NOT NULL;
ALTER TABLE line ALTER COLUMN rail_class DROP NOT NULL;
ALTER TABLE line ADD CONSTRAINT line_class_required_chk
  CHECK (status IS NULL OR (category IS NOT NULL AND rail_class IS NOT NULL));
