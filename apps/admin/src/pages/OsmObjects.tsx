/**
 * [OSM 수집] → [OSM 객체](2026-11-30 사용자 지시): 받아 둔 OSM 객체를 역·노선·시설별로 목록·세부 정보·지도로 본다(읽기 전용).
 * 역·시설 = osm.feature, 노선 = osm.relation. 대응을 고치려면 대응 개체의 [OSM] 탭(역 그룹·시설) 또는 노선 OSM 대응으로 간다.
 * OSM(ODbL) — 표시만(C-5).
 */
import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Badge, Button, Card, Empty, Input, Select } from '@k-raildex/ui';
import { ExternalLink } from 'lucide-react';
import type { OsmObjectDetail, OsmObjectItem, OsmObjectsResult } from '@k-raildex/domain';
import { api, qs } from '../lib/api';
import { KIND as FEATURE_KIND, SOURCE as FEATURE_SOURCE } from '../editors/OsmFeaturesPanel';
import type { FeatureCollection } from '../map/useMap';
import type { OsmSearch } from '../router';

const OsmObjectMap = lazy(() => import('../map/OsmObjectMap'));

type Category = 'station' | 'line' | 'facility';
const CATEGORIES: [Category, string][] = [
  ['station', '역'],
  ['line', '노선'],
  ['facility', '시설'],
];
const LIMIT = 100;
/** 노선 relation 의 route 태그 */
const ROUTE_KIND: Record<string, string> = {
  train: '열차 노선',
  subway: '지하철 노선',
  light_rail: '경전철 노선',
  tracks: '선로(물리 노선)',
};
const LINE_SOURCE: Record<string, string> = { relation: '지정 relation', way: '선로 공유' };
const OSM_URL: Record<string, string> = { n: 'node', w: 'way', r: 'relation' };

const kindLabel = (cat: Category, k: string) => (cat === 'line' ? ROUTE_KIND[k] : FEATURE_KIND[k]) ?? k;
const sourceLabel = (cat: Category, s: string) => (cat === 'line' ? LINE_SOURCE[s] : FEATURE_SOURCE[s]) ?? s;
const entitySlug = (t: string) => (t === 'station' ? 'station' : t === 'facility' ? 'facility' : 'line');

function MatchLinks({ cat, item, full }: { cat: Category; item: OsmObjectItem; full?: boolean }) {
  if (!item.matches.length) return <span className="text-fg-muted">대응 없음</span>;
  const shown = full ? item.matches : item.matches.slice(0, 3);
  return (
    <span className="flex flex-wrap gap-x-2 gap-y-0.5">
      {shown.map((m) => (
        <span key={`${m.type}-${m.id}`}>
          <Link
            to="/data/$type/$id"
            params={{ type: entitySlug(m.type), id: m.id }}
            search={m.type === 'line' ? {} : { tab: 'osm' }}
            className="font-medium hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {m.name_ko}
          </Link>
          {full ? (
            <span className="ml-1 text-fg-muted">
              {sourceLabel(cat, m.source)}
              {m.distance_m != null ? ` · ${m.distance_m.toLocaleString()}m` : ''}
              {m.ways != null ? ` · 선로 ${m.ways}` : ''}
            </span>
          ) : null}
        </span>
      ))}
      {!full && item.matches.length > shown.length ? (
        <span className="text-fg-muted">외 {item.matches.length - shown.length}</span>
      ) : null}
    </span>
  );
}

