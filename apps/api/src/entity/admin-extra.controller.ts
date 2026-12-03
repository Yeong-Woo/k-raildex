/**
 * 하위 자원·보조 경로(docs/spec/04-api.md 4·4-1·4-3절): 휴지통, 참조, ID 변경, 역 병합, 정거장 목록, 참조 선택기, 코드값.
 */
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { codes, idSchema } from '@k-raildex/contracts';
import {
  listTrash,
  lookup,
  mergePreview,
  schemaCases,
  schemaGraph,
  schemaTrace,
  lineStopTable,
  mergeLinePreview,
  planAddLineOps,
  readEntity,
  requireEntity,
  stopCoordOps,
  stopNeighbors,
  TRACE_ROOT_TYPES,
  type Op,
} from '@k-raildex/domain';
import { z } from 'zod';
import { CurrentPrincipal, RequireScope, type Principal } from '../auth/principal';
import { ApiError } from '../common/errors';
import { boolParam, entityTypeParam, limitParam, offsetParam, writeOptionsSchema } from '../common/http';
import { EntityService } from './entity.service';

type Q = Record<string, string | undefined>;

const renameSchema = z.object({ new_id: z.string().min(1), reason: z.string().optional() }).strict();
const mergeSchema = z
  .object({ into_id: idSchema('station'), reason: z.string().optional(), source_id: idSchema('source').optional() })
  .strict();
const lineStationsPutSchema = z.object({ items: z.array(z.record(z.string(), z.unknown())) }).strict();
/** 통합 편집에서 고칠 수 있는 노선 값(선형·표시 선형 출처·OSM 대응) — 다른 칸은 노선 상세 폼에서 */
const LINE_EDIT_KEYS = ['geometries', 'geometry_source', 'geometry_source_note', 'osm_map'] as const;
const stopCoordsSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            id: idSchema('line_station'),
            geom: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict(),
            version: z.number().int().positive().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(200),
    coord_source: z.enum(['official', 'manual']),
    source_id: idSchema('source').nullish(),
    note: z.string().nullish(),
  })
  .strict();
/** 통합 편집의 정거장 서랍이 고치는 칸(정거장의 "그곳의 시설" — 좌표·주소·OSM 대응). 자리(순서·km·상태)는 정거장 목록에서 */
const STOP_VALUE_KEYS = [
  'address_road',
  'address_jibun',
  'geom',
  'coord_source',
  'coord_basis',
  'coord_query',
  'coord_same_as_id',
  'coord_note',
  'osm_map',
] as const;
const lineEditSchema = z
  .object({
    stations: lineStationsPutSchema.optional(),
    coords: stopCoordsSchema.optional(),
    stop_values: z
      .array(
        z
          .object({
            id: idSchema('line_station'),
            version: z.number().int().positive().optional(),
            data: z
              .record(z.string(), z.unknown())
              .refine(
                (d) =>
                  Object.keys(d).length > 0 &&
                  Object.keys(d).every((k) => (STOP_VALUE_KEYS as readonly string[]).includes(k)),
                { message: `정거장 값은 ${STOP_VALUE_KEYS.join('·')} 만` },
              ),
          })
          .strict(),
      )
      .max(200)
      .optional(),
    line: z
      .object({
        version: z.number().int().positive().optional(),
        data: z
          .record(z.string(), z.unknown())
          .refine(
            (d) =>
              Object.keys(d).length > 0 &&
              Object.keys(d).every((k) => (LINE_EDIT_KEYS as readonly string[]).includes(k)),
            {
              message: `노선 값은 ${LINE_EDIT_KEYS.join('·')} 만`,
            },
          ),
      })
      .strict()
      .optional(),
  })
  .strict();
const mergeLineSchema = z
  .object({
    into_id: idSchema('line'),
    after_line_station_id: idSchema('line_station').nullish(),
    link_role: z.enum(['extends', 'keep']).optional(),
    reason: z.string().optional(),
  })
  .strict();
