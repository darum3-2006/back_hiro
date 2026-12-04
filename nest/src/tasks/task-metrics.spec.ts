import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateTaskDto } from './dto/update-task.dto';
import { decimalTransformer, isValidTaskMetric, pickTaskMetrics } from './task-metrics';

describe('isValidTaskMetric', () => {
  it.each([0, 1, -1, 1.5, -0.25, 0.29, 1234.56, 9_999_999_999.99, -9_999_999_999.99])(
    '%p は受け付ける',
    (v) => {
      expect(isValidTaskMetric(v)).toBe(true);
    },
  );

  it.each([1.234, 0.001, 10_000_000_000, -10_000_000_000, NaN, Infinity, '1.5', null, undefined])(
    '%p は受け付けない',
    (v) => {
      expect(isValidTaskMetric(v)).toBe(false);
    },
  );
});

describe('IsTaskMetric（DTO 検証）', () => {
  const errorsOf = async (body: object) =>
    (await validate(plainToInstance(UpdateTaskDto, body))).map((e) => e.property);

  it('null は未入力として受け付ける', async () => {
    expect(await errorsOf({ kpi1: null, actualEffort: null })).toEqual([]);
  });

  it('小数点以下 3 桁・文字列・範囲外はエラー', async () => {
    expect(await errorsOf({ kpi1: 1.234, kpi2: '3', plannedEffort: 1e10 })).toEqual([
      'kpi1',
      'kpi2',
      'plannedEffort',
    ]);
  });
});

describe('decimalTransformer', () => {
  it('DB の文字列を number に戻し、NULL は null のまま', () => {
    expect(decimalTransformer.from('-12.50')).toBe(-12.5);
    expect(decimalTransformer.from(null)).toBeNull();
  });
});

describe('pickTaskMetrics', () => {
  it('送られた項目だけを取り出す（null は未入力に戻す指定として残す）', () => {
    expect(pickTaskMetrics({ kpi1: 1, kpi2: null })).toEqual({ kpi1: 1, kpi2: null });
  });
});
