/**
 * LG.4 이관(docs/03-data-model.md 4-7-1절 "이관", 11 문서 8-2절): 계획이 가진 지도 정보를 노선으로 옮긴다.
 * 쓰기는 모두 도메인 적용기 변경 묶음 하나(되돌리기 가능). 미리 보기는 같은 묶음을 적용한 상태에서 리포트를 만들고 되돌린다.
 *
 * 계획마다 하는 일(분류 → 동작):
 * - attach: 개통 전 노선을 신설·연장하는 연결이 있음 → 계획 자체 선형·OSM 계획 선로 대응·신설 역을 그 노선으로(노선이 하나일 때만),
 *           그 노선의 저장 상태 planned → 비움(계획에서 계산)
 * - segment: 운영 노선을 연장(extends)하는 개통 전 계획, 또는 연결 없는 "…연장" 계획에서 본 노선을 이름으로 찾음
 *           → 연장 구간 노선을 만들고(합칠 노선 = 본 노선, 범주·분류는 본 노선 것) 연결을 그 노선으로
 * - new: 연결 없는 노선 계획 → 계획안 노선(신설)을 만든다. 범주·분류는 상위 계획 분류가 분명할 때만, 모르면 비움(0065)
 * - upgrade_segment: 개통 전 개량 계획(개량 연결, 또는 연결 없이 개량류 이름·기존 노선과 같은 이름) → 개량 구간 노선(합칠 노선 = 개량 대상 첫 노선)을
 *           만든다. 자체 선형·신설 역이 없어도 만든다(2026-11-30 사용자 결정 — 개량은 일부 기존선 + 일부 신설 선로라 결국 별도 노선이 필요).
 *           선로 공용 연결만 있으면 자체 선형·신설 역이 있을 때만
 * - skip: 개통 단계의 개량·연결 없는 계획, 개량 대상 노선을 찾지 못한 개량류 이름, 역·시설 사업
 * 예외 지정(overrides)이 분류보다 앞선다.
 */
import type { EntityType } from '@k-raildex/contracts';
import { applyChangeset, type ApplyResult, type Op } from './applier';
import type { Queryable } from './db';
import { readEntity } from './repo';

export type LgAction = 'attach' | 'segment' | 'new' | 'upgrade_segment' | 'skip';

export interface LgOverride {
  action: LgAction;
  /** segment·upgrade_segment: 합칠 노선 */
  parent_line_id?: string;
  /** new·segment·upgrade_segment: 만들 노선 id(기본 line-<계획 슬러그>) */
  line_id?: string;
  /** new: 범주·법적 분류(근거가 있을 때) */
  category?: string | null;
  rail_class?: string | null;
  note?: string;
}

export interface LgOverrides {
  plans?: Record<string, LgOverride>;
}

export interface LgReportRow {
  plan_id: string;
  name_ko: string;
  stage: string | null;
  action: LgAction;
  /** 대상 노선(만들거나 붙이는) */
  line_ids: string[];
  /** 한 일: 선형 n · OSM 대응 · 정거장 n · 상태 비움 … */
  done: string[];
  /** 확인할 것 */
  warnings: string[];
  /** 미리 보기: 이관 전 v_plan_shape_legacy · 이관 후 v_plan_shape (품질·km) */
  before?: string | null;
  after?: string | null;
}

export interface LgMigrationPlan {
  ops: Op[];
  rows: LgReportRow[];
}

type AnyObject = Record<string, unknown>;

/** 개량류 이름 — 노선을 새로 만들지 않는다(필요하면 예외 지정) */
const UPGRADE_NAME = /전철화|복선|고속화|개량|지하화|이전|복원|이설|이단적재|시험선/;
const PRE_OPENING = new Set(['planned', 'under_construction', 'abandoned']);
const GEOM_KEYS = ['kind', 'via_station_ids', 'geom', 'accuracy_m', 'method_note', 'source_id', 'note'] as const;

const norm = (s: string) => s.replace(/\s+/g, '').replace(/지하철|도시철도/g, '');
const lineIdFor = (planId: string) => `line-${planId.replace(/^plan-/, '')}`;
const uniq = <T>(xs: T[]) => [...new Set(xs)];
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** 상위 계획 분류 → (범주, 법적 분류). 분명한 것만 */
function classFromRefs(refs: AnyObject[]): { category: string | null; rail_class: string | null } {
  const cats = uniq(refs.map((r) => r.category).filter((c): c is string => typeof c === 'string'));
  if (cats.length !== 1) return { category: null, rail_class: null };
  switch (cats[0]) {
    case 'high_speed':
      return { category: 'high_speed', rail_class: 'high_speed' };
    case 'conventional':
      return { category: 'conventional', rail_class: 'conventional' };
    case 'urban':
      return { category: null, rail_class: 'urban' };
    default:
      return { category: null, rail_class: null };
  }
}

