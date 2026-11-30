/**
 * [OSM 객체] 세부의 "우리 데이터와 연결"(2026-11-30 사용자 지시 — 연결 없는 OSM 객체를 OSM 쪽에서 우리 개체와 잇기).
 * 후보 = GET /v1/admin/osm/objects/:category/:ref/candidates. 쓰기는 기존 [OSM] 탭과 같은 개체 PATCH { osm_map }(If-Match) —
 * 도메인 적용기를 거쳐 변경 이력에 남는다. OSM 좌표는 저장하지 않고 OSM id·참조만(C-5).
 *
 * 분류별로 무엇을 고치나:
 * - 역·시설(한 분류 — 역 그룹·시설 어느 쪽으로도, 기본은 객체 종류로): 그 개체 osm_map.feature_refs 에 객체 ref 를 넣고 exclude_refs 에서 뺀다. 끊기 = feature_refs 에서 빼고 exclude_refs 에 넣음
 * - 노선 relation → 노선: osm_map.relation_ids 에 relation id. 끊기 = relation_ids 에서 뺌(선로 공유는 그 노선 OSM 대응에서 정리)
 * - 계획 선로 → 착공 전 노선(계획·계획안, LG-5): osm_map.way_ids 에 묶음 선로 id(이름·범위 상자와 무관하게 정확히), exclude_way_ids 에서 뺌.
 *   끊기 = way_ids·way_names 에서 빼고 exclude_way_ids 에 넣음(이름 자동·relation 으로 다시 잡히지 않게)
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { toast } from 'sonner';
import { codeLabel, isCode } from '@k-raildex/contracts';
import { Badge, Button, Input } from '@k-raildex/ui';
import { Link2 } from 'lucide-react';
import type { OsmLinkCandidate, OsmObjectDetail, OsmObjectMatch } from '@k-raildex/domain';
import { api, errorText, qs, type EntityResponse } from '../lib/api';

export type LinkCategory = 'feature' | 'line' | 'way' | 'proposed';
type TargetType = OsmLinkCandidate['type'];
type OsmMap = Record<string, unknown>;

const TARGETS: Record<LinkCategory, [TargetType, string][]> = {
  feature: [
    ['station', '역 그룹'],
    ['facility', '시설'],
  ],
  line: [['line', '노선']],
  way: [['line', '노선']],
  proposed: [['line', '노선(착공 전)']],
};
/** 연결하면 어디에 무엇이 들어가는지 */
const SAVES: Record<LinkCategory, Partial<Record<TargetType, string>>> = {
  feature: {
    station: '역 그룹 OSM 대응의 지정(feature_refs)에 이 객체를 넣습니다',
    facility: '시설 OSM 대응의 지정(feature_refs)에 이 객체를 넣습니다',
  },
  line: {
    line: '노선 OSM 대응(relation_ids)에 이 relation id 를 넣습니다 — 구성 선로가 노선 선형이 됩니다(착공 전 노선은 계획 선로도)',
  },
  way: {
    line: '노선 OSM 대응(way_ids)에 이 묶음의 선로 id 를 넣고 제외(exclude_way_ids)에서 뺍니다 — 공사 중 선로가 있으면 "공사 중 포함"도 켭니다. relation 없이 way 몇 개로 된 노선을 잇는 방법입니다',
  },
  proposed: {
    line: '노선 OSM 대응(way_ids)에 이 묶음의 선로 id 를 넣습니다 — 착공 전 노선의 선형(OSM 계획 선로)이 되고, 그 노선을 짓는 계획의 선형에 쓰입니다',
  },
};

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const uniq = <T,>(xs: T[]) => [...new Set(xs)];

async function patchOsmMap(type: TargetType, id: string, fn: (m: OsmMap) => OsmMap) {
  const path = `/v1/admin/${type}/${encodeURIComponent(id)}`;
  const cur = await api<EntityResponse<{ osm_map?: OsmMap | null }>>(path);
  return api(path, { method: 'PATCH', ifMatch: cur.version, json: { osm_map: fn({ ...(cur.data.osm_map ?? {}) }) } });
}

/** 이 OSM 객체를 그 개체 osm_map 에 넣는 변환 */
function linkFn(cat: LinkCategory, detail: OsmObjectDetail): (m: OsmMap) => OsmMap {
  const it = detail.item;
  if (cat === 'feature')
    return (m) => ({
      ...m,
      feature_refs: uniq([...arr<string>(m.feature_refs), it.ref]),
      exclude_refs: arr<string>(m.exclude_refs).filter((x) => x !== it.ref),
    });
  if (cat === 'line') return (m) => ({ ...m, relation_ids: uniq([...arr<number>(m.relation_ids), it.osm_id]) });
  const ids = (detail.members ?? []).map((w) => w.way_id);
  const construction = (detail.members ?? []).some((w) => w.state === 'construction');
  return (m) => ({
    ...m,
    way_ids: uniq([...arr<number>(m.way_ids), ...ids]),
    exclude_way_ids: arr<number>(m.exclude_way_ids).filter((x) => !ids.includes(x)),
    ...(cat === 'way' && construction ? { include_construction: true } : {}),
  });
}

