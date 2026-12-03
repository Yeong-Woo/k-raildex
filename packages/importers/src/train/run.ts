/**
 * train-timetable 수집기: 코레일 KTX·일반열차 시간표 · 운행정보(코레일·표준데이터) · 서울교통공사 시각표 → 시간표 판·열차 운행·정차
 * (docs/design/service-timetable-redesign.md ST-3~ST-36, docs/spec/03-data-model.md 4-17-1절).
 * - 기본은 미리 보기(dry-run, ST-34): 한 트랜잭션에서 넣고 refresh_trip_path() 뒤 뷰를 읽어 보고서를 만든 다음 ROLLBACK.
 *   실행 기록(ingest.run)도 남기지 않는다.
 * - --apply: ingest.run 을 열고 같은 트랜잭션을 COMMIT(운행정보 반영 보류 중에는 쓰지 않는다 — 사용자 허락 뒤).
 * - 판 id `tte-<운영기관 id 에서 op- 뗀 것>-<범위(_ → -)>-<yyyymmdd>`. 표준데이터는 노선코드의 운영기관별로 판을 나눈다.
 *   판 운영기관 = 자료를 낸 곳, 열차 운영기관 = 열차번호 접두의 번호대 운영기관(ST-42, build.ts).
 * - 표준데이터(kric_std_ops): 기관별 판의 완전성(옛 역별 시간표 대조, ST-43)이 기준 미만이거나 코레일 부분이면 그 판은 쓰지 않는다
 *   (미리 보기·--apply 같은 규칙, completeness.ts).
 * - --propose-aliases: 트랜잭션이 끝난 뒤 못 푼·접두 일치 원문 역명의 정거장 원문 이름 별칭 제안을 draft 로 제출(ST-39, aliases.ts).
 */
import { parseKorailDiagramFiles } from './parse-korail-diagram';
import { parseKorailTourFile } from './parse-korail-tour';
import { parseKricStationFile } from './parse-kric';
import { parseOperatorFiles, type OperatorFormat } from './parse-operator';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ensureServiceUser, type Queryable } from '@k-raildex/domain';
import type { RunTrigger } from '../core/run';
import { withRun } from '../core/run';
import type { ImportResult } from '../core/run';
import { aliasReportMarkdown, proposeSourceRawAliases, type AliasProposalResult } from './aliases';
import { buildTrips, type BuildOptions } from './build';
import { completenessMarkdown, DEFAULT_MIN_COMPLETENESS, stdCompleteness, type Completeness } from './completeness';
import type { ParsedFile, TrainFormat } from './model';
import { loadTrainNetwork, StopResolver } from './network';
import { parseIntercityGrids, parseKtxGrids, readXlsxGrids } from './parse-matrix';
import { parseOpsXlsx } from './parse-ops';
import { parseSeoulCsv } from './parse-seoul';
import { editionReport } from './report';
import { refreshTripPath, writeEditionNoTx, type EditionInput, type TrainWriteStats } from './writer';

export const TRAIN_TASK = 'train-timetable';

/** 코레일(KTX·일반열차·광역 운행정보 판의 운영기관) */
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

/** 자료 종류(운행 노선 대응표 service_source_route.dataset_key) */
export function datasetKeyOf(format: TrainFormat, scope: string): string {
  if (format === 'ktx') return 'korail_ktx_timetable';
  if (format === 'intercity') return 'korail_intercity_timetable';
  if (format === 'seoul') return 'seoul_metro_timetable';
  // 코레일 운행정보만 코레일 노선 묶음 코드, 그 밖(표준데이터·기관 파일)은 노선코드 대응표
  if (scope === 'korail_metro_diagram') return 'korail_metro_diagram';
  if (scope === 'korail_tourist') return 'korail_tourist_timetable';
  if (scope === 'kric_station') return 'kric_station_timetable';
  return scope === 'korail_metro' ? 'korail_metro_ops' : 'kric_std_ops';
}