/**
 * 옛 계획 지도 데이터(0066 부터 계약·적용기 밖 — 이 도구의 입력으로만 남음, 0067 에서 지움):
 * 계획 선형(plan_geometry)·OSM 계획 선로 대응(plan_osm_map)·계획 역(plan_station)을 계약 모양으로 읽는다
 */
async function legacyPlanMap(
  db: Queryable,
  planId: string,
): Promise<{ geometries: AnyObject[]; osm_map: AnyObject | null; stations: AnyObject[] }> {
  const g = await db.query<AnyObject>(
    `SELECT kind, via_station_ids, ST_AsGeoJSON(geom)::json AS geom, accuracy_m, method_note, source_id, note
       FROM plan_geometry WHERE plan_id = $1 AND deleted_at IS NULL ORDER BY id`,
    [planId],
  );
  const o = await db.query<AnyObject>(
    `SELECT way_names, way_ids::float8[] AS way_ids, note, relation_ids::float8[] AS relation_ids, bbox::float8[] AS bbox,
            include_construction, exclude_way_ids::float8[] AS exclude_way_ids, auto
       FROM plan_osm_map WHERE plan_id = $1`,
    [planId],
  );
  const s = await db.query<AnyObject>(
    `SELECT station_id, role FROM plan_station WHERE plan_id = $1 ORDER BY station_id`,
    [planId],
  );
  return {
    geometries: g.rows.map((r) => ({
      ...r,
      geom: r.geom ? { type: 'MultiLineString', coordinates: (r.geom as { coordinates: unknown }).coordinates } : null,
    })),
    osm_map: o.rows[0] ?? null,
    stations: s.rows,
  };
}

const geomKey = (g: AnyObject) =>
  JSON.stringify([g.kind, g.via_station_ids ?? null, g.kind === 'schematic' ? null : g.geom]);
const pickGeom = (g: AnyObject) => Object.fromEntries(GEOM_KEYS.map((k) => [k, g[k] ?? null]));

