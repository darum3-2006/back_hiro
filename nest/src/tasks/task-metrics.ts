import { registerDecorator, ValidationOptions } from 'class-validator';
import type { ValueTransformer } from 'typeorm';

/**
 * タスクの数値項目（KPI1〜3・計画工数・実績工数）。設計は docs/TASK_METRICS.md。
 * 監査ログの field 名・API の項目名・Entity のプロパティ名はすべてこの名前でそろえる。
 */
export const TASK_METRIC_FIELDS = [
  'kpi1',
  'kpi2',
  'kpi3',
  'plannedEffort',
  'actualEffort',
] as const;
export type TaskMetricField = (typeof TASK_METRIC_FIELDS)[number];
export type TaskMetrics = Record<TaskMetricField, number | null>;

/** decimal(12,2) に収まる絶対値の上限（整数部分 10 桁・小数部分 2 桁） */
export const TASK_METRIC_MAX_ABS = 9_999_999_999.99;

/**
 * decimal 列 ⇔ number の変換。MySQL ドライバは decimal を文字列で返すため、読み出し時に数値へ戻す。
 */
export const decimalTransformer: ValueTransformer = {
  to: (v: number | null | undefined) => v,
  from: (v: string | number | null) => (v === null || v === undefined ? null : Number(v)),
};

/** 小数点以下 2 桁以内か（浮動小数の誤差を吸収するため 100 倍して丸めた値と比べる） */
const hasAtMostTwoDecimals = (v: number): boolean => Math.round(v * 100) / 100 === v;

export const isValidTaskMetric = (v: unknown): v is number =>
  typeof v === 'number' &&
  Number.isFinite(v) &&
  Math.abs(v) <= TASK_METRIC_MAX_ABS &&
  hasAtMostTwoDecimals(v);

/**
 * KPI・工数の入力検証。number のみ受け、小数点以下 3 桁以上と範囲外はエラーにする（黙って丸めない）。
 * null / undefined の扱いは併用する @IsOptional() に任せる。
 */
export const IsTaskMetric =
  (options?: ValidationOptions): PropertyDecorator =>
  (target: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isTaskMetric',
      target: target.constructor,
      propertyName: propertyName as string,
      options,
      validator: { validate: (v: unknown) => isValidTaskMetric(v) },
    });
  };

/** DTO から指定された数値項目だけを取り出す（undefined = 送られていない） */
export const pickTaskMetrics = (dto: Partial<TaskMetrics>): Partial<TaskMetrics> => {
  const out: Partial<TaskMetrics> = {};
  for (const f of TASK_METRIC_FIELDS) {
    if (dto[f] !== undefined) out[f] = dto[f];
  }
  return out;
};
