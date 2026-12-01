#!/bin/sh
# 도감 DB → 대조용 TSV(읽기 전용). 사용: sh tools/xlsx-reconcile/db_extract.sh <작업 폴더>
#   db_ls.tsv    살아 있는 정거장 전부(노선·역 그룹·역번호·이름·상태·운영기관·좌표·주소·외부 코드)
#   db_names.tsv 역 그룹·정거장 별칭(entity_name)
#   db_codes.tsv 역할 있는 외부 코드(v_entity_code — 노선번호·노선코드·역코드)
# 로컬 스택의 db 컨테이너(k-raildex-dev-db-1)에서 psql 로 읽는다.
set -eu
OUT=${1:?작업 폴더}
Q() { docker exec -i k-raildex-dev-db-1 psql -U raildex -d "${APP_DB:-raildex}" -At -F "$(printf '\t')" "$@"; }

Q -c "SELECT ls.id, ls.line_id, l.name_ko, ls.station_id, s.name_ko, coalesce(ls.name_ko,''), coalesce(ls.station_code,''),
             coalesce(ls.name_en,''), coalesce(s.name_en,''), coalesce(s.name_hanja,''), ls.status, coalesce(ls.opened_value,''),
             coalesce(o.operator_id,''), coalesce(ST_Y(ls.geom::geometry)::text,''), coalesce(ST_X(ls.geom::geometry)::text,''),
             coalesce(ls.coord_same_as_id,''), coalesce(ls.address_road,''), coalesce(ls.address_jibun,''),
             coalesce((SELECT string_agg(e.system || '=' || e.code, ' ') FROM external_ref e WHERE e.entity_id = ls.id), '')
        FROM line_station ls JOIN line l ON l.id = ls.line_id JOIN station s ON s.id = ls.station_id
        LEFT JOIN v_line_station_operator o ON o.line_station_id = ls.id
       WHERE ls.deleted_at IS NULL AND l.deleted_at IS NULL AND s.deleted_at IS NULL" > "$OUT/db_ls.tsv"
Q -c "SELECT n.entity_id, n.name, n.kind, n.lang FROM entity_name n
       WHERE n.entity_id LIKE 'stn-%' OR n.entity_id LIKE 'ls-%'" > "$OUT/db_names.tsv"
Q -c "SELECT entity_id, code_role, code, system FROM v_entity_code ORDER BY code_role, code" > "$OUT/db_codes.tsv"
wc -l "$OUT"/db_*.tsv
