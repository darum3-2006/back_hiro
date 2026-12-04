import type { MasterColor } from '~/types/master';

export interface Project {
  id: string;
  key: string;
  name: string;
  description: string | null;
  /** テーマ色（ヘッダ等の背景に使う。null=未設定） */
  color: MasterColor | null;
  archivedAt: string | null;
  highlightOverdueDeadline: boolean;
  highlightOverduePlannedStart: boolean;
  highlightOverduePlannedCompletion: boolean;
  highlightOverduePlannedRelease: boolean;
  /** Slack Webhook が設定済みか（URL の生値は返さない） */
  slackWebhookConfigured: boolean;
  slackNotifyTaskCreated: boolean;
  slackNotifyStatusChanged: boolean;
  slackNotifyTaskCompleted: boolean;
  /** タスクの KPI1〜3 を使うか（false でも値は保持し、画面に出さないだけ） */
  kpi1Enabled: boolean;
  kpi2Enabled: boolean;
  kpi3Enabled: boolean;
  /** KPI の表示名（null = 仮の名前「KPI1」等で表示） */
  kpi1Label: string | null;
  kpi2Label: string | null;
  kpi3Label: string | null;
  /** タスクの計画工数・実績工数を使うか */
  effortEnabled: boolean;
  /**
   * ログインユーザーがこのプロジェクトを編集できるか。テナント admin か ProjectMember なら true。
   * 閲覧権だけの人と readonly ロールは false（このプロジェクトは見るだけ）
   */
  canEdit: boolean;
}
