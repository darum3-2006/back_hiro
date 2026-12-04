import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * タスクの KPI1〜3・計画工数・実績工数と、プロジェクトごとの使う / 使わない・KPI 名の設定を追加する。
 * 設計は docs/TASK_METRICS.md。既存プロジェクトは「使わない」から始まる。
 */
export class AddTaskMetrics1789600000000 implements MigrationInterface {
  name = 'AddTaskMetrics1789600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`tasks\`
        ADD \`kpi1\` decimal(12,2) NULL COMMENT 'KPI1 の値（NULL = 未入力。表示名はプロジェクト設定）',
        ADD \`kpi2\` decimal(12,2) NULL COMMENT 'KPI2 の値（NULL = 未入力。表示名はプロジェクト設定）',
        ADD \`kpi3\` decimal(12,2) NULL COMMENT 'KPI3 の値（NULL = 未入力。表示名はプロジェクト設定）',
        ADD \`planned_effort\` decimal(12,2) NULL COMMENT '計画工数（NULL = 未入力。単位はプロジェクトの運用に任せる）',
        ADD \`actual_effort\` decimal(12,2) NULL COMMENT '実績工数（NULL = 未入力。単位はプロジェクトの運用に任せる）'
    `);
    await queryRunner.query(`
      ALTER TABLE \`projects\`
        ADD \`kpi1_enabled\` tinyint NOT NULL DEFAULT 0 COMMENT 'タスクの KPI1 を使う（false でも値は保持し、画面に出さないだけ）',
        ADD \`kpi1_label\` varchar(32) NULL COMMENT 'タスクの KPI1 の表示名（NULL = 仮の名前「KPI1」で表示）',
        ADD \`kpi2_enabled\` tinyint NOT NULL DEFAULT 0 COMMENT 'タスクの KPI2 を使う（false でも値は保持し、画面に出さないだけ）',
        ADD \`kpi2_label\` varchar(32) NULL COMMENT 'タスクの KPI2 の表示名（NULL = 仮の名前「KPI2」で表示）',
        ADD \`kpi3_enabled\` tinyint NOT NULL DEFAULT 0 COMMENT 'タスクの KPI3 を使う（false でも値は保持し、画面に出さないだけ）',
        ADD \`kpi3_label\` varchar(32) NULL COMMENT 'タスクの KPI3 の表示名（NULL = 仮の名前「KPI3」で表示）',
        ADD \`effort_enabled\` tinyint NOT NULL DEFAULT 0 COMMENT 'タスクの計画工数・実績工数を使う（false でも値は保持し、画面に出さないだけ）'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`projects\`
        DROP COLUMN \`effort_enabled\`,
        DROP COLUMN \`kpi3_label\`,
        DROP COLUMN \`kpi3_enabled\`,
        DROP COLUMN \`kpi2_label\`,
        DROP COLUMN \`kpi2_enabled\`,
        DROP COLUMN \`kpi1_label\`,
        DROP COLUMN \`kpi1_enabled\`
    `);
    await queryRunner.query(`
      ALTER TABLE \`tasks\`
        DROP COLUMN \`actual_effort\`,
        DROP COLUMN \`planned_effort\`,
        DROP COLUMN \`kpi3\`,
        DROP COLUMN \`kpi2\`,
        DROP COLUMN \`kpi1\`
    `);
  }
}