/** 운영기관 파일·API 원문 형식(parse-operator) — 수집기 안에서는 ops 형식으로 다룬다 */
type FileFormat = OperatorFormat | 'korail_diagram' | 'korail_tour' | 'kric_station';
const OPERATOR_FORMATS: Record<FileFormat, FormatDefaults & { title: string }> = {
  // 레일포털 역사별 운행시각표(2026-12-04): 판은 운행 노선 대응표의 운영기관별로 나뉜다(표준데이터와 같이) — 판 운영기관 기본값은 쓰이지 않는다
  kric_station: {
    scope: 'kric_station',
    operator: KORAIL,
    basis: 'data_as_of',
    title: '레일포털 역사별 운행시각표',
  },
  korail_tour: {
    scope: 'korail_tourist',
    operator: KORAIL,
    basis: 'revision',
    title: '한국철도공사 관광열차 시각표',
  },
  korail_diagram: {
    scope: 'korail_metro_diagram',
    operator: KORAIL,
    basis: 'revision',
    title: '한국철도공사 광역전철 시간표(노선별 파일)',
  },
  incheon: {
    scope: 'incheon_transit',
    operator: 'op-incheon-transit',
    basis: 'data_as_of',
    title: '인천교통공사 1호선 열차운행시각표',
  },
  daegu: {
    scope: 'daegu_transit',
    operator: 'op-daegu-transit',
    basis: 'data_as_of',
    title: '대구교통공사 열차시각표',
  },
  busan: {
    scope: 'busan_transit',
    operator: 'op-busan-transit',
    basis: 'data_as_of',
    title: '부산교통공사 열차시각표(오픈 API)',
  },
};
const isOperatorFormat = (f: string): f is FileFormat => f in OPERATOR_FORMATS;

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
  format: TrainFormat | FileFormat;
  file: string;
  sourceId: string;
  scope?: string;
  validFrom?: string;
  validBasis?: 'revision' | 'data_as_of';
  operatorId?: string;
  /** 보고서 경로: .md 파일(판이 하나일 때) 또는 디렉터리(<판 id>.md) */
  report?: string;
  apply?: boolean;
  /** 못 푼·접두 일치 원문 역명 → 정거장 source_raw 별칭 제안 draft 제출(ST-39) */
  proposeAliases?: boolean;
  /** 표준데이터 기관별 판 완전성 기준(0~1, 기본 0.9 — ST-43) */
  minCompleteness?: number;
  /** 이 운영기관의 판만 넣는다(표준데이터처럼 기관별로 판이 나뉘는 자료 — 나머지는 건너뜀으로 보고) */
  onlyOperators?: string[];
  trigger?: RunTrigger;
  log?: (m: string) => void;
  /** 이미 읽은 자료(시험용) */
  parsed?: ParsedFile;
}

