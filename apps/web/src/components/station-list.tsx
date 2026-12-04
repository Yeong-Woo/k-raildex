/**
 * 역 목록 화면(역 목록 /stations/ 와 시·도·권역 /stations/region/[slug]/ 공용).
 * 정차 열차 기준 탭(?class=) + 권역(?area=) + 개통 필터(?opened=, 기본 개통) + 이름·역번호 찾기(?q=). 모두 링크·GET 폼(JS 없이 동작).
 * 권역 탭이 있는 전체 목록은 기본 권역 = 수도권이고 권역 안은 쪽 나눔 없이 전부 그린다(Q113 C). "전체" 탭만 쪽 나눔.
 * 찾기(?q=)에 권역을 따로 고르지 않았으면 전국에서 찾는다.
 * 시설(?kind=with 시설 포함 / only 시설만, 기존 사이트 주소, Q130 A)은 권역 탭이 있는 전체 목록에서만.
 */
import type { StationItem } from '@/lib/data';
import { getLineIndex, getRegionIndex, getStationsWithFacilities } from '@/lib/data';
import {
  areaCounts,
  areaLabel,
  areaMatches,
  byKo,
  OPENED_FILTERS,
  OPENED_LABEL,
  openedOf,
  textMatches,
  type OpenedFilter,
} from '@/lib/filters';
import { fmtNum, STOP_CLASS_LABEL, STOP_CLASS_ORDER, stopClassesOf } from '@/lib/format';
import { firstParam, pickParam, withQuery } from '@/lib/urls';
import { codes } from '@k-raildex/contracts';
import { StationTable } from './station-table';
import { FilterRow, LinkTabs } from './tabs';

type SP = Record<string, string | string[] | undefined>;

/** "전체" 탭 한 쪽에 보이는 역 수(가나다순). 전국을 다 그리면 HTML 이 수 MB 가 되어 LCP 목표(NFR-WEB-001)를 넘는다 */
const PAGE_SIZE = 150;
/** 권역 탭이 있는 목록의 기본 권역(기존 사이트와 같음, Q113 C) */
const DEFAULT_AREA = 'capital';
const KINDS = ['without', 'with', 'only'] as const;
const KIND_LABEL: Record<(typeof KINDS)[number], string> = { without: '여객역만', with: '시설 포함', only: '시설만' };

