import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * 公開API: サブタスク作成の入力。
 * 内部 API の DTO とは別に持ち、内部の変更が公開APIの契約に漏れないようにする。
 */
export class PublicCreateSubtaskDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title!: string;

  /** 担当メンバー（GET /projects/{key}/members の id）。省略・null で未割当 */
  @IsOptional()
  @IsUUID()
  assigneeMemberId?: string | null;

  /** 期限（YYYY-MM-DD） */
  @IsOptional()
  @IsDateString()
  deadline?: string | null;

  /** メモ（Markdown） */
  @IsOptional()
  @IsString()
  @MaxLength(50_000)
  memo?: string | null;

  /** 完了済みとして作るなら true */
  @IsOptional()
  @IsBoolean()
  done?: boolean;

  /** フラグコード（GET /projects/{key}/flags の code）。プロジェクトに無いコードを含むと 400 */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  flagCodes?: string[];
}

/** 公開API: サブタスク部分更新の入力。送った項目だけ変わる（flagCodes は全置換） */
export class PublicUpdateSubtaskDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title?: string;

  /** null で未割当に戻す */
  @IsOptional()
  @IsUUID()
  assigneeMemberId?: string | null;

  /** null で期限なしに戻す */
  @IsOptional()
  @IsDateString()
  deadline?: string | null;

  /** null（または空文字）でメモを消す */
  @IsOptional()
  @IsString()
  @MaxLength(50_000)
  memo?: string | null;

  @IsOptional()
  @IsBoolean()
  done?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  flagCodes?: string[];
}