export async function lgMigrationPlan(db: Queryable, overrides: LgOverrides = {}): Promise<LgMigrationPlan> {
  const { rows: planRows } = await db.query<{ id: string; stage: string | null }>(
    `SELECT p.id, st.stage FROM plan p LEFT JOIN v_plan_stage st ON st.plan_id = p.id
      WHERE p.deleted_at IS NULL ORDER BY p.id`,
  );
  const { rows: lineRows } = await db.query<{
    id: string;
    name_ko: string;
    status: string | null;
    category: string | null;
    rail_class: string | null;
  }>(`SELECT id, name_ko, status, category, rail_class FROM line WHERE deleted_at IS NULL`);
  const lines = new Map(lineRows.map((l) => [l.id, l]));
  const byNorm = new Map<string, string[]>();
  for (const l of lineRows) byNorm.set(norm(l.name_ko), [...(byNorm.get(norm(l.name_ko)) ?? []), l.id]);
  // 식별자는 다시 쓰지 않는다(삭제된 id 도 영구 예약, C-7)
  const { rows: taken } = await db.query<{ id: string }>(
    `SELECT id FROM entity WHERE type IN ('line', 'line_station')`,
  );
  const usedIds = new Set(taken.map((r) => r.id));
  const { rows: lsRows } = await db.query<{
    id: string;
    line_id: string;
    station_id: string;
    seq: number;
    status: string;
  }>(`SELECT id, line_id, station_id, seq, status FROM line_station WHERE deleted_at IS NULL`);
  type Stop = { id?: string; station_id: string; seq: number; status?: string };
  const lsByLine = new Map<string, Stop[]>();
  for (const r of lsRows) lsByLine.set(r.line_id, [...(lsByLine.get(r.line_id) ?? []), r]);

  const ops: Op[] = [];
  const rows: LgReportRow[] = [];
  let movedStops = 0;
  /** 공사 단계 연장 구간 노선 — 본 노선 OSM 대응의 공사 선로를 옮길 후보 */
  const constructionSegments: { parent: string; data: AnyObject; row: LgReportRow }[] = [];
  /** 노선별로 모은 수정(여러 계획이 같은 노선에 붙을 수 있다) */
  const lineUpdates = new Map<string, AnyObject>();
  const lineCurrent = new Map<string, AnyObject>();
  const readLine = async (id: string) => {
    if (!lineCurrent.has(id)) lineCurrent.set(id, ((await readEntity(db, 'line', id)) ?? {}) as AnyObject);
    return lineCurrent.get(id)!;
  };
  const freshId = (base: string) => {
    let id = base;
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
    usedIds.add(id);
    return id;
  };

  for (const pr of planRows) {
    const plan = (await readEntity(db, 'plan', pr.id)) as AnyObject;
    const legacy = await legacyPlanMap(db, pr.id);
    const links = arr<AnyObject>(plan.lines);
    const geoms = legacy.geometries.map(pickGeom);
    const osm = legacy.osm_map;
    const newStations = legacy.stations.filter((s) => s.role === 'new').map((s) => String(s.station_id));
    const row: LgReportRow = {
      plan_id: pr.id,
      name_ko: String(plan.name_ko),
      stage: pr.stage,
      action: 'skip',
      line_ids: [],
      done: [],
      warnings: [],
    };
    const build = links.filter((l) => l.role === 'new' || l.role === 'extends');
    const preBuild = build.filter((l) => {
      const st = lines.get(String(l.line_id))?.status;
      return st == null || PRE_OPENING.has(st);
    });
    // 운영 노선을 신설·연장하는데 아직 개통 전인 계획(연장, 또는 GTX-A 삼성역처럼 운영 노선의 남은 구간)
    const buildsOperating = build.filter((l) => lines.get(String(l.line_id))?.status === 'operating');
    const others = links.filter((l) => !(l.role === 'new' || l.role === 'extends'));
    const hasMapData = geoms.length > 0 || osm != null || newStations.length > 0;
    const ov = overrides.plans?.[pr.id];

    // 분류
    let action: LgAction;
    let parent: string | null = ov?.parent_line_id ?? null;
    if (ov) action = ov.action;
    else if (plan.scope !== 'line') action = 'skip';
    else if (preBuild.length) action = 'attach';
    else if (buildsOperating.length && pr.stage !== 'opened') {
      action = 'segment';
      parent = String(buildsOperating[0]!.line_id);
    } else if (build.length) action = 'skip';
    else if (others.length && others.every((l) => l.role === 'replaces'))
      // 기존 노선을 대체하는 신선: 자체 선형이 있으면 신설 노선(합칠 노선 없음)
      action = hasMapData ? 'new' : 'skip';
    else if (pr.stage === 'opened') action = 'skip';
    else if (others.some((l) => l.role === 'upgrades')) action = 'upgrade_segment';
    else if (others.length) action = hasMapData ? 'upgrade_segment' : 'skip';
    else if (UPGRADE_NAME.test(String(plan.name_ko))) {
      // 개량류 이름(연결 없음): 이름 첫 낱말로 개량 대상 노선을 찾아 개량 구간 노선을 만든다
      const first = byNorm.get(norm(String(plan.name_ko).split(/\s+/)[0]!)) ?? [];
      if (first.length === 1) {
        action = 'upgrade_segment';
        parent = first[0]!;
        row.warnings.push(`개량류 이름 — 개량 대상 노선을 이름으로 찾음(${parent})`);
      } else {
        action = 'skip';
        row.warnings.push('개량류 이름인데 개량 대상 노선을 찾지 못함 — 예외 지정 필요');
      }
    } else if (byNorm.has(norm(String(plan.name_ko)))) {
      const same = byNorm.get(norm(String(plan.name_ko)))!;
      if (same.length === 1) {
        action = 'upgrade_segment';
        parent = same[0]!;
        row.warnings.push(`기존 노선과 이름이 같음(${parent}) — 그 노선의 개량 구간으로 봄`);
      } else {
        action = 'skip';
        row.warnings.push(`기존 노선과 이름이 같음(${same.join(', ')}) — 개량 대상 노선 지정 필요`);
      }
    } else if (/연장/.test(String(plan.name_ko))) {
      const name = String(plan.name_ko);
      const cands = uniq(
        [name.split(/\s+/)[0]!, name.split('연장')[0]!.trim()].flatMap((c) => byNorm.get(norm(c)) ?? []),
      );
      if (cands.length === 1) {
        action = 'segment';
        parent = cands[0]!;
      } else {
        action = 'new';
        row.warnings.push(
          cands.length
            ? `연장 — 본 노선 후보 여럿(${cands.join(', ')}), 합칠 노선 지정 필요`
            : '연장 — 본 노선을 찾지 못함, 합칠 노선 지정 필요',
        );
      }
    } else action = 'new';
    if (action === 'upgrade_segment' && !parent)
      parent = String(others.find((l) => l.role !== 'replaces')?.line_id ?? '') || null;
    row.action = action;
    if (ov?.note) row.warnings.push(`예외 지정: ${ov.note}`);

    const sources = arr<AnyObject>(plan.sources)
      .filter((s) => s.field == null)
      .map((s) => ({ source_id: s.source_id, field: null, locator: s.locator ?? null, note: s.note ?? null }));
    const fallbackSource = arr<AnyObject>(plan.refs)[0]?.source_id;
    const lineSources = sources.length ? sources : fallbackSource ? [{ source_id: fallbackSource }] : [];
    const osmForLine = (o: AnyObject | null) =>
      o
        ? {
            relation_ids: arr<number>(o.relation_ids),
            way_names: arr<string>(o.way_names),
            way_ids: arr<number>(o.way_ids),
            bbox: o.bbox ?? null,
            exclude_way_ids: arr<number>(o.exclude_way_ids),
            auto: o.auto ?? true,
            note: o.note ?? null,
          }
        : null;
    /**
     * 신설 역 → 노선 정거장(순서 미확정). 구간 노선이면 합칠 노선(parentId)에 이미 있는 개통 전 정거장(공사 중·계획)을
     * 새로 만들지 않고 구간 노선으로 옮긴다(LG-3 — 개통 때 합친다. 중복 정거장을 만들지 않게)
     */
    const stationOps = (lineId: string, stations: string[], status: string, parentId?: string) => {
      const have = new Set((lsByLine.get(lineId) ?? []).map((x) => x.station_id));
      let seq = Math.max(0, ...(lsByLine.get(lineId) ?? []).map((x) => x.seq));
      const out: Op[] = [];
      for (const sid of stations) {
        if (have.has(sid)) continue;
        seq += 1;
        const onParent = parentId
          ? (lsByLine.get(parentId) ?? []).find(
              (x) => x.station_id === sid && x.id && (x.status === 'under_construction' || x.status === 'planned'),
            )
          : undefined;
        if (onParent) {
          out.push({
            op: 'update',
            entity_type: 'line_station' as EntityType,
            id: onParent.id!,
            data: { line_id: lineId, seq, order_confirmed: false },
          });
          lsByLine.set(
            parentId!,
            (lsByLine.get(parentId!) ?? []).filter((x) => x !== onParent),
          );
          lsByLine.set(lineId, [...(lsByLine.get(lineId) ?? []), { station_id: sid, seq }]);
          have.add(sid);
          movedStops += 1;
          continue;
        }
        const id = freshId(`ls-${lineId.replace(/^line-/, '')}--${sid.replace(/^stn-/, '')}`);
        out.push({
          op: 'create',
          entity_type: 'line_station' as EntityType,
          data: { id, line_id: lineId, station_id: sid, seq, status, order_confirmed: false },
        });
        lsByLine.set(lineId, [...(lsByLine.get(lineId) ?? []), { station_id: sid, seq }]);
        have.add(sid);
      }
      return out;
    };
    const newLineData = (id: string, extra: AnyObject): AnyObject => ({
      id,
      name_ko: plan.name_ko,
      status: pr.stage === 'construction' || pr.stage === 'trial_run' ? 'under_construction' : null,
      regions: arr<string>(plan.regions),
      checked_at: plan.checked_at ?? null,
      sources: lineSources,
      geometries: geoms,
      osm_map: osmForLine(osm),
      ...extra,
    });
    const constructionNeedsClass = (d: AnyObject) => d.status && (!d.category || !d.rail_class);

    if (action === 'attach') {
      row.line_ids = preBuild.map((l) => String(l.line_id));
      for (const lid of row.line_ids) {
        const cur = await readLine(lid);
        const upd = lineUpdates.get(lid) ?? {};
        if (cur.status === 'planned') {
          upd.status = null;
          row.done.push(`${lid} 상태 planned → 비움(계획에서 계산)`);
        }
        lineUpdates.set(lid, upd);
      }
      if (row.line_ids.length === 1) {
        const lid = row.line_ids[0]!;
        const cur = await readLine(lid);
        const upd = lineUpdates.get(lid)!;
        if (geoms.length) {
          // 다시 돌려도 같은 선형을 또 넣지 않는다(계획 쪽 선형은 LG.5 까지 남는다)
          const existing = arr<AnyObject>(upd.geometries ?? cur.geometries).map(pickGeom);
          const have = new Set(existing.map(geomKey));
          const add = geoms.filter((g) => !have.has(geomKey(g)));
          if (add.length) {
            if (existing.length) row.warnings.push(`${lid} 에 자체 선형이 이미 있어 계획 선형 ${add.length}개를 더함`);
            upd.geometries = [...existing, ...add];
            row.done.push(`선형 ${add.length}`);
          }
        }
        if (osm) {
          const base = (upd.osm_map ?? cur.osm_map ?? null) as AnyObject | null;
          const p = osmForLine(osm)!;
          const merged = {
            ...(base ?? {}),
            relation_ids: uniq([...arr<number>(base?.relation_ids), ...p.relation_ids]),
            way_names: uniq([...arr<string>(base?.way_names), ...p.way_names]),
            way_ids: uniq([...arr<number>(base?.way_ids), ...p.way_ids]),
            exclude_way_ids: uniq([...arr<number>(base?.exclude_way_ids), ...p.exclude_way_ids]),
            bbox: base?.bbox ?? p.bbox,
            auto: base ? (base.auto ?? true) : p.auto,
          };
          const keys = ['relation_ids', 'way_names', 'way_ids', 'exclude_way_ids', 'bbox'] as const;
          if (!base || keys.some((k) => JSON.stringify(merged[k]) !== JSON.stringify(base[k] ?? null))) {
            upd.osm_map = merged;
            row.done.push('OSM 계획 선로 대응');
          }
        }
        const st = stationOps(
          lid,
          newStations,
          lines.get(lid)?.status === 'under_construction' ? 'under_construction' : 'planned',
        );
        if (st.length) {
          ops.push(...st);
          row.done.push(`정거장 ${st.length}(순서 미확정)`);
        }
      } else if (hasMapData) {
        row.warnings.push(`신설·연장 노선이 ${row.line_ids.length}개 — 선형·OSM 대응·신설 역은 직접 나눠 옮겨야 함`);
      }
    } else if (action === 'segment' || action === 'upgrade_segment' || action === 'new') {
      const p = parent ? lines.get(parent) : null;
      if ((action === 'segment' || action === 'upgrade_segment') && !p) {
        row.action = 'skip';
        row.warnings.push(`합칠 노선 ${parent ?? '(없음)'} 를 찾지 못함 — 건너뜀`);
        rows.push(row);
        continue;
      }
      const id = ov?.line_id ?? freshId(lineIdFor(pr.id));
      const cls =
        action === 'new'
          ? {
              category: ov?.category ?? classFromRefs(arr(plan.refs)).category,
              rail_class: ov?.rail_class ?? classFromRefs(arr(plan.refs)).rail_class,
            }
          : { category: p!.category, rail_class: p!.rail_class };
      const data = newLineData(id, { ...cls, ...(p ? { parent_line_id: p.id } : {}) });
      if (constructionNeedsClass(data)) {
        data.status = null;
        row.warnings.push('공사 단계인데 범주·분류를 몰라 상태를 비움(계산 = 계획) — 범주·분류를 채우고 공사 중으로');
      }
      ops.push({ op: 'create', entity_type: 'line', data });
      if (action !== 'new' && (pr.stage === 'construction' || pr.stage === 'trial_run'))
        constructionSegments.push({ parent: p!.id, data, row });
      row.line_ids = [id];
      row.done.push(
        `노선 만듦(${action === 'new' ? '신설' : action === 'segment' ? `연장 구간, 합칠 노선 ${p!.id}` : `개량 구간, 합칠 노선 ${p!.id}`})`,
      );
      if (geoms.length) row.done.push(`선형 ${geoms.length}`);
      if (osm) row.done.push('OSM 계획 선로 대응');
      if (!cls.category || !cls.rail_class) row.warnings.push('범주·법적 분류 미확인(비움)');
      movedStops = 0;
      const st = stationOps(
        id,
        newStations,
        data.status === 'under_construction' ? 'under_construction' : 'planned',
        p?.id,
      );
      if (st.length) {
        ops.push(...st);
        row.done.push(`정거장 ${st.length}(순서 미확정${movedStops ? `, 합칠 노선에서 옮김 ${movedStops}` : ''})`);
      }
      // 계획 연결: 연장은 본 노선 extends 를 구간 노선 extends 로 바꾼다
      let newLinks = links;
      if (action === 'segment')
        newLinks = links.filter((l) => !((l.role === 'extends' || l.role === 'new') && l.line_id === p!.id));
      if (action === 'upgrade_segment' && !links.some((l) => l.line_id === p!.id))
        newLinks = [...newLinks, { line_id: p!.id, role: 'upgrades' }];
      const role = action === 'segment' ? 'extends' : 'new';
      newLinks = [...newLinks, { line_id: id, role }];
      ops.push({ op: 'update', entity_type: 'plan', id: pr.id, data: { lines: newLinks } });
      const upgradeTargets = uniq(newLinks.filter((l) => l.role === 'upgrades').map((l) => String(l.line_id)));
      if (action === 'upgrade_segment' && upgradeTargets.length > 1)
        row.warnings.push(`개량 대상 노선이 여럿(${upgradeTargets.join(', ')}) — 합칠 노선 ${p!.id} 확인`);
    } else if (hasMapData && !ov) {
      row.warnings.push('선형·OSM 대응·신설 역이 있는데 옮길 노선이 없음 — LG.5 에서 버려짐(예외 지정 필요)');
    }
    rows.push(row);
  }
  // 공사 단계 연장·개량: 본 노선의 공사 선로를 구간 노선 OSM 대응(way_ids)으로 옮기고 본 노선에서는 뺀다(exclude_way_ids).
  // 한 본 노선에 공사 단계 구간 노선이 하나뿐이고 다른 공사 단계 계획도 없을 때만 — 아니면 어느 구간의 선로인지 알 수 없어 직접 나눈다
  const segCount = new Map<string, number>();
  for (const c of constructionSegments) segCount.set(c.parent, (segCount.get(c.parent) ?? 0) + 1);
  for (const c of constructionSegments) {
    const { rows: ways } = await db.query<{ way_id: string }>(
      `SELECT DISTINCT way_id::text FROM osm.v_line_way WHERE line_id = $1 AND is_construction ORDER BY 1`,
      [c.parent],
    );
    if (!ways.length) continue;
    // 본 노선에 걸린 다른 공사 단계 계획(개량 등)이 있으면 그 계획의 공사 선로일 수 있다(평택~오송 2복선화 ↔ 경부고속철도 2단계)
    const { rows: busy } = await db.query<{ n: number }>(
      `SELECT count(DISTINCT pl.plan_id)::int AS n FROM plan_line pl
         JOIN plan p ON p.id = pl.plan_id AND p.deleted_at IS NULL
         JOIN v_plan_stage st ON st.plan_id = p.id AND st.stage IN ('construction', 'trial_run')
        WHERE pl.line_id = $1`,
      [c.parent],
    );
    if ((busy[0]?.n ?? 0) > 1 && segCount.get(c.parent)! === 1) {
      c.row.warnings.push(
        `본 노선 ${c.parent} 에 다른 공사 단계 계획도 걸려 있음 — 공사 선로 ${ways.length}개 중 이 구간 것만 직접 옮겨야 함`,
      );
      continue;
    }
    if (segCount.get(c.parent)! > 1) {
      c.row.warnings.push(
        `본 노선 ${c.parent} 에 공사 단계 연장·개량이 여럿 — 공사 선로 ${ways.length}개를 직접 나눠 옮겨야 함`,
      );
      continue;
    }
    const ids = ways.map((w) => Number(w.way_id));
    const om = (c.data.osm_map ?? {}) as AnyObject;
    c.data.osm_map = { ...om, way_ids: uniq([...arr<number>(om.way_ids), ...ids]), include_construction: true };
    const cur = await readLine(c.parent);
    const upd = lineUpdates.get(c.parent) ?? {};
    const base = (upd.osm_map ?? cur.osm_map ?? {}) as AnyObject;
    upd.osm_map = { ...base, exclude_way_ids: uniq([...arr<number>(base.exclude_way_ids), ...ids]) };
    lineUpdates.set(c.parent, upd);
    c.row.done.push(`본 노선 공사 선로 ${ids.length}개를 옮김`);
  }
  for (const [id, data] of lineUpdates)
    if (Object.keys(data).length) ops.push({ op: 'update', entity_type: 'line', id, data });
  // 만드는 노선을 먼저(계획 연결·정거장이 가리킨다): create line → create line_station → update plan → update line
  const order = (o: Op) =>
    o.op === 'create' && o.entity_type === 'line' ? 0 : o.op === 'create' ? 1 : o.entity_type === 'plan' ? 2 : 3;
  ops.sort((a, b) => order(a) - order(b));
  return { ops, rows };
}

