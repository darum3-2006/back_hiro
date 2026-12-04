import type { Project } from '~/types/project';
import type { Task } from '~/types/task';

/**
 * タスクの数値項目（KPI1〜3・計画工数・実績工数）。設計は docs/TASK_METRICS.md。
 * 使う / 使わないと KPI の名前はプロジェクト設定で決まる。「使わない」でも値は保持している。
 */
export const TASK_METRIC_FIELDS = [
  'kpi1',
  'kpi2',
  'kpi3',
  'plannedEffort',
  'actualEffort',
] as const;
export type TaskMetricField = (typeof TASK_METRIC_FIELDS)[number];

export interface TaskMetricDef {
  field: TaskMetricField;
  label: string;
}

type MetricSettings = Pick<
  Project,
  | 'kpi1Enabled'
  | 'kpi1Label'
  | 'kpi2Enabled'
  | 'kpi2Label'
  | 'kpi3Enabled'
  | 'kpi3Label'
  | 'effortEnabled'
>;

const KPI_INDEX = { kpi1: 1, kpi2: 2, kpi3: 3 } as const;

/** 項目の表示名。KPI は設定の名前（空なら「KPI1」等の仮の名前）、工数は固定 */
export const taskMetricLabel = (
  project: MetricSettings | null | undefined,
  field: TaskMetricField,
): string => {
  if (field === 'plannedEffort') return '計画工数';
  if (field === 'actualEffort') return '実績工数';
  const n = KPI_INDEX[field];
  return project?.[`kpi${n}Label`] || `KPI${n}`;
};

const isEnabled = (project: MetricSettings, field: TaskMetricField): boolean => {
  if (field === 'plannedEffort' || field === 'actualEffort') return project.effortEnabled;
  return project[`kpi${KPI_INDEX[field]}Enabled`];
};

/** プロジェクトで「使う」にしている項目を、表示順（KPI1〜3 → 計画工数 → 実績工数）で返す */
export const enabledTaskMetrics = (project: MetricSettings | null | undefined): TaskMetricDef[] =>
  project
    ? TASK_METRIC_FIELDS.filter((f) => isEnabled(project, f)).map((field) => ({
        field,
        label: taskMetricLabel(project, field),
      }))
    : [];

/** 変更履歴の表示名マップ（field → 表示名）。閲覧時点のプロジェクト設定で解決する */
export const taskMetricLabelMap = (
  project: MetricSettings | null | undefined,
): Record<TaskMetricField, string> =>
  Object.fromEntries(TASK_METRIC_FIELDS.map((f) => [f, taskMetricLabel(project, f)])) as Record<
    TaskMetricField,
    string
  >;

const numberFormat = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 });

/** 表示用の整形（桁区切り・小数点以下は最大 2 桁）。未入力は「—」 */
export const formatTaskMetric = (v: number | null | undefined): string =>
  v === null || v === undefined ? '—' : numberFormat.format(v);

/** 入力欄の初期値（桁区切りなしの素の数値）。未入力は空文字 */
export const taskMetricInputValue = (v: number | null | undefined): string =>
  v === null || v === undefined ? '' : String(v);

/** decimal(12,2) に収まる絶対値の上限（API と同じ） */
const MAX_ABS = 9_999_999_999.99;

export type TaskMetricParseResult =
  { ok: true; value: number | null } | { ok: false; message: string };

/**
 * 入力文字列を数値にする。空欄は null（未入力）。桁区切りのカンマと全角数字は受け付ける。
 * 小数点以下 3 桁以上と範囲外はエラー（黙って丸めない。API と同じルール）。
 */
export const parseTaskMetricInput = (raw: string): TaskMetricParseResult => {
  const s = raw
    .trim()
    .replace(/[０-９．－，]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    // 日本語入力のままマイナスを打つと「ー」（長音）や「−」（数学のマイナス）になる
    .replace(/[ー−‐]/g, '-')
    .replace(/,/g, '');
  if (s === '') return { ok: true, value: null };
  // 「.5」「1.」のような小数点の前後の省略も受け付ける
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return { ok: false, message: '数値を入力してください' };
  if ((s.split('.')[1]?.length ?? 0) > 2) {
    return { ok: false, message: '小数点以下は 2 桁までです' };
  }
  const value = Number(s);
  if (Math.abs(value) > MAX_ABS) {
    return { ok: false, message: `±${numberFormat.format(MAX_ABS)} の範囲で入力してください` };
  }
  return { ok: true, value };
};

/**
 * 一覧の並び替え用。未入力は昇順・降順どちらでも末尾に置く。
 * 降順は呼び出し側（TanStack Table）が結果の符号を反転するので、desc のときは未入力側の符号を
 * 先に反転しておき、反転後も末尾に来るようにする。
 */
export const compareTaskMetric = (
  a: Pick<Task, TaskMetricField>,
  b: Pick<Task, TaskMetricField>,
  field: TaskMetricField,
  desc = false,
): number => {
  const va = a[field];
  const vb = b[field];
  if (va === null && vb === null) return 0;
  const last = desc ? -1 : 1;
  if (va === null) return last;
  if (vb === null) return -last;
  return va - vb;
};