export async function StationList({
  base,
  items: passengerItems,
  sp,
  showAreaTabs = true,
}: {
  base: string;
  items: StationItem[];
  sp: SP;
  showAreaTabs?: boolean;
}) {
  const kind = showAreaTabs ? pickParam(sp.kind, KINDS, 'without') : 'without';
  const items =
    kind === 'without'
      ? passengerItems
      : (await getStationsWithFacilities()).filter((s) => kind === 'with' || s.kind !== 'station');
  const cls = pickParam(sp.class, ['all', ...STOP_CLASS_ORDER] as const, 'all');
  const q = (firstParam(sp.q) ?? '').slice(0, 50);
  const defaultArea = showAreaTabs && !q ? DEFAULT_AREA : 'all';
  const area = pickParam(sp.area, ['all', ...codes.area.values] as const, defaultArea);
  const opened = pickParam<OpenedFilter>(sp.opened, OPENED_FILTERS, 'opened');
  const pageNo = Math.max(1, Number.parseInt(firstParam(sp.page) ?? '1', 10) || 1);
  const current = { class: cls, area, opened, kind, q: q || undefined, page: undefined as string | undefined };
  const defaults = { class: 'all', area: defaultArea, opened: 'opened', kind: 'without' };
  const link = (change: Record<string, string | undefined>) => withQuery(base, current, change, defaults);

  const [lineIndex, regions] = await Promise.all([getLineIndex(), getRegionIndex()]);
  const withClass = items.map((s) => ({ s, classes: stopClassesOf(s.service_kinds, s.line_classes) }));
  const byOpened = withClass.filter(({ s }) => opened === 'all' || openedOf(s.status) === opened);
  const byText = byOpened.filter(({ s }) => textMatches(q, s.name_ko, s.display_name, s.name_en, ...s.station_codes));
  const inClass = byText.filter(({ classes }) => cls === 'all' || (classes as string[]).includes(cls));
  const shown = inClass
    .filter(({ s }) => areaMatches(s.areas, area))
    .map(({ s }) => s)
    .sort(byKo);
  const paged = showAreaTabs && area === 'all';
  const pages = paged ? Math.max(1, Math.ceil(shown.length / PAGE_SIZE)) : 1;
  const pageItems = paged
    ? shown.slice((Math.min(pageNo, pages) - 1) * PAGE_SIZE, Math.min(pageNo, pages) * PAGE_SIZE)
    : shown;

  // 탭 숫자 = 그 탭을 눌렀을 때 보이는 개수(다른 필터는 지금 값 그대로 — 2026-12-04)
  const inArea = byText.filter(({ s }) => areaMatches(s.areas, area));
  const classTabs = [
    { value: 'all', label: '전체', count: inArea.length, href: link({ class: 'all' }) },
    ...STOP_CLASS_ORDER.map((c) => ({
      value: c,
      label: STOP_CLASS_LABEL[c],
      count: inArea.filter(({ classes }) => classes.includes(c)).length,
      href: link({ class: c }),
    })),
  ];
  const areaTabs = areaCounts(inClass.map(({ s }) => s)).map((a) => ({
    ...a,
    label: areaLabel(a.value),
    href: link({ area: a.value }),
  }));
  const openedTabs = OPENED_FILTERS.map((o) => ({
    value: o,
    label: OPENED_LABEL[o],
    count: withClass.filter(
      ({ s, classes }) =>
        (o === 'all' || openedOf(s.status) === o) &&
        textMatches(q, s.name_ko, s.display_name, s.name_en, ...s.station_codes) &&
        (cls === 'all' || (classes as string[]).includes(cls)) &&
        areaMatches(s.areas, area),
    ).length,
    href: link({ opened: o }),
  }));
  const kindTabs = KINDS.map((k) => ({ value: k, label: KIND_LABEL[k], href: link({ kind: k }) }));

  return (
    <>
      <div className="filters">
        <FilterRow label="정차 열차">
          <LinkTabs items={classTabs} current={cls} label="정차 열차 기준 역 구분" />
        </FilterRow>
        {showAreaTabs ? (
          <FilterRow label="권역">
            <LinkTabs items={areaTabs} current={area} label="권역" small anchor="area" />
          </FilterRow>
        ) : null}
        {showAreaTabs ? (
          <FilterRow label="시설">
            <LinkTabs items={kindTabs} current={kind} label="신호장·차량기지 등 시설" small />
          </FilterRow>
        ) : null}
        <FilterRow label="개통">
          <LinkTabs items={openedTabs} current={opened} label="개통 여부" small />
          <form
            method="get"
            action={base}
            role="search"
            style={{ display: 'flex', gap: 6, marginLeft: 'auto', flex: '0 1 22rem', maxWidth: '100%' }}
          >
            {cls !== 'all' ? <input type="hidden" name="class" value={cls} /> : null}
            {area !== defaultArea ? <input type="hidden" name="area" value={area} /> : null}
            {opened !== 'opened' ? <input type="hidden" name="opened" value={opened} /> : null}
            {kind !== 'without' ? <input type="hidden" name="kind" value={kind} /> : null}
            <label htmlFor="stn-q" className="sr-only">
              목록에서 역 이름·역번호 찾기
            </label>
            <input
              id="stn-q"
              name="q"
              defaultValue={q}
              placeholder="이름·역번호로 좁히기"
              className="search-btn"
              style={{ flex: 1, minWidth: 0, background: 'var(--kr-surface)', color: 'var(--kr-fg)' }}
            />
            <button className="btn" type="submit">
              좁히기
            </button>
          </form>
        </FilterRow>
      </div>
      {/* 긴 안내 문장이라 줄바꿈 허용(.num 은 nowrap — 좁은 화면 가로 넘침, 2026-12-04) */}
      <p className="muted" style={{ fontSize: 'var(--kr-text-sm)' }}>
        {/* 기본 권역(수도권, Q113)으로 좁혀진 상태임을 밝힌다 — 품질 검토 P-6 */}
        {showAreaTabs && area !== 'all' ? `${areaLabel(area)} ` : ''}
        {fmtNum(shown.length)}개 역
        {showAreaTabs && area === defaultArea && area !== 'all' && sp.area === undefined ? (
          <>
            {' '}
            (처음에는 {areaLabel(area)}만 보입니다 ·{' '}
            <a href={link({ area: 'all' })}>전국 {fmtNum(inClass.length)}개 보기</a>)
          </>
        ) : null}
        {q ? ` · "${q}"` : ''}
        {pages > 1 ? ` · ${Math.min(pageNo, pages)}/${pages}쪽(가나다순)` : ''} · 초성·별칭 검색은{' '}
        <a href={`/search/${q ? `?q=${encodeURIComponent(q)}` : ''}`}>통합 검색</a>
      </p>
      <StationTable items={pageItems} lineIndex={lineIndex} regionByCode={regions.byCode} />
      {pages > 1 ? (
        <nav aria-label="쪽" style={{ marginTop: 'var(--kr-space-3)' }}>
          <LinkTabs
            small
            label="쪽 번호"
            current={String(Math.min(pageNo, pages))}
            items={Array.from({ length: pages }, (_, i) => ({
              value: String(i + 1),
              label: `${i * PAGE_SIZE + 1}–${Math.min((i + 1) * PAGE_SIZE, shown.length)}`,
              href: link({ page: i === 0 ? undefined : String(i + 1) }),
            }))}
          />
        </nav>
      ) : null}
    </>
  );
}
