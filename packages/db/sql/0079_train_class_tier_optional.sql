-- 0079 열차 등급의 등급 구분(tier)을 비울 수 있게(2026-12-02 ST-41): 누리로처럼 등급 구분의 공식 근거를 찾지 못한 등급은
-- 값을 추측하지 않고 비운다(C-1 — "미확인"). 공개 열차 등급 목록은 비어 있는 것을 "등급 구분 미확인" 묶음으로 끝에 둔다.
ALTER TABLE train_class ALTER COLUMN tier DROP NOT NULL;
