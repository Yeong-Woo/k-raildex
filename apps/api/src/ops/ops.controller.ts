/**
 * 운영 API(docs/spec/04-api.md 4-3절): 작업 목록·상세·요청, 운영 상태(대시보드 배너), 전체 검증, 원본 재다운로드, 설정(에이전트 예산).
 * 처리 로직은 도메인 ops.ts·ops-refetch.ts. app_setting·document 행은 개체가 아니라 변경 묶음을 남기지 않는다.
 */
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Res } from '@nestjs/common';
import {
  DomainError,
  getAgentBudget,
  getDocument,
  getJob,
  IMPORTER_TASK_LIST,
  JOB,
  lastValidation,
  listJobs,
  listSettings,
  opsStatus,
  OSM_OBJECT_CATEGORIES,
  OSM_RELATION_STATE_FILTERS,
  osmObject,
  osmObjects,
  osmLinkCandidates,
  osmRunChanges,
  osmRuns,
  type OsmObjectCategory,
  refetchDocument,
  setAgentBudget,
  validateAll,
  type JobQueue,
  type ObjectStore,
} from '@k-raildex/domain';
import type { FastifyReply } from 'fastify';
import { CurrentPrincipal, RequireScope, type Principal } from '../auth/principal';
import { ApiError } from '../common/errors';
import { z } from 'zod';
import { boolParam, offsetParam } from '../common/http';
import { DbService } from '../db/db.service';
import { JOB_QUEUE, OBJECT_STORE } from '../tokens';
import { jobRequestSchema, RUNNABLE_JOBS, type JobRequest } from './job-request';

const osmObjectsQuery = z.object({
  category: z.enum(OSM_OBJECT_CATEGORIES),
  q: z.string().optional(),
  kind: z.string().optional(),
  match: z.enum(['matched', 'unmatched']).optional(),
  state: z.enum(OSM_RELATION_STATE_FILTERS).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: offsetParam,
}) satisfies z.ZodType<{ category: OsmObjectCategory }>;
const osmCandidatesQuery = z.object({
  type: z.enum(['line_station', 'facility', 'line', 'plan']).optional(),
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(30).optional(),
});

type Q = Record<string, string | undefined>;

/** 동기 전체 검증을 허용하는 최대 활성 개체 수(그보다 크면 작업으로 보낸다) */
const SYNC_VALIDATE_MAX_ENTITIES = 50_000;