const planAddLineSchema = z
  .object({
    plan_version: z.number().int().positive(),
    line: z
      .object({
        id: idSchema('line'),
        name_ko: z.string().optional(),
        name_en: z.string().nullish(),
        alternative_name: z.string().nullish(),
        category: z.enum(codes.lineCategory.values).nullish(),
        rail_class: z.enum(codes.railClass.values).nullish(),
        status: z.literal('under_construction').nullish(),
        parent_line_id: idSchema('line').nullish(),
      })
      .strict(),
    link: z
      .object({
        role: z.enum(codes.planLineRole.values),
        is_representative: z.boolean().optional(),
        note: z.string().nullish(),
      })
      .strict(),
    alternative_of: z
      .object({
        line_id: idSchema('line'),
        base_alternative_name: z.string().nullish(),
        copy_stops: z.boolean().optional(),
      })
      .strict()
      .nullish(),
    representative: z
      .object({ source_id: idSchema('source').nullish(), note: z.string().nullish() })
      .strict()
      .nullish(),
  })
  .strict();

@Controller('v1/admin')
export class AdminExtraController {
  constructor(@Inject(EntityService) private readonly svc: EntityService) {}

  @Get('trash')
  @RequireScope('admin:read')
  async trash(@Query() query: Q) {
    const q = z.object({ type: z.string().optional(), limit: limitParam, offset: offsetParam }).parse(query);
    return listTrash(this.svc.db, {
      type: q.type ? entityTypeParam(q.type) : undefined,
      limit: q.limit,
      offset: q.offset,
    });
  }

  /** 데이터 스키마(관리 앱 "데이터 스키마"): 표·열·관계 */
  @Get('schema')
  @RequireScope('admin:read')
  async schema() {
    return schemaGraph(this.svc.db);
  }

  /** 관계 예시 경우(DB 에서 고른 개체) */
  @Get('schema/cases')
  @RequireScope('admin:read')
  async schemaCases() {
    return { items: await schemaCases(this.svc.db) };
  }

  /** 한 개체에서 계획·철도 노선·정거장·역 그룹·시설·지도 선형·OSM relation 까지 관계 추적 */
  @Get('schema/trace')
  @RequireScope('admin:read')
  async schemaTrace(@Query() query: Q) {
    const q = z.object({ type: z.enum(TRACE_ROOT_TYPES), id: z.string().min(1) }).parse(query);
    return schemaTrace(this.svc.db, q.type, q.id);
  }

  @Get('lookup')
  @RequireScope('admin:read')
  async lookup(@Query() query: Q) {
    const q = z
      .object({
        type: z.string().min(1),
        q: z.string().default(''),
        limit: z.coerce.number().int().min(1).max(100).default(20),
      })
      .parse(query);
    return { items: await lookup(this.svc.db, entityTypeParam(q.type), q.q, q.limit) };
  }

  @Get('reference')
  @RequireScope('admin:read')
  async reference() {
    const codeLists = Object.fromEntries(
      Object.entries(codes).map(([domain, t]) => [
        domain,
        t.values.map((v) => {
          const info = (t.labels as Record<string, { ko: string; desc?: string }>)[v]!;
          return { value: v, label: info.ko, ...(info.desc ? { desc: info.desc } : {}) };
        }),
      ]),
    );
    const db = this.svc.db;
    const [areas, regions, systems] = await Promise.all([
      db.query(`SELECT code, name_ko, name_en, ord FROM ref_area ORDER BY ord`),
      db.query(`SELECT code, name_ko, short_ko, slug, area_code, ord FROM ref_region ORDER BY ord`),
      db.query(
        `SELECT code, name_ko, source_id, entity_type, multi_per_entity, multi_entity_per_code, note FROM ref_external_system ORDER BY code`,
      ),
    ]);
    return { codes: codeLists, areas: areas.rows, regions: regions.rows, external_systems: systems.rows };
  }

