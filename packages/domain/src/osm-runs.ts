/**
 * 관리 앱 [OSM 수집] 화면(2026-11-30): osm-rail 실행 목록(진행 상황·건수·바뀐 점 수)과 실행별 바뀐 점(osm.run_change, 0061) 표·지도.
 * 실행 요청은 기존 작업 API(POST /v1/admin/jobs, importer.run · osm-rail · live).
 */
import type { Queryable } from './db';
import { DomainError } from './errors';
import { entityLabels } from './list';
import type { FeatureCollection } from './map';

export interface OsmRunRow {
  id: number;
  status: string;
  trigger: string;
  started_at: string;
  finished_at: string | null;
  error: string | null;
  /** 실행 중이면 { phase, done, total, message } */
  progress: Record<string, unknown> | null;
  summary: Record<string, unknown>;
  /** 바뀐 점 종류별 건수(osm.run_change) */
  changes: Record<string, number>;
}

/** 요약에 남기는 실행 통계 키 */
const SUMMARY_KEYS = [
  'ways',
  'ways_construction',
  'relations',
  'features',
  'features_by_kind',
  'lines_mapped',
  'lines_with_geometry',
  'ways_assigned',
  'plans_osm_construction',
  'stations_with_osm',
  'facilities_with_osm',
  'live',
] as const;

/** osm_base = 지금 osm 스키마의 OSM 데이터 기준 시각(extract.note 에서) */
export async function osmRuns(db: Queryable, limit = 20): Promise<{ items: OsmRunRow[]; osm_base: string | null }> {
  const { rows } = await db.query<{
    id: string;
    status: string;
    trigger: string;
    started_at: Date;
    finished_at: Date | null;
    error: string | null;
    stats: Record<string, unknown> | null;
    params: Record<string, unknown> | null;
    changes: Record<string, number> | null;
  }>(
    `SELECT r.id, r.status, r.trigger, r.started_at, r.finished_at, r.error, r.stats, r.params,
            (SELECT jsonb_object_agg(kind, n) FROM (SELECT kind, count(*) AS n FROM osm.run_change c WHERE c.run_id = r.id GROUP BY kind) k)
              AS changes
       FROM ingest.run r WHERE r.task = 'osm-rail' ORDER BY r.id DESC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 100)],
  );
  const base = await db.query<{ note: string | null }>(
    `SELECT note FROM osm.extract WHERE kind = 'ways' ORDER BY id DESC LIMIT 1`,
  );
  const m = /OSM 기준 ([^,)]+)/.exec(base.rows[0]?.note ?? '');
  return {
    osm_base: m?.[1] ?? null,
    items: rows.map((r) => {
      const stats = r.stats ?? {};
      const summary: Record<string, unknown> = {};
      for (const k of SUMMARY_KEYS) if (stats[k] !== undefined) summary[k] = stats[k];
      if (r.params?.live !== undefined) summary.live = r.params.live;
      return {
        id: Number(r.id),
        status: r.status,
        trigger: r.trigger,
        started_at: r.started_at.toISOString(),
        finished_at: r.finished_at?.toISOString() ?? null,
        error: r.error,
        progress: r.status === 'running' ? ((stats.progress as Record<string, unknown> | undefined) ?? null) : null,
        summary,
        changes: r.changes ?? {},
      };
    }),
  };
}

export interface OsmRunChange {
  id: number;
  kind: string;
  entity_type: string;
  entity_id: string;
  label: string;
  deleted: boolean;
  detail: Record<string, unknown>;
  has_before: boolean;
  has_after: boolean;
}

/**
 * 한 실행의 바뀐 점. geojson = 변경마다 전(side before)·후(after) 모양 Feature(속성 change_id·kind·side·label).
 * kind 를 주면 그것만
 */
export async function osmRunChanges(
  db: Queryable,
  runId: number,
  kind?: string | null,
): Promise<{ run_id: number; items: OsmRunChange[]; geojson: FeatureCollection }> {
  const run = await db.query(`SELECT 1 FROM ingest.run WHERE id = $1 AND task = 'osm-rail'`, [runId]);
  if (!run.rows.length) throw new DomainError('not_found', `OSM 수집 실행 ${runId} 가 없음`);
  const { rows } = await db.query<{
    id: string;
    kind: string;
    entity_type: string;
    entity_id: string;
    detail: Record<string, unknown>;
    before: unknown;
    after: unknown;
  }>(
    `SELECT id, kind, entity_type, entity_id, detail,
            CASE WHEN geom_before IS NULL THEN NULL ELSE ST_AsGeoJSON(geom_before, 6)::json END AS before,
            CASE WHEN geom_after IS NULL THEN NULL ELSE ST_AsGeoJSON(geom_after, 6)::json END AS after
       FROM osm.run_change WHERE run_id = $1 AND ($2::text IS NULL OR kind = $2)
      ORDER BY kind, entity_type, entity_id, id`,
    [runId, kind ?? null],
  );
  const labels = await entityLabels(
    db,
    rows.map((r) => r.entity_id),
  );
  const items: OsmRunChange[] = rows.map((r) => {
    const l = labels.get(r.entity_id);
    return {
      id: Number(r.id),
      kind: r.kind,
      entity_type: r.entity_type,
      entity_id: r.entity_id,
      label: l?.label ?? r.entity_id,
      deleted: l?.deleted ?? false,
      detail: r.detail,
      has_before: r.before != null,
      has_after: r.after != null,
    };
  });
  const features: FeatureCollection['features'] = [];
  rows.forEach((r, i) => {
    for (const [side, g] of [
      ['before', r.before],
      ['after', r.after],
    ] as const)
      if (g)
        features.push({
          type: 'Feature',
          id: `${r.id}:${side}`,
          geometry: g as FeatureCollection['features'][number]['geometry'],
          properties: { change_id: Number(r.id), kind: r.kind, side, label: items[i]!.label },
        });
  });
  return { run_id: runId, items, geojson: { type: 'FeatureCollection', features } };
}
