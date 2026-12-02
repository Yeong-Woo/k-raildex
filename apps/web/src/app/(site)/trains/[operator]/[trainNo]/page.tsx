/**
 * 열차 페이지(ST-10·ST-36 — `/trains/<운영기관>/<열차번호>/`): 현재 판 운행(요일마다 다르면 여럿)의 정차 시각표·운행일·
 * 등급·차량 형식·운행 노선·경로 철도 노선·열차번호대, 열차 메모·관계, 다른 판(개정 이력), 출처. 자료가 없으면 404.
 * 열차번호는 차량번호·편성번호와 다르고, 등급은 차량 형식과 다르다(C-3).
 */
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { codeLabel, codes, daysLabel, type RunDay } from '@k-raildex/contracts';
import { FuzzyDateText, LineChip } from '@/components/badges';
import { DetailBand, Section, SourcesSection, Toc } from '@/components/detail';
import { getTrain, type Train } from '@/lib/data';
import { fmtMinute } from '@/lib/format';
import { clip, pageMeta } from '@/lib/site';
import { groupSources } from '@/lib/sources';
import { paths } from '@/lib/urls';

type Params = Promise<{ operator: string; trainNo: string }>;
type Trip = Train['trips'][number];

const OP_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const NO_RE = /^[A-Za-z0-9-]{1,20}$/;

async function load(params: Params): Promise<Train> {
  const { operator, trainNo } = await params;
  const no = decodeURIComponent(trainNo);
  if (!OP_RE.test(operator) || !NO_RE.test(no)) notFound();
  return getTrain(operator, no);
}

/** 운행일 목록 → 비트 → 짧은 표시("평일"·"토·일·공휴일") */
function daysText(days: readonly RunDay[]): string {
  const bits = days.reduce((n, d) => n | (1 << codes.runDay.values.indexOf(d)), 0);
  return daysLabel(bits);
}

const title = (t: Train) => {
  const cls = t.trips[0]?.train_class?.name_ko;
  return cls ? `${cls} ${t.train_no}` : `${t.train_no} 열차`;
};

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const t = await load(params);
  const trip = t.trips[0];
  const desc = clip(
    `${t.operator.name_ko} 열차번호 ${t.train_no}${trip?.origin && trip.dest ? ` — ${trip.origin.name_ko} → ${trip.dest.name_ko}` : ''}. 정차 시각·운행일·등급·차량 형식·경로와 출처.`,
  );
  return pageMeta(title(t), desc, paths.train(t.operator.id, t.train_no));
}

/** 정차 시각(화면은 분 — 초가 있으면 툴팁) */
function Time({ hm, hms }: { hm: number | null; hms: string | null }) {
  if (hm == null) return <span className="muted">—</span>;
  return <span title={hms && !hms.endsWith(':00') ? hms : undefined}>{fmtMinute(hm)}</span>;
}

