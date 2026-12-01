/** 열차 등급(P2 `/train-classes/`): 등급 tier 순(고속 → 준고속 → 특급 → 일반 → 통근). 항목 앵커 = 등급 id(`#tc-…`, 기존 유지). 열차 등급 ≠ 차량 형식(C-3) */
import type { Metadata } from 'next';
import { codeLabel, codes } from '@k-raildex/contracts';
import { FuzzyDateText } from '@/components/badges';
import { SourceMini } from '@/components/source-mini';
import { getTrainClasses } from '@/lib/data';
import { pageMeta } from '@/lib/site';
import { paths } from '@/lib/urls';

export const metadata: Metadata = pageMeta(
  '열차 등급',
  'KTX·ITX·무궁화호 등 열차 등급(운임·서비스 등급)과 운행 계통 — 차량 형식과는 다른 개념.',
  '/train-classes/',
);

export default async function TrainClassesPage() {
  const items = await getTrainClasses();
  // 등급 구분이 비어 있는(미확인, 0079) 등급은 끝 묶음으로
  const groups: { key: string; label: string; tier: (typeof items)[number]['tier'] }[] = [
    ...codes.trainClassTier.values
      .filter((t) => items.some((c) => c.tier === t))
      .map((t) => ({ key: t, label: codeLabel('trainClassTier', t), tier: t })),
    ...(items.some((c) => c.tier == null) ? [{ key: 'unknown', label: '등급 구분 미확인', tier: null }] : []),
  ];
  return (
    <div className="container" style={{ paddingBottom: 'var(--kr-space-12)' }}>
      <div className="page-head">
        <h1>열차 등급</h1>
        <p className="lead">
          열차 등급은 운행 서비스의 등급(운임·정차 방식)이고 차량 형식과는 다릅니다. 번호 체계는{' '}
          <a href={paths.trains()}>열차번호·차량번호</a>.
        </p>
      </div>
      <nav className="chips" aria-label="등급 묶음">
        {groups.map((g) => (
          <a key={g.key} className="chip" href={`#tier-${g.key}`} style={{ paddingLeft: '0.6em' }}>
            {g.label}
          </a>
        ))}
      </nav>
      {groups.map((g) => (
        <section key={g.key} id={`tier-${g.key}`} className="section" aria-labelledby={`tier-${g.key}-h`}>
          <div className="section-head">
            <h2 id={`tier-${g.key}-h`}>{g.label}</h2>
          </div>
          <div className="cards">
            {items
              .filter((c) => (c.tier ?? null) === g.tier)
              .map((c) => (
                <article key={c.id} id={c.id} className={`card${c.status === 'retired' ? ' nocolor' : ''}`}>
                  <h3>
                    {c.name_ko} {c.name_en ? <small className="muted">{c.name_en}</small> : null}
                  </h3>
                  <p className="meta">
                    {codeLabel('trainClassStatus', c.status)}
                    {c.max_speed_kmh ? ` · 최고 ${c.max_speed_kmh}km/h` : ''}
                    {c.started ? (
                      <>
                        {' '}
                        · <FuzzyDateText value={c.started} />~{c.ended ? <FuzzyDateText value={c.ended} /> : ''}
                      </>
                    ) : null}
                  </p>
                  {c.names.length ? <p className="meta">다른 이름: {c.names.map((n) => n.name).join(', ')}</p> : null}
                  {c.description ? <p style={{ fontSize: 'var(--kr-text-sm)', margin: 0 }}>{c.description}</p> : null}
                  {c.successor ? (
                    <p className="meta">
                      후속 등급: <a href={`#${c.successor.id}`}>{c.successor.name_ko}</a>
                    </p>
                  ) : null}
                  {c.services.length ? (
                    <p className="meta">
                      운행 계통:{' '}
                      {c.services.map((s, i) => (
                        <span key={s.id}>
                          {i ? ', ' : ''}
                          <a href={paths.service(s.id)}>{s.name_ko}</a>
                        </span>
                      ))}
                    </p>
                  ) : null}
                  <p className="meta">
                    출처: <SourceMini sources={c.sources} checkedAt={c.checked_at} />
                  </p>
                </article>
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
