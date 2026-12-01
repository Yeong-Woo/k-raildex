// 0075 운행 계통 재설계(ST-1~ST-27): 차량 형식(개체) · 계통 대응표·운행구간 이름 · 열차 메모·관계 ·
// 기계적 데이터(시간표 판·열차 운행·정차·공휴일)
import { bigint, boolean, date, integer, pgTable, primaryKey, smallint, text } from 'drizzle-orm/pg-core';
import { dateStr, entityPk, fuzzy, meta, names, rec } from './columns';
import { ingestRun } from './ingest';
import { lineStation, operator, station } from './network';
import { service, trainClass } from './service';
import { source } from './source';

export const rollingStockModel = pgTable('rolling_stock_model', {
  id: entityPk(),
  ...names(),
  operatorId: text('operator_id').references(() => operator.id, { onUpdate: 'cascade' }),
  trainClassId: text('train_class_id').references(() => trainClass.id, { onUpdate: 'cascade' }),
  status: text('status').notNull().default('active'),
  ...fuzzy('introduced'),
  maxSpeedKmh: integer('max_speed_kmh'),
  description: text('description'),
  ...rec(),
  ...meta(),
});

export const serviceSourceRoute = pgTable(
  'service_source_route',
  {
    serviceId: text('service_id')
      .notNull()
      .references(() => service.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    datasetKey: text('dataset_key').notNull(),
    sourceCode: text('source_code').notNull(),
    label: text('label'),
    note: text('note'),
    ord: integer('ord').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.datasetKey, t.sourceCode] })],
);

export const serviceRouteLabel = pgTable('service_route_label', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  serviceId: text('service_id')
    .notNull()
    .references(() => service.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  direction: text('direction').notNull(),
  originStationId: text('origin_station_id')
    .notNull()
    .references(() => station.id, { onUpdate: 'cascade' }),
  destStationId: text('dest_station_id')
    .notNull()
    .references(() => station.id, { onUpdate: 'cascade' }),
  runType: text('run_type').notNull(),
  pathKey: text('path_key').notNull().default(''),
  nameKo: text('name_ko').notNull(),
  nameEn: text('name_en'),
  ord: integer('ord').notNull().default(0),
  note: text('note'),
});

export const operatorTrainNote = pgTable('operator_train_note', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  operatorId: text('operator_id')
    .notNull()
    .references(() => operator.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  trainNo: text('train_no').notNull(),
  kind: text('kind').notNull().default('note'),
  ...fuzzy('date'),
  text: text('text').notNull(),
  sourceId: text('source_id')
    .notNull()
    .references(() => source.id, { onUpdate: 'cascade' }),
  ord: integer('ord').notNull().default(0),
});

export const operatorTrainRelation = pgTable('operator_train_relation', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  operatorId: text('operator_id')
    .notNull()
    .references(() => operator.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  trainNo: text('train_no').notNull(),
  relatedTrainNo: text('related_train_no').notNull(),
  kind: text('kind').notNull(),
  ...fuzzy('valid_from'),
  ...fuzzy('valid_to'),
  sourceId: text('source_id')
    .notNull()
    .references(() => source.id, { onUpdate: 'cascade' }),
  note: text('note'),
  ord: integer('ord').notNull().default(0),
});

export const timetableEdition = pgTable('timetable_edition', {
  id: text('id').primaryKey(),
  operatorId: text('operator_id')
    .notNull()
    .references(() => operator.id, { onUpdate: 'cascade' }),
  scope: text('scope').notNull(),
  validFrom: date('valid_from', dateStr).notNull(),
  validBasis: text('valid_basis').notNull(),
  validTo: date('valid_to', dateStr),
  dataAsOf: date('data_as_of', dateStr),
  title: text('title').notNull(),
  sourceId: text('source_id')
    .notNull()
    .references(() => source.id, { onUpdate: 'cascade' }),
  importRunId: bigint('import_run_id', { mode: 'number' }).references(() => ingestRun.id),
  note: text('note'),
});

export const trainTrip = pgTable('train_trip', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  editionId: text('edition_id')
    .notNull()
    .references(() => timetableEdition.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  operatorId: text('operator_id')
    .notNull()
    .references(() => operator.id, { onUpdate: 'cascade' }),
  trainNo: text('train_no').notNull(),
  serviceId: text('service_id').references(() => service.id, { onUpdate: 'cascade' }),
  viaServiceIds: text('via_service_ids').array().notNull().default([]),
  trainClassId: text('train_class_id').references(() => trainClass.id, { onUpdate: 'cascade' }),
  rollingStockModelId: text('rolling_stock_model_id').references(() => rollingStockModel.id, { onUpdate: 'cascade' }),
  runType: text('run_type').notNull().default('local'),
  direction: text('direction'),
  days: smallint('days').notNull(),
  holidayRule: text('holiday_rule').notNull().default('follow'),
  specialDays: text('special_days').array().notNull().default([]),
  daysRaw: text('days_raw').notNull(),
  originRaw: text('origin_raw'),
  destRaw: text('dest_raw'),
  note: text('note'),
  sourceRef: text('source_ref'),
});

export const trainTripStop = pgTable(
  'train_trip_stop',
  {
    tripId: bigint('trip_id', { mode: 'number' })
      .notNull()
      .references(() => trainTrip.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    lineStationId: text('line_station_id').references(() => lineStation.id, { onUpdate: 'cascade' }),
    rawName: text('raw_name').notNull(),
    arrSec: integer('arr_sec'),
    depSec: integer('dep_sec'),
    stops: boolean('stops').notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.tripId, t.seq] })],
);

export const holiday = pgTable('holiday', {
  day: date('day', dateStr).primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  sourceId: text('source_id')
    .notNull()
    .references(() => source.id, { onUpdate: 'cascade' }),
  importRunId: bigint('import_run_id', { mode: 'number' }).references(() => ingestRun.id),
});