/** 미리 보기(dryRun) 또는 적용. 미리 보기는 적용 상태에서 계획 선형 전후를 리포트에 붙인다 */
export async function runLgMigration(
  db: Queryable,
  author: string,
  opts: { overrides?: LgOverrides; apply?: boolean } = {},
): Promise<{ plan: LgMigrationPlan; result: ApplyResult | null }> {
  const plan = await lgMigrationPlan(db, opts.overrides);
  const shapeOf = async (view: string) => {
    const { rows } = await db.query<{ plan_id: string; s: string }>(
      `SELECT plan_id, quality || ' ' || round((ST_Length(geom::geography) / 1000)::numeric, 1) || 'km' AS s FROM ${view}`,
    );
    return new Map(rows.map((r) => [r.plan_id, r.s]));
  };
  // 이관 전 = 옛 계획 선형(0066 이후 v_plan_shape_legacy — 자체 선형 OSM 밖 부분 물리화도 여기서 갱신)
  await db.query('REFRESH MATERIALIZED VIEW mv_plan_own_gap');
  const before = await shapeOf('v_plan_shape_legacy');
  if (!plan.ops.length) return { plan, result: null };
  const result = await applyChangeset(
    db,
    {
      title: 'LG 이관: 계획의 지도 정보를 노선으로',
      rationale: 'docs/03-data-model.md 4-7-1절, 결정 LG-1~9',
      origin: 'legacy_migration',
      author_id: author,
      ops: plan.ops,
    },
    {
      dryRun: !opts.apply,
      inspect: async (tx) => {
        await tx.query('REFRESH MATERIALIZED VIEW mv_line_own_gap');
        const after = await shapeOf('v_plan_shape');
        for (const r of plan.rows) {
          r.before = before.get(r.plan_id) ?? null;
          r.after = after.get(r.plan_id) ?? null;
        }
      },
    },
  );
  return { plan, result };
}