@Controller('v1/admin')
export class OpsController {
  constructor(
    @Inject(DbService) private readonly dbs: DbService,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  // -------------------------------------------------------------------------
  // 작업
  // -------------------------------------------------------------------------

  @Get('jobs')
  @RequireScope('admin:read')
  async list(@Query() q: Q) {
    return listJobs(this.dbs.db, q);
  }

  /** 실행 양식용: 보낼 수 있는 작업과 수집기 과제(정적 목록 — api 는 importers 에 의존하지 않는다) */
  @Get('jobs/importer-tasks')
  @RequireScope('admin:read')
  importerTasks() {
    return { items: IMPORTER_TASK_LIST, jobs: RUNNABLE_JOBS };
  }

  @Get('jobs/:id')
  @RequireScope('admin:read')
  async get(@Param('id') id: string) {
    return getJob(this.dbs.db, id);
  }

  @Post('jobs')
  @HttpCode(202)
  @RequireScope('admin:write')
  async send(@Body() body: unknown) {
    const req = jobRequestSchema.parse(body ?? {});
    if (req.name === JOB.docTextExtract || req.name === JOB.docPageImages) {
      const doc = await getDocument(this.dbs.db, req.data.document_id);
      if (doc.mime !== 'application/pdf')
        throw new DomainError('validation', `PDF 만 처리할 수 있음(${doc.mime})`, {
          violations: [{ rule: 'mime', path: 'data.document_id', message: 'application/pdf 만' }],
        });
    }
    const id = await this.sendJob(req);
    // stately 큐(파생 갱신·검증·정리)는 이미 대기 중이면 null — 그 작업에 합쳐진다
    return { name: req.name, id, deduplicated: id === null };
  }

  private sendJob(req: JobRequest): Promise<string | null> {
    switch (req.name) {
      case JOB.refreshDerived:
        return this.jobs.send(req.name, { reason: req.data.reason ?? 'admin' });
      case JOB.importerRun:
        return this.jobs.send(req.name, { task: req.data.task, options: { trigger: 'manual', ...req.data.options } });
      case JOB.validateAll:
        return this.jobs.send(req.name, { reason: req.data.reason ?? 'admin' });
      case JOB.docTextExtract:
        return this.jobs.send(req.name, req.data);
      case JOB.docPageImages:
        return this.jobs.send(req.name, req.data);
      case JOB.cleanupApiCalls:
        return this.jobs.send(req.name, req.data);
    }
  }

  // -------------------------------------------------------------------------
  // OSM 수집(관리 앱 [OSM 수집], 2026-11-30)
  // -------------------------------------------------------------------------

  /** osm-rail 실행 목록(진행 상황·요약·바뀐 점 수) + 대기 중인 수집 작업 */
  @Get('osm/runs')
  @RequireScope('admin:read')
  async osmRuns(@Query() q: Q) {
    const runs = await osmRuns(this.dbs.db, q.limit ? Number(q.limit) : 20);
    const pending = await listJobs(this.dbs.db, { name: JOB.importerRun, state: 'pending', limit: '20' });
    const queued = pending.items.filter(
      (j) => (j.data as { task?: string } | null)?.task === 'osm-rail' && j.state !== 'active',
    );
    return { ...runs, queued: queued.map((j) => ({ id: j.id, state: j.state, created_at: j.created_at })) };
  }

  /** 한 실행의 바뀐 점(표 + 전·후 모양 GeoJSON, ODbL) */
  @Get('osm/runs/:id/changes')
  @RequireScope('admin:read')
  async osmRunChanges(@Param('id') id: string, @Query() q: Q) {
    const n = Number(id);
    if (!Number.isSafeInteger(n)) throw new DomainError('validation', `실행 id 오류: ${id}`);
    return osmRunChanges(this.dbs.db, n, q.kind || null);
  }

  /** OSM 객체 둘러보기(역·철도 노선·시설, 읽기 전용): q·kind·match(matched·unmatched)·state(노선만)·limit(≤200)·offset */
  @Get('osm/objects/:category')
  @RequireScope('admin:read')
  async osmObjects(@Param('category') category: string, @Query() query: Q) {
    const q = osmObjectsQuery.parse({ ...query, category });
    return osmObjects(this.dbs.db, q);
  }

  /** OSM 객체와 연결할 우리 개체 후보(type = station·facility·line·plan, q = 이름 검색). 쓰기는 개체 PATCH { osm_map } */
  @Get('osm/objects/:category/:ref/candidates')
  @RequireScope('admin:read')
  async osmLinkCandidates(@Param('category') category: string, @Param('ref') ref: string, @Query() query: Q) {
    const q = osmCandidatesQuery.parse(query);
    return osmLinkCandidates(this.dbs.db, z.enum(OSM_OBJECT_CATEGORIES).parse(category), ref, q);
  }

  /** OSM 객체 하나: 태그·대응 개체·철도 노선 구성 선로 + 지도 GeoJSON(ODbL) */
  @Get('osm/objects/:category/:ref')
  @RequireScope('admin:read')
  async osmObject(@Param('category') category: string, @Param('ref') ref: string) {
    return osmObject(this.dbs.db, z.enum(OSM_OBJECT_CATEGORIES).parse(category), ref);
  }

  /** OSM 다시 받기(Overpass 실시간) — 이미 실행·대기 중이면 거절 */
  @Post('osm/runs')
  @HttpCode(202)
  @RequireScope('admin:write')
  async osmRun() {
    const runs = await osmRuns(this.dbs.db, 1);
    const pending = await listJobs(this.dbs.db, { name: JOB.importerRun, state: 'pending', limit: '20' });
    const busy =
      runs.items[0]?.status === 'running' ||
      pending.items.some((j) => (j.data as { task?: string } | null)?.task === 'osm-rail');
    if (busy) throw new DomainError('invalid_state', 'OSM 수집이 이미 실행 중이거나 대기 중입니다');
    const jobId = await this.jobs.send(
      JOB.importerRun,
      { task: 'osm-rail', options: { trigger: 'manual', live: true } },
      { singletonKey: 'osm-rail' },
    );
    return { job: JOB.importerRun, job_id: jobId, deduplicated: jobId === null };
  }

  /** 대시보드 배너(Q64 C): 24시간 실패·마지막 백업·큐 길이 */
  @Get('ops/status')
  @RequireScope('admin:read')
  async status() {
    return opsStatus(this.dbs.db);
  }

  // -------------------------------------------------------------------------
  // 전체 검증
  // -------------------------------------------------------------------------

  @Post('validate-all')
  @HttpCode(202)
  @RequireScope('admin:write')
  async validate(@Query() q: Q, @Res({ passthrough: true }) reply: FastifyReply) {
    const sync = boolParam.parse(q.sync);
    if (!sync) {
      const id = await this.jobs.send(JOB.validateAll, { reason: 'admin' });
      return { job: JOB.validateAll, job_id: id, deduplicated: id === null };
    }
    const { rows } = await this.dbs.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM entity WHERE deleted_at IS NULL`,
    );
    if ((rows[0]?.n ?? 0) > SYNC_VALIDATE_MAX_ENTITIES)
      throw new ApiError(
        409,
        'too_large',
        `개체가 ${SYNC_VALIDATE_MAX_ENTITIES}개를 넘어 동기 검증을 하지 않음 — sync 없이 작업으로 보내세요`,
      );
    const result = await this.dbs.withClient((c) => validateAll(c));
    void reply.status(200);
    return result;
  }

  @Get('validate-all/last')
  @RequireScope('admin:read')
  async lastValidate(@Res({ passthrough: true }) reply: FastifyReply) {
    const r = await lastValidation(this.dbs.db);
    // 아직 돌린 적이 없으면 204(본문 없음) — 오류가 아니다(품질 검토 A-5: 404 는 브라우저 콘솔에 오류로 남았다)
    if (!r) return void reply.status(204);
    return r;
  }

  // -------------------------------------------------------------------------
  // 원본 재다운로드(Q76)
  // -------------------------------------------------------------------------

  @Post('documents/:id/refetch')
  @HttpCode(200)
  @RequireScope('admin:write')
  async refetch(@Param('id') id: string, @CurrentPrincipal() p: Principal) {
    let r;
    try {
      r = await this.dbs.withClient((c) => refetchDocument(c, this.store, id, { author_id: p.userId }));
    } catch (e) {
      // 원본 서버 쪽 실패(응답 오류·시간 초과)는 502, 요청·문서 문제(scheme·크기·종류)는 422
      const rule = e instanceof DomainError ? e.details.violations?.[0]?.rule : undefined;
      if (rule === 'refetch.http' || rule === 'refetch.timeout')
        throw new ApiError(502, 'bad_gateway', (e as Error).message, {
          details: e instanceof DomainError ? e.details.violations : undefined,
        });
      throw e;
    }
    let jobId: string | null = null;
    if (r.changed && r.document.mime === 'application/pdf')
      jobId = await this.jobs.send(JOB.docTextExtract, { document_id: r.document.id });
    return { ...r, text_extract_job_id: jobId };
  }

  // -------------------------------------------------------------------------
  // 설정
  // -------------------------------------------------------------------------

  @Get('settings')
  @RequireScope('admin:read')
  async settings() {
    return listSettings(this.dbs.db);
  }

  @Get('settings/agent-budget')
  @RequireScope('admin:read')
  async agentBudget() {
    return getAgentBudget(this.dbs.db);
  }

  @Put('settings/agent-budget')
  @RequireScope('admin:write')
  async putAgentBudget(@Body() body: unknown) {
    return setAgentBudget(this.dbs.db, body ?? {});
  }
}
