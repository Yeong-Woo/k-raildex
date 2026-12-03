/**
 * 배지 — 색 + 모양 + 글자 세 겹(NFR-OPS-020, SC 1.4.1). 상태 모양 STATUS_SHAPE, 단계 묶음 STAGE_GROUP(packages/ui tokens).
 * 라벨은 contracts 코드표에서만 가져온다.
 */
import type { CSSProperties } from 'react';
import { codeLabel, type Code, type FuzzyDate, type PublicTarget } from '@k-raildex/contracts';
import { STAGE_GROUP, STATUS_SHAPE, readableChip } from '@k-raildex/ui/tokens';
import { dday, formatFuzzy, fuzzyDateTime, lineShortLabel } from '@/lib/format';
import { paths } from '@/lib/urls';

type Status = Code<'status'>;
type Stage = Code<'planStage'>;
type Review = Code<'reviewStatus'>;

/** 상태 짧은 라벨(배지용). 긴 라벨은 title 로 */
const STATUS_SHORT: Partial<Record<Status, string>> = {
  closed: '폐지',
  abandoned: '계획 폐기',
};

export function StatusBadge({ status, unopened }: { status: Status; unopened?: boolean }) {
  const label = STATUS_SHORT[status] ?? codeLabel('status', status);
  const isUnopened = unopened ?? (status === 'planned' || status === 'under_construction');
  return (
    <span className={`badge st-${status}${isUnopened ? ' unopened' : ''}`} title={codeLabel('status', status)}>
      <i className={`shape shape-${STATUS_SHAPE[status]}`} aria-hidden="true" />
      {isUnopened ? `미개통 · ${label}` : label}
    </span>
  );
}

const STAGE_SHORT: Partial<Record<Stage, string>> = {
  construction: '공사',
  plan_listed: '계획 반영',
  prefeasibility: '사전타당성',
  feasibility: '예타',
  strategic_eia: '전략환경',
  eia: '환경영향',
};

export function StageBadge({ stage, partial = false }: { stage: Stage | null; partial?: boolean }) {
  if (!stage) return <span className="badge outline">단계 미확인</span>;
  const group = STAGE_GROUP[stage];
  const line = group === 'build' || group === 'open' ? 'solid' : group === 'design' ? 'bold' : 'thin';
  return (
    <>
      <span className={`badge stage stage-${group}`} title={codeLabel('planStage', stage)} data-line={line}>
        <i aria-hidden="true">{line === 'solid' ? '━' : line === 'bold' ? '╍' : '┄'}</i>
        {STAGE_SHORT[stage] ?? codeLabel('planStage', stage)}
      </span>
      {/* 일부 구간이 먼저 개통한 계획(품질 검토 D-15) — 단계는 남은 구간 기준이다 */}
      {partial ? (
        <>
          {' '}
          <span className="badge outline" title="일부 구간은 이미 개통했습니다. 단계·개통 예정은 남은 구간 기준입니다">
            일부 구간 개통
          </span>
        </>
      ) : null}
    </>
  );
}

/**
 * 검수 상태: 이의 있음은 점선 + 글자, 검수 완료(showVerified)는 실선 + ●.
 * "검수 전"(unverified·auto)은 공개 사이트에 보이지 않는다 — 관리 앱에서만(Q112 C, 2026-11-22)
 */
export function ReviewBadge({ status, showVerified = false }: { status: Review; showVerified?: boolean }) {
  if (status === 'verified')
    return showVerified ? (
      <span className="badge verified">
        <i className="shape shape-disc" aria-hidden="true" />
        검수 완료
      </span>
    ) : null;
  if (status === 'flagged')
    return (
      <span className="badge flagged">
        <i className="shape shape-ring" aria-hidden="true" />
        이의 있음
      </span>
    );
  return null;
}

