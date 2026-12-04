import type { MasterColor } from '~/types/master';

export interface TaskLink {
  label: string;
  url: string;
}

export interface Task {
  id: string;
  projectId: string;
  /** 共有リンク用の不透明な短縮コード（/:tenantKey/:shortCode） */
  shortCode: string;
  /** プロジェクト内連番（表示用 #N） */
  seq: number;
  content: string;
  links: TaskLink[];
  requesterMemberId: string | null;
  requestingDeptCode: string | null;
  assigneeMemberId: string | null;
  priorityCode: string | null;
  statusCode: string;
  deadline: string | null;
  plannedStartDate: string | null;
  plannedCompletionDate: string | null;
  plannedReleaseDate: string | null;
  /** KPI・工数（docs/TASK_METRICS.md）。null = 未入力。プロジェクトで「使わない」でも値は返る */
  kpi1: number | null;
  kpi2: number | null;
  kpi3: number | null;
  plannedEffort: number | null;
  actualEffort: number | null;
  /** 完了日時。ステータスが完了扱い (isTerminal=true) の間だけ値を持つ */
  completedAt: string | null;
  /** 最新ステータス変更日時（新規作成時は作成時刻、以後ステータス変更のたび更新） */
  statusChangedAt: string;
  tagCodes: string[];
  flagCodes: string[];
  /** このタスクに付いたコメント件数（一覧のアイコン表示用） */
  commentCount: number;
  /**
   * 最新コメント（一覧の「最新コメント表示」モード用）。includeLatestComment で取得した
   * ときだけ付く。取得時にコメントが無ければ null。
   */
  latestComment?: TaskLatestComment | null;
  description: string;
  createdAt: string;
  updatedAt: string;
}

/** タスク一覧に添える最新コメント 1 件 */
export interface TaskLatestComment {
  body: string;
  /** 投稿者メンバー（null = 削除済みメンバー） */
  authorMemberId: string | null;
  createdAt: string;
}

/** グローバル検索（プロジェクト横断）の結果 1 件。 */
export interface TaskSearchResult {
  shortCode: string;
  seq: number;
  content: string;
  statusCode: string;
  statusLabel: string;
  projectId: string;
  projectName: string;
}

/**
 * ホームダッシュボード用「自分のタスク」。プロジェクト横断のため
 * projectId / projectName を含み、表示に必要な最小限のみ。
 */
export interface MyTask {
  shortCode: string;
  seq: number;
  content: string;
  statusCode: string;
  statusLabel: string;
  /** ステータスマスタの表示色（プロジェクト設定）。バッジ色に使う。 */
  statusColor: MasterColor;
  priorityCode: string | null;
  deadline: string | null;
  projectId: string;
  projectName: string;
}
