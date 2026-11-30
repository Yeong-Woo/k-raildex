/**
 * OSM 수집 바뀐 점(0061, 2026-11-30): osm-rail 이 osm 스키마를 교체하는 트랜잭션 안에서 교체 전(b)·후(a) 상태를 임시 표로 찍고
 * 차이를 osm.run_change 에 실행별로 남긴다. 비교 대상 = 노선 OSM 선형 · 지정 id 끊김 · 계획 표시 선형 · 역 그룹·시설 OSM 대응 ·
 * 새 노선 이관 대상. 모양은 osm 스키마 안에만(C-5). 최근 KEEP_RUNS 회만 남긴다.
 */
import { qualityRule, type Queryable } from '@k-raildex/domain';

const KEEP_RUNS = 20;
/** 노선·계획 선형 길이 변화 기준: 이 값(km) 또는 비율 중 큰 쪽 이상 */
const LEN_KM = 0.5;
const LEN_RATIO = 0.05;

/** 지정 id 목록(개체 종류·id·참조·필드). 참조 = w123 · r45 · n6 */
const REFS_SQL = `
  SELECT 'line'::text AS entity_type, m.line_id AS entity_id, 'w' || u AS ref, 'way_ids' AS field
    FROM line_osm_map m CROSS JOIN LATERAL unnest(m.way_ids) AS u
  UNION ALL SELECT 'line', m.line_id, 'r' || u, 'relation_ids' FROM line_osm_map m CROSS JOIN LATERAL unnest(m.relation_ids) AS u
  UNION ALL SELECT 'facility', m.facility_id, 'w' || u, 'way_ids' FROM facility_osm_map m CROSS JOIN LATERAL unnest(m.way_ids) AS u
  UNION ALL SELECT 'facility', m.facility_id, u, 'feature_refs' FROM facility_osm_map m CROSS JOIN LATERAL unnest(m.feature_refs) AS u
  UNION ALL SELECT 'plan', m.plan_id, 'w' || u, 'way_ids' FROM plan_osm_map m CROSS JOIN LATERAL unnest(m.way_ids) AS u
  UNION ALL SELECT 'plan', m.plan_id, 'r' || u, 'relation_ids' FROM plan_osm_map m CROSS JOIN LATERAL unnest(m.relation_ids) AS u
  UNION ALL SELECT 'station', m.station_id, u, 'feature_refs' FROM station_osm_map m CROSS JOIN LATERAL unnest(m.feature_refs) AS u`;

/** 참조 → 현재 osm 스키마의 모양(없으면 NULL). 'w' 는 선로 way 또는 시설 객체 way */
const REF_GEOM = (ref: string) => `CASE left(${ref}, 1)
    WHEN 'w' THEN coalesce((SELECT w.geom::geometry FROM osm.way w WHERE w.id = substr(${ref}, 2)::bigint),
                           (SELECT f.geom::geometry FROM osm.feature f WHERE f.osm_type = 'w' AND f.osm_id = substr(${ref}, 2)::bigint))
    WHEN 'r' THEN coalesce((SELECT ST_Collect(w.geom) FROM osm.relation_member rm JOIN osm.way w ON w.id = rm.way_id
                             WHERE rm.relation_id = substr(${ref}, 2)::bigint),
                           (SELECT f.geom::geometry FROM osm.feature f WHERE f.osm_type = 'r' AND f.osm_id = substr(${ref}, 2)::bigint))
    ELSE (SELECT f.geom::geometry FROM osm.feature f WHERE f.osm_type = 'n' AND f.osm_id = substr(${ref}, 2)::bigint) END`;

/** 교체 전(b)·후(a) 상태를 임시 표로(트랜잭션 끝에 사라짐) */
export async function snapshotOsmState(db: Queryable, t: 'b' | 'a'): Promise<void> {
  const tmp = (name: string, sql: string) =>
    db.query(`CREATE TEMP TABLE osm_snap_${name}_${t} ON COMMIT DROP AS ${sql}`);
  await tmp(
    'line',
    `SELECT line_id, bool_or(is_construction) AS construction,
            ST_Multi(ST_CollectionExtract(ST_Collect(geom), 2)) AS geom, sum(ST_Length(geom::geography)) / 1000 AS km
       FROM osm.v_line_geometry GROUP BY line_id`,
  );
  await tmp('plan', `SELECT plan_id, quality, geom, ST_Length(geom::geography) / 1000 AS km FROM v_plan_shape`);
  await tmp(
    'station',
    `SELECT station_id, array_agg(ref ORDER BY ref) AS refs, ST_Collect(geom) AS geom
       FROM osm.v_station_feature_calc GROUP BY station_id`,
  );
  await tmp(
    'facility',
    `SELECT facility_id, array_agg(ref ORDER BY ref) AS refs, ST_Collect(geom) AS geom
       FROM osm.v_facility_feature GROUP BY facility_id`,
  );
  await tmp(
    'transfer',
    `SELECT entity_id AS plan_id, action_ref AS line_id FROM (${qualityRule('X-plan-osm-transfer').sql}) q`,
  );
  await tmp('ref', `SELECT r.*, ${REF_GEOM('r.ref')} AS geom FROM (${REFS_SQL}) r`);
}

