-- 0074 별칭 고유 키에 언어를 넣는다(2026-12-01): 외국어 표기는 중국어 간체·번체가 같은 글자인 역이 많다(安山).
-- (entity_id, name, kind) → (entity_id, name, kind, lang). 기존 행은 모두 lang 'ko' 라 겹침이 없다.
ALTER TABLE entity_name DROP CONSTRAINT entity_name_entity_id_name_kind_key;
ALTER TABLE entity_name ADD CONSTRAINT entity_name_entity_id_name_kind_lang_key UNIQUE (entity_id, name, kind, lang);