/** 퍼지 날짜 표기 + 일 단위일 때만 D-day */
export function FuzzyDateText({
  value,
  withDday = false,
}: {
  value: FuzzyDate | null | undefined;
  withDday?: boolean;
}) {
  if (!value) return <span className="muted">—</span>;
  const d = withDday ? dday(value) : null;
  return (
    <>
      <time dateTime={fuzzyDateTime(value)} className="num">
        {formatFuzzy(value)}
      </time>
      {d ? (
        <>
          {' '}
          <span className="badge dday">{d}</span>
        </>
      ) : null}
    </>
  );
}

/** 개통 예정(기대 일정, Q94: 공식·보도 근거만) */
export function TargetText({
  target,
  stage,
  opened,
}: {
  target: PublicTarget | null | undefined;
  /** 계획의 현재 단계 — 이미 개통했으면 "목표 미정" 대신 개통일(모르면 "개통")을 보인다(품질 검토 P-17) */
  stage?: string | null;
  opened?: FuzzyDate | null;
}) {
  if (stage === 'opened') {
    return opened ? <FuzzyDateText value={opened} /> : <span className="muted">개통</span>;
  }
  if (!target) return <span className="muted">목표 미정</span>;
  const f = { value: target.value, precision: target.precision };
  return (
    <span>
      <FuzzyDateText value={f} withDday />
      {target.basis ? (
        <sup className="ref" title={`근거: ${codeLabel('milestoneBasis', target.basis)}`}>
          {codeLabel('milestoneBasis', target.basis)}
        </sup>
      ) : null}
      {target.delayed ? (
        <>
          {' '}
          <span className="badge delayed">지연</span>
        </>
      ) : null}
    </span>
  );
}

export interface ChipLine {
  id: string;
  name_ko: string;
  color: string | null;
  /** 노선 상태 — 공사 중(under_construction)이면 표지 테두리를 점선으로(2026-12-02) */
  status?: string | null;
}

/**
 * 공사 중인 노선의 표지: 속을 비우고 노선 색(없으면 테두리 색) 점선 테두리 — 개통한 노선의 채운 표지와 구분한다.
 * 글자는 본문색(바탕이 표면색이라 대비가 충분하다).
 */
function constructionMark(color: string | null, width: number): CSSProperties {
  return {
    background: 'var(--kr-surface)',
    border: `${width}px dashed ${color ?? 'var(--kr-border-strong)'}`,
    color: 'var(--kr-fg)',
  };
}
const isConstruction = (status?: string | null) => status === 'under_construction';

/** 노선 칩: 노선 색 바탕 + 대비 큰 글자색(readableChip — 4.5:1 이 안 되는 중간 밝기 색은 바탕을 살짝 짙게/옅게). 공식 색이 없으면 점선 칩. 이름은 늘 병기 */
export function LineChip({ line, link = true, short }: { line: ChipLine; link?: boolean; short?: boolean }) {
  const mark = lineShortLabel(line.name_ko);
  const style = isConstruction(line.status)
    ? constructionMark(line.color, 1.5)
    : line.color
      ? readableChip(line.color)
      : undefined;
  const inner = (
    <>
      <span className="dot" style={style} aria-hidden="true">
        {mark}
      </span>
      {short ? <span className="sr-only">{line.name_ko}</span> : line.name_ko}
    </>
  );
  const cls = `chip${line.color ? '' : ' nocolor'}`;
  return link ? (
    <a className={cls} href={paths.line(line.id)}>
      {inner}
    </a>
  ) : (
    <span className={cls}>{inner}</span>
  );
}

/** 노선 표지(상세 머리의 원형 표지) */
export function LineMark({ name, color, status }: { name: string; color: string | null; status?: string | null }) {
  const style = isConstruction(status)
    ? constructionMark(color, 2)
    : color
      ? readableChip(color)
      : {
          background: 'var(--kr-surface-muted)',
          border: '2px dashed var(--kr-border-strong)',
          color: 'var(--kr-fg-muted)',
        };
  return (
    <span className="line-mark" style={style} aria-hidden="true">
      {lineShortLabel(name)}
    </span>
  );
}