function TripBlock({ trip, idx }: { trip: Trip; idx: number }) {
  return (
    <article className="surface" id={`trip-${idx + 1}`} style={{ marginBottom: 'var(--kr-space-4)' }}>
      <div className="branch-head" style={{ padding: 'var(--kr-space-2) var(--kr-space-4)', margin: 0 }}>
        <b>{daysText(trip.days)}</b>{' '}
        {trip.origin && trip.dest ? (
          <span>
            {trip.origin.name_ko} → {trip.dest.name_ko}
          </span>
        ) : null}{' '}
        <span className="muted num" style={{ fontSize: 'var(--kr-text-sm)' }}>
          {trip.first_time ?? '—'} ~ {trip.last_time ?? '—'}
        </span>
      </div>
      <div style={{ padding: 'var(--kr-space-2) var(--kr-space-4)' }}>
        <dl className="kv">
          <dt>운행일</dt>
          <dd>
            {daysText(trip.days)}
            {trip.special_days.length ? (
              <span className="name-sub">{trip.special_days.map((d) => codeLabel('specialDay', d)).join('·')}</span>
            ) : null}
          </dd>
          <dt>운행 노선</dt>
          <dd>
            {trip.service ? <a href={paths.service(trip.service.id)}>{trip.service.name_ko}</a> : '미정'}
            {trip.via_services.length ? (
              <span className="name-sub">
                경유:{' '}
                {trip.via_services.map((v, i) => (
                  <span key={v.id}>
                    {i ? ', ' : ''}
                    <a href={paths.service(v.id)}>{v.name_ko}</a>
                  </span>
                ))}
              </span>
            ) : null}
          </dd>
          <dt>운행유형</dt>
          <dd>
            {codeLabel('runType', trip.run_type)} · {codeLabel('direction', trip.direction)}
          </dd>
          <dt>열차 등급</dt>
          <dd>
            {trip.train_class ? (
              <a href={`${paths.trainClasses()}#${trip.train_class.id}`}>{trip.train_class.name_ko}</a>
            ) : (
              <span className="muted">미확인</span>
            )}
          </dd>
          <dt>차량 형식</dt>
          <dd>{trip.rolling_stock_model ? trip.rolling_stock_model.name_ko : <span className="muted">미확인</span>}</dd>
          <dt>경로</dt>
          <dd>
            {trip.path ? (
              <span className="chips" style={{ gap: '4px 6px' }}>
                {trip.path.lines.map((l, i) => (
                  <span key={`${l.id}-${i}`} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                    {i ? (
                      <span className="muted" style={{ fontSize: 'var(--kr-text-xs)' }}>
                        {trip.path!.changes[i - 1]
                          ? `${trip.path!.changes[i - 1]!.from.name_ko}~${trip.path!.changes[i - 1]!.to.name_ko} 사이`
                          : ''}{' '}
                        →
                      </span>
                    ) : null}
                    <LineChip line={l} />
                  </span>
                ))}
              </span>
            ) : (
              <span className="muted">미계산</span>
            )}
          </dd>
          {trip.number_ranges.length ? (
            <>
              <dt>열차번호대</dt>
              <dd>
                {trip.number_ranges.map((r, i) => (
                  <span key={r.id}>
                    {i ? ', ' : ''}
                    <a href={`${paths.trains()}#${r.id}`}>
                      {r.code_prefix ?? ''}
                      {r.range_from}~{r.range_to}
                    </a>
                    {r.route_text ? <span className="muted"> {r.route_text}</span> : null}
                  </span>
                ))}
              </dd>
            </>
          ) : null}
          {trip.note ? (
            <>
              <dt>메모</dt>
              <dd>{trip.note}</dd>
            </>
          ) : null}
          <dt>시간표</dt>
          <dd style={{ fontSize: 'var(--kr-text-sm)' }}>
            {trip.edition.title}
            <span className="name-sub">
              {trip.edition.valid_from} {trip.edition.valid_basis === 'revision' ? '시행' : '기준일 기준'}
            </span>
          </dd>
        </dl>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th scope="col">정거장</th>
              <th scope="col" className="r">
                도착
              </th>
              <th scope="col" className="r">
                출발
              </th>
            </tr>
          </thead>
          <tbody>
            {trip.stops.map((s) => (
              <tr key={s.seq} className={s.stops ? undefined : 'muted'}>
                <td>
                  {s.station_id ? <a href={paths.station(s.station_id)}>{s.name_ko}</a> : s.name_ko}
                  {!s.line_station_id ? <span className="name-sub">자료 역명 — 정거장 미해석</span> : null}
                  {!s.stops ? <span className="name-sub">통과</span> : null}
                </td>
                <td className="r num">
                  <Time hm={s.arr_minute} hms={s.arr_time} />
                </td>
                <td className="r num">
                  <Time hm={s.dep_minute} hms={s.dep_time} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

export default async function TrainPage({ params }: { params: Params }) {
  const t = await load(params);
  const path = paths.train(t.operator.id, t.train_no);
  const src = groupSources(t.sources);
  const first = t.trips[0];
  return (
    <>
      <DetailBand
        colors={[first?.path?.lines[0]?.color ?? null]}
        crumbs={[{ href: paths.trains(), label: '열차번호' }, { label: t.operator.name_ko }, { label: t.train_no }]}
        title={title(t)}
        sub={`${t.operator.name_ko} · 열차번호 ${t.train_no}`}
        badges={
          first ? (
            <>
              <span className="badge outline">{codeLabel('runType', first.run_type)}</span>
              {first.service ? <span className="badge outline">{first.service.name_ko}</span> : null}
              {t.trips.length > 1 ? <span className="badge outline">요일별 운행 {t.trips.length}</span> : null}
            </>
          ) : (
            <span className="badge outline">현재 시간표에 없음</span>
          )
        }
      />
      <Toc
        items={[
          { id: 'trips', label: '운행', count: t.trips.length },
          ...(t.notes.length || t.relations.length
            ? [{ id: 'notes', label: '메모·관계', count: t.notes.length + t.relations.length }]
            : []),
          { id: 'history', label: '개정 이력', count: t.history.length },
          { id: 'sources', label: '출처', count: src.length },
        ]}
      />
      <div className="container">
        <Section id="trips" title="운행" sub="오늘 유효한 시간표 기준 · 시각은 분 단위(초는 툴팁)">
          {t.trips.length === 0 ? (
            <p className="note">현재 시간표 판에 이 열차번호가 없습니다.</p>
          ) : (
            t.trips.map((trip, i) => <TripBlock key={`${trip.edition.id}-${trip.days_raw}`} trip={trip} idx={i} />)
          )}
        </Section>

        {t.notes.length || t.relations.length ? (
          <Section id="notes" title="메모·관계" sub="출처로 확인된 것만">
            <div className="surface">
              {t.notes.map((n, i) => (
                <div className="svc" key={`n${i}`}>
                  <span className="badge outline">{codeLabel('trainNoteKind', n.kind)}</span>
                  <span>
                    {n.text}
                    {n.date ? (
                      <span className="name-sub">
                        <FuzzyDateText value={n.date} />
                      </span>
                    ) : null}
                  </span>
                </div>
              ))}
              {t.relations.map((r, i) => (
                <div className="svc" key={`r${i}`}>
                  <span className="badge outline">{codeLabel('trainRelationKind', r.kind)}</span>
                  <span>
                    <a className="num" href={paths.train(t.operator.id, r.related_train_no)}>
                      {r.related_train_no}
                    </a>
                    {r.valid_from || r.valid_to ? (
                      <span className="name-sub">
                        <FuzzyDateText value={r.valid_from} /> ~ <FuzzyDateText value={r.valid_to} />
                      </span>
                    ) : null}
                    {r.note ? <span className="name-sub">{r.note}</span> : null}
                  </span>
                </div>
              ))}
            </div>
          </Section>
        ) : null}

        <Section id="history" title="개정 이력" sub="다른 시간표 판의 같은 열차번호">
          {t.history.length === 0 ? (
            <p className="note">다른 판의 기록이 없습니다.</p>
          ) : (
            <div className="table-wrap">
              <table className="data cardify">
                <thead>
                  <tr>
                    <th scope="col">판</th>
                    <th scope="col">운행일</th>
                    <th scope="col">구간</th>
                    <th scope="col" className="r">
                      첫 출발
                    </th>
                    <th scope="col" className="r">
                      정차
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {t.history.map((h, i) => (
                    <tr key={i}>
                      <td>
                        {h.edition.title}
                        <span className="name-sub num">
                          {h.edition.valid_from} ~ {h.edition.valid_to ?? ''}
                        </span>
                      </td>
                      <td data-label="운행일">{daysText(h.days)}</td>
                      <td data-label="구간">
                        {h.origin && h.dest ? `${h.origin.name_ko} → ${h.dest.name_ko}` : '—'}
                        {h.service ? <span className="name-sub">{h.service.name_ko}</span> : null}
                      </td>
                      <td data-label="첫 출발" className="r num">
                        {h.first_time ?? '—'}
                      </td>
                      <td data-label="정차" className="r num">
                        {h.stop_count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <SourcesSection groups={src} title={title(t)} path={path} />
      </div>
    </>
  );
}