  @Get('entities/:id/references')
  @RequireScope('admin:read')
  async references(@Param('id') id: string, @Query('include_inactive') inactive: string | undefined) {
    const type = await this.svc.typeOfId(id);
    const items = await this.svc.references(type, id, !boolParam.parse(inactive));
    return { id, type, items, total: items.reduce((n, r) => n + r.count, 0) };
  }

  @Post('entities/:id/rename')
  @HttpCode(200)
  @RequireScope('admin:write')
  async rename(@Param('id') id: string, @Body() body: unknown, @Query() query: Q, @CurrentPrincipal() p: Principal) {
    const input = renameSchema.parse(body ?? {});
    const opts = writeOptionsSchema.parse(query);
    const type = await this.svc.typeOfId(id);
    const r = await this.svc.apply(
      p,
      [{ op: 'rename_id', entity_type: type, id, new_id: input.new_id, reason: input.reason }],
      opts,
      `ID 변경 ${id} → ${input.new_id}`,
    );
    return { ...this.svc.toWriteResponse(r, opts.dry_run), old_id: id };
  }

  /** 병합 미리 보기(저장 없음): 옮겨질 정거장·참조·거리 */
  @Get('stations/:id/merge-preview')
  @RequireScope('admin:read')
  async mergePreview(@Param('id') id: string, @Query('into_id') into: string | undefined) {
    return mergePreview(this.svc.db, id, idSchema('station').parse(into));
  }

  @Post('stations/:id/merge')
  @HttpCode(200)
  @RequireScope('admin:write')
  async merge(@Param('id') id: string, @Body() body: unknown, @Query() query: Q, @CurrentPrincipal() p: Principal) {
    const input = mergeSchema.parse(body ?? {});
    const opts = writeOptionsSchema.parse(query);
    const r = await this.svc.apply(
      p,
      [
        {
          op: 'merge_station',
          entity_type: 'station',
          id,
          into_id: input.into_id,
          reason: input.reason,
          source_id: input.source_id,
        },
      ],
      opts,
      `역 병합 ${id} → ${input.into_id}`,
    );
    return { ...this.svc.toWriteResponse(r, opts.dry_run), merged_id: id };
  }

  /**
   * 정거장 좌표 한꺼번에 고치기(2026-11-30 → 0072 정거장 단위, dry_run 지원): 노선 지도 편집 [정거장]의 좌표 고치기 — 옮긴 정거장들을
   * 한 변경 묶음으로. 항목 version 이 다르면 409. 근사 좌표 표시·좌표 빌리기는 지운다(빌리던 다른 정거장은 따라간다)
   */
  @Post('line-stations/coords')
  @HttpCode(200)
  @RequireScope('admin:write')
  async stopCoords(@Body() body: unknown, @Query() query: Q, @CurrentPrincipal() p: Principal) {
    const input = stopCoordsSchema.parse(body ?? {});
    const opts = writeOptionsSchema.parse(query);
    const ops = await stopCoordOps(this.svc.db, input);
    const r = await this.svc.apply(p, ops, opts, `정거장 좌표 ${ops.length}곳 고치기`);
    return { ...this.svc.toWriteResponse(r, opts.dry_run), count: ops.length };
  }

  /** 노선 흡수 미리 보기(LG.7, 저장 없음): 붙일 위치·옮길 정거장(새 id)·합칠 같은 역 그룹 정거장·참조 수 */
  @Get('lines/:id/merge-preview')
  @RequireScope('admin:read')
  async mergeLinePreview(@Param('id') id: string, @Query() q: Q) {
    return mergeLinePreview(
      this.svc.db,
      id,
      idSchema('line').parse(q.into_id),
      q.after_line_station_id ? idSchema('line_station').parse(q.after_line_station_id) : null,
    );
  }

