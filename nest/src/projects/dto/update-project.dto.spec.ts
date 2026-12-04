import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UpdateProjectDto } from './update-project.dto';

const validate = (plain: Record<string, unknown>) => {
  const dto = plainToInstance(UpdateProjectDto, plain);
  return { dto, errors: validateSync(dto) };
};

describe('UpdateProjectDto の KPI 名', () => {
  it('前後の空白を除いた長さで 32 文字以内なら通る', () => {
    const { dto, errors } = validate({ kpi1Label: `  ${'あ'.repeat(32)}  ` });
    expect(errors).toHaveLength(0);
    expect(dto.kpi1Label).toBe('あ'.repeat(32));
  });

  it('空白を除いても 33 文字以上ならエラー', () => {
    expect(validate({ kpi2Label: 'あ'.repeat(33) }).errors).toHaveLength(1);
  });

  it('null は仮の名前に戻す指定として通る', () => {
    expect(validate({ kpi3Label: null }).errors).toHaveLength(0);
  });
});
