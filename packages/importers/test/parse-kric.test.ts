import { describe, expect, it } from 'vitest';
import type { RawPiece } from '../src/train/model';
import { kricSec, parseKricStationRows, type KricStationRow } from '../src/train/parse-kric';

const row = (p: Partial<KricStationRow>): KricStationRow => ({
  railOprIsttCd: 'AR',
  lnCd: 'A1',
  stinCd: 'A01',
  _stin_nm: '서울역',
  trnNo: 'A1003',
  dayCd: '8',
  arvTm: null,
  dptTm: null,
  orgStinCd: 'A01',
  tmnStinCd: 'A03',
  ...p,
});

describe('레일포털 역사별 운행시각표(kric_station)', () => {
  it('HHMMSS → 초, 빈칸·형식 다름 = null', () => {
    expect(kricSec('064500')).toBe(6 * 3600 + 45 * 60);
    expect(kricSec('000000')).toBe(0);
    expect(kricSec(null)).toBeNull();
    expect(kricSec('6:45')).toBeNull();
  });

  it('정거장별 행을 열차 하나로 묶고, 시각 순·시발/종착은 역 코드 → 이름, 첫 도착·끝 출발은 비운다', () => {
    const rows = [
      row({ stinCd: 'A03', _stin_nm: '홍대입구', arvTm: '065030', dptTm: '065040' }),
      row({ stinCd: 'A01', _stin_nm: '서울역', dptTm: '064500' }),
      row({ stinCd: 'A02', _stin_nm: '공덕', dptTm: '064830' }),
    ];
    const out: RawPiece[] = [];
    parseKricStationRows(rows, out, new Map());
    expect(out).toHaveLength(1);
    const t = out[0]!;
    expect(t.route_code).toBe('AR:A1');
    expect(t.days).toEqual({ days: 31, special_days: [] });
    expect(t.stops.map((s) => s.name)).toEqual(['서울역', '공덕', '홍대입구']);
    expect(t.stops[0]!.arr).toBeNull();
    expect(t.stops[2]!.dep).toBeNull();
    expect([t.origin_raw, t.dest_raw]).toEqual(['서울역', '홍대입구']);
  });

  it('토(7)가 있는 선의 휴일(9) = 일·공휴일, 없는 선의 휴일 = 토·일·공휴일', () => {
    const rows = [
      row({ railOprIsttCd: 'GJ', lnCd: '1', dayCd: '7', stinCd: 'a', dptTm: '060000' }),
      row({ railOprIsttCd: 'GJ', lnCd: '1', dayCd: '7', stinCd: 'b', _stin_nm: '공덕', arvTm: '060300' }),
      row({ railOprIsttCd: 'GJ', lnCd: '1', dayCd: '9', stinCd: 'a', dptTm: '060000' }),
      row({ railOprIsttCd: 'GJ', lnCd: '1', dayCd: '9', stinCd: 'b', _stin_nm: '공덕', arvTm: '060300' }),
      row({ dayCd: '9', stinCd: 'a', dptTm: '060000' }),
      row({ dayCd: '9', stinCd: 'b', _stin_nm: '공덕', arvTm: '060300' }),
    ];
    const out: RawPiece[] = [];
    parseKricStationRows(rows, out, new Map());
    const days = Object.fromEntries(out.map((p) => [`${p.route_code}|${p.days_raw}`, p.days!.days]));
    expect(days).toEqual({ 'GJ:1|토': 32, 'GJ:1|휴일': 192, 'AR:A1|휴일(토 포함)': 224 });
  });

  it('자정 넘김을 펴고, 고른 선만 읽고, 정거장 하나뿐인 열차는 버린다', () => {
    const rows = [
      row({ stinCd: 'a', dptTm: '235500' }),
      row({ stinCd: 'b', _stin_nm: '공덕', arvTm: '000500' }),
      row({ railOprIsttCd: 'GX', lnCd: 'A', trnNo: 'X0001', stinCd: 'c', dptTm: '055000' }),
      row({ trnNo: 'A9999', stinCd: 'a', dptTm: '100000' }),
    ];
    const out: RawPiece[] = [];
    const w = new Map<string, string[]>();
    parseKricStationRows(rows, out, w, new Set(['AR:A1']));
    expect(out).toHaveLength(1);
    expect(out[0]!.stops.map((s) => s.arr ?? s.dep)).toEqual([23 * 3600 + 55 * 60, 86400 + 5 * 60]);
    expect(w.get('정거장이 하나뿐인 열차')).toHaveLength(1);
  });
});
