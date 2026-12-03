/**
 * [OSM 객체] → "우리 데이터"(2026-12-01 사용자 지시): OSM 쪽이 아니라 우리 개체 목록을 OSM 연결 상태로 거른다.
 * 역·시설 = 정거장(0072 — 좌표·OSM 대응은 정거장에)·시설 — 연결 없음·멀리(가장 가까운 대응 300m 넘음)·연결됨(목록 API osm 필터).
 * 노선(철도 노선·선로 묶음·계획 선로) = 노선 — OSM 선형 있음·공사 중 OSM 만·자체 선형만·선형 없음(목록 API geometry 필터).
 * 줄을 누르면 그 개체의 [OSM] 탭(정거장·시설) 또는 노선 상세로 간다. 읽기만 — 연결은 그 개체에서 고친다.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Badge, Button, Card, Empty, Input, Select } from '@k-raildex/ui';
import { codeLabel, isCode } from '@k-raildex/contracts';
import type { ListItem } from '@k-raildex/domain';
import { api, qs } from '../lib/api';

type Category = 'feature' | 'line' | 'way' | 'proposed';
type OurType = 'line_station' | 'facility' | 'line';
const LIMIT = 100;

const OSM_STATES: [string, string][] = [
  ['none', '연결 없음'],
  ['far', '멀리(300m 넘음)'],
  ['matched', '연결됨'],
];
const LINE_STATES: [string, string][] = [
  ['none', '선형 없음'],
  ['plan', 'OSM 없음(자체 선형만)'],
  ['osm_construction', '공사 중 OSM 선형만'],
  ['osm', 'OSM 선형 있음'],
];
const TONE: Record<string, 'neutral' | 'good' | 'warn' | 'info'> = {
  none: 'warn',
  far: 'warn',
  matched: 'good',
  osm: 'good',
  osm_construction: 'info',
  plan: 'neutral',
};

type Info = Record<string, unknown>;
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Info) : null);

export function OsmOurData({ cat }: { cat: Category }) {
  const featureSide = cat === 'feature';
  const [type, setType] = useState<OurType>(featureSide ? 'line_station' : 'line');
  const t: OurType = featureSide ? (type === 'line' ? 'line_station' : type) : 'line';
  const [state, setState] = useState<string>('none');
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const list = useQuery({
    queryKey: ['osm-our-data', t, state, q, offset],
    queryFn: () =>
      api<{ items: ListItem[]; total: number }>(
        `/v1/admin/${t}${qs({
          q: q || undefined,
          ...(t === 'line' ? { geometry: state || undefined } : { osm: state || undefined }),
          limit: LIMIT,
          offset,
        })}`,
      ),
    placeholderData: (prev) => prev,
  });
  const states = t === 'line' ? LINE_STATES : OSM_STATES;
  const total = list.data?.total ?? 0;

  return (
    <Card className="p-0" data-testid="osm-our-data">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-sm">
        {featureSide ? (
          (
            [
              ['line_station', '역(정거장)'],
              ['facility', '시설'],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              data-testid={`osm-our-type-${v}`}
              className={`rounded border px-2 py-0.5 ${t === v ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
              onClick={() => {
                setType(v);
                setOffset(0);
              }}
            >
              {label}
            </button>
          ))
        ) : (
          <span className="font-semibold">철도 노선</span>
        )}
        <Select
          className="w-52"
          aria-label="OSM 연결 상태"
          value={state}
          data-testid="osm-our-state"
          onChange={(e) => {
            setState(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">상태 전체</option>
          {states.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </Select>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setQ(input.trim());
            setOffset(0);
          }}
        >
          <Input
            className="w-56"
            placeholder="이름·id"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            data-testid="osm-our-q"
          />
        </form>
        <span className="text-fg-muted">{total.toLocaleString()}건</span>
      </div>
      <p className="px-3 pt-2 text-xs text-fg-muted">
        {t === 'line'
          ? '노선의 OSM 선형 상태. OSM 없음·선형 없음인 노선은 [노선]·[선로 묶음]·[계획 선로]에서 OSM 객체를 골라 [우리 데이터와 연결]로 잇는다'
          : '정거장·시설의 OSM 대응 상태(지정·자동 모두). 멀리 = 가장 가까운 대응 객체가 300m 넘게 떨어짐(좌표·대응 확인). 줄을 누르면 그 개체의 [OSM] 탭'}
      </p>
      <div className="max-h-[760px] overflow-auto">
        {list.isLoading ? (
          <Empty>불러오는 중…</Empty>
        ) : !list.data?.items.length ? (
          <Empty>개체가 없습니다</Empty>
        ) : (
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-bg-elevated text-left text-fg-muted">
              <tr>
                <th className="px-3 py-1.5 font-normal">이름</th>
                <th className="px-2 py-1.5 font-normal">
                  {t === 'line_station' ? '철도 노선' : t === 'line' ? '상태' : '종류'}
                </th>
                <th className="px-2 py-1.5 font-normal">OSM</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((it) => {
                const info = obj(it.info) ?? {};
                const osm = String((t === 'line' ? info.geometry : info.osm) ?? '');
                const refs = Array.isArray(info.osm_refs)
                  ? (info.osm_refs as { ref: string; distance_m: number | null }[])
                  : [];
                const line = obj(info.line);
                return (
                  <tr key={it.id} className="border-t border-border align-top" data-testid="osm-our-row">
                    <td className="px-3 py-1.5">
                      <Link
                        to="/data/$type/$id"
                        params={{ type: t.replace(/_/g, '-'), id: it.id }}
                        search={t === 'line' ? {} : { tab: 'osm' }}
                        className="font-medium hover:underline"
                      >
                        {it.name_ko ?? it.id}
                      </Link>
                      <div className="font-mono text-[11px] text-fg-muted">{it.id}</div>
                    </td>
                    <td className="px-2 py-1.5">
                      {t === 'line_station'
                        ? String(line?.name_ko ?? '')
                        : t === 'line'
                          ? it.status && isCode('status', it.status)
                            ? codeLabel('status', it.status)
                            : (it.status ?? '착공 전')
                          : String(info.kind ?? '')}
                    </td>
                    <td className="px-2 py-1.5">
                      <Badge tone={TONE[osm] ?? 'neutral'}>{states.find(([v]) => v === osm)?.[1] ?? osm}</Badge>
                      {refs.length ? (
                        <div className="mt-0.5 text-fg-muted">
                          {refs
                            .slice(0, 3)
                            .map((r) => `${r.ref}${r.distance_m != null ? ` ${r.distance_m}m` : ''}`)
                            .join(' · ')}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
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
            onClick={() => setOffset(Math.max(0, offset - LIMIT))}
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
            onClick={() => setOffset(offset + LIMIT)}
          >
            다음
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
