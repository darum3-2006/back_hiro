<script setup lang="ts">
import dayjs from 'dayjs';
import { h, resolveComponent } from 'vue';
import type { ColumnSizingInfoState, Row } from '@tanstack/vue-table';
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui';
import { VueDraggable } from 'vue-draggable-plus';
import {
  apiCreateSavedView,
  apiDeleteSavedView,
  apiDuplicateSavedView,
  apiUpdateSavedView,
} from '~/api/saved-views';
import { apiUpdateSubtask } from '~/api/subtasks';
import {
  apiBulkUpdateTasks,
  apiGetTask,
  apiGetTaskBySeq,
  apiUpdateTask,
  type BulkUpdateTasksInput,
} from '~/api/tasks';
import type { DateRangeValue } from '~/components/DateRangeFilter.vue';
import type {
  SavedView,
  SavedViewConfig,
  SavedViewSort,
  SavedViewVisibility,
} from '~/types/saved-view';
import type { SubtaskRow } from '~/types/subtask';
import type { Task } from '~/types/task';
import { fmtDateTime, fmtRelative } from '~/utils/date';
import { isTaskDatePast } from '~/utils/task-overdue';
import {
  compareTaskMetric,
  enabledTaskMetrics,
  formatTaskMetric,
  TASK_METRIC_FIELDS,
  taskMetricLabelMap,
  type TaskMetricField,
} from '~/utils/task-metrics';

const api = useApi();

const UButton = resolveComponent('UButton');
const UIcon = resolveComponent('UIcon');
const UPopover = resolveComponent('UPopover');
const DateRangeFilter = resolveComponent('DateRangeFilter');
const FilterValueList = resolveComponent('FilterValueList');

const route = useRoute();
const router = useRouter();

const currentProjectId = useCurrentProjectId();
const currentUserId = useCurrentUserId();

// 既定では完了タスクを取得しない（ペイロード削減）。完了表示 ON、または
// ステータスを明示選択しているとき（終端ステータス選択もあり得る）は全件取得する。
// 後段の showCompleted / statusFilter ref より前で評価するため URL クエリを直接見る。
const includeCompleted = computed(
  () => route.query.showCompleted === '1' || Boolean(route.query.status),
);

// 最新コメント表示モード: 内容セルの下に各タスクの最新コメントを出す。
// 個人の表示好みなので全プロジェクト共通で localStorage に記憶する（ssr: false のため
// setup 時点で読める。初回フェッチから latestComment 付きで取れるよう useTasks より前に置く）。
const LATEST_COMMENT_MODE_KEY = 'tasks:show-latest-comment';
const showLatestComment = ref(localStorage.getItem(LATEST_COMMENT_MODE_KEY) === '1');
watch(showLatestComment, (v) => localStorage.setItem(LATEST_COMMENT_MODE_KEY, v ? '1' : '0'));

// フィルタを画面間で共有・記憶（await より前に登録）。一覧は SavedView と協調した
// 独自復元を行うため自動復元は切り、保存のみ利用する。
useTaskFilterMemory({ autoRestore: false });

// 1 本ずつ await すると往復が直列に積み上がるため、全取得を先に開始してまとめて待つ
const [
  { data: tasks, refresh: refreshTasks, status: tasksStatus },
  { data: projectSubtasks, refresh: refreshSubtasks },
  { data: statuses, refresh: refreshStatuses },
  { data: priorities, refresh: refreshPriorities },
  { data: tags, refresh: refreshTags },
  { data: flags, refresh: refreshFlags },
  { data: members, refresh: refreshMembers },
  { data: departments },
  { data: projects },
  { data: savedViews, refresh: refreshSavedViews },
] = await Promise.all([
  useTasks(currentProjectId, includeCompleted, showLatestComment),
  useProjectSubtasks(currentProjectId),
  useTaskStatuses(currentProjectId),
  useTaskPriorities(currentProjectId),
  useTags(currentProjectId),
  useFlags(currentProjectId),
  useMembers(currentProjectId),
  useDepartments(),
  useProjects(),
  useSavedViews(currentProjectId),
]);

// 他ユーザーの変更（SSE）を受けて表示中のデータを自動反映する
useProjectEvents(currentProjectId, {
  'tasks.changed': () => {
    void refreshTasks();
    void refreshSubtasks();
  },
  // コメント件数・最新コメントは一覧の取得結果に含まれるので、コメント変更でも再取得する
  'comments.changed': () => void refreshTasks(),
  'masters.changed': () => {
    void refreshStatuses();
    void refreshPriorities();
    void refreshTags();
    void refreshFlags();
  },
  'members.changed': () => void refreshMembers(),
  'views.changed': () => void refreshSavedViews(),
});
const currentProject = computed(() => projects.value.find((p) => p.id === currentProjectId.value));
// KPI・工数の列名（KPI 名はプロジェクト設定で変わる）。見出し・セル・表示列メニューで共有する
const metricLabels = computed(() => taskMetricLabelMap(currentProject.value));

// プロジェクトで「使わない」にしている KPI・工数の列（表示列・並び替えの対象から外す）
const disabledMetricColumns = computed<Set<string>>(() => {
  const enabled = new Set<string>(enabledTaskMetrics(currentProject.value).map((m) => m.field));
  return new Set(TASK_METRIC_FIELDS.filter((f) => !enabled.has(f)));
});

const currentMemberId = computed<string | null>(() => {
  const userId = currentUserId.value;
  if (!userId) return null;
  return members.value.find((m) => m.userId === userId)?.id ?? null;
});

const priorityMap = computed(() => Object.fromEntries(priorities.value.map((p) => [p.code, p])));
const tagMap = computed(() => Object.fromEntries(tags.value.map((t) => [t.code, t])));
const flagMap = computed(() => Object.fromEntries(flags.value.map((f) => [f.code, f])));
const memberMap = computed(() => Object.fromEntries(members.value.map((m) => [m.id, m])));
const departmentMap = computed(() => Object.fromEntries(departments.value.map((d) => [d.code, d])));

// ===== フィルタ / ソート: URL クエリで同期 =====
/**
 * URL クエリを書き換える。既定は replace（フィルタ等の操作で履歴を積まない）。
 * `push: true` はタスク詳細の開閉など、ブラウザの「戻る」で戻れてほしい操作に使う。
 */
const updateQuery = (
  changes: Record<string, string | undefined>,
  options: { push?: boolean } = {},
) => {
  const merged = { ...route.query, ...changes };
  const cleaned = Object.fromEntries(
    Object.entries(merged).filter(([, v]) => v !== undefined && v !== ''),
  );
  if (options.push) router.push({ query: cleaned });
  else router.replace({ query: cleaned });
};

const queryString = (key: string): string => (route.query[key] as string | undefined) ?? '';

const taskFilters = useTaskFilters({
  tasks,
  statuses,
  priorities,
  members,
  tags,
  flags,
  departments,
});
// フィルタは board / gantt と同じ useTaskFilters を正本にする（URL クエリキーも共有）。
// 一覧固有の絞り込み（サブタスクの子行）だけは、下で applied 系プリミティブから自前に組む。
// フィルタ UI そのものは TaskFilterChipBar が taskFilters を丸ごと受け取って描くので、
// ここで取り出すのは一覧固有の処理（行の描画・サブタスク子行・列ヘッダ）が使う分だけ。
const {
  statusMap,
  search,
  showCompleted,
  statusSelectItems,
  prioritySelectItems,
  valueFilterByKey,
  filteredTasks,
  applied,
  dateFilters,
  matchesDateRange,
} = taskFilters;

/** 行内の依頼部署ピッカー用。部署はテナント単位なのでプロジェクトによらず全件出す */
const departmentSelectItems = computed(() =>
  departments.value.map((d) => ({ value: d.code, label: d.name })),
);

// このページでの用途は行内の担当者ピッカー（タスク/サブタスク）のみなので、
// readonly（閲覧のみ）ユーザー紐づきメンバーを除外する（依頼者の行内編集は無い）
const memberSelectItems = computed(() =>
  assignableMembers(members.value).map((m) => ({ label: m.displayName, value: m.id })),
);

// ===== タスク詳細スライドオーバー: URL クエリで連動 =====
// URL にはタスクの連番(seq, 表示用 #N)を載せる。詳細ページは projectId スコープなので
// seq はプロジェクト内一意で曖昧にならない。内部処理は解決した Task の id を使う。
// 旧 URL は UUID を載せていたので、後方互換で id 解決も受け付ける（解決後 seq に正規化）。
const taskParam = computed<string | null>(() => queryString('task') || null);

// 一覧から解決したタスク（取得対象＝既定では未完了のみ、に依存）
const taskFromList = computed<Task | null>(() => {
  const raw = taskParam.value;
  if (!raw) return null;
  const n = Number(raw);
  if (Number.isInteger(n) && n > 0) {
    return tasks.value.find((t) => t.seq === n) ?? null;
  }
  // 後方互換: 旧 URL の UUID
  return tasks.value.find((t) => t.id === raw) ?? null;
});

// 開いているタスクのキャッシュ。詳細スライドで完了（終端ステータス）にすると
// 既定の一覧取得（未完了のみ）から外れて解決できなくなるため、直近の値を保持して
// スライドを開いたままにする。一覧に居る間は最新へ同期する。
const openTaskCache = ref<Task | null>(null);
// immediate: 再読込/ディープリンクで初回から解決済みのケースもキャッシュに取り込む
watch(
  taskFromList,
  (t) => {
    if (t) openTaskCache.value = t;
  },
  { immediate: true },
);
// task パラメータが消えた（スライドを閉じた）らキャッシュを捨てる。
// closeSlideover で先に null にすると、URL が seq のまま selectedTask が null になり
// normalizeTaskParam が「見つかりません」を誤発火するため、パラメータ消滅に同期させる。
// コメントアイコンから開いたときだけ true。詳細スライドをコメント位置へスクロールさせる一回限りの意図。
const focusComments = ref(false);
watch(taskParam, (raw) => {
  if (!raw) {
    openTaskCache.value = null;
    focusComments.value = false;
    navSeqs.value = null;
    navFetched.value = null;
  }
});

// ===== 詳細スライドの上下移動 =====
// スライドを開いたときの一覧の表示順（タスク番号）を控え、開いている間はこの順番で
// 前後のタスクへ移動する。操作で並び替わったり一覧から外れたりしても順番は変わらない。
const navSeqs = ref<number[] | null>(null);
// 一覧から外れたタスクへ移るときに単体取得した結果。URL の切替より先に用意しておき、
// 切替の瞬間に selectedTask が解決できずスライドが閉じかけるのを防ぐ。
const navFetched = ref<Task | null>(null);
const navLoading = ref(false);

const selectedTask = computed<Task | null>(() => {
  const raw = taskParam.value;
  if (!raw) return null;
  if (taskFromList.value) return taskFromList.value;
  // 一覧から外れた場合でも、キャッシュが同じタスクを指していればそれを使う
  const cached = openTaskCache.value;
  if (cached && (String(cached.seq) === raw || cached.id === raw)) return cached;
  const fetched = navFetched.value;
  if (fetched && String(fetched.seq) === raw) return fetched;
  return null;
});
// 上下移動で単体取得したタスクもキャッシュに載せ、以降の更新（updateTaskField）で最新を保つ
watch(selectedTask, (t) => {
  if (t) openTaskCache.value = t;
});

// 該当タスクが解決できたときだけ開く（未存在の番号で空パネルを出さない）。
const slideoverOpen = computed(() => selectedTask.value !== null);

/**
 * 開いているタスクを URL に反映する。
 * ユーザーが開いた・閉じた操作は push（「戻る」でその前の表示に戻れるように）。
 * 存在しない番号の除去や旧 URL の正規化など、自動の補正は replace（戻るで同じ補正を繰り返さない）。
 */
const setSelectedTaskSeq = (seq: number | null, options: { push?: boolean } = {}) => {
  updateQuery({ task: seq === null ? undefined : String(seq) }, options);
};

/** 一覧の今の表示順（親タスクのみ・ソート適用後）を上下移動の順番として控える */
const captureNavOrder = () => {
  const rows = tableRef.value?.tableApi?.getRowModel().rows ?? [];
  // 一覧の描画前（行が無い）なら控えない。次の機会（スライドの開き直し等）に取り直す
  if (rows.length === 0) return;
  navSeqs.value = rows.filter((r) => !isSubRow(r.original)).map((r) => r.original.seq);
};

// URL 直開き（ディープリンク・リロード）でも、開いた時点の表示順を控える
watch(
  slideoverOpen,
  async (open) => {
    if (!import.meta.client || !open || navSeqs.value) return;
    await nextTick();
    if (slideoverOpen.value && !navSeqs.value) captureNavOrder();
  },
  { immediate: true },
);

const openTask = (task: Task) => {
  focusComments.value = false;
  // 一覧の行から開いた時点の並びを控える（開いたまま別の行を開いた場合も、その時点で取り直す）
  captureNavOrder();
  setSelectedTaskSeq(task.seq, { push: true });
};

// コメントアイコンから開く: コメント位置までスクロールする意図を立ててから開く
const openTaskComments = (task: Task) => {
  focusComments.value = true;
  captureNavOrder();
  setSelectedTaskSeq(task.seq, { push: true });
};

const navIndex = computed(() => {
  const t = selectedTask.value;
  if (!t || !navSeqs.value) return -1;
  return navSeqs.value.indexOf(t.seq);
});
/** 詳細スライドの上下ボタンの状態。控えた順番に今のタスクが無ければ出さない */
const detailNav = computed(() => {
  const seqs = navSeqs.value;
  const i = navIndex.value;
  if (!seqs || i < 0) return null;
  return {
    hasPrev: i > 0,
    hasNext: i < seqs.length - 1,
    loading: navLoading.value,
    position: `${i + 1} / ${seqs.length}`,
  };
});