function Detail({
  cat,
  detail,
  highlightWay,
  onWay,
}: {
  cat: Category;
  detail: OsmObjectDetail;
  highlightWay: number | null;
  onWay: (id: number) => void;
}) {
  const it = detail.item;
  const tags = Object.entries(detail.tags).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div className="flex flex-col gap-3 p-3 text-xs" data-testid="osm-object-detail">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{it.name ?? '(이름 없음)'}</span>
        <Badge>{kindLabel(cat, it.kind)}</Badge>
        <a
          href={`https://www.openstreetmap.org/${OSM_URL[it.osm_type]}/${it.osm_id}`}
          target="_blank"
          rel="noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-fg-muted hover:underline"
        >
          {it.ref} <ExternalLink className="size-3" />
        </a>
      </div>
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-2 gap-y-1">
        {it.name_ko ? (
          <>
            <dt className="text-fg-muted">한국어 이름</dt>
            <dd>{it.name_ko}</dd>
          </>
        ) : null}
        {it.name_en ? (
          <>
            <dt className="text-fg-muted">영어 이름</dt>
            <dd>{it.name_en}</dd>
          </>
        ) : null}
        {it.ref_tag ? (
          <>
            <dt className="text-fg-muted">ref</dt>
            <dd>{it.ref_tag}</dd>
          </>
        ) : null}
        {it.operator ? (
          <>
            <dt className="text-fg-muted">운영(operator)</dt>
            <dd>{it.operator}</dd>
          </>
        ) : null}
        {cat === 'line' ? (
          <>
            <dt className="text-fg-muted">구성 선로</dt>
            <dd>
              way {it.ways ?? 0}
              {it.ways_construction ? ` (공사 중 ${it.ways_construction})` : ''}
              {it.length_km != null ? ` · ${it.length_km.toLocaleString()}km` : ''}
            </dd>
          </>
        ) : (
          <>
            <dt className="text-fg-muted">모양</dt>
            <dd>{it.has_area ? '대표점 + 영역' : '점'}</dd>
          </>
        )}
        <dt className="text-fg-muted">대응 개체</dt>
        <dd>
          <MatchLinks cat={cat} item={it} full />
        </dd>
      </dl>

      {detail.members ? (
        <div>
          <div className="mb-1 font-semibold">구성 선로 {detail.members.length}</div>
          <div className="max-h-56 overflow-auto rounded border border-border">
            <table className="w-full">
              <tbody>
                {detail.members.map((w, i) => (
                  <tr
                    key={`${w.way_id}-${i}`}
                    data-testid="osm-object-member"
                    className={`cursor-pointer border-t border-border first:border-t-0 hover:bg-muted ${
                      highlightWay === w.way_id ? 'bg-muted' : ''
                    }`}
                    onClick={() => onWay(w.way_id)}
                  >
                    <td className="px-2 py-1 text-fg-muted">w{w.way_id}</td>
                    <td className="px-2 py-1">
                      {w.name ?? ''}
                      {w.is_construction ? <span className="ml-1 text-warn">공사 중</span> : null}
                      {w.role ? <span className="ml-1 text-fg-muted">({w.role})</span> : null}
                    </td>
                    <td className="px-2 py-1 text-fg-muted">{w.line_ids.join(', ') || '배정 없음'}</td>
                    <td className="px-2 py-1 text-right text-fg-muted">{w.length_km ?? ''}km</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div>
        <div className="mb-1 font-semibold">태그 {tags.length}</div>
        <table className="w-full rounded border border-border" data-testid="osm-object-tags">
          <tbody>
            {tags.map(([k, v]) => (
              <tr key={k} className="border-t border-border first:border-t-0">
                <td className="w-40 px-2 py-1 align-top text-fg-muted">{k}</td>
                <td className="break-all px-2 py-1">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function OsmObjects() {
  const search = useSearch({ from: '/osm' });
  const navigate = useNavigate({ from: '/osm' });
  const cat: Category = search.cat ?? 'station';
  const offset = search.offset ?? 0;
  const [q, setQ] = useState(search.q ?? '');
  const [highlightWay, setHighlightWay] = useState<number | null>(null);
  const set = useCallback(
    (patch: Partial<OsmSearch>) => void navigate({ search: (s) => ({ ...s, view: 'objects', ...patch }) }),
    [navigate],
  );

  const list = useQuery({
    queryKey: ['osm-objects', cat, search.q, search.kind, search.match, offset],
    queryFn: () =>
      api<OsmObjectsResult>(
        `/v1/admin/osm/objects/${cat}${qs({ q: search.q, kind: search.kind, match: search.match, limit: LIMIT, offset })}`,
      ),
    placeholderData: (prev) => prev,
  });
  const detail = useQuery({
    queryKey: ['osm-object', cat, search.ref],
    enabled: !!search.ref,
    queryFn: () => api<OsmObjectDetail>(`/v1/admin/osm/objects/${cat}/${search.ref}`),
  });
  const context = useMemo<FeatureCollection | undefined>(() => {
    if (!list.data) return undefined;
    return {
      type: 'FeatureCollection',
      features: list.data.items
        .filter((i) => i.point && i.ref !== search.ref)
        .map((i) => ({
          type: 'Feature' as const,
          geometry: { type: 'Point', coordinates: i.point },
          properties: { ref: i.ref, name: i.name },
        })),
    };
  }, [list.data, search.ref]);
  const select = useCallback(
    (ref: string) => {
      setHighlightWay(null);
      set({ ref });
    },
    [set],
  );
  const total = list.data?.total ?? 0;

  return (
    <div className="flex flex-col gap-3" data-testid="osm-objects-page">
      <div className="flex flex-wrap items-center gap-2">
        {CATEGORIES.map(([c, label]) => (
          <button
            key={c}
            data-testid={`osm-object-cat-${c}`}
            className={`rounded border px-3 py-1 text-sm ${cat === c ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
            onClick={() => {
              setQ('');
              setHighlightWay(null);
              set({ cat: c, ref: undefined, q: undefined, kind: undefined, match: undefined, offset: undefined });
            }}
          >
            {label}
          </button>
        ))}
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            set({ q: q || undefined, offset: undefined });
          }}
        >
          <Input
            className="w-56"
            placeholder="이름·ref·OSM id"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            data-testid="osm-object-q"
          />
        </form>
        <Select
          className="w-44"
          aria-label="종류"
          value={search.kind ?? ''}
          onChange={(e) => set({ kind: e.target.value || undefined, offset: undefined })}
        >
          <option value="">모든 종류</option>
          {Object.entries(list.data?.kinds ?? {}).map(([k, n]) => (
            <option key={k} value={k}>
              {kindLabel(cat, k)} ({n.toLocaleString()})
            </option>
          ))}
        </Select>
        <Select
          className="w-36"
          aria-label="대응"
          value={search.match ?? ''}
          onChange={(e) => set({ match: (e.target.value || undefined) as OsmSearch['match'], offset: undefined })}
        >
          <option value="">대응 전체</option>
          <option value="matched">대응 있음</option>
          <option value="unmatched">대응 없음</option>
        </Select>
        <span className="text-sm text-fg-muted">{total.toLocaleString()}건</span>
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card className="p-0">
          <div className="max-h-[760px] overflow-auto" data-testid="osm-object-list">
            {list.isLoading ? (
              <Empty>불러오는 중…</Empty>
            ) : !list.data?.items.length ? (
              <Empty>객체가 없습니다</Empty>
            ) : (
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-bg-elevated text-left text-fg-muted">
                  <tr>
                    <th className="px-3 py-1.5 font-normal">이름</th>
                    <th className="px-2 py-1.5 font-normal">종류</th>
                    <th className="px-2 py-1.5 font-normal">대응 개체</th>
                    <th className="px-2 py-1.5 text-right font-normal">{cat === 'line' ? '선로' : 'OSM'}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((it) => (
                    <tr
                      key={it.ref}
                      data-testid="osm-object-row"
                      className={`cursor-pointer border-t border-border align-top hover:bg-muted ${
                        search.ref === it.ref ? 'bg-muted' : ''
                      }`}
                      onClick={() => select(it.ref)}
                    >
                      <td className="px-3 py-1.5">
                        <div className="font-medium">{it.name ?? '(이름 없음)'}</div>
                        {it.ref_tag || it.operator ? (
                          <div className="text-fg-muted">{[it.ref_tag, it.operator].filter(Boolean).join(' · ')}</div>
                        ) : null}
                      </td>
                      <td className="px-2 py-1.5">{kindLabel(cat, it.kind)}</td>
                      <td className="px-2 py-1.5">
                        <MatchLinks cat={cat} item={it} />
                      </td>
                      <td className="px-2 py-1.5 text-right text-fg-muted">
                        {cat === 'line'
                          ? `${it.ways ?? 0}${it.length_km != null ? ` · ${it.length_km}km` : ''}`
                          : it.ref}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {total > LIMIT ? (
            <div className="flex items-center gap-2 border-t border-border px-3 py-2 text-xs">
              <Button
                size="sm"
                variant="ghost"
                disabled={offset === 0}
                onClick={() => set({ offset: Math.max(0, offset - LIMIT) || undefined })}
              >
                이전
              </Button>
              <span className="text-fg-muted">
                {offset + 1}–{Math.min(offset + LIMIT, total)} / {total.toLocaleString()}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={offset + LIMIT >= total}
                onClick={() => set({ offset: offset + LIMIT })}
              >
                다음
              </Button>
            </div>
          ) : null}
        </Card>

        <Card className="flex flex-col p-0">
          <div className="h-[440px] border-b border-border">
            <Suspense fallback={<Empty>지도 불러오는 중…</Empty>}>
              <OsmObjectMap
                context={context}
                selected={search.ref ? detail.data?.geojson : undefined}
                highlightWay={highlightWay}
                onSelect={select}
                onWay={setHighlightWay}
              />
            </Suspense>
          </div>
          {!search.ref ? (
            <Empty>목록이나 지도에서 객체를 고르면 세부 정보가 나옵니다</Empty>
          ) : detail.isLoading ? (
            <Empty>불러오는 중…</Empty>
          ) : detail.data ? (
            <Detail cat={cat} detail={detail.data} highlightWay={highlightWay} onWay={setHighlightWay} />
          ) : (
            <Empty>객체를 찾지 못했습니다</Empty>
          )}
        </Card>
      </div>
    </div>
  );
}