/** 교체 후 스냅샷(a)과 전(b)을 비교해 osm.run_change 에 넣는다. 종류별 건수를 돌려준다 */
export async function writeOsmChanges(db: Queryable, runId: number): Promise<Record<string, number>> {
  const lenChanged = (b: string, a: string) => `abs(${a}.km - ${b}.km) >= greatest(${LEN_KM}, ${LEN_RATIO} * ${b}.km)`;
  await db.query(
    `INSERT INTO osm.run_change (run_id, kind, entity_type, entity_id, detail, geom_before, geom_after)
     -- 노선 OSM 선형
     SELECT $1::bigint, CASE WHEN a.line_id IS NULL THEN 'line_lost' WHEN b.line_id IS NULL THEN 'line_gained' ELSE 'line_changed' END,
            'line', coalesce(a.line_id, b.line_id),
            jsonb_build_object('km_before', round(b.km::numeric, 2), 'km_after', round(a.km::numeric, 2),
                               'construction_before', b.construction, 'construction_after', a.construction),
            b.geom, a.geom
       FROM osm_snap_line_b b FULL JOIN osm_snap_line_a a ON a.line_id = b.line_id
      WHERE a.line_id IS NULL OR b.line_id IS NULL OR ${lenChanged('b', 'a')} OR a.construction IS DISTINCT FROM b.construction
     UNION ALL
     -- 지정 id 가 OSM 에 없음(지금 없는 것 전부, new = 이번에 없어짐)
     SELECT $1::bigint, 'ref_missing', a.entity_type, a.entity_id,
            jsonb_build_object('ref', a.ref, 'field', a.field, 'new', b.geom IS NOT NULL),
            b.geom, NULL
       FROM osm_snap_ref_a a LEFT JOIN osm_snap_ref_b b ON b.entity_type = a.entity_type AND b.entity_id = a.entity_id AND b.ref = a.ref
      WHERE a.geom IS NULL
     UNION ALL
     -- 계획 표시 선형
     SELECT $1::bigint, 'plan_shape', 'plan', coalesce(a.plan_id, b.plan_id),
            jsonb_build_object('quality_before', b.quality, 'quality_after', a.quality,
                               'km_before', round(b.km::numeric, 2), 'km_after', round(a.km::numeric, 2)),
            b.geom, a.geom
       FROM osm_snap_plan_b b FULL JOIN osm_snap_plan_a a ON a.plan_id = b.plan_id
      WHERE a.quality IS DISTINCT FROM b.quality OR (a.plan_id IS NOT NULL AND b.plan_id IS NOT NULL AND ${lenChanged('b', 'a')})
     UNION ALL
     -- 역 그룹 OSM 대응
     SELECT $1::bigint, CASE WHEN a.station_id IS NULL THEN 'station_osm_lost' WHEN b.station_id IS NULL THEN 'station_osm_gained'
                     ELSE 'station_osm_changed' END,
            'station', coalesce(a.station_id, b.station_id),
            jsonb_build_object('refs_before', coalesce(b.refs, '{}'), 'refs_after', coalesce(a.refs, '{}')), b.geom, a.geom
       FROM osm_snap_station_b b FULL JOIN osm_snap_station_a a ON a.station_id = b.station_id
      WHERE a.refs IS DISTINCT FROM b.refs
     UNION ALL
     -- 시설 OSM 대응
     SELECT $1::bigint, CASE WHEN a.facility_id IS NULL THEN 'facility_osm_lost' WHEN b.facility_id IS NULL THEN 'facility_osm_gained'
                     ELSE 'facility_osm_changed' END,
            'facility', coalesce(a.facility_id, b.facility_id),
            jsonb_build_object('refs_before', coalesce(b.refs, '{}'), 'refs_after', coalesce(a.refs, '{}')), b.geom, a.geom
       FROM osm_snap_facility_b b FULL JOIN osm_snap_facility_a a ON a.facility_id = b.facility_id
      WHERE a.refs IS DISTINCT FROM b.refs
     UNION ALL
     -- 새 노선 이관 대상
     SELECT $1::bigint, 'plan_transfer', 'plan', a.plan_id, jsonb_build_object('line_id', a.line_id), NULL,
            (SELECT p.geom FROM osm_snap_plan_a p WHERE p.plan_id = a.plan_id)
       FROM osm_snap_transfer_a a
      WHERE NOT EXISTS (SELECT 1 FROM osm_snap_transfer_b b WHERE b.plan_id = a.plan_id AND b.line_id = a.line_id)`,
    [runId],
  );
  // 오래된 실행의 바뀐 점은 지운다(최근 KEEP_RUNS 회)
  await db.query(
    `DELETE FROM osm.run_change WHERE run_id NOT IN (
       SELECT DISTINCT run_id FROM osm.run_change ORDER BY run_id DESC LIMIT ${KEEP_RUNS})`,
  );
  const r = await db.query<{ kind: string; n: string }>(
    `SELECT kind, count(*) AS n FROM osm.run_change WHERE run_id = $1 GROUP BY kind ORDER BY kind`,
    [runId],
  );
  return Object.fromEntries(r.rows.map((x) => [x.kind, Number(x.n)]));
}
