/**
 * 수집기 과제 목록 — CLI(`pnpm -F @k-raildex/importers run <task>`)와 worker 작업 `importer.run`({ task, options })이 함께 쓴다.
 */
import type { Queryable } from '@k-raildex/domain';
import { z } from 'zod';
import { EXT_TASK, runExtLoad } from './ext/load';
import { OSM_TASK, runOsmRail } from './osm/rail';
import type { ImportResult } from './core/run';
import { runTrainTimetable, TRAIN_TASK } from './train/run';

/** worker 큐 이름(pg-boss 큐 이름에는 ':' 를 못 쓴다) */
export const IMPORTER_JOB = 'importer.run';

export const ImporterOptionsSchema = z
  .object({
    fromRaw: z.string().min(1).optional(),
    /** ext-load: 파일 대신 원본 층(ext.raw_record)에서 다시 변환 */
    fromDb: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    trigger: z.enum(['schedule', 'manual', 'event']).optional(),
    /** osm-rail: Overpass 를 직접 부른다(기본은 --from-raw 추출 파일) */
    live: z.boolean().optional(),
    endpoint: z.url().optional(),
    /** train-timetable: 자료 형식·파일·출처(존재 확인)·범위·판 시작일·운영기관·보고서 경로. 기본 dry-run, apply 로만 반영 */
    format: z
      .enum([
        'ktx',
        'intercity',
        'ops',
        'seoul',
        'incheon',
        'daegu',
        'busan',
        'korail_diagram',
        'korail_tour',
        'kric_station',
      ])
      .optional(),
    file: z.string().min(1).optional(),
    sourceId: z.string().min(1).optional(),
    scope: z
      .string()
      .regex(/^[a-z0-9_]+$/)
      .optional(),
    validFrom: z.iso.date().optional(),
    validBasis: z.enum(['revision', 'data_as_of']).optional(),
    operatorId: z.string().min(1).optional(),
    report: z.string().min(1).optional(),
    apply: z.boolean().optional(),
    /** train-timetable: 원문 역명 → 정거장 source_raw 별칭 제안 draft(ST-39) */
    proposeAliases: z.boolean().optional(),
    /** train-timetable: 표준데이터 기관별 판 완전성 기준 0~1(기본 0.9, ST-43) */
    minCompleteness: z.number().min(0).max(1).optional(),
    onlyOperators: z.array(z.string()).optional(),
    /** ext-load: 이 데이터셋만 */
    onlyDatasets: z.array(z.string()).optional(),
  })
  .strict();
export type ImporterOptions = z.infer<typeof ImporterOptionsSchema>;

export const ImporterJobSchema = z.object({
  task: z.enum([OSM_TASK, TRAIN_TASK, EXT_TASK]),
  options: ImporterOptionsSchema.default({}),
});

export const IMPORTER_TASKS = [OSM_TASK, TRAIN_TASK, EXT_TASK] as const;

/** 과제 실행. db 는 단일 연결(트랜잭션을 연다) */
export async function runImporter(
  db: Queryable,
  task: string,
  options: ImporterOptions = {},
  log?: (m: string) => void,
): Promise<ImportResult> {
  const job = ImporterJobSchema.parse({ task, options });
  const o = job.options;
  switch (job.task) {
    case EXT_TASK:
      if (!o.fromRaw && !o.fromDb)
        throw new Error('ext-load: --from-raw <docs/raw-open-api/results/날짜> 또는 --from-db 가 필요하다');
      return runExtLoad(db, {
        fromRaw: o.fromRaw,
        fromDb: o.fromDb,
        only: o.onlyDatasets,
        dryRun: o.dryRun,
        trigger: o.trigger,
        log,
      });
    case OSM_TASK:
      return runOsmRail(db, {
        fromRaw: o.fromRaw,
        live: o.live,
        endpoint: o.endpoint,
        dryRun: o.dryRun,
        trigger: o.trigger,
        log,
      });
    case TRAIN_TASK:
      if (!o.format || !o.file || !o.sourceId)
        throw new Error(
          'train-timetable: --format ktx|intercity|ops|seoul|incheon|daegu|busan|korail_diagram|korail_tour|kric_station --file <경로> --source <src-id> 가 필요하다',
        );
      if (o.apply && o.dryRun) throw new Error('train-timetable: --apply 와 --dry-run 은 함께 쓸 수 없다');
      return runTrainTimetable(db, {
        format: o.format,
        file: o.file,
        sourceId: o.sourceId,
        scope: o.scope,
        validFrom: o.validFrom,
        validBasis: o.validBasis,
        operatorId: o.operatorId,
        report: o.report,
        apply: o.apply,
        proposeAliases: o.proposeAliases,
        minCompleteness: o.minCompleteness,
        onlyOperators: o.onlyOperators,
        trigger: o.trigger,
        log,
      });
  }
}
