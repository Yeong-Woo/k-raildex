/**
 * train-timetable 수집기: 코레일 KTX·일반열차 시간표 · 운행정보(코레일·표준데이터) · 서울교통공사 시각표 → 시간표 판·열차 운행·정차
 * (docs/design/service-timetable-redesign.md ST-3~ST-36, docs/03-data-model.md 4-17-1절).
 * - 기본은 미리 보기(dry-run, ST-34): 한 트랜잭션에서 넣고 refresh_trip_path() 뒤 뷰를 읽어 보고서를 만든 다음 ROLLBACK.
 *   실행 기록(ingest.run)도 남기지 않는다.
 * - --apply: ingest.run 을 열고 같은 트랜잭션을 COMMIT(운행정보 반영 보류 중에는 쓰지 않는다 — 사용자 허락 뒤).
 * - 판 id `tte-<운영기관 id 에서 op- 뗀 것>-<범위(_ → -)>-<yyyymmdd>`. 표준데이터는 노선코드의 운영기관별로 판을 나눈다.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Queryable } from '@k-raildex/domain';
import type { RunTrigger } from '../core/run';
import { withRun } from '../core/run';
import type { ImportResult } from '../timetable/tago';
import { buildTrips, type BuildOptions } from './build';
import type { ParsedFile, TrainFormat } from './model';
import { loadTrainNetwork, StopResolver } from './network';
import { parseIntercityGrids, parseKtxGrids, readXlsxGrids } from './parse-matrix';
import { parseOpsXlsx } from './parse-ops';
import { parseSeoulCsv } from './parse-seoul';
import { editionReport } from './report';
import { refreshTripPath, writeEditionNoTx, type EditionInput, type TrainWriteStats } from './writer';

export const TRAIN_TASK = 'train-timetable';

/** 코레일(KTX·일반열차·광역 운행정보의 열차, 서울교통공사 자료의 K 열차) */
const KORAIL = 'op-korail';

interface FormatDefaults {
  scope: string;
  operator: string;
  basis: 'revision' | 'data_as_of';
}
const DEFAULTS: Record<TrainFormat, FormatDefaults> = {
  ktx: { scope: 'korail_ktx', operator: KORAIL, basis: 'revision' },
  intercity: { scope: 'korail_intercity', operator: KORAIL, basis: 'revision' },
  ops: { scope: 'korail_metro', operator: KORAIL, basis: 'data_as_of' },
  seoul: { scope: 'seoul_metro', operator: 'op-seoul-metro', basis: 'data_as_of' },
};

/** 자료 종류(계통 대응표 service_source_route.dataset_key) */
export function datasetKeyOf(format: TrainFormat, scope: string): string {
  if (format === 'ktx') return 'korail_ktx_timetable';
  if (format === 'intercity') return 'korail_intercity_timetable';
  if (format === 'seoul') return 'seoul_metro_timetable';
  return scope === 'kric_std_ops' ? 'kric_std_ops' : 'korail_metro_ops';
}

export const editionId = (operatorId: string, scope: string, validFrom: string): string =>
  `tte-${operatorId.replace(/^op-/, '')}-${scope.replace(/_/g, '-')}-${validFrom.replace(/-/g, '')}`;

/** 파일 이름의 날짜: "2026.11.1" · "20260914" → YYYY-MM-DD */
export function dateFromName(name: string): string | null {
  const a = /(20\d{2})\.(\d{1,2})\.(\d{1,2})/.exec(name);
  if (a) return `${a[1]}-${a[2]!.padStart(2, '0')}-${a[3]!.padStart(2, '0')}`;
  const b = /(20\d{2})(\d{2})(\d{2})/.exec(name);
  return b ? `${b[1]}-${b[2]}-${b[3]}` : null;
}

export interface TrainRunOptions {
  format: TrainFormat;
  file: string;
  sourceId: string;
  scope?: string;
  validFrom?: string;
  validBasis?: 'revision' | 'data_as_of';
  operatorId?: string;
  /** 보고서 경로: .md 파일(판이 하나일 때) 또는 디렉터리(<판 id>.md) */
  report?: string;
  apply?: boolean;
  trigger?: RunTrigger;
  log?: (m: string) => void;
  /** 이미 읽은 자료(시험용) */
  parsed?: ParsedFile;
}

export async function parseTrainFile(format: TrainFormat, file: string): Promise<ParsedFile> {
  if (format === 'ktx') return parseKtxGrids(await readXlsxGrids(file));
  if (format === 'intercity') return parseIntercityGrids(await readXlsxGrids(file));
  if (format === 'ops') return parseOpsXlsx(file);
  return parseSeoulCsv(file);
}

function titleOf(
  format: TrainFormat,
  scope: string,
  validFrom: string,
  dataAsOf: string | null,
  opName: string,
): string {
  const d = validFrom.replace(/^(\d{4})-0?(\d+)-0?(\d+)$/, '$1.$2.$3');
  if (format === 'ktx') return `KTX 시간표 ${d} 개정`;
  if (format === 'intercity') return `일반열차 시간표 ${d} 개정`;
  if (format === 'seoul') return `서울교통공사 도시철도 열차운행시각표 (${dataAsOf ?? validFrom})`;
  if (scope === 'kric_std_ops') return `전국 표준데이터 운행정보 — ${opName} (기준일 ${dataAsOf ?? validFrom})`;
  return `${opName} 도시광역철도 운행정보 (기준일 ${dataAsOf ?? validFrom})`;
}

