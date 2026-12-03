/** 품질(Soft 규칙) 집계·목록(docs/spec/04-api.md 4-3절, docs/spec/03-data-model.md 8-3절) */
import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { qualityItems, qualitySummary, reviewList } from '@k-raildex/domain';
import { z } from 'zod';
import { RequireScope } from '../auth/principal';
import { limitParam, offsetParam } from '../common/http';
import { DbService } from '../db/db.service';

@Controller('v1/admin/quality')
export class QualityController {
  constructor(@Inject(DbService) private readonly dbs: DbService) {}

  @Get()
  @RequireScope('admin:read')
  async summary() {
    return this.shared('summary', () => qualitySummary(this.dbs.db, { parallel: true }));
  }

  /**
   * 같은 집계를 여러 화면이 한꺼번에 부른다(대시보드·품질·지도 편집의 고르기 목록 — 품질 검토 U-8).
   * 계산 중인 요청이 있으면 그 결과를 함께 쓴다. 끝난 결과는 기억하지 않는다 — 품질은 변경 묶음 말고도
   * 시간표·OSM 수집·파생 갱신으로 바뀌어, 묵은 값을 줄 수 있어서다.
   */
  private readonly inflight = new Map<string, Promise<unknown>>();
  private shared<T>(key: string, run: () => Promise<T>): Promise<T> {
    const cur = this.inflight.get(key) as Promise<T> | undefined;
    if (cur) return cur;
    const p = run().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  /** 역·철도 노선 고르기 목록 + 개체별 걸린 규칙(지도 편집·철도 노선 편집) */
  @Get('entities/:type')
  @RequireScope('admin:read')
  async entities(@Param('type') type: string) {
    const t = z.enum(['station', 'line', 'plan', 'facility']).parse(type);
    return this.shared(`entities:${t}`, () => reviewList(this.dbs.db, t));
  }

  @Get(':rule')
  @RequireScope('admin:read')
  async items(@Param('rule') rule: string, @Query() query: Record<string, string | undefined>) {
    const q = z.object({ limit: limitParam, offset: offsetParam }).parse(query);
    return qualityItems(this.dbs.db, rule, q);
  }
}