/** 리포트(마크다운) */
export function lgReportMarkdown(plan: LgMigrationPlan): string {
  const by = (a: LgAction) => plan.rows.filter((r) => r.action === a);
  const label: Record<LgAction, string> = {
    attach: '기존 계획 노선에 붙임',
    segment: '연장 구간 노선을 만듦',
    new: '계획안 노선(신설)을 만듦',
    upgrade_segment: '개량 구간 노선을 만듦',
    skip: '건너뜀',
  };
  const out: string[] = ['# LG 이관 미리 보기', ''];
  out.push(`변경 ${plan.ops.length}건 · 계획 ${plan.rows.length}건`, '');
  out.push('| 분류 | 계획 수 | 경고 있는 계획 |', '| --- | --- | --- |');
  for (const a of Object.keys(label) as LgAction[])
    out.push(`| ${label[a]} | ${by(a).length} | ${by(a).filter((r) => r.warnings.length).length} |`);
  for (const a of Object.keys(label) as LgAction[]) {
    const rs = by(a).filter((r) => a !== 'skip' || r.warnings.length || r.before);
    if (!rs.length) continue;
    out.push(
      '',
      `## ${label[a]} (${by(a).length})`,
      '',
      '| 계획 | 단계 | 노선 | 한 일 | 선형 전 → 후 | 확인 |',
      '| --- | --- | --- | --- | --- | --- |',
    );
    for (const r of rs)
      out.push(
        `| ${r.name_ko} \`${r.plan_id}\` | ${r.stage ?? '-'} | ${r.line_ids.join(', ')} | ${r.done.join(' · ')} | ${r.before ?? '없음'} → ${r.after ?? '없음'} | ${r.warnings.join(' / ')} |`,
      );
  }
  return out.join('\n') + '\n';
}