/**
 * 控えた順番で前（-1）/ 次（+1）のタスクへ移る。一覧から外れたタスクは単体取得してから開き、
 * 削除・別プロジェクトへの移動で取得できない（404）タスクは順番から除いて飛ばす。
 */
const moveDetail = async (offset: -1 | 1): Promise<void> => {
  const seqs = navSeqs.value;
  const i = navIndex.value;
  if (!seqs || i < 0 || navLoading.value) return;
  const seq = seqs[i + offset];
  if (seq === undefined) return;
  if (!tasks.value.some((t) => t.seq === seq)) {
    navLoading.value = true;
    let notFound = false;
    try {
      navFetched.value = await apiGetTaskBySeq(api, currentProjectId.value, seq);
    } catch (e) {
      notFound = (e as { statusCode?: number }).statusCode === 404;
      if (!notFound) toast.add({ title: 'タスクを開けませんでした', color: 'error' });
    }
    navLoading.value = false;
    if (notFound) {
      navSeqs.value = seqs.filter((s) => s !== seq);
      return moveDetail(offset);
    }
    if (!navFetched.value || navFetched.value.seq !== seq) return;
  }
  focusComments.value = false;
  setSelectedTaskSeq(seq, { push: true });
};

const closeSlideover = () => {
  setSelectedTaskSeq(null, { push: true });
};

const createSlideoverOpen = ref(false);
const flagOpsOpen = ref(false);
const toast = useToast();

// フラグ操作はサブタスクのフラグも書き換えるので、タスクと合わせて子行も再取得する
const onFlagOpsDone = async () => {
  await Promise.all([refreshTasks(), refreshSubtasks()]);
};

// URL の task パラメータを検証・正規化する。
// - 見つからない番号/ID → 通知して一覧へ戻す（空パネルを出さない）
// - UUID 等 seq 以外で解決できた場合 → URL を seq へ正規化
// 同じ param に対して一覧の再取得を一度だけ試したか（無限ループ防止）
let refreshedForParam: string | null = null;
// 解決処理（再取得→単体取得）の実行中フラグ。処理中は watcher の再入で
// 「見つかりません」を誤発火しない（refreshTasks の status 変化で再入するため）。
let resolvingParam = false;
const normalizeTaskParam = async () => {
  const raw = taskParam.value;
  if (raw === null) {
    refreshedForParam = null;
    return;
  }
  // 一覧の読込が完了するまでは判定しない（取得中に selectedTask が一時的に null になり
  // 「見つかりません」を誤発火するのを防ぐ）。
  if (tasksStatus.value !== 'success') return;
  if (resolvingParam) return;

  // 読込済みでも見つからない場合、一覧が古い可能性（他ユーザーが作成した新着タスクを
  // 通知から開いた等）。同じ param につき一度だけ再取得してから再判定する。
  if (!selectedTask.value && refreshedForParam !== raw) {
    refreshedForParam = raw;
    resolvingParam = true;
    try {
      await refreshTasks();
      // 再取得でも解決できない場合、一覧の取得対象外（完了済み等）の可能性。
      // 単体取得で解決してキャッシュに載せ、スライドを開けるようにする。
      if (!selectedTask.value) {
        try {
          const n = Number(raw);
          const fetched =
            Number.isInteger(n) && n > 0
              ? await apiGetTaskBySeq(api, currentProjectId.value, n)
              : await apiGetTask(api, currentProjectId.value, raw); // 旧 URL の UUID 互換
          openTaskCache.value = fetched;
        } catch {
          // 単体でも見つからない → 下の「見つかりません」処理へ
        }
      }
    } finally {
      resolvingParam = false;
    }
    // 解決中に別のタスクへ移った/閉じた場合は、この呼び出しでは何もしない
    if (taskParam.value !== raw) return;
  }

  const task = selectedTask.value;
  if (!task) {
    toast.add({ title: '指定されたタスクは見つかりませんでした', color: 'warning' });
    setSelectedTaskSeq(null);
    return;
  }
  if (raw !== String(task.seq)) {
    setSelectedTaskSeq(task.seq);
  }
};
watch([taskParam, selectedTask, tasksStatus], normalizeTaskParam);
onMounted(normalizeTaskParam);

const onTaskCreated = async (task: Task) => {
  await refreshTasks();
  toast.add({
    title: 'タスクを作成しました',
    description: `#${task.seq} ${task.content}`,
    color: 'success',
    icon: 'i-lucide-check',
    actions: [
      {
        label: '開く',
        color: 'success',
        variant: 'outline',
        onClick: () => setSelectedTaskSeq(task.seq, { push: true }),
      },
    ],
  });
};

// ===== サブタスク（案X: 一覧に子行として出す） =====
type DisplayRow = Task & { __kind: 'task' | 'sub'; __sub?: SubtaskRow };
const isSubRow = (r: Task): boolean => (r as DisplayRow).__kind === 'sub';
const subOf = (r: Task): SubtaskRow | undefined => (r as DisplayRow).__sub;

// deadline 以外の日付範囲フィルタが有効か（子は deadline しか持たないので、その時は子を除外）
const hasNonDeadlineDateFilter = computed(() =>
  Object.entries(dateFilters).some(([key, f]) => key !== 'deadline' && f.isActive.value),
);

// 一覧に出すサブタスク行（担当/期限/検索/フラグ/完了表示を適用。ステータス等の絞り込み時は除外）
/**
 * 子行が自分の値を持たないフィルタ。これらが有効なときは子行を一切出さない。
 * 親の値で代用すると「その条件の子」ではないものが混ざるため。
 *
 * ⚠️ フィルタを追加したら、ここに載せるか下の個別判定に足すかを必ず決めること。
 * どちらもしないと、条件に合わない親の子行が漏れて表示される。
 */
const PARENT_ONLY_FILTER_KEYS = ['status', 'priority', 'tag', 'requestingDept'] as const;

