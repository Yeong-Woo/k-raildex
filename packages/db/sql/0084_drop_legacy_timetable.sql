-- 0084: 옛 역별 시간표(timetable_set/entry) 제거 — 2026-12-03 (review-261202 R-11)
--
-- 열차 단위 시간표(train_trip/train_trip_stop, 0075~)가 역별 시각표를 계산해 내므로(ST-3) 옛 표는 2026-12-02 에 비웠고
-- (docs/review/notes.md "옛 역별 시간표 삭제"), 이제 표·요약 뷰와 그것을 쓰던 수집기(tago-timetable · kric-train-ops)를 없앤다.
-- 두 표 모두 0행인 것을 확인하고 지운다(행이 남아 있으면 멈춘다).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM timetable_entry) OR EXISTS (SELECT 1 FROM timetable_set) THEN
    RAISE EXCEPTION '0084: timetable_set/entry 에 행이 남아 있다 — 먼저 비울 것';
  END IF;
END $$;

DROP VIEW IF EXISTS v_timetable_summary;
DROP TABLE timetable_entry;
DROP TABLE timetable_set;