  /** 노선 흡수(LG.7, dry_run 지원): 연장 구간 노선을 본 노선에 합친다 — 되돌리기 불가 */
  @Post('lines/:id/merge')
  @HttpCode(200)
  @RequireScope('admin:write')
  async mergeLine(@Param('id') id: string, @Body() body: unknown, @Query() query: Q, @CurrentPrincipal() p: Principal) {
    const input = mergeLineSchema.parse(body ?? {});
    const opts = writeOptionsSchema.parse(query);
    const r = await this.svc.apply(
      p,
      [
        {
          op: 'merge_line',
          entity_type: 'line',
          id,
          into_id: input.into_id,
          after_line_station_id: input.after_line_station_id ?? null,
          link_role: input.link_role,
          reason: input.reason,
        },
      ],
      opts,
      `노선 흡수 ${id} → ${input.into_id}`,
    );
    return { ...this.svc.toWriteResponse(r, opts.dry_run), merged_id: id };
  }

  /**
   * 계획에 노선 더하기(LG.6): [새 노선 만들기]·[다른 안 추가] — 노선 만들기 + 계획 연결을 한 변경 묶음으로(착공 전 노선은
   * 계획 연결이 있어야 한다, V-H21). plan_version = 계획 version(다르면 409)
   */
  @Post('plans/:id/lines')
  @HttpCode(200)
  @RequireScope('admin:write')
  async planAddLine(
    @Param('id') id: string,
    @Body() body: unknown,
    @Query() query: Q,
    @CurrentPrincipal() p: Principal,
  ) {
    const input = planAddLineSchema.parse(body ?? {});
    const opts = writeOptionsSchema.parse(query);
    const ops = await planAddLineOps(this.svc.db, id, input);
    const r = await this.svc.apply(
      p,
      ops,
      opts,
      input.alternative_of ? `다른 안 추가 ${id} → ${input.line.id}` : `새 노선 만들기 ${id} → ${input.line.id}`,
    );
    return { ...this.svc.toWriteResponse(r, opts.dry_run), plan_id: id, line_id: input.line.id, ops: ops.length };
  }

  @Get('lines/:id/stations')
  @RequireScope('admin:read')
  async lineStations(@Param('id') id: string) {
    const items = await this.svc.lineStations(id);
    return { line_id: id, items, total: items.length };
  }

  /** 정거장 순서 표(위키백과 역 목록형): 번호·이름·구분·접속 철도 노선·역간 거리·영업 거리·소재지, 앞뒤 정거장 */
  @Get('lines/:id/stops')
  @RequireScope('admin:read')
  async lineStops(@Param('id') id: string) {
    const items = await lineStopTable(this.svc.db, id);
    return { line_id: id, items, total: items.length };
  }

  /** 한 역 그룹의 모든 노선 앞뒤 정거장·거리 */
  @Get('stations/:id/stop-neighbors')
  @RequireScope('admin:read')
  async stopNeighbors(@Param('id') id: string) {
    const items = await stopNeighbors(this.svc.db, id);
    return { station_id: id, items, total: items.length };
  }

