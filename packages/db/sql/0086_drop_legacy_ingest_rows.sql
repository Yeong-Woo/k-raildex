-- 0086: 옛 역별 시간표 수집기의 설정·스냅샷 행 삭제 — 2026-12-03 (품질 검토 S-2)
--
-- 0084 에서 옛 역별 시간표(timetable_set·timetable_entry)와 수집기 tago-timetable·kric-train-ops 를 없앴는데
-- 그 수집기의 설정(ingest.config 3행)과 스냅샷(ingest.snapshot 826행)이 남아 있었다. 읽는 코드가 없다.
-- 표(ingest.config·snapshot·match_rule·watch)는 08 문서의 수집 설계 대상이라 그대로 둔다.

DELETE FROM ingest.snapshot WHERE task IN ('tago-timetable', 'kric-train-ops');
DELETE FROM ingest.config WHERE task IN ('tago-timetable', 'kric-train-ops');
