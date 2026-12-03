/**
 * 수집기 CLI. DATABASE_URL 환경 변수.
 *   pnpm -F @k-raildex/importers importer train-timetable --format ktx|intercity|ops|seoul|incheon|daegu|busan|korail_diagram|korail_tour|kric_station --file <경로|디렉터리> --source <src-id>
 *       [--scope korail_ktx|…|kric_std_ops] [--valid-from YYYY-MM-DD] [--valid-basis revision|data_as_of] [--operator op-…]
 *       [--report <.md 파일|디렉터리>] [--apply]   — 기본은 미리 보기(트랜잭션 안에서 넣고 보고서 뒤 되돌림)
 *       [--propose-aliases]  — 못 푼·접두 일치 원문 역명의 정거장 원문 이름 별칭 제안을 draft 로 제출(반영 아님, ST-39)
 *       [--operators op-a,op-b]  — 기관별로 판이 나뉘는 자료에서 이 기관의 판만 넣는다
 *       [--min-completeness 0.9]  — 표준데이터 기관별 판 완전성 기준(자체 기준, ST-43)
 *   pnpm -F @k-raildex/importers run ext-load --from-raw docs/raw-open-api/results/<날짜> [--datasets id,id] [--dry-run]  — 외부 기준 자료(ext 스키마)
 *   pnpm -F @k-raildex/importers run ext-load --from-db [--datasets id,id] [--dry-run]  — 받은 파일 없이 원본 층에서 다시 변환(규칙을 고친 뒤)
 *   pnpm -F @k-raildex/importers run osm-rail [--from-raw <dir>(기본 LEGACY_ROOT/data/osm)] [--live [--endpoint <overpass>]] [--dry-run]
 * 실행 기록은 ingest.run(dry-run 은 기록하지 않음), 리포트(마크다운)는 표준 출력과 ingest.run.log.
 */
import pg from 'pg';
import { IMPORTER_TASKS, runImporter, type ImporterOptions } from './tasks';

function parseArgs(argv: string[]): { task: string | undefined; options: ImporterOptions; quiet: boolean } {
  const [task, ...rest] = argv;
  const opt: ImporterOptions = {};
  let quiet = false;
  const val = (i: number) => {
    const v = rest[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${rest[i]} 값이 없음`);
    return v;
  };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    switch (a) {
      case '--from-raw':
        opt.fromRaw = val(i++);
        break;
      case '--from-db':
        opt.fromDb = true;
        break;
      case '--datasets':
        opt.onlyDatasets = val(i++).split(',');
        break;
      case '--dry-run':
        opt.dryRun = true;
        break;
      case '--live':
        opt.live = true;
        break;
      case '--endpoint':
        opt.endpoint = val(i++);
        break;
      case '--format':
        opt.format = val(i++) as ImporterOptions['format'];
        break;
      case '--file':
        opt.file = val(i++);
        break;
      case '--source':
        opt.sourceId = val(i++);
        break;
      case '--scope':
        opt.scope = val(i++);
        break;
      case '--valid-from':
        opt.validFrom = val(i++);
        break;
      case '--valid-basis':
        opt.validBasis = val(i++) as ImporterOptions['validBasis'];
        break;
      case '--operator':
        opt.operatorId = val(i++);
        break;
      case '--report':
        opt.report = val(i++);
        break;
      case '--apply':
        opt.apply = true;
        break;
      case '--propose-aliases':
        opt.proposeAliases = true;
        break;
      case '--operators':
        opt.onlyOperators = val(i++).split(',');
        break;
      case '--min-completeness':
        opt.minCompleteness = Number(val(i++));
        break;
      case '--quiet':
        quiet = true;
        break;
      case '--':
        break;
      default:
        throw new Error(`알 수 없는 인자: ${a}`);
    }
  }
  return { task, options: opt, quiet };
}

async function main(): Promise<void> {
  const { task, options, quiet } = parseArgs(process.argv.slice(2));
  if (!task || !(IMPORTER_TASKS as readonly string[]).includes(task)) {
    console.error(`사용법: cli.ts <${IMPORTER_TASKS.join('|')}> [--from-raw <dir>] [--dry-run] …`);
    process.exitCode = 2;
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL 이 필요합니다');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const r = await runImporter(client, task, { trigger: 'manual', ...options }, (m) => console.log(m));
    if (!quiet) console.log(r.log.join('\n'));
    console.log(
      `run ${r.runId ?? '(dry-run, 기록 없음)'}: ${JSON.stringify({ ...r.stats, jobs: undefined, issue_samples: undefined })}`,
    );
  } finally {
    await client.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
