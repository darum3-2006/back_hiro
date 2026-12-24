import type { SubtaskResponse } from '../../subtasks/subtasks.service';

/** 公開API のサブタスク表現。プロジェクト・親タスクの内部 UUID は露出しない */
export interface PublicSubtask {
  id: string;
  title: string;
  done: boolean;
  /** 担当メンバー（GET /projects/{key}/members の id）。未割当は null */
  assigneeMemberId: string | null;
  /** 期限（YYYY-MM-DD） */
  deadline: string | null;
  flagCodes: string[];
  /** メモ（Markdown） */
  memo: string | null;
  /** 親タスク内の並び順（昇順が画面の表示順） */
  position: number;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const toPublicSubtask = (s: SubtaskResponse): PublicSubtask => ({
  id: s.id,
  title: s.title,
  done: s.done,
  assigneeMemberId: s.assigneeMemberId,
  deadline: s.deadline,
  flagCodes: s.flagCodes,
  memo: s.memo,
  position: s.position,
  completedAt: s.completedAt,
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
});