/** 연결 끊기 변환. 끊을 수 없는 연결(선로 공유)은 null + 이유 */
export function unlinkPlan(
  cat: LinkCategory,
  detail: OsmObjectDetail,
  m: OsmObjectMatch,
): { fn: (x: OsmMap) => OsmMap; note: string } | { fn: null; note: string } {
  const it = detail.item;
  if (m.type === 'station' || m.type === 'facility')
    return {
      fn: (x) => ({
        ...x,
        feature_refs: arr<string>(x.feature_refs).filter((r) => r !== it.ref),
        exclude_refs: uniq([...arr<string>(x.exclude_refs), it.ref]),
      }),
      note: `${m.name_ko} OSM 대응에서 ${it.ref} 를 지정 해제하고 제외(exclude_refs)에 넣습니다 — 자동으로 다시 잇지 않습니다`,
    };
  if (cat === 'line') {
    if (m.source !== 'relation')
      return {
        fn: null,
        note: '선로 공유로 이어진 것입니다 — 그 개체 OSM 대응의 선로 이름·선로 id 를 고쳐야 끊깁니다(노선은 지도 → OSM 매핑 점검)',
      };
    return {
      fn: (x) => ({ ...x, relation_ids: arr<number>(x.relation_ids).filter((r) => r !== it.osm_id) }),
      note: `${m.name_ko} OSM 대응(relation_ids)에서 ${it.osm_id} 를 뺍니다`,
    };
  }
  if (cat === 'way' && m.type === 'line' && m.source === 'way')
    return {
      fn: null,
      note: '노선 relation·선로 이름 공유로 이어진 것입니다 — 그 노선 OSM 대응에서 relation·이름을 고치거나, 이 선로만 빼려면 노선 OSM 대응의 제외 way(exclude_way_ids)에 넣으세요',
    };
  if ((cat === 'proposed' || cat === 'way') && m.type === 'line') {
    const ids = (detail.members ?? []).map((w) => w.way_id);
    const names = uniq([it.name, detail.tags.name, detail.tags['name:ko']].filter((s): s is string => !!s));
    return {
      fn: (x) => ({
        ...x,
        way_ids: arr<number>(x.way_ids).filter((w) => !ids.includes(w)),
        way_names: arr<string>(x.way_names).filter((n) => !names.includes(n)),
        exclude_way_ids: uniq([...arr<number>(x.exclude_way_ids), ...ids]),
      }),
      note: `${m.name_ko} OSM 대응에서 이 묶음의 선로 id·이름을 빼고 제외(exclude_way_ids)에 넣습니다 — 이름 자동으로 다시 잡히지 않습니다`,
    };
  }
  return { fn: null, note: '선로 공유로 이어진 것입니다 — 그 노선 OSM 대응에서 정리합니다' };
}

/** 쓰기 뒤 다시 불러오기. 역 그룹 대응은 물리화 뷰(0059, worker 가 몇 초 뒤 갱신)라 두 번 더 */
function useReload() {
  const qc = useQueryClient();
  return (type: TargetType) => {
    const reload = () =>
      Promise.all(
        ['osm-object', 'osm-objects', 'osm-link-candidates', 'entity', 'list'].map((k) =>
          qc.invalidateQueries({ queryKey: [k] }),
        ),
      );
    void reload();
    if (type === 'station') for (const ms of [4000, 10000]) setTimeout(() => void reload(), ms);
  };
}

export function useOsmMapWrite() {
  const reload = useReload();
  return useMutation({
    mutationFn: async (v: { type: TargetType; id: string; fn: (m: OsmMap) => OsmMap; done: string }) => {
      await patchOsmMap(v.type, v.id, v.fn);
      return v;
    },
    onSuccess: (v) => {
      toast.success(v.type === 'station' ? `${v.done}(몇 초 뒤 반영)` : v.done);
      reload(v.type);
    },
    onError: (e) => toast.error(errorText(e)),
  });
}

const statusText = (type: TargetType, s: string | null) =>
  !s
    ? null
    : type === 'plan'
      ? isCode('planStage', s)
        ? codeLabel('planStage', s)
        : s
      : isCode('status', s)
        ? codeLabel('status', s)
        : s;

