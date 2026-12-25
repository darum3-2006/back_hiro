import type { Project } from '../../projects/project.entity';

/** 公開API のプロジェクト表現。内部 UUID は露出せず key で識別する。 */
export interface PublicProject {
  key: string;
  name: string;
  description: string | null;
  /** アーカイブ済みか（一覧は非アーカイブのみ返すが、archive/unarchive の応答で状態を示す） */
  archived: boolean;
  /**
   * タスクの KPI1〜3 を使うかと、その名前（設計は docs/TASK_METRICS.md）。
   * 名前が null なら画面では「KPI1」等の仮の名前で表示される。「使わない」でもタスクの値は API で読み書きできる。
   */
  kpi1Enabled: boolean;
  kpi1Label: string | null;
  kpi2Enabled: boolean;
  kpi2Label: string | null;
  kpi3Enabled: boolean;
  kpi3Label: string | null;
  /** タスクの計画工数・実績工数を使うか */
  effortEnabled: boolean;
}

export const toPublicProject = (p: Project): PublicProject => ({
  key: p.key,
  name: p.name,
  description: p.description,
  archived: p.archivedAt !== null,
  kpi1Enabled: p.kpi1Enabled,
  kpi1Label: p.kpi1Label,
  kpi2Enabled: p.kpi2Enabled,
  kpi2Label: p.kpi2Label,
  kpi3Enabled: p.kpi3Enabled,
  kpi3Label: p.kpi3Label,
  effortEnabled: p.effortEnabled,
});
