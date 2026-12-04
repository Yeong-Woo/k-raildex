/**
 * 도메인 검증 — Hard 규칙(docs/spec/03-data-model.md 8-2절) 중 DB 제약·트리거로 표현하지 않은 것.
 * 적용기가 쓰기 직후(같은 트랜잭션) 영향받은 개체 id 범위로 실행한다. 위반이 있으면 적용기는 롤백한다.
 * (V-H03·V-H07·V-H15·V-H16 은 DB 트리거·CHECK 가 강제한다. V-H01 "출처 ≥ 1"은 2026-12-03 폐지 — 0092)
 */
import type { Queryable } from './db';
import type { Violation } from './errors';

interface HardRule {
  id: string;
  message: string;
  /** $1 = 영향받은 id 배열. 위반 개체 id 를 entity_id 열로 돌려준다(필요하면 detail) */
  sql: string;
}

export const HARD_RULES: HardRule[] = [
  {
    // 2026-12-03 사용자 결정: 위키·OSM 은 출처가 아니라 참고 자료 — 레코드 출처·이름의 출처로 붙이지 않는다
    // (위키는 외부 코드 kowiki·librewiki·namuwiki 문서 링크, OSM 은 개체의 OSM 대응)
    id: 'V-H25',
    message: '위키·지도 데이터(OSM)는 출처로 붙일 수 없음(참고 자료 — 문서 링크·OSM 대응으로)',
    sql: `SELECT x.entity_id, x.source_id AS detail
            FROM (SELECT entity_id, source_id FROM record_source WHERE entity_id = ANY($1)
                  UNION SELECT entity_id, source_id FROM entity_name WHERE entity_id = ANY($1) AND source_id IS NOT NULL) x
            JOIN source s ON s.id = x.source_id AND s.type IN ('wiki', 'map_data')`,
  },
  {
    id: 'V-H02',
    message: '병합 대상 역(merge_into_id)이 다시 다른 역으로 병합 예정(연쇄 금지)',
    sql: `SELECT s.id AS entity_id, s.merge_into_id AS detail FROM station s JOIN station t ON t.id = s.merge_into_id
           WHERE s.deleted_at IS NULL AND t.merge_into_id IS NOT NULL AND (s.id = ANY($1) OR t.id = ANY($1))`,
  },
  {
    id: 'V-H04',
    message: '노선 단위 계획 사업은 상위 계획 반영 내역이 하나 이상 필요',
    sql: `SELECT p.id AS entity_id, NULL AS detail FROM plan p
           WHERE p.id = ANY($1) AND p.deleted_at IS NULL AND p.scope = 'line'
             AND NOT EXISTS (SELECT 1 FROM plan_ref f WHERE f.plan_id = p.id)`,
  },
  {
    // 0009 PL: 반영 항목을 지우거나 연결을 끊어도 사업 쪽 규칙을 본다(호환 뷰 plan_ref 는 삭제된 항목을 뺀다)
    id: 'V-H04b',
    message: '노선 단위 계획 사업에 남은 반영 항목이 없음(항목 삭제·연결 해제)',
    sql: `SELECT p.id AS entity_id, ip.item_id AS detail FROM plan_item_plan ip JOIN plan p ON p.id = ip.plan_id
           WHERE ip.item_id = ANY($1) AND p.deleted_at IS NULL AND p.scope = 'line'
             AND NOT EXISTS (SELECT 1 FROM plan_ref f WHERE f.plan_id = p.id)`,
  },
  {
    id: 'V-PL01',
    message: '반영 항목은 계획 사업을 하나 이상 가리켜야 함(L5)',
    sql: `SELECT i.id AS entity_id, NULL AS detail FROM plan_item i
           WHERE i.id = ANY($1) AND i.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM plan_item_plan ip JOIN plan p ON p.id = ip.plan_id AND p.deleted_at IS NULL
                              WHERE ip.item_id = i.id)`,
  },
  {
    id: 'V-PL02',
    message: '계보 간선은 같은 종류 상위 계획의 앞 회차 → 뒤 회차 항목만(한쪽 방향, L3)',
    sql: `SELECT l.to_item_id AS entity_id, l.from_item_id AS detail
            FROM plan_item_link l
            JOIN plan_item a ON a.id = l.from_item_id JOIN plan_program pa ON pa.id = a.program_id
            JOIN plan_item b ON b.id = l.to_item_id JOIN plan_program pb ON pb.id = b.program_id
           WHERE (l.to_item_id = ANY($1) OR l.from_item_id = ANY($1) OR pa.id = ANY($1) OR pb.id = ANY($1))
             AND (pa.kind <> pb.kind OR pa.round IS NULL OR pb.round IS NULL OR pa.round >= pb.round)`,
  },
  {
    id: 'V-PL03',
    message: '같은 계획 사업을 가리키는 항목 사이의 간선은 저장하지 않음(이월은 자동 계산)',
    sql: `SELECT l.to_item_id AS entity_id, l.from_item_id AS detail
            FROM plan_item_link l
           WHERE (l.to_item_id = ANY($1) OR l.from_item_id = ANY($1))
             AND EXISTS (SELECT 1 FROM plan_item_plan x JOIN plan_item_plan y ON y.plan_id = x.plan_id
                          WHERE x.item_id = l.from_item_id AND y.item_id = l.to_item_id)`,
  },
  {
    // 0011: 추진방향 번호는 그 상위 계획에 있는 번호만(외래 키는 커밋 때 확인 — 여기서 먼저 알린다). 상위 계획에서 추진방향을 지울 때도 본다
    id: 'V-PL04',
    message: '반영 항목의 추진방향 번호가 상위 계획의 추진방향에 없음',
    sql: `SELECT i.id AS entity_id, i.direction_no::text AS detail FROM plan_item i
           WHERE (i.id = ANY($1) OR i.program_id = ANY($1)) AND i.direction_no IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM plan_program_direction d WHERE d.program_id = i.program_id AND d.no = i.direction_no)`,
  },
  {
    id: 'V-H05',
    message: '정차역(정거장)의 노선이 운행 노선의 철도 노선에 없음',
    sql: `SELECT sp.service_id AS entity_id, x.id AS detail
            FROM stop_pattern sp JOIN stop_pattern_stop ps ON ps.pattern_id = sp.id
            JOIN line_station x ON x.id = ps.line_station_id
           WHERE (sp.service_id = ANY($1) OR x.id = ANY($1))
             AND NOT EXISTS (SELECT 1 FROM service_line sl WHERE sl.service_id = sp.service_id AND sl.line_id = x.line_id)`,
  },
  {
    id: 'V-H05b',
    message: '정차역이 삭제된 정거장',
    sql: `SELECT sp.service_id AS entity_id, x.id AS detail
            FROM stop_pattern sp JOIN stop_pattern_stop ps ON ps.pattern_id = sp.id
            JOIN line_station x ON x.id = ps.line_station_id
            JOIN service sv ON sv.id = sp.service_id AND sv.deleted_at IS NULL
           WHERE (sp.service_id = ANY($1) OR x.id = ANY($1)) AND x.deleted_at IS NOT NULL`,
  },
  {
    // 0006: 순환 정차 패턴은 시작과 같은 역 그룹의 정거장으로 끝난다(서해·장항선 순환 = 서해선 홍성 → … → 장항선 홍성)
    id: 'V-H05c',
    message: '순환 정차 패턴의 끝 정거장이 시작 정거장과 다른 역 그룹',
    sql: `SELECT sp.service_id AS entity_id, sp.code AS detail
            FROM stop_pattern sp
           WHERE sp.service_id = ANY($1) AND sp.is_loop
             AND (SELECT ls.station_id FROM stop_pattern_stop ps JOIN line_station ls ON ls.id = ps.line_station_id
                   WHERE ps.pattern_id = sp.id ORDER BY ps.seq LIMIT 1)
                 IS DISTINCT FROM
                 (SELECT ls.station_id FROM stop_pattern_stop ps JOIN line_station ls ON ls.id = ps.line_station_id
                   WHERE ps.pattern_id = sp.id ORDER BY ps.seq DESC LIMIT 1)`,
  },
  {
    id: 'V-H06',
    message: '노선 기점·종점 역이 그 노선의 역 목록에 없음',
    sql: `SELECT l.id AS entity_id, s AS detail FROM line l,
                 LATERAL unnest(ARRAY[l.start_station_id, l.end_station_id]) s
           WHERE l.id = ANY($1) AND l.deleted_at IS NULL AND s IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM line_station x WHERE x.line_id = l.id AND x.station_id = s AND x.deleted_at IS NULL)`,
  },
  // V-H08(역 그룹 coord_same_as_id 대상 좌표)은 0072 에서 정거장 V-H23 으로 바뀜 — id 는 재사용하지 않는다(C-7)
  {
    // 0072: 빌리기는 같은 역 그룹의 다른 정거장, 그 정거장은 자기 좌표가 있고 빌리지 않음(연쇄 없음).
    // 대상 쪽을 고쳐도(좌표를 지우거나 다른 정거장을 빌리면) 잡도록 대상 id 도 본다
    id: 'V-H23',
    message:
      '정거장 좌표 빌리기(coord_same_as_id)는 같은 역 그룹의 다른 정거장으로, 그 정거장은 자기 좌표가 있고 다시 빌리지 않아야 함',
    sql: `SELECT x.id AS entity_id, x.coord_same_as_id AS detail FROM line_station x
            LEFT JOIN line_station t ON t.id = x.coord_same_as_id
           WHERE (x.id = ANY($1) OR x.coord_same_as_id = ANY($1) OR x.station_id = ANY($1)) AND x.deleted_at IS NULL
             AND x.coord_same_as_id IS NOT NULL
             AND (t.id IS NULL OR t.deleted_at IS NOT NULL OR t.station_id <> x.station_id OR t.geom IS NULL
                  OR t.coord_same_as_id IS NOT NULL)`,
  },
  {
    id: 'V-H24',
    message: '역 그룹 대표 정거장(rep_line_station_id)은 그 역 그룹의 정거장이어야 함',
    sql: `SELECT s.id AS entity_id, s.rep_line_station_id AS detail FROM station s
            LEFT JOIN line_station x ON x.id = s.rep_line_station_id
           WHERE (s.id = ANY($1) OR s.rep_line_station_id = ANY($1)) AND s.deleted_at IS NULL
             AND s.rep_line_station_id IS NOT NULL
             AND (x.id IS NULL OR x.deleted_at IS NOT NULL OR x.station_id <> s.id)`,
  },
  {
    id: 'V-H09',
    message: '후속(successor_id) 관계가 순환함',
    sql: `WITH RECURSIVE chain(start_id, cur, path, cyc) AS (
              SELECT id, successor_id, ARRAY[id], false FROM train_class WHERE id = ANY($1) AND successor_id IS NOT NULL
              UNION ALL
              SELECT c.start_id, t.successor_id, c.path || t.id, t.id = ANY(c.path)
                FROM chain c JOIN train_class t ON t.id = c.cur WHERE NOT c.cyc AND t.successor_id IS NOT NULL
            ), chain2(start_id, cur, path, cyc) AS (
              SELECT id, successor_id, ARRAY[id], false FROM service WHERE id = ANY($1) AND successor_id IS NOT NULL
              UNION ALL
              SELECT c.start_id, t.successor_id, c.path || t.id, t.id = ANY(c.path)
                FROM chain2 c JOIN service t ON t.id = c.cur WHERE NOT c.cyc AND t.successor_id IS NOT NULL
            )
          SELECT DISTINCT start_id AS entity_id, NULL AS detail FROM chain WHERE cyc OR cur = start_id
          UNION SELECT DISTINCT start_id, NULL FROM chain2 WHERE cyc OR cur = start_id`,
  },
  {
    id: 'V-H10',
    message: '폐지일이 개통일보다 앞섬',
    sql: `SELECT id AS entity_id, 'line' AS detail FROM line WHERE id = ANY($1) AND closed_to < opened_from
          UNION ALL SELECT id, 'line_station' FROM line_station WHERE (id = ANY($1) OR line_id = ANY($1) OR station_id = ANY($1)) AND closed_to < opened_from
          UNION ALL SELECT id, 'service' FROM service WHERE id = ANY($1) AND closed_to < opened_from
          UNION ALL SELECT id, 'station' FROM station WHERE id = ANY($1) AND own_closed_to < own_opened_from
          UNION ALL SELECT id, 'train_class' FROM train_class WHERE id = ANY($1) AND ended_to < started_from`,
  },
  {
    id: 'V-H11',
    message: '운영 중(operating)인데 폐지일이 있음',
    sql: `SELECT id AS entity_id, 'line' AS detail FROM line WHERE id = ANY($1) AND status = 'operating' AND closed_precision IS NOT NULL
          UNION ALL SELECT id, 'line_station' FROM line_station WHERE (id = ANY($1) OR line_id = ANY($1)) AND status = 'operating' AND closed_precision IS NOT NULL
          UNION ALL SELECT id, 'service' FROM service WHERE id = ANY($1) AND status = 'operating' AND closed_precision IS NOT NULL
          UNION ALL SELECT id, 'station' FROM station WHERE id = ANY($1) AND own_status = 'operating' AND own_closed_precision IS NOT NULL`,
  },
  {
    id: 'V-H13',
    message: '정거장이 있는 역은 단독 상태·개통일(own_*)을 비워야 함',
    sql: `SELECT s.id AS entity_id, NULL AS detail FROM station s
           WHERE (s.id = ANY($1) OR EXISTS (SELECT 1 FROM line_station x WHERE x.station_id = s.id AND x.id = ANY($1)))
             AND s.deleted_at IS NULL
             AND (s.own_status IS NOT NULL OR s.own_opened_precision IS NOT NULL OR s.own_closed_precision IS NOT NULL)
             AND EXISTS (SELECT 1 FROM line_station x WHERE x.station_id = s.id AND x.deleted_at IS NULL)`,
  },
  {
    id: 'V-H14',
    message:
      '병합 예정(merge_into_id) 역의 정거장은 모두 미개통(공사 중·계획)이어야 함 — 개통하면 같은 변경 묶음에서 병합',
    sql: `SELECT s.id AS entity_id, x.id AS detail FROM station s JOIN line_station x ON x.station_id = s.id AND x.deleted_at IS NULL
           WHERE (s.id = ANY($1) OR x.id = ANY($1)) AND s.deleted_at IS NULL AND s.merge_into_id IS NOT NULL
             AND x.status NOT IN ('under_construction', 'planned')`,
  },
  {
    id: 'V-H18',
    message:
      '코레일 정거장 등급·관리역은 운영기관이 한국철도공사인 정거장만. 관리역(managed_by_id)은 정거장 등급이 관리역인 코레일 정거장이어야 하고, 관리역 자신은 다른 관리역에 속하지 않음',
    sql: `SELECT x.id AS entity_id, '운영기관 ' || coalesce(vo.operator_id, '미상') AS detail
            FROM line_station x JOIN v_line_station_operator vo ON vo.line_station_id = x.id
           WHERE x.id = ANY($1) AND x.deleted_at IS NULL
             -- 조차장·신호장·신호소 세 등급은 운영기관과 관계없이 쓴다(정거장 구분, 2026-11-28)
             AND ((x.korail_class IS NOT NULL AND x.korail_class NOT IN ('yard', 'signal_station', 'signal_post'))
                  OR x.managed_by_id IS NOT NULL) AND vo.operator_id IS DISTINCT FROM 'op-korail'
          UNION ALL
          SELECT x.id, x.managed_by_id FROM line_station x
            JOIN line_station m ON m.id = x.managed_by_id
            JOIN v_line_station_operator mo ON mo.line_station_id = m.id
           WHERE (x.id = ANY($1) OR m.id = ANY($1)) AND x.deleted_at IS NULL
             AND (m.korail_class IS DISTINCT FROM 'management' OR x.korail_class = 'management'
                  OR mo.operator_id IS DISTINCT FROM 'op-korail')`,
  },
  {
    id: 'V-H19',
    message: '갈라지는 정거장(branch_from_id)은 같은 노선의 다른 지선(또는 본선) 정거장이어야 함(0042)',
    sql: `SELECT x.id AS entity_id, x.branch_from_id AS detail FROM line_station x LEFT JOIN line_station j ON j.id = x.branch_from_id
           WHERE (x.id = ANY($1) OR x.line_id = ANY($1) OR x.branch_from_id = ANY($1)) AND x.deleted_at IS NULL
             AND x.branch_from_id IS NOT NULL
             AND (j.id IS NULL OR j.deleted_at IS NOT NULL OR j.line_id <> x.line_id
                  OR j.branch IS NOT DISTINCT FROM x.branch)`,
  },
  {
    id: 'V-H20',
    message:
      '계획 노선 구간(시작·끝 정거장)은 그 노선의 서로 다른 정거장이어야 하고, 개량·선로 공용 구간은 시작·끝을 함께 적어야 함(0052)',
    sql: `SELECT pl.plan_id AS entity_id, pl.line_id || ' ' || pl.role AS detail FROM plan_line pl
            LEFT JOIN line_station a ON a.id = pl.from_line_station_id
            LEFT JOIN line_station b ON b.id = pl.to_line_station_id
           WHERE pl.plan_id = ANY($1)
             AND ((pl.from_line_station_id IS NOT NULL AND (a.line_id <> pl.line_id OR a.deleted_at IS NOT NULL))
                  OR (pl.to_line_station_id IS NOT NULL AND (b.line_id <> pl.line_id OR b.deleted_at IS NOT NULL))
                  OR pl.from_line_station_id = pl.to_line_station_id
                  OR (pl.role IN ('upgrades', 'shares')
                      AND (pl.from_line_station_id IS NULL) <> (pl.to_line_station_id IS NULL)))`,
  },
  {
    // LG-2(0063): 착공 전 노선(status 비움)은 상태를 계획에서 계산하므로 만드는 연결(신설·연장)이 있어야 한다.
    // 연결을 지우는 쪽(계획 수정)에서도 잡도록 영향 범위와 관계없이 전체를 본다(대상 행이 적다)
    id: 'V-H21',
    message:
      '착공 전 노선(상태 비움)은 이 노선을 신설·연장하는 계획 연결이 하나 이상 필요(상태를 계획 단계로 계산, LG-2)',
    sql: `SELECT l.id AS entity_id, NULL AS detail FROM line l
           WHERE $1::text[] IS NOT NULL AND l.deleted_at IS NULL AND l.status IS NULL
             AND NOT EXISTS (SELECT 1 FROM plan_line pl JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
                              WHERE pl.line_id = l.id AND pl.role IN ('new', 'extends'))`,
  },
  {
    // LG-1(0063): 대표는 편집 판단 — 대표가 아닌 안이 있는 계획만 대표 쪽 근거(출처 또는 메모)
    id: 'V-H22',
    message: '대표가 아닌 안이 있는 계획은 대표 노선 연결에 근거(출처 또는 메모)가 필요(LG-1)',
    sql: `SELECT pl.plan_id AS entity_id, pl.line_id AS detail FROM plan_line pl
           WHERE pl.plan_id = ANY($1) AND pl.role IN ('new', 'extends') AND pl.is_representative
             AND pl.representative_source_id IS NULL AND nullif(btrim(pl.representative_note), '') IS NULL
             AND EXISTS (SELECT 1 FROM plan_line q WHERE q.plan_id = pl.plan_id AND q.role IN ('new', 'extends')
                                                     AND NOT q.is_representative)`,
  },
  {
    id: 'V-H17',
    message: '활성 행이 삭제(휴지통)된 개체를 가리킴',
    sql: `SELECT r.plan_id AS entity_id, r.line_id AS detail FROM plan_line r JOIN entity e ON e.id = r.line_id
           WHERE r.plan_id = ANY($1) AND e.deleted_at IS NOT NULL
          UNION ALL SELECT x.id, x.station_id FROM line_station x JOIN entity e ON e.id = x.station_id
           WHERE x.id = ANY($1) AND x.deleted_at IS NULL AND e.deleted_at IS NOT NULL
          UNION ALL SELECT sl.service_id, sl.line_id FROM service_line sl JOIN entity e ON e.id = sl.line_id
           WHERE sl.service_id = ANY($1) AND e.deleted_at IS NOT NULL`,
  },
];

export async function runHardRules(db: Queryable, affectedIds: string[]): Promise<Violation[]> {
  if (affectedIds.length === 0) return [];
  const out: Violation[] = [];
  for (const rule of HARD_RULES) {
    const { rows } = await db.query<{ entity_id: string; detail: string | null }>(rule.sql, [affectedIds]);
    for (const r of rows) {
      out.push({
        rule: rule.id,
        path: '',
        entity_id: r.entity_id,
        message: r.detail ? `${rule.message} (${r.detail})` : rule.message,
      });
    }
  }
  return out;
}