export async function parseTrainFile(format: TrainFormat, file: string, scope?: string): Promise<ParsedFile> {
  if (format === 'ktx') return parseKtxGrids(await readXlsxGrids(file));
  if (format === 'intercity') return parseIntercityGrids(await readXlsxGrids(file));
  // 코레일 운행정보는 통과 정거장을 도착 = 출발로 싣는다(표준데이터는 기관마다 달라 적용하지 않음)
  if (format === 'ops') return parseOpsXlsx(file, { passByEqualTimes: (scope ?? 'korail_metro') === 'korail_metro' });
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
  const opFmt = isOperatorFormat(opts.format) ? OPERATOR_FORMATS[opts.format] : null;
  const fmt: TrainFormat = isOperatorFormat(opts.format) ? 'ops' : opts.format;
  const d = opFmt ?? DEFAULTS[fmt];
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
    propose_aliases: !!opts.proposeAliases,
    min_completeness: opts.minCompleteness ?? null,
  };
  return withRun(db, TRAIN_TASK, { trigger: opts.trigger, params, dryRun: !opts.apply }, async (run) => {
    const net = await loadTrainNetwork(db);
    if (!net.sources.has(opts.sourceId)) throw new Error(`출처가 없음: ${opts.sourceId}`);
    const operatorId = opts.operatorId ?? d.operator;
    if (!net.operators.has(operatorId)) throw new Error(`운영기관이 없음: ${operatorId}`);
    log(`${fmt} 자료 읽는 중: ${opts.file}`);
    const parsed =
      opts.parsed ??
      (opts.format === 'korail_diagram'
        ? await parseKorailDiagramFiles(opts.file)
        : opts.format === 'korail_tour'
          ? await parseKorailTourFile(opts.file)
          : opts.format === 'kric_station'
            ? parseKricStationFile(opts.file)
            : isOperatorFormat(opts.format)
              ? parseOperatorFiles(opts.format, opts.file)
              : await parseTrainFile(fmt, opts.file, scope));
    log(`조각 ${parsed.pieces.length}`);
    const bo: BuildOptions = {
      format: fmt,
      datasetKey,
      operatorId,
      splitByOperator: fmt === 'ops' && (scope === 'kric_std_ops' || scope === 'kric_station'),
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
        title: opFmt
          ? scope === 'kric_station'
            ? `${opFmt.title} — ${net.operators.get(b.operator_id) ?? b.operator_id} (기준일 ${dataAsOf ?? validFrom})`
            : `${opFmt.title} (기준일 ${dataAsOf ?? validFrom})`
          : titleOf(fmt, scope, validFrom, dataAsOf, net.operators.get(b.operator_id) ?? b.operator_id),
        source_id: opts.sourceId,
        note: null,
      };
      return { ed, b };
    });
    // 표준데이터 완전성(ST-43): 기준 미만·코레일 부분 판은 쓰지 않는다
    const minRatio = opts.minCompleteness ?? DEFAULT_MIN_COMPLETENESS;
    const completeness = new Map<string, Completeness>();
    if (scope === 'kric_std_ops')
      for (const { ed, b } of editions) completeness.set(ed.id, stdCompleteness(b, net, minRatio));
    const only = opts.onlyOperators?.length ? new Set(opts.onlyOperators) : null;
    const notChosen = (b: { operator_id: string }) => (only ? !only.has(b.operator_id) : false);
    for (const { ed, b } of editions) {
      const c = completeness.get(ed.id);
      if (notChosen(b) && c && !c.skip) c.skip = '고르지 않은 운영기관(--operators)';
    }
    const skipped = editions.filter(({ ed, b }) => completeness.get(ed.id)?.skip || notChosen(b));
    const used = editions.filter((e) => !skipped.includes(e));
    for (const { ed } of skipped)
      log(`판 ${ed.id}: 건너뜀 — ${completeness.get(ed.id)?.skip ?? '고르지 않은 운영기관(--operators)'}`);
    const resolver = new StopResolver(net);
    const writes: TrainWriteStats[] = [];
    const reports: { id: string; markdown: string; summary: Record<string, unknown> }[] = [];
    await db.query('BEGIN');
    try {
      for (const { ed, b } of used) {
        log(`판 ${ed.id}: 열차 ${b.trips.length} 넣는 중`);
        writes.push(await writeEditionNoTx(db, ed, b.trips, opts.apply ? run.id : null));
      }
      log('운행 경로 갱신(refresh_trip_path)');
      await refreshTripPath(db);
      for (const [i, { ed, b }] of used.entries()) {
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
        const c = completeness.get(ed.id);
        if (c) {
          r.markdown += '\n' + completenessMarkdown(c, minRatio);
          r.summary.completeness = c.internal.coverage;
        }
        reports.push({ id: ed.id, ...r });
      }
      for (const { ed, b } of skipped) {
        const c = completeness.get(ed.id);
        if (!c) {
          reports.push({
            id: ed.id,
            markdown: `# 열차 시간표 판 미리 보기 — ${ed.id}\n\n> **건너뜀** — 고르지 않은 운영기관(--operators).\n`,
            summary: { edition: ed.id, trips: b.trips.length, skipped: '고르지 않은 운영기관(--operators)' },
          });
          continue;
        }
        reports.push({
          id: ed.id,
          markdown: [
            `# 열차 시간표 판 미리 보기 — ${ed.id}`,
            '',
            `> **건너뜀** — ${c.skip}. 이 판은 넣지 않는다(${opts.apply ? '--apply' : 'dry-run'}).`,
            '',
            `- 제목: ${ed.title}`,
            `- 자료 조각 ${b.diag.pieces} → 열차 운행 ${b.trips.length}`,
            '',
            completenessMarkdown(c, minRatio),
          ].join('\n'),
          summary: { edition: ed.id, trips: b.trips.length, skipped: c.skip, completeness: c.internal.coverage },
        });
      }
      await db.query(opts.apply ? 'COMMIT' : 'ROLLBACK');
    } catch (e) {
      await db.query('ROLLBACK').catch(() => {});
      throw e;
    }
    // 별칭 제안(ST-39) — 트랜잭션 밖(submitDraft 가 스스로 연다). 건너뛴 판은 넣지 않는다
    let aliases: AliasProposalResult | null = null;
    if (opts.proposeAliases && used.length) {
      aliases = await proposeSourceRawAliases(db, {
        datasetKey,
        sourceId: opts.sourceId,
        editionIds: used.map(({ ed }) => ed.id),
        unresolved: used.map(({ b }) => b.diag.unresolved),
        prefix: used.map(({ b }) => b.diag.prefix),
        net,
        submit: true,
        authorId: await ensureServiceUser(db, 'system', TRAIN_TASK),
      });
      log(
        `별칭 제안: draft ${aliases.changeset_id ?? '(없음)'} — op ${aliases.ops.length}, 수기 확인 필요 ${aliases.manual.length}, 건너뜀 ${aliases.skipped.length}`,
      );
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
      if (aliases) {
        const md = aliasReportMarkdown(aliases, true);
        const path = single ? opts.report : join(opts.report, `aliases-${datasetKey}.md`);
        mkdirSync(dirname(path), { recursive: true });
        if (single) writeFileSync(path, reports[0]!.markdown + '\n\n' + md + '\n');
        else {
          writeFileSync(path, md + '\n');
          files.push(path);
        }
      }
    }
    run.log.push(
      `# ${TRAIN_TASK} ${opts.apply ? `run ${run.id}` : '(dry-run — 되돌림)'}`,
      '',
      `- ${fmt} ${opts.file} → 판 ${editions.length}${skipped.length ? `(건너뜀 ${skipped.length})` : ''}`,
      ...reports.map((r) => `- ${r.id}: ${JSON.stringify(r.summary)}`),
      ...files.map((f) => `- 보고서: ${f}`),
      ...(aliases
        ? [
            `- 별칭 제안 draft ${aliases.changeset_id ?? '(없음)'}: op ${aliases.ops.length} · 수기 확인 필요 ${aliases.manual.map((d) => d.raw).join(', ') || '없음'}`,
          ]
        : []),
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
        skipped_editions: skipped.map(({ ed }) => ({
          id: ed.id,
          reason: completeness.get(ed.id)?.skip ?? '고르지 않은 운영기관(--operators)',
        })),
        aliases: aliases
          ? {
              changeset_id: aliases.changeset_id,
              ops: aliases.ops.length,
              names: aliases.ops.reduce((a, o) => a + o.names.length, 0),
              manual: aliases.manual.map((d) => d.raw),
              skipped: aliases.skipped.length,
            }
          : null,
      },
      reports,
    };
  });
}
