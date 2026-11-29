/**
 * 위치 묶음의 주소 도구(2026-11-29): 도로명주소 ↔ 지번주소 변환, 주소 → 좌표, 좌표 → 주소.
 * GET /v1/admin/address/convert·geocode·reverse 결과를 폼에만 채운다 — 저장은 사람이 한다(C-8).
 */
import { useState } from 'react';
import { Badge, Button } from '@k-raildex/ui';
import { api, errorText, qs } from '../lib/api';

type Obj = Record<string, unknown>;

interface Candidate {
  road: string | null;
  jibun: string | null;
  zip: string | null;
  region_code: string | null;
  building: string | null;
  exact: boolean;
  approximate: boolean;
  point: { lat: number; lng: number } | null;
}
interface ConvertResult {
  provider: 'juso' | 'vworld';
  candidates: Candidate[];
  note: string | null;
}
interface GeocodeResult {
  provider: 'vworld';
  kind: 'road' | 'jibun';
  refined: string | null;
  point: { lat: number; lng: number };
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** 두 점 거리(m, 근사) */
function meters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const k = Math.PI / 180;
  const x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  const y = (b.lat - a.lat) * k;
  return Math.round(Math.sqrt(x * x + y * y) * 6_371_000);
}

export function AddressTools({ record, onChange }: { record: Obj; onChange: (v: Obj) => void }) {
  const road = str(record.address_road);
  const jibun = str(record.address_jibun);
  const geom = (record.geom as { lat: number; lng: number } | null) ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conv, setConv] = useState<ConvertResult | null>(null);
  const [geo, setGeo] = useState<GeocodeResult | null | 'none'>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const convert = (from: 'road' | 'jibun', address: string) =>
    run(async () => {
      setGeo(null);
      setConv(await api<ConvertResult>(`/v1/admin/address/convert${qs({ from, address })}`));
    });
  const geocode = () =>
    run(async () => {
      setConv(null);
      const r = await api<{ result: GeocodeResult | null }>(`/v1/admin/address/geocode${qs({ road, jibun })}`);
      setGeo(r.result ?? 'none');
    });

  /** 좌표 → 주소: 결과를 변환 후보 하나로 보여 준다(역지오코딩이라 늘 근사) */
  const reverse = () =>
    run(async () => {
      if (!geom) return;
      setGeo(null);
      const r = await api<{
        result: { road: string | null; jibun: string | null; zip: string | null; region_code: string | null } | null;
      }>(`/v1/admin/address/reverse${qs({ lat: geom.lat, lng: geom.lng })}`);
      setConv({
        provider: 'vworld',
        candidates: r.result ? [{ ...r.result, building: null, exact: false, approximate: true, point: geom }] : [],
        note: 'VWorld 역지오코딩 — 좌표가 놓인 필지·가까운 건물이라 역 건물 주소와 다를 수 있음(확인 후 저장)',
      });
    });

  const applyCandidate = (c: Candidate) => {
    onChange({
      ...record,
      address_road: c.road ?? road,
      address_jibun: c.jibun ?? jibun,
      ...(record.region_code == null && c.region_code
        ? { region_code: c.region_code, ...('region_basis' in record ? { region_basis: 'address' } : {}) }
        : {}),
    });
    setConv(null);
  };
  const applyPoint = (g: GeocodeResult) => {
    onChange({
      ...record,
      geom: g.point,
      coord_source: 'derived',
      coord_basis: null,
      ...('coord_same_as_id' in record ? { coord_same_as_id: null } : {}),
    });
    setGeo(null);
  };

  return (
    <div className="flex flex-col gap-2 md:col-span-2" data-testid="address-tools">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-fg-muted">주소 변환</span>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !road}
          onClick={() => road && convert('road', road)}
          data-testid="addr-to-jibun"
        >
          도로명 → 지번
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !jibun}
          onClick={() => jibun && convert('jibun', jibun)}
          data-testid="addr-to-road"
        >
          지번 → 도로명
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || (!road && !jibun)}
          onClick={geocode}
          data-testid="addr-geocode"
        >
          좌표 찾기
        </Button>
        <Button size="sm" variant="outline" disabled={busy || !geom} onClick={reverse} data-testid="addr-reverse">
          좌표 → 주소
        </Button>
        {busy ? <span className="text-xs text-fg-muted">찾는 중…</span> : null}
      </div>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
      {conv ? (
        <div className="rounded-md border border-border p-2 text-sm" data-testid="addr-candidates">
          <p className="mb-1 text-xs text-fg-muted">
            {conv.provider === 'juso' ? '행정안전부 도로명주소 API' : 'VWorld'}
            {conv.note ? ` — ${conv.note}` : ''}
          </p>
          {conv.candidates.length === 0 ? <p className="text-xs">결과 없음</p> : null}
          <ul className="flex flex-col gap-1">
            {conv.candidates.map((c, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <span>
                  {c.road ?? '(도로명 없음)'} <span className="text-fg-muted">·</span> {c.jibun ?? '(지번 없음)'}
                  {c.building ? <span className="text-fg-muted"> ({c.building})</span> : null}
                </span>
                {c.exact ? <Badge tone="good">입력과 일치</Badge> : null}
                {c.approximate ? <Badge tone="warn">근사</Badge> : null}
                <Button size="sm" variant="secondary" onClick={() => applyCandidate(c)} data-testid="addr-apply">
                  적용
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {geo === 'none' ? <p className="text-xs">좌표를 찾지 못함</p> : null}
      {geo && geo !== 'none' ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2 text-sm">
          <span>
            {geo.point.lat}, {geo.point.lng}
            <span className="text-fg-muted">
              {' '}
              — VWorld 지오코더({geo.kind === 'road' ? '도로명' : '지번'}){geo.refined ? `: ${geo.refined}` : ''}
            </span>
          </span>
          {geom ? <Badge tone="warn">기존 좌표와 {meters(geom, geo.point)} m</Badge> : null}
          <Button size="sm" variant="secondary" onClick={() => applyPoint(geo)} data-testid="addr-apply-point">
            좌표 적용(추정)
          </Button>
        </div>
      ) : null}
    </div>
  );
}