  /**
   * 철도 노선 통합 편집(docs/design/line-edit-unification.md 1단계): 정거장 목록·정거장 좌표·노선 값(선형·OSM 대응)을
   * 변경 묶음 하나로 적용한다. dry_run = 미리 보기(검증 결과·바뀌는 개체).
   */
  @Post('lines/:id/edit')
  @HttpCode(200)
  @RequireScope('admin:write')
  async editLine(@Param('id') id: string, @Body() body: unknown, @Query() query: Q, @CurrentPrincipal() p: Principal) {
    const input = lineEditSchema.parse(body ?? {});
    const opts = writeOptionsSchema.parse(query);
    const ops: Op[] = input.stations ? await this.svc.planLineStationOps(id, input.stations.items) : [];
    const removed = new Set(ops.filter((o) => o.op === 'delete').map((o) => o.id));
    if (input.coords) {
      for (const c of await stopCoordOps(this.svc.db, input.coords)) {
        if (c.op !== 'update') continue;
        if (removed.has(c.id))
          throw new ApiError(422, 'validation', `${c.id}: 목록에서 뺀 정거장의 좌표는 고칠 수 없음`);
        // 같은 정거장을 목록에서도 고쳤으면 한 op 로 합친다(한 묶음에서 같은 개체를 두 번 고치면 version 이 어긋난다)
        const same = ops.find((o) => o.op === 'update' && o.entity_type === 'line_station' && o.id === c.id);
        if (same && same.op === 'update')
          same.data = { ...(same.data as Record<string, unknown>), ...(c.data as Record<string, unknown>) };
        else ops.push(c);
      }
    }
    // 정거장 서랍(좌표 출처·빌리기·주소·OSM 대응): 이 노선의 정거장만. 같은 정거장의 다른 변경과 한 op 로 합친다(서랍 값이 나중)
    for (const v of input.stop_values ?? []) {
      const ls = (await readEntity(this.svc.db, 'line_station', v.id)) as { line_id?: string } | null;
      if (!ls || ls.line_id !== id) throw new ApiError(422, 'validation', `${v.id}: 이 노선의 정거장이 아님`);
      if (removed.has(v.id)) throw new ApiError(422, 'validation', `${v.id}: 목록에서 뺀 정거장은 고칠 수 없음`);
      const same = ops.find((o) => o.op === 'update' && o.entity_type === 'line_station' && o.id === v.id);
      if (same && same.op === 'update') same.data = { ...(same.data as Record<string, unknown>), ...v.data };
      else
        ops.push({
          op: 'update',
          entity_type: 'line_station',
          id: v.id,
          data: v.data,
          ...(v.version != null ? { expected_version: v.version } : {}),
        });
    }
    if (input.line) {
      await requireEntity(this.svc.db, 'line', id);
      ops.push({
        op: 'update',
        entity_type: 'line',
        id,
        data: input.line.data,
        ...(input.line.version != null ? { expected_version: input.line.version } : {}),
      });
    }
    if (!ops.length) return { line_id: id, changeset_id: null, data_version: null, dry_run: opts.dry_run, ops: [] };
    const line = (await readEntity(this.svc.db, 'line', id)) as { name_ko?: string } | null;
    const r = await this.svc.apply(p, ops, opts, `${line?.name_ko ?? id} 편집`);
    return {
      line_id: id,
      changeset_id: r.changeset_id,
      data_version: r.data_version,
      dry_run: opts.dry_run,
      ops: r.results.map((x, i) => ({
        op: x.op,
        entity_type: ops[i]?.entity_type ?? null,
        entity_id: x.entity_id,
        changed: x.changed,
      })),
    };
  }

  @Put('lines/:id/stations')
  @RequireScope('admin:write')
  async replaceLineStations(
    @Param('id') id: string,
    @Body() body: unknown,
    @Query() query: Q,
    @CurrentPrincipal() p: Principal,
  ) {
    const input = lineStationsPutSchema.parse(body ?? {});
    const opts = writeOptionsSchema.parse(query);
    const ops = await this.svc.planLineStationOps(id, input.items);
    if (!ops.length) {
      const items = await this.svc.lineStations(id);
      return { line_id: id, changeset_id: null, data_version: null, dry_run: opts.dry_run, ops: [], items };
    }
    const r = await this.svc.apply(p, ops, opts, `정거장 목록 교체 ${id}`);
    return {
      line_id: id,
      changeset_id: r.changeset_id,
      data_version: r.data_version,
      dry_run: opts.dry_run,
      ops: r.results.map((x) => ({ seq: x.seq, op: x.op, entity_id: x.entity_id, changed: x.changed })),
      items: opts.dry_run ? null : await this.svc.lineStations(id),
    };
  }
}