export interface TrainImportResult extends ImportResult {
  reports: { id: string; markdown: string; summary: Record<string, unknown> }[];
}

export async function runTrainTimetable(db: Queryable, opts: TrainRunOptions): Promise<TrainImportResult> {
  const log = opts.log ?? (() => {});
  const fmt = opts.format;
  const d = DEFAULTS[fmt];
  const scope = opts.scope ?? d.scope;
  if (!/^[a-z0-9_]+$/.test(scope)) throw new Error(`범위 이름은 [a-z0-9_]: ${scope}`);
  const datasetKey = datasetKeyOf(fmt, scope);
  const params = {
    format: fmt,
    file: opts.file,
    source_id: opts.sourceId,
    scope,
    valid_from: opts.validFrom ?? null,
    operator_id: opts.operatorId ?? null,
    apply: !!opts.apply,
  };
  return withRun(db, TRAIN_TASK, { trigger: opts.trigger, params, dryRun: !opts.apply }, async (run) => {
    const net = await loadTrainNetwork(db);
    if (!net.sources.has(opts.sourceId)) throw new Error(`출처가 없음: ${opts.sourceId}`);
    const operatorId = opts.operatorId ?? d.operator;
    if (!net.operators.has(operatorId)) throw new Error(`운영기관이 없음: ${operatorId}`);
    log(`${fmt} 자료 읽는 중: ${opts.file}`);
    const parsed = opts.parsed ?? (await parseTrainFile(fmt, opts.file));
    log(`조각 ${parsed.pieces.length}`);
    const bo: BuildOptions = {
      format: fmt,
      datasetKey,
      operatorId,
      splitByOperator: fmt === 'ops' && scope === 'kric_std_ops',
      foreignPrefixes: fmt === 'seoul' ? { K: KORAIL } : undefined,
      defaultClassName: 'KTX',
    };
    const built = buildTrips(parsed, net, bo);
    const nameDate = dateFromName(basename(opts.file));
    const editions = built.map((b) => {
      const validFrom =
        opts.validFrom ??
        (fmt === 'ktx' || fmt === 'intercity' || fmt === 'seoul' ? nameDate : b.data_as_of) ??
        b.data_as_of ??
        nameDate;
      if (!validFrom) throw new Error(`판 시작일을 정할 수 없음 — --valid-from YYYY-MM-DD 를 주세요(${b.operator_id})`);
      const dataAsOf = b.data_as_of ?? (fmt === 'seoul' ? (nameDate ?? validFrom) : null);
      const ed: EditionInput = {
        id: editionId(b.operator_id, scope, validFrom),
        operator_id: b.operator_id,
        scope,
        valid_from: validFrom,
        valid_basis: opts.validBasis ?? d.basis,
        data_as_of: dataAsOf,
        title: titleOf(fmt, scope, validFrom, dataAsOf, net.operators.get(b.operator_id) ?? b.operator_id),
        source_id: opts.sourceId,
        note: null,
      };
      return { ed, b };
    });
    const resolver = new StopResolver(net);
    const writes: TrainWriteStats[] = [];
    const reports: { id: string; markdown: string; summary: Record<string, unknown> }[] = [];
    await db.query('BEGIN');
    try {
      for (const { ed, b } of editions) {
        log(`판 ${ed.id}: 열차 ${b.trips.length} 넣는 중`);
        writes.push(await writeEditionNoTx(db, ed, b.trips, opts.apply ? run.id : null));
      }
      log('운행 경로 갱신(refresh_trip_path)');
      await refreshTripPath(db);
      for (const [i, { ed, b }] of editions.entries()) {
        const r = await editionReport({
          db,
          edition: ed,
          built: b,
          net,
          resolver,
          format: fmt,
          write: writes[i]!,
          dryRun: !opts.apply,
          file: opts.file,
          parseMeta: parsed.meta,
          parseWarnings: parsed.warnings,
        });
        reports.push({ id: ed.id, ...r });
      }
      await db.query(opts.apply ? 'COMMIT' : 'ROLLBACK');
    } catch (e) {
      await db.query('ROLLBACK').catch(() => {});
      throw e;
    }
    const files: string[] = [];
    if (opts.report) {
      const single = opts.report.endsWith('.md') && reports.length === 1;
      for (const r of reports) {
        const path = single ? opts.report : join(opts.report, `${r.id}.md`);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, r.markdown + '\n');
        files.push(path);
      }
    }
    run.log.push(
      `# ${TRAIN_TASK} ${opts.apply ? `run ${run.id}` : '(dry-run — 되돌림)'}`,
      '',
      `- ${fmt} ${opts.file} → 판 ${editions.length}`,
      ...reports.map((r) => `- ${r.id}: ${JSON.stringify(r.summary)}`),
      ...files.map((f) => `- 보고서: ${f}`),
    );
    return {
      stats: {
        format: fmt,
        scope,
        dry_run: !opts.apply,
        pieces: parsed.pieces.length,
        editions: reports.map((r) => r.summary),
        write: writes,
        reports: files,
      },
      reports,
    };
  });
}
