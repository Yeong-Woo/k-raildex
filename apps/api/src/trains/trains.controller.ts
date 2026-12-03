/**
 * 관리 API — 열차 탭(ST-37)·역 그룹 시간표 탭(ST-38), docs/spec/04-api.md 4-5절.
 * 열차 운행·정차는 기계적 데이터라 읽기만. 쓰기는 원문 역명 별칭 제안(draft 제출 — 검수 대기)뿐이고,
 * 열차 메모·관계는 운영기관 PATCH(변경 묶음)로 쓴다.
 */
import { Body, Controller, Get, Inject, Param, Post, Query } from '@nestjs/common';
import { adminStopAliasProposalSchema, adminTrainProblemValues } from '@k-raildex/contracts';
import {
  adminStationTimetable,
  adminStopCandidates,
  adminTimetableEditions,
  adminTrainDetail,
  adminTrainList,
  DomainError,
  proposeStopAlias,
} from '@k-raildex/domain';
import { z } from 'zod';
import { CurrentPrincipal, RequireScope, type Principal } from '../auth/principal';
import { limitParam, offsetParam } from '../common/http';
import { DbService } from '../db/db.service';

type Q = Record<string, string | undefined>;
const opt = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

@Controller('v1/admin')
export class TrainsController {
  constructor(@Inject(DbService) private readonly dbs: DbService) {}

  /** 시간표 판 목록(상태 current·past·future, 운행 수) */
  @Get('timetable-editions')
  @RequireScope('admin:read')
  async editions() {
    return { items: await adminTimetableEditions(this.dbs.db) };
  }

  /** 열차 목록(운영기관 + 열차번호로 묶음) */
  @Get('trains')
  @RequireScope('admin:read')
  async list(@Query() query: Q) {
    const q = z
      .object({
        edition: opt,
        operator_id: opt,
        service_id: opt,
        train_class_id: opt,
        q: opt,
        problem: z.enum(adminTrainProblemValues).optional(),
        limit: limitParam,
        offset: offsetParam,
      })
      .parse(query);
    return adminTrainList(this.dbs.db, q);
  }

  /** 미해석 정차의 정거장 후보 */
  @Get('trains/stop-candidates')
  @RequireScope('admin:read')
  async candidates(@Query() query: Q) {
    const q = z
      .object({ trip_id: z.string().regex(/^\d+$/), seq: z.coerce.number().int().min(1), q: opt })
      .parse(query);
    return adminStopCandidates(this.dbs.db, q.trip_id, q.seq, q.q);
  }

  /** 원문 역명 별칭 제안 → draft 변경 묶음(검수 대기, 반영하지 않음) */
  @Post('trains/stop-alias')
  @RequireScope('admin:write')
  async proposeAlias(@Body() body: unknown, @CurrentPrincipal() p: Principal) {
    const input = adminStopAliasProposalSchema.parse(body ?? {});
    return this.dbs.withClient((c) =>
      proposeStopAlias(c, {
        trip_id: input.trip_id,
        seq: input.seq,
        line_station_id: input.line_station_id,
        author_id: p.userId,
        meta: { via: p.via },
      }),
    );
  }

  /** 열차 상세(운영기관 id + 열차번호, 모든 판) */
  @Get('trains/:operator/:trainNo')
  @RequireScope('admin:read')
  async detail(@Param('operator') operator: string, @Param('trainNo') trainNo: string) {
    const r = await adminTrainDetail(this.dbs.db, operator, trainNo);
    if (!r) throw new DomainError('not_found', `열차 ${operator} ${trainNo} 의 운행이 없음`);
    return r;
  }

  /** 역 그룹 시간표(판 선택 · 옛 역별 시간표 대조) */
  @Get('stations/:id/timetable')
  @RequireScope('admin:read')
  async stationTimetable(@Param('id') id: string, @Query() query: Q) {
    const q = z.object({ edition: opt }).parse(query);
    const r = await adminStationTimetable(this.dbs.db, id, q.edition);
    if (!r) throw new DomainError('not_found', `역 그룹 ${id} 가 없음`);
    return r;
  }
}
