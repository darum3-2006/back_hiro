import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { MASTER_COLORS } from '../../masters/dto/master-color';

/** 前後の空白を除いてから長さを検証する（保存時も trim するため、検証も同じ値で行う） */
const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateProjectDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  /** テーマ色（マスタ系と同じ色名）。null で解除 */
  @IsOptional()
  @ValidateIf((o: UpdateProjectDto) => o.color !== null)
  @IsIn(MASTER_COLORS)
  color?: (typeof MASTER_COLORS)[number] | null;

  /** true = アーカイブ、false = 復元 */
  @IsOptional()
  @IsBoolean()
  archived?: boolean;

  @IsOptional()
  @IsBoolean()
  highlightOverdueDeadline?: boolean;

  @IsOptional()
  @IsBoolean()
  highlightOverduePlannedStart?: boolean;

  @IsOptional()
  @IsBoolean()
  highlightOverduePlannedCompletion?: boolean;

  @IsOptional()
  @IsBoolean()
  highlightOverduePlannedRelease?: boolean;

  /**
   * Slack Incoming Webhook URL。null / '' で解除。非空のときだけ Slack の Webhook 形式を検証する。
   */
  @IsOptional()
  @ValidateIf((o: UpdateProjectDto) => o.slackWebhookUrl !== null && o.slackWebhookUrl !== '')
  @IsString()
  @MaxLength(512)
  @Matches(/^https:\/\/hooks\.slack\.com\/services\//, {
    message:
      'Slack の Incoming Webhook URL（https://hooks.slack.com/services/…）を指定してください',
  })
  slackWebhookUrl?: string | null;

  @IsOptional()
  @IsBoolean()
  slackNotifyTaskCreated?: boolean;

  @IsOptional()
  @IsBoolean()
  slackNotifyStatusChanged?: boolean;

  @IsOptional()
  @IsBoolean()
  slackNotifyTaskCompleted?: boolean;

  @IsOptional()
  @IsBoolean()
  kpi1Enabled?: boolean;

  /** KPI1 の表示名。null / 空文字で仮の名前（KPI1）に戻す */
  @IsOptional()
  @Transform(trimString)
  @ValidateIf((o: UpdateProjectDto) => o.kpi1Label !== null)
  @IsString()
  @MaxLength(32)
  kpi1Label?: string | null;

  @IsOptional()
  @IsBoolean()
  kpi2Enabled?: boolean;

  /** KPI2 の表示名。null / 空文字で仮の名前（KPI2）に戻す */
  @IsOptional()
  @Transform(trimString)
  @ValidateIf((o: UpdateProjectDto) => o.kpi2Label !== null)
  @IsString()
  @MaxLength(32)
  kpi2Label?: string | null;

  @IsOptional()
  @IsBoolean()
  kpi3Enabled?: boolean;

  /** KPI3 の表示名。null / 空文字で仮の名前（KPI3）に戻す */
  @IsOptional()
  @Transform(trimString)
  @ValidateIf((o: UpdateProjectDto) => o.kpi3Label !== null)
  @IsString()
  @MaxLength(32)
  kpi3Label?: string | null;

  @IsOptional()
  @IsBoolean()
  effortEnabled?: boolean;
}
