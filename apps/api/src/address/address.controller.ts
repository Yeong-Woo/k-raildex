/**
 * 주소 변환(docs/spec/04-api.md 4-3절): 도로명주소 ↔ 지번주소(행정안전부 도로명주소 API, 없으면 VWorld), 주소 → 좌표·좌표 → 주소(VWorld).
 * 결과는 개체를 바꾸지 않는다 — 관리 앱이 폼에 채우고 사람이 저장한다(C-8).
 */
import { Controller, Get, Inject, Query } from '@nestjs/common';
import { convertAddress, geocodeAddress, reverseGeocode } from '@k-raildex/domain';
import { z } from 'zod';
import { RequireScope } from '../auth/principal';
import { EXTERNAL_HTTP, type ExternalHttp } from '../tokens';

const text = z.string().trim().min(2).max(200);

@Controller('v1/admin/address')
export class AddressController {
  constructor(@Inject(EXTERNAL_HTTP) private readonly http: ExternalHttp) {}

  /** ?from=road|jibun&address=… → 같은 건물·필지의 다른 쪽 주소 후보 */
  @Get('convert')
  @RequireScope('admin:read')
  async convert(@Query() query: Record<string, string | undefined>) {
    const q = z.object({ from: z.enum(['road', 'jibun']), address: text }).parse(query);
    return convertAddress(this.http, q.from, q.address);
  }

  /** ?road=…&jibun=… (하나 이상) → 좌표(WGS84). 못 찾으면 { result: null } */
  @Get('geocode')
  @RequireScope('admin:read')
  async geocode(@Query() query: Record<string, string | undefined>) {
    const q = z
      .object({ road: text.optional(), jibun: text.optional() })
      .refine((v) => v.road || v.jibun, { message: 'road 또는 jibun 이 필요함' })
      .parse(query);
    return { result: await geocodeAddress(this.http, q) };
  }

  /** ?lat=…&lng=… (WGS84) → 그 점의 도로명·지번(근사). 못 찾으면 { result: null } */
  @Get('reverse')
  @RequireScope('admin:read')
  async reverse(@Query() query: Record<string, string | undefined>) {
    const q = z.object({ lat: z.coerce.number(), lng: z.coerce.number() }).parse(query);
    return { result: await reverseGeocode(this.http, q) };
  }
}