const filteredSubtaskRows = computed<SubtaskRow[]>(() => {
  if (
    PARENT_ONLY_FILTER_KEYS.some((k) => applied[k].value.length > 0) ||
    hasNonDeadlineDateFilter.value
  ) {
    return [];
  }
  const assigneeSet = new Set(applied.assignee.value);
  const flagSet = new Set(applied.flag.value);
  const flagNotSet = new Set(applied.flagNot.value);
  // タグ・ステータスの除外は「その案件ごと隠す」意図なので、子は自分の値を持たないぶん親の値で判定する
  const tagNotSet = new Set(applied.tagNot.value);
  const statusNotSet = new Set(applied.statusNot.value);
  const parentMap =
    tagNotSet.size > 0 || statusNotSet.size > 0 ? new Map(tasks.value.map((t) => [t.id, t])) : null;
  return projectSubtasks.value.filter((s) => {
    if (parentMap) {
      const parent = parentMap.get(s.taskId);
      if (parent?.tagCodes.some((c) => tagNotSet.has(c))) return false;
      if (parent && statusNotSet.has(parent.statusCode)) return false;
    }
    if (!showCompleted.value && s.done) return false;
    if (search.value) {
      const q = search.value.toLowerCase();
      const seqQuery = q.replace(/^#/, '');
      const matched =
        (/^\d+$/.test(seqQuery) && String(s.parentSeq).startsWith(seqQuery)) ||
        s.title.toLowerCase().includes(q) ||
        s.parentContent.toLowerCase().includes(q);
      if (!matched) return false;
    }
    if (assigneeSet.size > 0) {
      const matchesNone = !s.assigneeMemberId && assigneeSet.has(NO_ASSIGNEE);
      const matchesId = s.assigneeMemberId && assigneeSet.has(s.assigneeMemberId);
      if (!matchesNone && !matchesId) return false;
    }
    // フラグは子も自分の値を持つのでフィルタを適用する
    if (flagSet.size > 0 && !s.flagCodes.some((c) => flagSet.has(c))) return false;
    if (flagNotSet.size > 0 && s.flagCodes.some((c) => flagNotSet.has(c))) return false;
    if (!matchesDateRange(s.deadline, dateFilters.deadline.range.value)) return false;
    return true;
  });
});

// 「表示対象の子」を持つ親の id。束ね役として親行を隠すのはこの集合だけ。
// 子が全部フィルタで消える（例: 全完了 & 完了非表示）親は、消えないよう通常行で出す。
const parentTaskIds = computed(() => new Set(filteredSubtaskRows.value.map((s) => s.taskId)));

// タスクごとのサブタスク進捗（done/total）。親行のバッジ表示に使う
const subtaskProgress = computed(() => {
  const m = new Map<string, { done: number; total: number }>();
  for (const s of projectSubtasks.value) {
    const e = m.get(s.taskId) ?? { done: 0, total: 0 };
    e.total += 1;
    if (s.done) e.done += 1;
    m.set(s.taskId, e);
  }
  return m;
});

// 一覧に出すタスク行（表示対象の子を持つ親のみ除外）。選択・件数は
// 表示上限クリップ後の selectableTasks / displayRows を基準にする
const visibleTasks = computed(() =>
  filteredTasks.value.filter((t) => !parentTaskIds.value.has(t.id)),
);

// 表示行 = タスク行 ＋ サブタスク（子）。ソートは UTable がこの配列に対して行う
const displayRows = computed<Task[]>(() => {
  const taskRows: DisplayRow[] = visibleTasks.value.map((t) => ({ ...t, __kind: 'task' }));
  // 子が自分の値を持たない列（ステータス・優先度・予定日など）は親の値を入れて、
  // それらの列でソートしたとき子が親の位置にまとまるようにする。
  // 各セルは isSubRow 分岐で空表示になるため、親の値が画面に出ることはない。
  const taskMap = new Map(tasks.value.map((t) => [t.id, t]));
  const subRows: DisplayRow[] = filteredSubtaskRows.value.map((s) => {
    const parent = taskMap.get(s.taskId);
    return {
      id: s.id,
      projectId: s.projectId,
      shortCode: '',
      seq: s.parentSeq, // No ソートは親タスクの位置に子がまとまる（親行は畳まれて出ないため）
      content: s.title,
      description: '',
      links: [],
      statusCode: parent?.statusCode ?? '',
      priorityCode: parent?.priorityCode ?? null,
      assigneeMemberId: s.assigneeMemberId,
      requesterMemberId: parent?.requesterMemberId ?? null,
      requestingDeptCode: parent?.requestingDeptCode ?? null,
      deadline: s.deadline,
      plannedStartDate: parent?.plannedStartDate ?? null,
      plannedCompletionDate: parent?.plannedCompletionDate ?? null,
      plannedReleaseDate: parent?.plannedReleaseDate ?? null,
      // KPI・工数も日付と同じく親の値（並び替えで親の位置に子がまとまる。セルには出さない）
      ...(Object.fromEntries(TASK_METRIC_FIELDS.map((f) => [f, parent?.[f] ?? null])) as Pick<
        Task,
        TaskMetricField
      >),
      completedAt: parent?.completedAt ?? null,
      statusChangedAt: parent?.statusChangedAt ?? s.updatedAt,
      tagCodes: [],
      flagCodes: s.flagCodes,
      commentCount: 0,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      __kind: 'sub',
      __sub: s,
    };
  });
  return [...taskRows, ...subRows];
});

// 子行のインライン完了トグル
const toggleSubtaskDone = async (s: SubtaskRow, done: boolean) => {
  await apiUpdateSubtask(api, currentProjectId.value, s.taskId, s.id, { done });
  await refreshSubtasks();
};
// 子行の担当・期限・フラグのインライン編集
const updateSubtaskField = async (
  s: SubtaskRow,
  patch: { assigneeMemberId?: string | null; deadline?: string | null; flagCodes?: string[] },
) => {
  try {
    await apiUpdateSubtask(api, currentProjectId.value, s.taskId, s.id, patch);
    await refreshSubtasks();
  } catch (e) {
    const message = (e as { data?: { message?: string } }).data?.message;
    toast.add({
      title: 'サブタスクを更新できませんでした',
      description: message,
      color: 'error',
    });
  }
};
// 子行クリックで親タスク詳細を開く
const openParentOfSub = (s: SubtaskRow) => setSelectedTaskSeq(s.parentSeq, { push: true });
// 子の期限切れ（未完了 かつ 期限が今日より前）
const subOverdue = (s: SubtaskRow): boolean =>
  Boolean(s.deadline) && !s.done && dayjs(s.deadline).isBefore(dayjs(), 'day');
// 子の期限が親タスクの期限を超えている（詳細パネルと同じ警告）
const subOverParent = (s: SubtaskRow): boolean =>
  Boolean(s.deadline && s.parentDeadline && s.deadline > s.parentDeadline);

const sorting = computed<{ id: string; desc: boolean }[]>({
  get: () => {
    // 未指定時は空配列を返す。実在しない列 id を渡すと TanStack Table が
    // 「Column with id 'id' does not exist.」と警告するため。
    const id = queryString('sort');
    if (!id) return [];
    // 「使わない」にした KPI・工数の列での並び替え（URL・保存ビュー由来）は、見えない列で並ぶので無視する
    if (disabledMetricColumns.value.has(id)) return [];
    return [{ id, desc: queryString('sortDir') === 'desc' }];
  },
  set: (v) => {
    if (v.length === 0) {
      updateQuery({ sort: undefined, sortDir: undefined });
    } else {
      updateQuery({ sort: v[0]!.id, sortDir: v[0]!.desc ? 'desc' : 'asc' });
    }
  },
});

interface SortColumn {
  getIsSorted: () => false | 'asc' | 'desc';
  /** 引数なしで呼ぶと 3-state 循環: 未ソート → asc → desc → 未ソート */
  toggleSorting: () => void;
  getCanResize: () => boolean;
  getIsResizing: () => boolean;
}
interface ResizeHeader {
  getResizeHandler: () => (e: unknown) => void;
  column: { id: string; getIsResizing: () => boolean };
}

// ===== 列並び替え (ヘッダー grip ドラッグ) =====
// 干渉を避けるため、ドラッグソースは header 左端の grip アイコンに限定する。
// ドロップターゲットは header wrapper 全体で受け、左右どちらに落としたかで
// before / after を判定する。
const dragColumnId = ref<string | null>(null);
const dragOverColumnId = ref<string | null>(null);
const dragOverSide = ref<'before' | 'after' | null>(null);

const resetDragState = () => {
  dragColumnId.value = null;
  dragOverColumnId.value = null;
  dragOverSide.value = null;
};

/**
 * grip の dragstart 時に「列全体の縦長プレビュー」を作って setDragImage に渡す。
 * 既存の th と同じ幅で、そのまま上から数行ぶんのセルテキストを並べたゴースト。
 * ブラウザがゴーストを描画した直後 (次マイクロタスク) に DOM から取り除く。
 */
const buildColumnGhost = (grip: HTMLElement): HTMLElement | null => {
  const th = grip.closest('th');
  const table = th?.closest('table');
  if (!th || !table) return null;
  const cellIndex = Array.from(th.parentElement!.children).indexOf(th);
  if (cellIndex < 0) return null;

  const ghost = document.createElement('div');
  const thRect = th.getBoundingClientRect();
  const bg = getComputedStyle(table).backgroundColor || 'white';
  Object.assign(ghost.style, {
    position: 'fixed',
    top: '-9999px',
    left: '-9999px',
    width: `${thRect.width}px`,
    background: bg,
    border: '1px solid rgba(99, 102, 241, 0.6)',
    borderRadius: '4px',
    boxShadow: '0 8px 20px rgba(0,0,0,0.18)',
    overflow: 'hidden',
    fontSize: '12px',
  } as CSSStyleDeclaration);

  // ヘッダー部分
  const headDiv = document.createElement('div');
  Object.assign(headDiv.style, {
    padding: '4px 8px',
    background: 'rgba(99, 102, 241, 0.12)',
    fontWeight: '600',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  } as CSSStyleDeclaration);
  headDiv.textContent = (th.textContent ?? '').trim();
  ghost.appendChild(headDiv);

  // 表示中の上から最大 5 行ぶんのセルテキストを抜粋
  const rows = table.querySelectorAll<HTMLTableRowElement>('tbody tr');
  for (let i = 0; i < Math.min(rows.length, 5); i += 1) {
    const td = rows[i]!.children[cellIndex] as HTMLElement | undefined;
    if (!td) continue;
    const row = document.createElement('div');
    Object.assign(row.style, {
      padding: '4px 8px',
      borderTop: '1px solid rgba(0,0,0,0.08)',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    } as CSSStyleDeclaration);
    row.textContent = (td.textContent ?? '').trim().slice(0, 60);
    ghost.appendChild(row);
  }
  document.body.appendChild(ghost);
  return ghost;
};

const onGripDragStart = (e: DragEvent, columnId: string) => {
  if (!e.dataTransfer) return;
  e.dataTransfer.effectAllowed = 'move';
  // 一部ブラウザは setData 必須でないと dragend しか発火しないケースがある
  e.dataTransfer.setData('text/plain', columnId);

  const grip = e.currentTarget as HTMLElement;
  const ghost = buildColumnGhost(grip);
  if (ghost) {
    e.dataTransfer.setDragImage(ghost, 12, 12);
    // ブラウザがゴーストを画像化した直後に DOM から除去 (次マイクロタスク)
    setTimeout(() => ghost.remove(), 0);
  }

  dragColumnId.value = columnId;
};

const onHeaderDragOver = (e: DragEvent, columnId: string) => {
  if (!dragColumnId.value || dragColumnId.value === columnId) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const midX = rect.left + rect.width / 2;
  dragOverColumnId.value = columnId;
  dragOverSide.value = e.clientX < midX ? 'before' : 'after';
};

const onHeaderDrop = (e: DragEvent, columnId: string) => {
  e.preventDefault();
  const src = dragColumnId.value;
  if (!src || src === columnId) {
    resetDragState();
    return;
  }
  const from = columnOrder.value.indexOf(src);
  let to = columnOrder.value.indexOf(columnId);
  if (from === -1 || to === -1) {
    resetDragState();
    return;
  }
  if (dragOverSide.value === 'after') to += 1;
  if (from < to) to -= 1;
  if (from === to) {
    resetDragState();
    return;
  }
  const next = [...columnOrder.value];
  next.splice(from, 1);
  next.splice(to, 0, src);
  columnOrder.value = next;
  resetDragState();
};

/** th 全幅をカバーする wrapper。左端に grip ドラッグ、右端にリサイズハンドルを配置 */
const wrapHeader = (children: unknown[], header: ResizeHeader) => {
  const isResizing = header.column.getIsResizing();
  const columnId = header.column.id;
  const showBefore = dragOverColumnId.value === columnId && dragOverSide.value === 'before';
  const showAfter = dragOverColumnId.value === columnId && dragOverSide.value === 'after';
  return h(
    'div',
    {
      class: 'relative flex items-center w-full min-w-0 overflow-hidden pr-2',
      onDragover: (e: DragEvent) => onHeaderDragOver(e, columnId),
      onDrop: (e: DragEvent) => onHeaderDrop(e, columnId),
      onDragend: resetDragState,
    },
    [
      h(UIcon, {
        name: 'i-lucide-grip-vertical',
        class:
          'shrink-0 mr-1 size-3.5 text-muted opacity-50 hover:opacity-100 cursor-grab active:cursor-grabbing',
        draggable: true,
        onDragstart: (e: DragEvent) => onGripDragStart(e, columnId),
        title: 'ドラッグで列を並べ替え',
      }),
      ...(children as never[]),
      h('div', {
        'data-resize-handle': columnId,
        class: [
          'absolute top-0 right-0 h-full w-1.5 cursor-col-resize select-none touch-none transition-colors',
          // 常時うっすら見える色にしておき、ホバー/ドラッグで強調する。
          isResizing ? 'bg-primary' : 'bg-accented hover:bg-primary/60',
        ].join(' '),
        onMousedown: (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          header.getResizeHandler()(e);
        },
        onTouchstart: header.getResizeHandler(),
        // ダブルクリックで左隣の列を内容に自動フィット
        onDblclick: (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          autoFitColumn(columnId);
        },
        title: 'ダブルクリックで内容に合わせて調整',
      }),
      // ドロップ位置インジケータ
      showBefore
        ? h('div', {
            class: 'absolute left-0 top-0 bottom-0 w-0.5 bg-primary pointer-events-none',
          })
        : null,
      showAfter
        ? h('div', {
            class: 'absolute right-0 top-0 bottom-0 w-0.5 bg-primary pointer-events-none',
          })
        : null,
    ],
  );
};

const sortHeader = (label: string) => {
  return ({ column, header }: { column: SortColumn; header: ResizeHeader }) => {
    const sorted = column.getIsSorted();
    return wrapHeader(
      [
        h(UButton, {
          color: 'neutral',
          variant: 'ghost',
          label,
          class: '-mx-2.5 min-w-0 data-[state=open]:bg-elevated',
          ui: { label: 'truncate min-w-0' },
          icon:
            sorted === 'asc'
              ? 'i-lucide-arrow-up'
              : sorted === 'desc'
                ? 'i-lucide-arrow-down'
                : 'i-lucide-arrow-up-down',
          onClick: () => column.toggleSorting(),
        }),
      ],
      header,
    );
  };
};

const plainHeader = (label: string) => {
  return ({ header }: { header: ResizeHeader }) =>
    wrapHeader([h('span', { class: 'text-sm truncate min-w-0' }, label)], header);
};

/**
 * 漏斗アイコン + フィルタ UI の Popover。ヘッダに差す共通部品。
 * 中身（日付範囲 / 選択肢リスト）は呼び出し側が渡す。
 */
const filterPopoverButton = (active: boolean, ariaLabel: string, content: () => VNode | VNode[]) =>
  h(
    UPopover,
    { ui: { content: 'p-0 w-auto' } },
    {
      default: () =>
        h(UButton, {
          color: active ? 'primary' : 'neutral',
          variant: active ? 'soft' : 'ghost',
          size: 'xs',
          icon: 'i-lucide-filter',
          'aria-label': ariaLabel,
          class: 'ml-0.5 shrink-0',
        }),
      content,
    },
  );

/** ソートボタン。ラベルクリックで昇順/降順を切り替える */
const sortButton = (label: string, column: SortColumn) => {
  const sorted = column.getIsSorted();
  return h(UButton, {
    color: 'neutral',
    variant: 'ghost',
    label,
    class: '-mx-2.5 min-w-0 data-[state=open]:bg-elevated',
    ui: { label: 'truncate min-w-0' },
    icon:
      sorted === 'asc'
        ? 'i-lucide-arrow-up'
        : sorted === 'desc'
          ? 'i-lucide-arrow-down'
          : 'i-lucide-arrow-up-down',
    onClick: () => column.toggleSorting(),
  });
};

/** ソートボタン + 日付範囲フィルタの Popover を持つヘッダ */
const sortAndDateFilterHeader = (
  label: string,
  active: ComputedRef<boolean>,
  range: Ref<DateRangeValue>,
) => {
  return ({ column, header }: { column: SortColumn; header: ResizeHeader }) =>
    wrapHeader(
      [
        sortButton(label, column),
        filterPopoverButton(active.value, `${label}の範囲でフィルタ`, () =>
          h(DateRangeFilter, {
            modelValue: range.value,
            'onUpdate:modelValue': (v: DateRangeValue) => {
              range.value = v;
            },
          }),
        ),
      ],
      header,
    );
};

/**
 * 列 ID からフィルタを引くための対応。ここに載せた列はヘッダの漏斗からも絞り込める。
 * チップバーと同じ ref を読み書きするので、どちらから操作しても同期する。
 */
const COLUMN_FILTER_KEY: Record<string, FilterArrayKey> = {
  statusCode: 'status',
  priorityCode: 'priority',
  assigneeMemberId: 'assignee',
  requestingDeptCode: 'requestingDept',
  tagCodes: 'tag',
  flagCodes: 'flag',
};

/** 選択肢リストの Popover を持つヘッダ。`sortable` false の列はソートボタンを出さない */
const valueFilterHeader = (label: string, columnId: string, opts: { sortable: boolean }) => {
  const filterKey = COLUMN_FILTER_KEY[columnId]!;
  return ({ column, header }: { column: SortColumn; header: ResizeHeader }) => {
    const f = valueFilterByKey.get(filterKey);
    if (!f) return wrapHeader([h('span', { class: 'text-sm truncate min-w-0' }, label)], header);
    return wrapHeader(
      [
        opts.sortable
          ? sortButton(label, column)
          : h('span', { class: 'text-sm truncate min-w-0' }, label),
        filterPopoverButton(f.isActive.value, `${label}でフィルタ`, () =>
          h(FilterValueList, {
            items: f.items.value,
            triState: f.triState,
            searchPlaceholder: `${label}を検索…`,
            include: f.include.value,
            'onUpdate:include': (v: string[]) => {
              f.include.value = v;
            },
            ...(f.exclude
              ? {
                  exclude: f.exclude.value,
                  'onUpdate:exclude': (v: string[]) => {
                    if (f.exclude) f.exclude.value = v;
                  },
                }
              : {}),
          }),
        ),
      ],
      header,
    );
  };
};

/** リサイズハンドル配置用 + 列幅を th/td の style に反映する meta */
const RESIZABLE_META = {
  class: { th: 'relative' },
  style: {
    th: (header: { column: { id: string; getSize: () => number } }) => {
      const w = header.column.getSize();
      const isDragging = dragColumnId.value === header.column.id;
      return {
        width: `${w}px`,
        minWidth: `${w}px`,
        maxWidth: `${w}px`,
        ...(isDragging ? { opacity: '0.3' } : {}),
      };
    },
    td: (cell: { column: { id: string; getSize: () => number } }) => {
      const w = cell.column.getSize();
      const isDragging = dragColumnId.value === cell.column.id;
      return {
        width: `${w}px`,
        minWidth: `${w}px`,
        maxWidth: `${w}px`,
        ...(isDragging ? { opacity: '0.3' } : {}),
      };
    },
  },
} as const;

// 列幅の上限。手動ドラッグでも URL 由来でもこの値を超えさせない
// （巨大値でレイアウトを破壊されるのを防ぐ）。TanStack の getSize() が
// [minSize, maxSize] でクランプするため、各列に maxSize として付与する。
const COLUMN_MAX_WIDTH = 1000;

const columns: TableColumn<Task>[] = [
  { accessorKey: 'seq', header: sortHeader('No'), size: 64, minSize: 48, meta: RESIZABLE_META },
  {
    accessorKey: 'content',
    header: sortHeader('内容'),
    size: 360,
    minSize: 120,
    meta: RESIZABLE_META,
  },
  {
    accessorKey: 'assigneeMemberId',
    header: valueFilterHeader('担当者', 'assigneeMemberId', { sortable: true }),
    size: 140,
    minSize: 80,
    meta: RESIZABLE_META,
    sortingFn: (a: Row<Task>, b: Row<Task>) => {
      const na = memberMap.value[a.original.assigneeMemberId ?? '']?.displayName ?? '';
      const nb = memberMap.value[b.original.assigneeMemberId ?? '']?.displayName ?? '';
      return na.localeCompare(nb, 'ja');
    },
  },
  {
    accessorKey: 'statusCode',
    header: valueFilterHeader('ステータス', 'statusCode', { sortable: true }),
    size: 140,
    minSize: 80,
    meta: RESIZABLE_META,
    sortingFn: (a: Row<Task>, b: Row<Task>) => {
      const oa = statusMap.value[a.original.statusCode]?.order ?? 999;
      const ob = statusMap.value[b.original.statusCode]?.order ?? 999;
      // 同値内は No 順（子行は親の No を持つので、親の位置にまとまる）
      return oa - ob || a.original.seq - b.original.seq;
    },
  },
  {
    accessorKey: 'priorityCode',
    header: valueFilterHeader('優先度', 'priorityCode', { sortable: true }),
    size: 100,
    minSize: 60,
    meta: RESIZABLE_META,
    sortingFn: (a: Row<Task>, b: Row<Task>) => {
      const oa = a.original.priorityCode
        ? (priorityMap.value[a.original.priorityCode]?.order ?? 999)
        : 999;
      const ob = b.original.priorityCode
        ? (priorityMap.value[b.original.priorityCode]?.order ?? 999)
        : 999;
      return oa - ob || a.original.seq - b.original.seq;
    },
  },
  {
    accessorKey: 'tagCodes',
    header: valueFilterHeader('タグ', 'tagCodes', { sortable: false }),
    enableSorting: false,
    size: 200,
    minSize: 80,
    meta: RESIZABLE_META,
  },
  {
    accessorKey: 'flagCodes',
    header: valueFilterHeader('フラグ', 'flagCodes', { sortable: false }),
    enableSorting: false,
    size: 200,
    minSize: 80,
    meta: RESIZABLE_META,
  },
  {
    accessorKey: 'deadline',
    header: sortAndDateFilterHeader(
      '期限',
      dateFilters.deadline.isActive,
      dateFilters.deadline.range,
    ),
    size: 120,
    minSize: 80,
    meta: RESIZABLE_META,
    sortingFn: (a: Row<Task>, b: Row<Task>) => {
      const da = a.original.deadline ?? '9999-12-31';
      const db = b.original.deadline ?? '9999-12-31';
      return da.localeCompare(db);
    },
  },
  {
    accessorKey: 'plannedStartDate',
    header: sortAndDateFilterHeader(
      '着手予定日',
      dateFilters.plannedStart.isActive,
      dateFilters.plannedStart.range,
    ),
    size: 120,
    minSize: 80,
    meta: RESIZABLE_META,
    sortingFn: (a: Row<Task>, b: Row<Task>) => {
      const da = a.original.plannedStartDate ?? '9999-12-31';
      const db = b.original.plannedStartDate ?? '9999-12-31';
      return da.localeCompare(db) || a.original.seq - b.original.seq;
    },
  },
  {
    accessorKey: 'plannedCompletionDate',
    header: sortAndDateFilterHeader(
      '完了予定日',
      dateFilters.plannedCompletion.isActive,
      dateFilters.plannedCompletion.range,
    ),
    size: 120,
    minSize: 80,
    meta: RESIZABLE_META,
    sortingFn: (a: Row<Task>, b: Row<Task>) => {
      const da = a.original.plannedCompletionDate ?? '9999-12-31';
      const db = b.original.plannedCompletionDate ?? '9999-12-31';
      return da.localeCompare(db) || a.original.seq - b.original.seq;
    },
  },
  {
    accessorKey: 'plannedReleaseDate',
    header: sortAndDateFilterHeader(
      'リリース予定日',
      dateFilters.plannedRelease.isActive,
      dateFilters.plannedRelease.range,
    ),
    size: 120,
    minSize: 80,
    meta: RESIZABLE_META,
    sortingFn: (a: Row<Task>, b: Row<Task>) => {
      const da = a.original.plannedReleaseDate ?? '9999-12-31';
      const db = b.original.plannedReleaseDate ?? '9999-12-31';
      return da.localeCompare(db) || a.original.seq - b.original.seq;
    },
  },
  // KPI・工数（docs/TASK_METRICS.md）。プロジェクトで「使わない」の列は tableColumnVisibility で隠す
  ...TASK_METRIC_FIELDS.map((field): TableColumn<Task> => ({
    accessorKey: field,
    // KPI 名はプロジェクト設定で変わるので、描画のたびに引く
    header: (ctx) => sortHeader(metricLabels.value[field])(ctx),
    size: 110,
    minSize: 70,
    meta: RESIZABLE_META,
    // 数値列は TanStack の既定だと最初のクリックが降順になる。他の列と同じく昇順から始める
    sortDescFirst: false,
    sortingFn: (a: Row<Task>, b: Row<Task>) =>
      compareTaskMetric(a.original, b.original, field, sorting.value[0]?.desc ?? false) ||
      a.original.seq - b.original.seq,
  })),
  {
    accessorKey: 'requesterMemberId',
    header: sortHeader('起票者'),
    size: 140,
    minSize: 80,
    meta: RESIZABLE_META,
    sortingFn: (a: Row<Task>, b: Row<Task>) => {
      const na = memberMap.value[a.original.requesterMemberId ?? '']?.displayName ?? '';
      const nb = memberMap.value[b.original.requesterMemberId ?? '']?.displayName ?? '';
      return na.localeCompare(nb, 'ja') || a.original.seq - b.original.seq;
    },
  },
  {
    accessorKey: 'requestingDeptCode',
    header: valueFilterHeader('依頼部署', 'requestingDeptCode', { sortable: true }),
    size: 120,
    minSize: 80,
    meta: RESIZABLE_META,
    sortingFn: (a: Row<Task>, b: Row<Task>) => {
      const na = departmentMap.value[a.original.requestingDeptCode ?? '']?.name ?? '';
      const nb = departmentMap.value[b.original.requestingDeptCode ?? '']?.name ?? '';
      return na.localeCompare(nb, 'ja') || a.original.seq - b.original.seq;
    },
  },
  {
    accessorKey: 'description',
    header: plainHeader('説明'),
    size: 280,
    minSize: 80,
    enableSorting: false,
    meta: RESIZABLE_META,
  },
  {
    accessorKey: 'links',
    header: plainHeader('リンク'),
    size: 120,
    minSize: 60,
    enableSorting: false,
    meta: RESIZABLE_META,
  },
  {
    accessorKey: 'completedAt',
    header: sortAndDateFilterHeader(
      '完了日時',
      dateFilters.completedAt.isActive,
      dateFilters.completedAt.range,
    ),
    size: 140,
    minSize: 100,
    meta: RESIZABLE_META,
    sortingFn: (a: Row<Task>, b: Row<Task>) => {
      // null は末尾に来るよう ZZZ で代用
      const da = a.original.completedAt ?? 'ZZZZ';
      const db = b.original.completedAt ?? 'ZZZZ';
      return da.localeCompare(db) || a.original.seq - b.original.seq;
    },
  },
  {
    accessorKey: 'statusChangedAt',
    header: sortAndDateFilterHeader(
      'ステータス更新日時',
      dateFilters.statusChangedAt.isActive,
      dateFilters.statusChangedAt.range,
    ),
    size: 160,
    minSize: 100,
    meta: RESIZABLE_META,
  },
  {
    accessorKey: 'createdAt',
    header: sortAndDateFilterHeader(
      '作成日時',
      dateFilters.createdAt.isActive,
      dateFilters.createdAt.range,
    ),
    size: 140,
    minSize: 100,
    meta: RESIZABLE_META,
  },
  {
    accessorKey: 'updatedAt',
    header: sortAndDateFilterHeader(
      '更新日時',
      dateFilters.updatedAt.isActive,
      dateFilters.updatedAt.range,
    ),
    size: 140,
    minSize: 100,
    meta: RESIZABLE_META,
  },
];

// 全列に共通の最大幅を付与（個別指定があればそれを尊重）。
// これでヘッダーのドラッグリサイズも COLUMN_MAX_WIDTH で頭打ちになる。
for (const c of columns) {
  const col = c as { maxSize?: number };
  col.maxSize = col.maxSize ?? COLUMN_MAX_WIDTH;
}

// ===== 表示件数の上限 =====
// 行数が多いとテーブル描画が重くなるため、上限件数でクリップして渡す。
// 単純に先頭から切るとソート上位の行が落ちるため、UTable（TanStack）と同じ
// 規則で並べてから切る。クリップ後の実際の並び替えは従来どおり UTable が行う
// ので、ここでの並びは「どの行を残すか」の決定にだけ効く。
const MAX_DISPLAY_ROWS = 255;
const rowLimitExceeded = computed(() => displayRows.value.length > MAX_DISPLAY_ROWS);

/** ソート列の比較関数。列定義に custom sortingFn があればそれを再利用する */
const rowComparator = (columnId: string): ((a: Task, b: Task) => number) => {
  const col = columns.find((c) => 'accessorKey' in c && c.accessorKey === columnId);
  const custom = col?.sortingFn;
  if (typeof custom === 'function') {
    return (a, b) => custom({ original: a } as Row<Task>, { original: b } as Row<Task>, columnId);
  }
  return (a, b) => {
    const av = (a as unknown as Record<string, unknown>)[columnId];
    const bv = (b as unknown as Record<string, unknown>)[columnId];
    if (typeof av === 'number' && typeof bv === 'number') return av - bv;
    return String(av ?? '').localeCompare(String(bv ?? ''));
  };
};

const clippedRows = computed<Task[]>(() => {
  const rows = displayRows.value;
  if (rows.length <= MAX_DISPLAY_ROWS) return rows;
  const sort = sorting.value[0];
  if (!sort) return rows.slice(0, MAX_DISPLAY_ROWS);
  const cmp = rowComparator(sort.id);
  const dir = sort.desc ? -1 : 1;
  return [...rows].sort((a, b) => dir * cmp(a, b)).slice(0, MAX_DISPLAY_ROWS);
});

// 全選択・一括編集の母集団。クリップで画面に出ていないタスクを巻き込まないよう、
// visibleTasks ではなく表示中の行（のタスク行）に限る
const selectableTasks = computed<Task[]>(() => clippedRows.value.filter((r) => !isSubRow(r)));

// ソートもプロジェクトごとに localStorage 永続化（列幅と同じ流儀）。
// プロジェクトを切り替えて素の遷移で開いたとき、前回のソートを復元する。
// 前回ビューを再現する場合も、フィルタと同じく記憶した現在のソートを優先する。
const sortMemoryKey = computed(() => `tasks:sort:${currentProjectId.value}`);
/**
 * 記憶したソートを読み出す。
 * - undefined: 記憶なし
 * - null: 未ソートを明示的に記憶
 */
const readSavedSort = (): SavedViewSort | null | undefined => {
  if (!import.meta.client) return undefined;
  try {
    const raw = localStorage.getItem(sortMemoryKey.value);
    if (raw === null) return undefined;
    const s = JSON.parse(raw) as { sort?: string; sortDir?: string };
    if (!s.sort) return null;
    return { columnId: s.sort, dir: s.sortDir === 'desc' ? 'desc' : 'asc' };
  } catch {
    return undefined;
  }
};
const savedSortQuery = (): Record<string, string> => {
  const s = readSavedSort();
  return s ? { sort: s.columnId, sortDir: s.dir } : {};
};

// 列幅は localStorage に永続化（プロジェクトごと）
const columnSizingKey = computed(() => `tasks:column-sizing:${currentProjectId.value}`);
const columnSizing = ref<Record<string, number>>({});
// columnSizingInfo はドラッグ中の状態。永続化は不要だが v-model に渡さないと
// onColumnSizingInfoChange が hook されず、ドラッグ中の更新が反映されない。
const columnSizingInfo = ref<ColumnSizingInfoState>({
  startOffset: null,
  startSize: null,
  deltaOffset: null,
  deltaPercentage: null,
  isResizingColumn: false,
  columnSizingStart: [],
});

// 列リサイズ中、ヘッダのリサイズバーの中心に列全体（ヘッダ〜全行）を貫く
// ガイド線を出す。カーソル X ではなくハンドルの実描画位置を毎フレーム読むので、
// minSize でのクランプ等で移動幅が大きくなってもヘッダの線とズレない。
const tableRef = useTemplateRef<{
  $el?: HTMLElement;
  tableApi?: { getRowModel: () => { rows: Row<Task>[] } };
}>('tableRef');
const resizeGuide = ref<{ x: number; top: number; height: number } | null>(null);
const resizingColumnId = computed(() => {
  const id = columnSizingInfo.value.isResizingColumn;
  return id === false ? null : id;
});

let resizeRaf = 0;
const syncResizeGuide = () => {
  const root = tableRef.value?.$el;
  const colId = resizingColumnId.value;
  if (root && colId) {
    const handle = root.querySelector<HTMLElement>(`[data-resize-handle="${colId}"]`);
    if (handle) {
      const tableRect = root.getBoundingClientRect();
      const handleRect = handle.getBoundingClientRect();
      resizeGuide.value = {
        // ハンドル（バー）の中心 X に合わせる
        x: handleRect.left + handleRect.width / 2,
        top: tableRect.top,
        height: tableRect.height,
      };
    }
  }
  if (resizingColumnId.value) resizeRaf = requestAnimationFrame(syncResizeGuide);
};

watch(resizingColumnId, (colId) => {
  if (!import.meta.client) return;
  cancelAnimationFrame(resizeRaf);
  if (colId) {
    resizeRaf = requestAnimationFrame(syncResizeGuide);
  } else {
    resizeGuide.value = null;
  }
});

onBeforeUnmount(() => {
  if (import.meta.client) cancelAnimationFrame(resizeRaf);
});

// 自動フィットの上限。長文セルでも列が画面外まで広がって破綻しないよう必ずクランプする。
const AUTO_FIT_MAX_WIDTH = 600;
const AUTO_FIT_PADDING = 4;

/**
 * セルの中身を画面外に複製し、幅制約（table-fixed / truncate / w-full 等）を
 * 外した自然幅を実測する。padding 込みの必要幅を返す。
 */
const measureCellContentWidth = (measureHost: HTMLElement, cell: HTMLElement): number => {
  const cs = getComputedStyle(cell);
  const padX = parseFloat(cs.paddingLeft || '0') + parseFloat(cs.paddingRight || '0');
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'display:inline-flex;align-items:center;white-space:nowrap;';
  // フォントはクラス由来でも効くが、テキストノード直下のセル用に明示コピーしておく
  wrapper.style.fontFamily = cs.fontFamily;
  wrapper.style.fontSize = cs.fontSize;
  wrapper.style.fontWeight = cs.fontWeight;
  wrapper.style.letterSpacing = cs.letterSpacing;
  for (const child of Array.from(cell.childNodes)) {
    wrapper.appendChild(child.cloneNode(true));
  }
  for (const el of Array.from(wrapper.querySelectorAll<HTMLElement>('*'))) {
    el.style.width = 'auto';
    el.style.minWidth = '0';
    el.style.maxWidth = 'none';
    el.style.overflow = 'visible';
    el.style.whiteSpace = 'nowrap';
    el.style.flex = 'none';
    // ヘッダのソートボタンの -mx-2.5 など、負マージンで幅が過小評価されるのを防ぐ
    el.style.margin = '0';
  }
  measureHost.appendChild(wrapper);
  const width = wrapper.getBoundingClientRect().width;
  measureHost.removeChild(wrapper);
  return Math.ceil(width + padX + AUTO_FIT_PADDING);
};

/** ダブルクリックされた列を、ヘッダ＋表示中セルの内容幅に自動フィットする。 */
const autoFitColumn = (colId: string) => {
  if (!import.meta.client) return;
  const root = tableRef.value?.$el;
  if (!root) return;
  const handle = root.querySelector<HTMLElement>(`[data-resize-handle="${colId}"]`);
  const th = handle?.closest('th');
  if (!th) return;
  const ths = Array.from(root.querySelectorAll('thead th'));
  const index = ths.indexOf(th);
  if (index < 0) return;

  // 画面外の計測用ホスト（クラスを効かせるため document 内に置く）
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden;';
  document.body.appendChild(host);
  try {
    let max = measureCellContentWidth(host, th);
    for (const tr of Array.from(root.querySelectorAll('tbody tr'))) {
      const td = tr.children[index];
      if (td instanceof HTMLElement) {
        max = Math.max(max, measureCellContentWidth(host, td));
      }
    }
    const minSize =
      (
        columns.find(
          (c) =>
            ((c as { accessorKey?: string; id?: string }).accessorKey ??
              (c as { id?: string }).id) === colId,
        ) as { minSize?: number } | undefined
      )?.minSize ?? 48;
    const next = Math.min(Math.max(max, minSize), AUTO_FIT_MAX_WIDTH);
    columnSizing.value = { ...columnSizing.value, [colId]: next };
  } finally {
    document.body.removeChild(host);
  }
};

// 列の表示/非表示もプロジェクトごとに localStorage 永続化
const columnVisibilityKey = computed(() => `tasks:column-visibility:${currentProjectId.value}`);
const columnVisibility = ref<Record<string, boolean>>({});

// 列順序も同じくプロジェクトごとに localStorage 永続化
const columnOrderKey = computed(() => `tasks:column-order:${currentProjectId.value}`);
const DEFAULT_COLUMN_ORDER: string[] = columns.map(
  (c) => (c as { accessorKey?: string; id?: string }).accessorKey ?? (c as { id: string }).id,
);
/**
 * 保存値と現行列定義をマージする。
 * - 保存値の順序を尊重しつつ、存在しなくなったキーは除外
 * - 新しく増えた列は末尾に追加（過去ユーザーでもデフォルト位置に出てくる）
 */
const mergeColumnOrder = (saved: string[] | null): string[] => {
  if (!saved) return [...DEFAULT_COLUMN_ORDER];
  const valid = saved.filter((k) => DEFAULT_COLUMN_ORDER.includes(k));
  const missing = DEFAULT_COLUMN_ORDER.filter((k) => !valid.includes(k));
  return [...valid, ...missing];
};
const columnOrder = ref<string[]>([...DEFAULT_COLUMN_ORDER]);

// ドロップダウンに出す日本語ラベル
const COLUMN_LABELS: Record<string, string> = {
  seq: 'No',
  content: '内容',
  assigneeMemberId: '担当者',
  statusCode: 'ステータス',
  priorityCode: '優先度',
  tagCodes: 'タグ',
  flagCodes: 'フラグ',
  deadline: '期限',
  plannedStartDate: '着手予定日',
  plannedCompletionDate: '完了予定日',
  plannedReleaseDate: 'リリース予定日',
  kpi1: 'KPI1',
  kpi2: 'KPI2',
  kpi3: 'KPI3',
  plannedEffort: '計画工数',
  actualEffort: '実績工数',
  requesterMemberId: '起票者',
  requestingDeptCode: '依頼部署',
  description: '説明',
  links: 'リンク',
  completedAt: '完了日時',
  statusChangedAt: 'ステータス更新日時',
  createdAt: '作成日時',
  updatedAt: '更新日時',
};

/** デフォルトで非表示にする列（ユーザーが切り替えれば永続化） */
const DEFAULT_HIDDEN_COLUMNS: Record<string, boolean> = {
  plannedStartDate: false,
  plannedCompletionDate: false,
  plannedReleaseDate: false,
  kpi1: false,
  kpi2: false,
  kpi3: false,
  plannedEffort: false,
  actualEffort: false,
  requesterMemberId: false,
  requestingDeptCode: false,
  description: false,
  links: false,
  completedAt: false,
  statusChangedAt: false,
  createdAt: false,
  updatedAt: false,
};

// ===== 列レイアウト（表示列 / 列順 / 列幅）を URL クエリに載せる =====
// cols = 可視列をその順に並べたもの（表示/非表示と列順を 1 パラメータで表現）。
// colw = 列幅を key:px のカンマ区切り（リサイズした列だけ）。
// 優先順位は URL > localStorage > 既定。URL 由来で適用する間（初期化含む）は
// localStorage / URL への書き戻しを抑止する（共有リンクを開いただけで個人の
// 既定を上書きしたり、URL を勝手に汚したりしないため）。
let applyingColumnLayout = false;

const DEFAULT_VISIBLE_ORDER = DEFAULT_COLUMN_ORDER.filter(
  (k) => DEFAULT_HIDDEN_COLUMNS[k] !== false,
);

/** 現在の列順 × 表示状態から「可視列をその順に並べた配列」を得る */
const visibleColumnsInOrder = (): string[] =>
  columnOrder.value.filter((k) => columnVisibility.value[k] !== false);

/** cols クエリ値。既定レイアウトと一致するときは undefined（URL を汚さない） */
const colsQueryValue = (): string | undefined => {
  const visible = visibleColumnsInOrder();
  return arraysEqual(visible, DEFAULT_VISIBLE_ORDER) ? undefined : visible.join(',');
};

/** colw クエリ値。リサイズ済みの列が無ければ undefined */
const colwQueryValue = (): string | undefined => {
  const entries = Object.entries(columnSizing.value);
  if (entries.length === 0) return undefined;
  // 生 state はドラッグ中に上限を超え得るので、URL に出す値も頭打ちにする
  return entries.map(([k, w]) => `${k}:${Math.min(Math.round(w), COLUMN_MAX_WIDTH)}`).join(',');
};

/** cols クエリ → columnOrder / columnVisibility に反映（URL が表示列を完全に規定する） */
const applyColsFromQuery = (raw: string) => {
  const listed = raw.split(',').filter((k) => DEFAULT_COLUMN_ORDER.includes(k));
  if (listed.length === 0) return;
  const hidden = DEFAULT_COLUMN_ORDER.filter((k) => !listed.includes(k));
  columnOrder.value = [...listed, ...hidden];
  columnVisibility.value = Object.fromEntries(
    DEFAULT_COLUMN_ORDER.map((k) => [k, listed.includes(k)]),
  );
};

/** 列ごとの minSize（列定義由来）。URL 由来の幅クランプに使う */
const COLUMN_MIN_SIZE: Record<string, number> = Object.fromEntries(
  columns.map((c) => [
    (c as { accessorKey?: string; id?: string }).accessorKey ?? (c as { id: string }).id,
    (c as { minSize?: number }).minSize ?? 48,
  ]),
);

/** colw クエリ → columnSizing に反映。値は [minSize, COLUMN_MAX_WIDTH] にクランプ */
const applyColwFromQuery = (raw: string) => {
  const next: Record<string, number> = {};
  for (const pair of raw.split(',')) {
    const [k, w] = pair.split(':');
    const n = Number(w);
    if (!k || !DEFAULT_COLUMN_ORDER.includes(k) || !Number.isFinite(n)) continue;
    // 巨大値 / 負値 / 過小値はクランプして弾く（?colw=foo:999999 等での破壊を防ぐ）
    const min = COLUMN_MIN_SIZE[k] ?? 48;
    next[k] = Math.min(Math.max(Math.round(n), min), COLUMN_MAX_WIDTH);
  }
  columnSizing.value = next;
};

/** URL クエリ（cols / colw）から列レイアウトを適用する。適用中は書き戻しを抑止 */
const applyColumnLayoutFromQuery = () => {
  applyingColumnLayout = true;
  const colsQ = queryString('cols');
  if (colsQ) applyColsFromQuery(colsQ);
  const colwQ = queryString('colw');
  if (colwQ) applyColwFromQuery(colwQ);
  void nextTick(() => {
    applyingColumnLayout = false;
  });
};

/** 現在の列レイアウトを URL クエリへ同期（変化があるときだけ replace） */
const syncColumnLayoutToUrl = () => {
  const cols = colsQueryValue();
  const colw = colwQueryValue();
  const changes: Record<string, string | undefined> = {};
  if ((queryString('cols') || undefined) !== cols) changes.cols = cols;
  if ((queryString('colw') || undefined) !== colw) changes.colw = colw;
  if (Object.keys(changes).length > 0) updateQuery(changes);
};

// ===== KPI・工数の列: プロジェクトで「使わない」項目は列の選択肢にも表にも出さない =====
// 利用者の表示 / 非表示の選択（columnVisibility）はそのまま残し、表に渡す値だけで隠す。
// 「使う」に戻せば、前に選んでいた表示状態で出てくる。
/** 列の表示名（KPI はプロジェクト設定の名前） */
const columnLabel = (key: string): string =>
  metricLabels.value[key as TaskMetricField] ?? COLUMN_LABELS[key] ?? key;

const tableColumnVisibility = computed<Record<string, boolean>>(() => {
  const v = { ...columnVisibility.value };
  for (const key of disabledMetricColumns.value) v[key] = false;
  return v;
});

/** 表からの更新は、隠している KPI・工数の列について利用者の選択を上書きしない */
const onTableColumnVisibility = (next: Record<string, boolean> | undefined) => {
  const hidden = disabledMetricColumns.value;
  const merged = Object.fromEntries(Object.entries(next ?? {}).filter(([k]) => !hidden.has(k)));
  for (const key of hidden) {
    const own = columnVisibility.value[key];
    if (own !== undefined) merged[key] = own;
  }
  columnVisibility.value = merged;
};

/** 列順の並べ替え UI に出す列（隠している KPI・工数を除く）。並べ替え後、隠した列は末尾に戻す */
const reorderableColumns = computed<string[]>({
  get: () => columnOrder.value.filter((k) => !disabledMetricColumns.value.has(k)),
  set: (next) => {
    columnOrder.value = [
      ...next,
      ...columnOrder.value.filter((k) => disabledMetricColumns.value.has(k)),
    ];
  },
});

const columnVisibilityItems = computed<DropdownMenuItem[]>(() =>
  Object.keys(COLUMN_LABELS)
    .filter((key) => !disabledMetricColumns.value.has(key))
    .map((key) => ({
      label: columnLabel(key),
      type: 'checkbox',
      checked: columnVisibility.value[key] !== false,
      onUpdateChecked: (checked: boolean) => {
        columnVisibility.value = { ...columnVisibility.value, [key]: checked };
      },
      onSelect: (e: Event) => e.preventDefault(),
    })),
);

onMounted(() => {
  if (!import.meta.client) return;
  // 初期化中は localStorage / URL への書き戻しを抑止する。
  applyingColumnLayout = true;

  // 選択中ビューの復元。
  // - URL に ?view=:id があれば（選択後の状態 / 共有リンク）それを選択中として復元する。
  //   さらに列/フィルタ等の状態が URL に無ければ config を適用して再現する（共有リンク直後）。
  //   状態が URL にあるならそれを正とし、選択だけ復元して下の URL 復元へ進む（編集中の dirty を保つ）。
  // - ?view が無く、状態も無い素の遷移なら「前回使ったビュー」を再現する。
  const viewIdInUrl = queryString('view');
  const hasUrlState = urlHasViewState();
  // 画面間で記憶した「現在のフィルタ」。null=記憶なし / {}=クリア済み。
  const savedFilters = readSavedTaskFilters(currentProjectId.value);
  if (viewIdInUrl) {
    const view = savedViews.value.find((v) => v.id === viewIdInUrl);
    if (view) {
      selectedViewId.value = view.id;
      if (!hasUrlState) {
        // 共有リンク（?view のみ）: ビューを保存どおり再現
        // applyViewConfig 内で applyingColumnLayout のリセットまで行う
        applyViewConfig(view.config, view.id);
        return;
      }
    }
  } else if (!hasUrlState) {
    const lastId = localStorage.getItem(lastViewKey.value);
    const view = lastId ? savedViews.value.find((v) => v.id === lastId) : null;
    if (view) {
      selectedViewId.value = view.id;
      // 列/選択はビュー、フィルタ・ソートは記憶した現在値を優先（変更後の絞り込み・並びを保つ）
      const savedSort = readSavedSort();
      const config: SavedViewConfig = {
        ...view.config,
        filters: savedFilters ?? view.config.filters,
        sort: savedSort === undefined ? view.config.sort : savedSort,
      };
      applyViewConfig(config, view.id);
      return;
    }
    // ビュー未選択でも、記憶したフィルタ・ソートがあれば復元（列は下の localStorage 復元に任せる）
    const restore = {
      ...(savedFilters && Object.keys(savedFilters).length > 0 ? savedFilters : {}),
      ...savedSortQuery(),
    };
    if (Object.keys(restore).length > 0) {
      updateQuery(restore);
    }
  }

  // 列幅: URL(colw) > localStorage
  const colwQ = queryString('colw');
  if (colwQ) {
    applyColwFromQuery(colwQ);
  } else {
    try {
      const raw = localStorage.getItem(columnSizingKey.value);
      if (raw) columnSizing.value = JSON.parse(raw) as Record<string, number>;
    } catch {
      // ignore
    }
  }

  // 表示列 + 列順: URL(cols) > localStorage
  const colsQ = queryString('cols');
  if (colsQ) {
    applyColsFromQuery(colsQ);
  } else {
    try {
      const raw = localStorage.getItem(columnVisibilityKey.value);
      const stored = raw ? (JSON.parse(raw) as Record<string, boolean>) : null;
      // 既存ユーザーの保存値に後から増えた列のキーが含まれないため、
      // DEFAULT_HIDDEN_COLUMNS を下敷きにして保存値で上書きする
      // （明示的に表示/非表示を選んでいればそちらを優先）。
      columnVisibility.value = { ...DEFAULT_HIDDEN_COLUMNS, ...(stored ?? {}) };
    } catch {
      columnVisibility.value = { ...DEFAULT_HIDDEN_COLUMNS };
    }
    try {
      const raw = localStorage.getItem(columnOrderKey.value);
      const stored = raw ? (JSON.parse(raw) as string[]) : null;
      columnOrder.value = mergeColumnOrder(stored);
    } catch {
      columnOrder.value = [...DEFAULT_COLUMN_ORDER];
    }
  }

  void nextTick(() => {
    applyingColumnLayout = false;
  });
});

watch(
  columnSizing,
  (v) => {
    // ドラッグ中は per-frame の setItem を避け、完了時にまとめて永続化する（下の watcher）
    if (!import.meta.client || applyingColumnLayout || resizingColumnId.value) return;
    localStorage.setItem(columnSizingKey.value, JSON.stringify(v));
  },
  { deep: true },
);

watch(
  columnVisibility,
  (v) => {
    if (!import.meta.client || applyingColumnLayout) return;
    localStorage.setItem(columnVisibilityKey.value, JSON.stringify(v));
  },
  { deep: true },
);

watch(
  columnOrder,
  (v) => {
    if (!import.meta.client || applyingColumnLayout) return;
    localStorage.setItem(columnOrderKey.value, JSON.stringify(v));
  },
  { deep: true },
);

// ソートをプロジェクトごとに保存（未ソートは {} ＝未ソートを明示的に記憶）。
// フィルタ記憶と同じく、ビュー適用・初期復元による変化も含めて常に現在値を保存する。
watch(
  sorting,
  (v) => {
    if (!import.meta.client) return;
    try {
      localStorage.setItem(
        sortMemoryKey.value,
        JSON.stringify(
          v.length > 0 ? { sort: v[0]!.id, sortDir: v[0]!.desc ? 'desc' : 'asc' } : {},
        ),
      );
    } catch {
      // ignore（プライベートモード等）
    }
  },
  { deep: true },
);

// 列レイアウトの変更を URL へ同期（localStorage への保存は上の watcher が担当）。
// リサイズ中は columnSizing が毎フレーム更新されるため、ドラッグ中は URL 書き換え
// （router.replace）を抑止し、ドラッグ完了時にまとめて 1 回だけ同期する。
watch(
  [columnVisibility, columnOrder, columnSizing],
  () => {
    if (!import.meta.client || applyingColumnLayout || resizingColumnId.value) return;
    syncColumnLayoutToUrl();
  },
  { deep: true },
);

// リサイズ完了（ドラッグ終了）時に、列幅を localStorage と URL へまとめて反映する
watch(resizingColumnId, (id, prev) => {
  if (!import.meta.client || applyingColumnLayout) return;
  if (prev && !id) {
    localStorage.setItem(columnSizingKey.value, JSON.stringify(columnSizing.value));
    syncColumnLayoutToUrl();
  }
});

// 戻る/進む・共有リンクで URL が外から変わったら列レイアウトを合わせる。
// 既に現在の状態と一致していれば何もしない（自分の URL 書き込みで来たケース）。
watch(
  () => [queryString('cols'), queryString('colw')] as const,
  ([cols, colw]) => {
    if (!import.meta.client || applyingColumnLayout) return;
    if ((colsQueryValue() ?? '') === cols && (colwQueryValue() ?? '') === colw) return;
    applyColumnLayoutFromQuery();
  },
);

// ===== 保存ビュー (SavedView) =====
// 表示状態は全て URL クエリにシリアライズされている。capture = クエリ + 列 ref の
// 読み取り、apply = 列 ref を直接セット + フィルタ/ソートを URL へ全置換。
const { me } = useAuth();
// このプロジェクトで閲覧のみか（readonly ロール、または ProjectMember でない）
const isReadonly = useProjectReadonly();
const currentTenantKey = useCurrentTenantKey();

const lastViewKey = computed(() => `tasks:last-view:${currentProjectId.value}`);
const selectedViewId = ref<string | null>(null);

// 共有ビューの削除・公開範囲変更ができる権限（テナント admin or プロジェクト admin）
const canManageShared = computed(() => {
  if (me.value?.role === 'admin') return true;
  const uid = currentUserId.value;
  return members.value.some((m) => m.userId === uid && m.role === 'admin');
});

// capture/apply 対象の表示状態クエリキー（フィルタ系は useTaskFilters の export が正本）
const VIEW_STATE_KEYS = ['cols', 'colw', 'sort', 'sortDir', ...FILTER_QUERY_KEYS];

/** URL に表示状態（列/フィルタ/ソート）が載っているか。共有リンクで開いたケースの判定に使う */
const urlHasViewState = (): boolean => VIEW_STATE_KEYS.some((k) => queryString(k));

/** 現在の表示状態を SavedViewConfig に取り出す */
const captureViewConfig = (): SavedViewConfig => {
  const filters: Record<string, string> = {};
  for (const k of FILTER_QUERY_KEYS) {
    const v = queryString(k);
    if (v) filters[k] = v;
  }
  const sortId = queryString('sort');
  return {
    columns: {
      order: [...columnOrder.value],
      visibility: { ...columnVisibility.value },
      sizing: { ...columnSizing.value },
    },
    filters,
    sort: sortId
      ? { columnId: sortId, dir: queryString('sortDir') === 'desc' ? 'desc' : 'asc' }
      : null,
  };
};

/**
 * SavedViewConfig を表示状態へ適用（列は ref を直接、フィルタ/ソート/列クエリは URL を全置換）。
 * viewId を渡すと選択中ビューとして URL に `?view=:id` を残し、リロードでも選択を復元できる。
 */
const applyViewConfig = (config: SavedViewConfig, viewId?: string) => {
  applyingColumnLayout = true;
  columnOrder.value = mergeColumnOrder(config.columns.order);
  columnVisibility.value = { ...DEFAULT_HIDDEN_COLUMNS, ...config.columns.visibility };
  columnSizing.value = { ...config.columns.sizing };

  const query: Record<string, string> = {};
  for (const [k, v] of Object.entries(config.filters)) {
    if (v) query[k] = String(v);
  }
  if (config.sort) {
    query.sort = config.sort.columnId;
    query.sortDir = config.sort.dir;
  }
  const cols = colsQueryValue();
  if (cols) query.cols = cols;
  const colw = colwQueryValue();
  if (colw) query.colw = colw;
  if (viewId) query.view = viewId;
  const task = queryString('task');
  if (task) query.task = task;
  void router.replace({ query });
  void nextTick(() => {
    applyingColumnLayout = false;
  });
};

/**
 * dirty 判定用の正規化。URL 経由のラウンドトリップ（cols=可視列のみ / colw=丸め・クランプ）
 * で表現が変わっても一致するよう、「URL に載る実質的な形」へ寄せて比較する。
 * - 列は可視列の順序のみ（非表示列の順序は URL に載らないので無視）
 * - 列幅は colw と同じく丸め＋[min, max] クランプ
 */
const canonConfig = (c: SavedViewConfig): string => {
  const sortEntries = (o: Record<string, unknown>) =>
    Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
  const visible = c.columns.order.filter((k) => c.columns.visibility[k] !== false);
  const sizing = Object.fromEntries(
    sortEntries(c.columns.sizing).map(([k, w]) => {
      const min = COLUMN_MIN_SIZE[k] ?? 48;
      return [k, Math.min(Math.max(Math.round(Number(w)), min), COLUMN_MAX_WIDTH)];
    }),
  );
  return JSON.stringify({
    visible,
    sizing,
    filters: Object.fromEntries(sortEntries(c.filters)),
    sort: c.sort,
  });
};

/** 現在の状態が選択中ビューと異なるか（未保存の変更インジケータ用） */
const dirty = computed(() => {
  const view = savedViews.value.find((v) => v.id === selectedViewId.value);
  if (!view) return false;
  return canonConfig(view.config) !== canonConfig(captureViewConfig());
});

const selectView = (id: string) => {
  const view = savedViews.value.find((v) => v.id === id);
  if (!view) return;
  selectedViewId.value = id;
  if (import.meta.client) localStorage.setItem(lastViewKey.value, id);
  applyViewConfig(view.config, view.id);
};

/** 選択を解除しハードコード既定へ戻す */
const clearView = () => {
  selectedViewId.value = null;
  if (import.meta.client) localStorage.removeItem(lastViewKey.value);
  applyingColumnLayout = true;
  columnOrder.value = [...DEFAULT_COLUMN_ORDER];
  columnVisibility.value = { ...DEFAULT_HIDDEN_COLUMNS };
  columnSizing.value = {};
  const task = queryString('task');
  void router.replace({ query: task ? { task } : {} });
  void nextTick(() => {
    applyingColumnLayout = false;
  });
};

const saveCurrentView = async () => {
  const id = selectedViewId.value;
  if (!id) return;
  try {
    await apiUpdateSavedView(api, currentProjectId.value, id, { config: captureViewConfig() });
    await refreshSavedViews();
    toast.add({ title: 'ビューを保存しました', color: 'success' });
  } catch {
    toast.add({ title: 'ビューの保存に失敗しました', color: 'error' });
  }
};

const createView = async (payload: { name: string; visibility: SavedViewVisibility }) => {
  try {
    const created = await apiCreateSavedView(api, currentProjectId.value, {
      name: payload.name,
      visibility: payload.visibility,
      config: captureViewConfig(),
    });
    await refreshSavedViews();
    selectedViewId.value = created.id;
    if (import.meta.client) localStorage.setItem(lastViewKey.value, created.id);
    toast.add({ title: 'ビューを作成しました', color: 'success' });
  } catch {
    toast.add({ title: 'ビューの作成に失敗しました', color: 'error' });
  }
};

const renameView = async (payload: {
  id: string;
  name: string;
  visibility: SavedViewVisibility;
}) => {
  try {
    await apiUpdateSavedView(api, currentProjectId.value, payload.id, {
      name: payload.name,
      visibility: payload.visibility,
    });
    await refreshSavedViews();
    toast.add({ title: 'ビューを更新しました', color: 'success' });
  } catch {
    toast.add({ title: 'ビューの更新に失敗しました', color: 'error' });
  }
};

const duplicateView = async (id: string) => {
  try {
    const copy = await apiDuplicateSavedView(api, currentProjectId.value, id);
    await refreshSavedViews();
    selectView(copy.id);
    toast.add({ title: 'ビューを複製しました', color: 'success' });
  } catch {
    toast.add({ title: 'ビューの複製に失敗しました', color: 'error' });
  }
};

/** 共有ビューの短縮リンクをクリップボードへコピーする */
const shareView = async (view: SavedView) => {
  const url = `${window.location.origin}/${currentTenantKey.value}/v/${view.shortCode}`;
  try {
    await navigator.clipboard.writeText(url);
    toast.add({
      title: 'ビューのリンクをコピーしました',
      color: 'success',
      icon: 'i-lucide-check',
    });
  } catch {
    toast.add({ title: 'コピーに失敗しました', color: 'error' });
  }
};

const deleteView = async (id: string) => {
  try {
    await apiDeleteSavedView(api, currentProjectId.value, id);
    if (selectedViewId.value === id) {
      selectedViewId.value = null;
      if (import.meta.client) localStorage.removeItem(lastViewKey.value);
    }
    await refreshSavedViews();
    toast.add({ title: 'ビューを削除しました', color: 'success' });
  } catch {
    toast.add({ title: 'ビューの削除に失敗しました', color: 'error' });
  }
};

const updateTaskField = async (
  taskId: string,
  patch: Partial<Omit<Task, 'id' | 'projectId' | 'createdAt' | 'seq'>>,
) => {
  try {
    const updated = await apiUpdateTask(api, currentProjectId.value, taskId, patch);
    // 開いているタスクなら、再取得で一覧から外れても詳細が最新を保てるようキャッシュ更新
    if (openTaskCache.value?.id === updated.id) openTaskCache.value = updated;
    await refreshTasks();
  } catch (e) {
    // バリデーション（400）等の理由をそのままトーストで見せる
    const message = (e as { data?: { message?: string } }).data?.message;
    toast.add({ title: 'タスクを更新できませんでした', description: message, color: 'error' });
  }
};

// ===== 一括編集: 行選択 =====
// 選択は task.id の Set で保持（フィルタや並び替えに依らず行を特定できる）。
// 「全選択 = 現在のフィルタ結果すべて」とし、実際の操作対象もフィルタ結果に限定する
// （選択後にフィルタを絞った場合、表示外のタスクは対象にしない）。
const selectedTaskIds = ref<Set<string>>(new Set());

const isTaskSelected = (id: string): boolean => selectedTaskIds.value.has(id);
const toggleTaskSelected = (id: string, on: boolean) => {
  if (on) selectedTaskIds.value.add(id);
  else selectedTaskIds.value.delete(id);
};

// 操作対象 = 選択済み ∩ 表示中のタスク行（子は一括編集対象外）
const targetTaskIds = computed(() =>
  selectableTasks.value.filter((t) => selectedTaskIds.value.has(t.id)).map((t) => t.id),
);
const selectedCount = computed(() => targetTaskIds.value.length);

const allVisibleSelected = computed(
  () => selectableTasks.value.length > 0 && selectedCount.value === selectableTasks.value.length,
);
const someVisibleSelected = computed(() => selectedCount.value > 0 && !allVisibleSelected.value);

const toggleSelectAll = (on: boolean) => {
  for (const t of selectableTasks.value) {
    if (on) selectedTaskIds.value.add(t.id);
    else selectedTaskIds.value.delete(t.id);
  }
};
const clearSelection = () => selectedTaskIds.value.clear();

// ===== 一括編集: ダイアログ =====
const bulkEditOpen = ref(false);
const bulkApplying = ref(false);

const applyBulkEdit = async (patch: Omit<BulkUpdateTasksInput, 'ids'>) => {
  const ids = targetTaskIds.value;
  if (ids.length === 0) return;
  bulkApplying.value = true;
  try {
    const { updated } = await apiBulkUpdateTasks(api, currentProjectId.value, { ids, ...patch });
    toast.add({
      title: `${updated} 件のタスクを更新しました`,
      color: 'success',
      icon: 'i-lucide-check',
    });
    bulkEditOpen.value = false;
    clearSelection();
    await refreshTasks();
  } catch {
    toast.add({ title: '一括編集に失敗しました', color: 'error' });
  } finally {
    bulkApplying.value = false;
  }
};

const isOverdue = (task: Task): boolean =>
  (currentProject.value?.highlightOverdueDeadline ?? false) &&
  isTaskDatePast(task.deadline, task.statusCode, statusMap.value);

const isPlannedStartOverdue = (task: Task): boolean =>
  (currentProject.value?.highlightOverduePlannedStart ?? false) &&
  isTaskDatePast(task.plannedStartDate, task.statusCode, statusMap.value);

const isPlannedCompletionOverdue = (task: Task): boolean =>
  (currentProject.value?.highlightOverduePlannedCompletion ?? false) &&
  isTaskDatePast(task.plannedCompletionDate, task.statusCode, statusMap.value);

const isPlannedReleaseOverdue = (task: Task): boolean =>
  (currentProject.value?.highlightOverduePlannedRelease ?? false) &&
  isTaskDatePast(task.plannedReleaseDate, task.statusCode, statusMap.value);
</script>

<template>
  <UDashboardPanel id="tasks">
    <template #header>
      <UDashboardNavbar
        title="タスク一覧"
        icon="i-lucide-list-checks"
        :class="projectTintClass(currentProject?.color)"
      >
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #trailing>
          <span v-if="currentProject" class="text-sm font-normal text-muted truncate">
            {{ currentProject.name }}
          </span>
        </template>
        <template #right>
          <TaskViewSwitcher
            :views="savedViews"
            :selected-view-id="selectedViewId"
            :current-user-id="currentUserId"
            :can-manage-shared="canManageShared"
            :dirty="dirty"
            @select="selectView"
            @clear="clearView"
            @save="saveCurrentView"
            @save-as="createView"
            @rename="renameView"
            @duplicate="duplicateView"
            @share="shareView"
            @delete="deleteView"
          />
          <TaskViewHistoryMenu />
          <ColorModeButton />
          <UDropdownMenu :items="columnVisibilityItems" :ui="{ content: 'min-w-40' }">
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-columns-3"
              label="表示列"
              trailing-icon="i-lucide-chevron-down"
            />
          </UDropdownMenu>
          <UPopover :ui="{ content: 'p-2 w-64' }">
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-arrow-left-right"
              label="列順"
              trailing-icon="i-lucide-chevron-down"
            />
            <template #content>
              <p class="text-xs text-muted px-2 pt-1 pb-2">ドラッグで列の並び順を変更</p>
              <VueDraggable
                v-model="reorderableColumns"
                :animation="150"
                handle=".drag-handle"
                class="space-y-0.5"
              >
                <div
                  v-for="key in reorderableColumns"
                  :key="key"
                  class="flex items-center gap-2 px-2 py-1 rounded hover:bg-elevated/40"
                >
                  <UIcon
                    name="i-lucide-grip-vertical"
                    class="drag-handle cursor-move size-4 text-muted shrink-0"
                  />
                  <span class="text-sm truncate">{{ columnLabel(key) }}</span>
                </div>
              </VueDraggable>
            </template>
          </UPopover>
          <UButton
            v-if="!isReadonly"
            color="neutral"
            variant="outline"
            icon="i-lucide-bookmark"
            label="フラグ操作"
            @click="flagOpsOpen = true"
          />
          <UButton
            v-if="!isReadonly"
            color="primary"
            icon="i-lucide-plus"
            label="新規タスク"
            @click="createSlideoverOpen = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <EmptyState
        v-if="tasks.length === 0"
        icon="i-lucide-list-checks"
        title="タスクがまだありません"
        description="最初のタスクを追加して進捗を記録しましょう"
      >
        <UButton
          v-if="!isReadonly"
          color="primary"
          icon="i-lucide-plus"
          label="新規タスク"
          @click="createSlideoverOpen = true"
        />
      </EmptyState>

      <template v-else>
        <TaskFilterChipBar :filters="taskFilters">
          <template #actions>
            <UCheckbox v-model="showLatestComment" label="最新コメントを表示" />
            <UCheckbox
              v-if="!isReadonly"
              :model-value="someVisibleSelected ? 'indeterminate' : allVisibleSelected"
              :disabled="selectableTasks.length === 0"
              label="全選択"
              @update:model-value="(v: boolean | 'indeterminate') => toggleSelectAll(v === true)"
            />
          </template>
          <template #count>
            <span class="text-sm text-muted">
              <template v-if="rowLimitExceeded">
                {{ MAX_DISPLAY_ROWS }} / {{ displayRows.length }} 件
              </template>
              <template v-else>{{ displayRows.length }} 件</template>
            </span>
          </template>
        </TaskFilterChipBar>

        <!-- 表示上限超過の警告。行が多いままだと描画が重く操作性も落ちるので、
             件数を絞る導線（フィルタ追加）を促す。 -->
        <UAlert
          v-if="rowLimitExceeded"
          class="mx-4 my-2 w-auto shrink-0"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="`${MAX_DISPLAY_ROWS}件までしか表示されません。フィルタを追加してください。`"
        />

        <UTable
          ref="tableRef"
          v-model:sorting="sorting"
          v-model:column-sizing="columnSizing"
          v-model:column-sizing-info="columnSizingInfo"
          v-model:column-order="columnOrder"
          :column-visibility="tableColumnVisibility"
          :data="clippedRows"
          :columns="columns"
          :column-sizing-options="{ enableColumnResizing: true, columnResizeMode: 'onChange' }"
          :ui="{
            // 行が少ないとき、テーブル（flex 子）の高さが内容ぴったりで決まり、常時表示型の
            // 横スクロールバー（外部マウス接続時の macOS など）が最終行に重なる。
            // 残り高さいっぱいに広げて、スクロールバーをパネル下端に置く。
            root: 'flex-1 min-h-0',
            base: 'table-fixed',
            th: 'relative group px-1',
            td: 'align-top py-2 px-1 truncate',
          }"
          @update:column-visibility="onTableColumnVisibility"
        >
          <template #seq-cell="{ row }">
            <div v-if="!isSubRow(row.original)" class="flex items-center gap-1.5">
              <UCheckbox
                v-if="!isReadonly"
                :model-value="isTaskSelected(row.original.id)"
                :aria-label="`#${row.original.seq} を選択`"
                @update:model-value="
                  (v: boolean | 'indeterminate') => toggleTaskSelected(row.original.id, v === true)
                "
              />
              <button
                class="font-mono text-xs text-muted hover:text-default"
                @click="openTask(row.original)"
              >
                #{{ row.original.seq }}
              </button>
            </div>
            <span v-else />
          </template>

          <template #content-cell="{ row }">
            <div v-if="isSubRow(row.original)" class="flex items-center gap-1.5 min-w-0">
              <USwitch
                :model-value="subOf(row.original)!.done"
                :aria-label="`${subOf(row.original)!.title} を完了`"
                size="sm"
                class="shrink-0"
                :disabled="isReadonly"
                @update:model-value="(v: boolean) => toggleSubtaskDone(subOf(row.original)!, v)"
              />
              <button
                class="min-w-0 truncate text-left hover:underline"
                :title="subOf(row.original)!.title"
                @click="openParentOfSub(subOf(row.original)!)"
              >
                <span class="text-muted">
                  #{{ subOf(row.original)!.parentSeq }} {{ subOf(row.original)!.parentContent }} ›
                </span>
                <span :class="subOf(row.original)!.done ? 'text-muted line-through' : ''">
                  {{ subOf(row.original)!.title }}
                </span>
              </button>
            </div>
            <div v-else class="flex items-center gap-1 min-w-0">
              <button
                class="text-left hover:underline truncate min-w-0"
                :title="row.original.content"
                @click="openTask(row.original)"
              >
                {{ row.original.content }}
              </button>
              <UBadge
                v-if="subtaskProgress.get(row.original.id)"
                color="neutral"
                variant="soft"
                size="sm"
                icon="i-lucide-list-todo"
                class="shrink-0 gap-0.5 tabular-nums"
                :label="`${subtaskProgress.get(row.original.id)!.done}/${subtaskProgress.get(row.original.id)!.total}`"
                :title="`サブタスク ${subtaskProgress.get(row.original.id)!.done}/${subtaskProgress.get(row.original.id)!.total} 完了`"
              />
              <UButton
                v-if="row.original.commentCount > 0"
                color="neutral"
                variant="ghost"
                size="xs"
                icon="i-lucide-message-square"
                :label="String(row.original.commentCount)"
                :aria-label="`コメント ${row.original.commentCount} 件を表示`"
                :title="`コメント ${row.original.commentCount} 件`"
                class="shrink-0 gap-0.5 px-1 text-muted"
                @click.stop="openTaskComments(row.original)"
              />
            </div>
            <div
              v-if="!isSubRow(row.original) && showLatestComment && row.original.latestComment"
              class="mt-1 ml-1 pl-2 border-l-2 border-default text-xs whitespace-normal"
            >
              <div class="flex items-center gap-1.5 text-dimmed">
                <UIcon name="i-lucide-message-square" class="size-3 shrink-0" />
                <span class="truncate">
                  {{
                    memberMap[row.original.latestComment.authorMemberId ?? '']?.displayName ??
                    '削除済みメンバー'
                  }}
                </span>
                <span class="shrink-0" :title="fmtDateTime(row.original.latestComment.createdAt)">
                  {{ fmtRelative(row.original.latestComment.createdAt) }}
                </span>
              </div>
              <TaskLatestCommentPreview
                :key="row.original.id"
                :body="row.original.latestComment.body"
              />
            </div>
          </template>

          <template #assigneeMemberId-cell="{ row }">
            <SelectMenu
              v-if="isSubRow(row.original)"
              lazy
              :disabled="isReadonly"
              :items="memberSelectItems"
              :current="subOf(row.original)!.assigneeMemberId"
              :self-value="currentMemberId"
              allow-none
              none-label="担当者なし"
              default-icon="i-lucide-user"
              searchable
              search-placeholder="名前で検索…"
              @select="
                (c: string | null) =>
                  updateSubtaskField(subOf(row.original)!, { assigneeMemberId: c })
              "
            >
              <button class="text-sm text-muted hover:underline cursor-pointer">
                {{
                  memberMap[subOf(row.original)!.assigneeMemberId ?? '']?.displayName ??
                  '担当者なし'
                }}
              </button>
            </SelectMenu>
            <SelectMenu
              v-else
              lazy
              :disabled="isReadonly"
              :items="memberSelectItems"
              :current="row.original.assigneeMemberId"
              :self-value="currentMemberId"
              allow-none
              none-label="担当者なし"
              default-icon="i-lucide-user"
              searchable
              search-placeholder="名前で検索…"
              @select="
                (c: string | null) => updateTaskField(row.original.id, { assigneeMemberId: c })
              "
            >
              <button class="text-sm hover:underline cursor-pointer">
                {{ memberMap[row.original.assigneeMemberId ?? '']?.displayName ?? '担当者なし' }}
              </button>
            </SelectMenu>
          </template>

          <template #statusCode-cell="{ row }">
            <span v-if="isSubRow(row.original)" />
            <SelectMenu
              v-else-if="statusMap[row.original.statusCode]"
              lazy
              :disabled="isReadonly"
              :items="statusSelectItems"
              :current="row.original.statusCode"
              default-icon="i-lucide-circle-dashed"
              @select="
                (c: string | null) => c && updateTaskField(row.original.id, { statusCode: c })
              "
            >
              <UBadge
                :color="statusMap[row.original.statusCode]!.color"
                variant="subtle"
                :label="statusMap[row.original.statusCode]!.label"
                class="cursor-pointer hover:opacity-80"
              />
            </SelectMenu>
          </template>

          <template #priorityCode-cell="{ row }">
            <span v-if="isSubRow(row.original)" />
            <SelectMenu
              v-else
              lazy
              :disabled="isReadonly"
              :items="prioritySelectItems"
              :current="row.original.priorityCode"
              allow-none
              default-icon="i-lucide-flag"
              @select="(c: string | null) => updateTaskField(row.original.id, { priorityCode: c })"
            >
              <UBadge
                v-if="row.original.priorityCode && priorityMap[row.original.priorityCode]"
                :color="priorityMap[row.original.priorityCode]!.color"
                variant="subtle"
                :label="priorityMap[row.original.priorityCode]!.label"
                class="cursor-pointer hover:opacity-80"
              />
              <UBadge
                v-else
                color="neutral"
                variant="outline"
                label="—"
                class="cursor-pointer hover:opacity-80"
              />
            </SelectMenu>
          </template>

          <template #tagCodes-cell="{ row }">
            <span v-if="isSubRow(row.original)" />
            <TagPicker
              v-else
              lazy
              :disabled="isReadonly"
              :tags="tags"
              :selected="row.original.tagCodes"
              @update:selected="
                (codes: string[]) => updateTaskField(row.original.id, { tagCodes: codes })
              "
            >
              <button class="flex flex-wrap gap-1 cursor-pointer min-w-12">
                <UBadge
                  v-for="code in row.original.tagCodes"
                  :key="code"
                  :color="tagMap[code]?.color ?? 'neutral'"
                  variant="soft"
                  size="sm"
                  :label="tagMap[code]?.name ?? code"
                />
                <UBadge
                  v-if="row.original.tagCodes.length === 0"
                  color="neutral"
                  variant="outline"
                  label="+ タグ"
                  size="sm"
                />
              </button>
            </TagPicker>
          </template>

          <template #flagCodes-cell="{ row }">
            <TagPicker
              v-if="isSubRow(row.original)"
              lazy
              :disabled="isReadonly"
              :tags="flags"
              :selected="subOf(row.original)!.flagCodes"
              @update:selected="
                (codes: string[]) => updateSubtaskField(subOf(row.original)!, { flagCodes: codes })
              "
            >
              <button class="flex flex-wrap gap-1 cursor-pointer min-w-12">
                <UBadge
                  v-for="code in subOf(row.original)!.flagCodes"
                  :key="code"
                  :color="flagMap[code]?.color ?? 'neutral'"
                  variant="soft"
                  size="sm"
                  :label="flagMap[code]?.name ?? code"
                />
                <UBadge
                  v-if="subOf(row.original)!.flagCodes.length === 0"
                  color="neutral"
                  variant="outline"
                  label="+ フラグ"
                  size="sm"
                />
              </button>
            </TagPicker>
            <TagPicker
              v-else
              lazy
              :disabled="isReadonly"
              :tags="flags"
              :selected="row.original.flagCodes"
              @update:selected="
                (codes: string[]) => updateTaskField(row.original.id, { flagCodes: codes })
              "
            >
              <button class="flex flex-wrap gap-1 cursor-pointer min-w-12">
                <UBadge
                  v-for="code in row.original.flagCodes"
                  :key="code"
                  :color="flagMap[code]?.color ?? 'neutral'"
                  variant="soft"
                  size="sm"
                  :label="flagMap[code]?.name ?? code"
                />
                <UBadge
                  v-if="row.original.flagCodes.length === 0"
                  color="neutral"
                  variant="outline"
                  label="+ フラグ"
                  size="sm"
                />
              </button>
            </TagPicker>
          </template>

          <template #deadline-cell="{ row }">
            <DatePopover
              v-if="isSubRow(row.original)"
              lazy
              :disabled="isReadonly"
              :model-value="subOf(row.original)!.deadline"
              @update:model-value="
                (v: string | null) => updateSubtaskField(subOf(row.original)!, { deadline: v })
              "
            >
              <button
                class="text-sm tabular-nums hover:underline cursor-pointer min-w-16 text-left inline-flex items-center gap-1"
                :class="subOverdue(subOf(row.original)!) ? 'text-error font-medium' : 'text-muted'"
              >
                {{ subOf(row.original)!.deadline ?? '—' }}
                <UIcon
                  v-if="subOverParent(subOf(row.original)!)"
                  name="i-lucide-triangle-alert"
                  class="size-3.5 text-warning"
                  title="親タスクの期限を超えています"
                />
              </button>
            </DatePopover>
            <DatePopover
              v-else
              lazy
              :disabled="isReadonly"
              :model-value="row.original.deadline"
              @update:model-value="
                (v: string | null) => updateTaskField(row.original.id, { deadline: v })
              "
            >
              <button
                class="text-sm tabular-nums hover:underline cursor-pointer min-w-16 text-left"
                :class="isOverdue(row.original) ? 'text-error font-medium' : ''"
              >
                {{ row.original.deadline ?? '—' }}
              </button>
            </DatePopover>
          </template>

          <template #plannedStartDate-cell="{ row }">
            <span v-if="isSubRow(row.original)" />
            <DatePopover
              v-else
              lazy
              :disabled="isReadonly"
              :model-value="row.original.plannedStartDate"
              @update:model-value="
                (v: string | null) => updateTaskField(row.original.id, { plannedStartDate: v })
              "
            >
              <button
                class="text-sm tabular-nums hover:underline cursor-pointer min-w-16 text-left"
                :class="isPlannedStartOverdue(row.original) ? 'text-error font-medium' : ''"
              >
                {{ row.original.plannedStartDate ?? '—' }}
              </button>
            </DatePopover>
          </template>

          <template #plannedCompletionDate-cell="{ row }">
            <span v-if="isSubRow(row.original)" />
            <DatePopover
              v-else
              lazy
              :disabled="isReadonly"
              :model-value="row.original.plannedCompletionDate"
              @update:model-value="
                (v: string | null) => updateTaskField(row.original.id, { plannedCompletionDate: v })
              "
            >
              <button
                class="text-sm tabular-nums hover:underline cursor-pointer min-w-16 text-left"
                :class="isPlannedCompletionOverdue(row.original) ? 'text-error font-medium' : ''"
              >
                {{ row.original.plannedCompletionDate ?? '—' }}
              </button>
            </DatePopover>
          </template>

          <template #plannedReleaseDate-cell="{ row }">
            <span v-if="isSubRow(row.original)" />
            <DatePopover
              v-else
              lazy
              :disabled="isReadonly"
              :model-value="row.original.plannedReleaseDate"
              @update:model-value="
                (v: string | null) => updateTaskField(row.original.id, { plannedReleaseDate: v })
              "
            >
              <button
                class="text-sm tabular-nums hover:underline cursor-pointer min-w-16 text-left"
                :class="isPlannedReleaseOverdue(row.original) ? 'text-error font-medium' : ''"
              >
                {{ row.original.plannedReleaseDate ?? '—' }}
              </button>
            </DatePopover>
          </template>

          <template v-for="field in TASK_METRIC_FIELDS" :key="field" #[`${field}-cell`]="{ row }">
            <span v-if="isSubRow(row.original)" />
            <NumberPopover
              v-else
              lazy
              :disabled="isReadonly"
              :model-value="row.original[field]"
              :label="columnLabel(field)"
              @update:model-value="
                (v: number | null) => updateTaskField(row.original.id, { [field]: v })
              "
            >
              <button
                class="text-sm tabular-nums hover:underline cursor-pointer min-w-16 w-full text-right"
              >
                {{ formatTaskMetric(row.original[field]) }}
              </button>
            </NumberPopover>
          </template>

          <template #requesterMemberId-cell="{ row }">
            <span class="text-sm">
              {{
                isSubRow(row.original)
                  ? ''
                  : (memberMap[row.original.requesterMemberId ?? '']?.displayName ?? '—')
              }}
            </span>
          </template>

          <template #requestingDeptCode-cell="{ row }">
            <!-- 子行は依頼部署を持たない（親の属性）ので編集させない -->
            <span v-if="isSubRow(row.original)" />
            <SelectMenu
              v-else
              lazy
              :disabled="isReadonly"
              :items="departmentSelectItems"
              :current="row.original.requestingDeptCode"
              allow-none
              none-label="依頼部署なし"
              default-icon="i-lucide-building-2"
              @select="
                (c: string | null) => updateTaskField(row.original.id, { requestingDeptCode: c })
              "
            >
              <button class="text-sm hover:underline cursor-pointer">
                {{ departmentMap[row.original.requestingDeptCode ?? '']?.name ?? '—' }}
              </button>
            </SelectMenu>
          </template>

          <template #description-cell="{ row }">
            <span class="text-xs text-muted block truncate" :title="row.original.description">
              {{ isSubRow(row.original) ? '' : row.original.description || '—' }}
            </span>
          </template>

          <template #links-cell="{ row }">
            <span v-if="isSubRow(row.original)" />
            <div v-else class="flex flex-wrap gap-1">
              <a
                v-for="(link, i) in row.original.links"
                :key="i"
                :href="link.url"
                target="_blank"
                rel="noopener"
                class="text-xs text-primary hover:underline"
                :title="link.url"
                @click.stop
              >
                {{ link.label || 'link' }}
              </a>
              <span v-if="row.original.links.length === 0" class="text-xs text-muted"> — </span>
            </div>
          </template>

          <template #completedAt-cell="{ row }">
            <span class="text-xs text-muted tabular-nums">
              {{
                isSubRow(row.original)
                  ? ''
                  : row.original.completedAt
                    ? fmtDateTime(row.original.completedAt)
                    : '—'
              }}
            </span>
          </template>

          <template #statusChangedAt-cell="{ row }">
            <span class="text-xs text-muted tabular-nums">
              {{ isSubRow(row.original) ? '' : fmtDateTime(row.original.statusChangedAt) }}
            </span>
          </template>

          <template #createdAt-cell="{ row }">
            <span class="text-xs text-muted tabular-nums">
              {{ isSubRow(row.original) ? '' : fmtDateTime(row.original.createdAt) }}
            </span>
          </template>

          <template #updatedAt-cell="{ row }">
            <span class="text-xs text-muted tabular-nums">
              {{ isSubRow(row.original) ? '' : fmtDateTime(row.original.updatedAt) }}
            </span>
          </template>

          <template #empty>
            <div class="flex flex-col items-center gap-2 py-10 text-muted">
              <UIcon name="i-lucide-search-x" class="size-8" />
              <p class="text-sm">条件に合うタスクがありません</p>
              <UButton
                v-if="taskFilters.hasActiveFilter.value"
                color="neutral"
                variant="ghost"
                icon="i-lucide-x"
                label="フィルタをクリア"
                @click="taskFilters.clearFilterValues"
              />
            </div>
          </template>
        </UTable>

        <!-- 一括編集のアクションバー（行を選択中だけ表示） -->
        <div
          v-if="selectedCount > 0"
          class="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-full border border-default bg-default/95 shadow-lg px-4 py-2 backdrop-blur"
        >
          <span class="text-sm font-medium">{{ selectedCount }} 件選択中</span>
          <UButton
            color="primary"
            size="sm"
            icon="i-lucide-pencil"
            label="一括編集"
            @click="bulkEditOpen = true"
          />
          <UButton color="neutral" variant="ghost" size="sm" label="解除" @click="clearSelection" />
        </div>

        <!-- 列リサイズ中、掴んだ位置を列全体に貫くガイド線 -->
        <div
          v-if="resizeGuide"
          class="fixed z-50 w-px bg-primary pointer-events-none"
          :style="{
            left: `${resizeGuide.x}px`,
            top: `${resizeGuide.top}px`,
            height: `${resizeGuide.height}px`,
          }"
        />
      </template>
    </template>
  </UDashboardPanel>

  <TaskDetailSlideover
    :open="slideoverOpen"
    :task="selectedTask"
    :tasks="tasks"
    :current-member-id="currentMemberId"
    :status-map="statusMap"
    :priority-map="priorityMap"
    :member-map="memberMap"
    :tag-map="tagMap"
    :flag-map="flagMap"
    :department-map="departmentMap"
    :focus-comments="focusComments"
    :nav="detailNav"
    @focused="focusComments = false"
    @prev="moveDetail(-1)"
    @next="moveDetail(1)"
    @update:open="(v: boolean) => !v && closeSlideover()"
    @change-field="
      (patch: Partial<Task>) => selectedTask && updateTaskField(selectedTask.id, patch)
    "
    @subtasks-changed="refreshSubtasks"
    @comments-changed="refreshTasks"
  />

  <TaskCreateSlideover
    v-model:open="createSlideoverOpen"
    :project-id="currentProjectId"
    :current-member-id="currentMemberId"
    :statuses="statuses"
    :priorities="priorities"
    :tags="tags"
    :flags="flags"
    :members="members"
    :departments="departments"
    :tasks="tasks"
    @created="onTaskCreated"
  />

  <FlagOpsDialog
    v-model:open="flagOpsOpen"
    :project-id="currentProjectId"
    :flags="flags"
    @done="onFlagOpsDone"
  />

  <BulkEditDialog
    v-model:open="bulkEditOpen"
    :count="selectedCount"
    :statuses="statuses"
    :priorities="priorities"
    :members="members"
    :tags="tags"
    :flags="flags"
    :current-member-id="currentMemberId"
    :applying="bulkApplying"
    @apply="applyBulkEdit"
  />
</template>
