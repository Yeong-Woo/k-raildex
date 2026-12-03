-- 0006: 순환 정차 패턴(2026-12-04, docs/todo-list/todo-261204.md 2절 결정).
-- 기점 = 종점인 패턴(서해·장항선 순환, 서울 2호선 내선·외선)을 나타낸다.
--   is_loop   순환 — 정거장 목록은 시작과 같은 역 그룹의 정거장으로 끝나 닫는다(검증 V-H05c — 서해선 홍성 → … → 장항선 홍성).
--   direction 순환 방향(열차 운행과 같은 코드값 direction: up 상행 · down 하행 · inner 내선 · outer 외선 · unknown 미상). 순환이 아니면 비워도 된다.
-- type(완행·급행 …)은 그대로 따로 쓴다.

ALTER TABLE stop_pattern
  ADD COLUMN is_loop boolean NOT NULL DEFAULT false,
  ADD COLUMN direction text;

ALTER TABLE stop_pattern
  ADD CONSTRAINT stop_pattern_direction_chk CHECK (direction IS NULL OR direction IN ('up', 'down', 'inner', 'outer', 'unknown'));