/**
 * 역·시설 객체를 기본으로 이을 우리 개체(도메인 osmFeatureDefaultTarget 과 같은 규칙):
 * OSM 역 종류·신호소(signal_box — 우리 분류로는 신호장·신호소 = 역) → 역 그룹, 그 밖(차량기지·선로 구역 등) → 시설
 */
const STATION_LIKE_KINDS = [
  'station',
  'halt',
  'tram_stop',
  'station_construction',
  'station_proposed',
  'station_disused',
  'signal_box',
];
const defaultTarget = (cat: LinkCategory, detail: OsmObjectDetail): TargetType =>
  cat === 'feature' ? (STATION_LIKE_KINDS.includes(detail.item.kind) ? 'station' : 'facility') : TARGETS[cat][0]![0];

export function LinkPanel({ cat, detail }: { cat: LinkCategory; detail: OsmObjectDetail }) {
  const targets = TARGETS[cat];
  const [type, setType] = useState<TargetType>(() => defaultTarget(cat, detail));
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(t);
  }, [input]);
  useEffect(() => {
    setType(defaultTarget(cat, detail));
    setInput('');
  }, [detail.item.ref]);
  const ref = detail.item.ref;
  const cands = useQuery({
    queryKey: ['osm-link-candidates', cat, ref, type, q],
    queryFn: () =>
      api<{ items: OsmLinkCandidate[] }>(
        `/v1/admin/osm/objects/${cat}/${ref}/candidates${qs({ type, q: q || undefined })}`,
      ),
    placeholderData: (prev) => prev,
  });
  const write = useOsmMapWrite();
  const label = targets.find(([t]) => t === type)![1];

  return (
    <div className="flex flex-col gap-2 rounded border border-border p-2" data-testid="osm-link-panel">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">
          <Link2 className="mr-1 inline size-3.5" />
          우리 데이터와 연결
        </span>
        {targets.length > 1
          ? targets.map(([t, l]) => (
              <button
                key={t}
                data-testid={`osm-link-target-${t}`}
                className={`rounded border px-2 py-0.5 ${type === t ? 'border-primary bg-primary/10' : 'border-border'}`}
                onClick={() => setType(t)}
              >
                {l}
              </button>
            ))
          : null}
        <Input
          className="ml-auto h-7 w-48 text-xs"
          placeholder={`${label} 이름·id 검색`}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          data-testid="osm-link-q"
        />
      </div>
      <p className="text-fg-muted">
        {q
          ? `"${q}" 검색 결과`
          : cat === 'feature'
            ? `추천: 둘레 5km 안 ${label} — 이름이 같은 것 먼저, 가까운 순`
            : `추천: 이름이 비슷한 ${label} 순`}
        . {SAVES[cat][type]}(변경 이력에 남고 되돌릴 수 있음).
      </p>
      {cands.isLoading ? (
        <p className="text-fg-muted">불러오는 중…</p>
      ) : !cands.data?.items.length ? (
        <p className="text-fg-muted">후보가 없습니다 — 이름으로 검색해 보세요</p>
      ) : (
        <table className="w-full">
          <tbody>
            {cands.data.items.map((c) => (
              <tr key={c.id} className="border-t border-border first:border-t-0" data-testid="osm-link-candidate">
                <td className="py-1 pr-2">
                  <Link
                    to="/data/$type/$id"
                    params={{ type: c.type, id: c.id }}
                    search={c.type === 'station' || c.type === 'facility' ? { tab: 'osm' } : {}}
                    className="font-medium hover:underline"
                  >
                    {c.name_ko}
                  </Link>
                  <span className="ml-1 font-mono text-[11px] text-fg-muted">{c.id}</span>
                  {c.name_match ? (
                    <Badge tone="good" className="ml-1">
                      이름 같음
                    </Badge>
                  ) : null}
                  {c.sublabel && c.type !== 'line' && c.type !== 'plan' ? (
                    <div className="text-fg-muted">{c.sublabel}</div>
                  ) : null}
                </td>
                <td className="py-1 pr-2 text-right text-fg-muted">
                  {[
                    statusText(c.type, c.status),
                    c.distance_m != null ? `${c.distance_m.toLocaleString()}m` : null,
                    c.score != null && c.score >= 0.05 && !c.name_match ? `유사도 ${Math.round(c.score * 100)}%` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </td>
                <td className="w-20 py-1 text-right">
                  {c.linked ? (
                    <Badge tone="info">연결됨</Badge>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-xs"
                      data-testid="osm-link-add"
                      disabled={write.isPending}
                      onClick={() =>
                        write.mutate({
                          type: c.type,
                          id: c.id,
                          fn: linkFn(cat, detail),
                          done: `${c.name_ko} 와 연결했습니다`,
                        })
                      }
                    >
                      연결
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
