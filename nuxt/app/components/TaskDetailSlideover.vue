<script setup lang="ts">
import { apiRecordTaskView } from '~/api/task-views';
import dayjs from 'dayjs';
import { apiCreateComment, apiUpdateComment } from '~/api/comments';
import type { TaskActivity } from '~/types/activity';
import type { Comment } from '~/types/comment';
import type { Member } from '~/types/member';
import type { Department, Flag, Tag, TaskPriority, TaskStatus } from '~/types/master';
import type { Task, TaskLink } from '~/types/task';
import { fmtDate, fmtDateTime } from '~/utils/date';
import { hasImageUrl } from '~/utils/image-url';
import { resolveLinkLabelFromUrl } from '~/utils/link-label';
import { isTaskDatePast } from '~/utils/task-overdue';
import { enabledTaskMetrics, formatTaskMetric, taskMetricLabelMap } from '~/utils/task-metrics';

/** 作成と更新の差が 1 秒以上なら「編集済み」とみなす（DB の updated_at は作成時にも入るため） */
const isCommentEdited = (c: { createdAt: string; updatedAt: string | null }): boolean => {
  if (!c.updatedAt) return false;
  return dayjs(c.updatedAt).diff(c.createdAt, 'second') >= 1;
};

// 期限超過の強調はプロジェクト設定に従う（一覧と同じルール。設定 OFF なら赤くしない）
const isOverdue = computed(
  () =>
    (currentProjectSettings.value?.highlightOverdueDeadline ?? false) &&
    (props.task
      ? isTaskDatePast(props.task.deadline, props.task.statusCode, props.statusMap)
      : false),
);

const isPlannedStartOverdue = computed(
  () =>
    (currentProjectSettings.value?.highlightOverduePlannedStart ?? false) &&
    (props.task
      ? isTaskDatePast(props.task.plannedStartDate, props.task.statusCode, props.statusMap)
      : false),
);

const isPlannedCompletionOverdue = computed(
  () =>
    (currentProjectSettings.value?.highlightOverduePlannedCompletion ?? false) &&
    (props.task
      ? isTaskDatePast(props.task.plannedCompletionDate, props.task.statusCode, props.statusMap)
      : false),
);

const api = useApi();

// readonly（閲覧のみ）ユーザーには編集 UI を一切出さない（API 側でも 403 で拒否される）
// このプロジェクトで閲覧のみか（readonly ロール、または ProjectMember でない）
const isReadonly = useProjectReadonly();

/** 別のプロジェクトへ移動するダイアログ */
const moveOpen = ref(false);

const props = defineProps<{
  task: Task | null;
  /** 同プロジェクトの全タスク（#番号 リンク解決用） */
  tasks: Task[];
  open: boolean;
  currentMemberId: string | null;
  statusMap: Record<string, TaskStatus>;
  priorityMap: Record<string, TaskPriority>;
  memberMap: Record<string, Member>;
  tagMap: Record<string, Tag>;
  flagMap: Record<string, Flag>;
  departmentMap: Record<string, Department>;
  /** true で開いたとき、コメント欄の先頭までスクロールする（一覧のコメントアイコン起点） */
  focusComments?: boolean;
  /** 前後のタスクへの移動ボタンの状態（タスク一覧から開いたときだけ渡す。無ければ出さない） */
  nav?: { hasPrev: boolean; hasNext: boolean; loading: boolean; position: string } | null;
}>();

const emit = defineEmits<{
  'update:open': [boolean];
  'change-field': [Partial<Omit<Task, 'id' | 'projectId' | 'createdAt'>>];
  /** focusComments を消費してスクロールしたことを親へ通知（再スクロール防止） */
  focused: [];
  /** サブタスクに変更があった（親側で一覧の進捗などを再取得する用） */
  'subtasks-changed': [];
  /** 関連タスクに変更があった（ガント等で再取得する用） */
  'relations-changed': [];
  /**
   * コメントを投稿・編集した（一覧の件数・最新コメントを再取得する用）。
   * 自タブ発の変更は SSE で戻ってこないため、親へ直接知らせる。
   */
  'comments-changed': [];
  /** 前 / 次のタスクへ移動（nav を渡したときだけ） */
  prev: [];
  next: [];
}>();

const projectIdRef = computed(() => props.task?.projectId ?? '');
const taskIdRef = computed<string | null>(() => props.task?.id ?? null);

// 期限超過の強調設定を引くためのプロジェクト情報（各ページ取得済みのキャッシュを共有）
const { data: allProjects } = await useProjects();
const currentProjectSettings = computed(() =>
  allProjects.value.find((p) => p.id === props.task?.projectId),
);

// KPI・工数は「使う」項目だけ出す。変更履歴の KPI 名は閲覧時点の設定で解決する（docs/TASK_METRICS.md）
const metricDefs = computed(() => enabledTaskMetrics(currentProjectSettings.value));
const metricLabels = computed(() => taskMetricLabelMap(currentProjectSettings.value));

const { data: comments, refresh: refreshComments } = await useTaskComments(projectIdRef, taskIdRef);
const { data: activities, refresh: refreshActivities } = await useTaskActivities(
  projectIdRef,
  taskIdRef,
);

// 他ユーザーの変更（SSE）を受けて、開いているタスクのコメント・変更履歴を自動反映する
// （タスク本体のフィールドは親ページの一覧再取得経由で props が更新される）
useProjectEvents(projectIdRef, {
  'comments.changed': (e) => {
    if (e.taskId && e.taskId !== taskIdRef.value) return;
    void refreshComments();
    void refreshActivities();
  },
  'tasks.changed': (e) => {
    if (e.taskId && e.taskId !== taskIdRef.value) return;
    void refreshActivities();
  },
});

// サブタスク変更時は親タスクの変更履歴（監査ログ）に相乗りしているので取り直す
const onSubtasksChanged = () => {
  void refreshActivities();
  emit('subtasks-changed');
};

// ===== Activity timeline（コメント＋変更履歴の統合） =====
// 変更履歴の表示トグル（既定 OFF）。普段はコメント中心、ON で変更履歴も差し込む。
// ユーザーの選択は localStorage に永続化する（KEEP_OPEN と同じ流儀）。
const SHOW_ACTIVITY_KEY = 'task-detail:show-activity';
const showActivity = ref(false);
onMounted(() => {
  showActivity.value = localStorage.getItem(SHOW_ACTIVITY_KEY) === '1';
});
watch(showActivity, (v) => {
  localStorage.setItem(SHOW_ACTIVITY_KEY, v ? '1' : '0');
});

// 説明内の画像 URL を縮小画像で表示するか（既定 ON）。選択は localStorage に永続化。
const SHOW_IMAGES_KEY = 'task-detail:show-images';
const showImages = ref(true);
onMounted(() => {
  const v = localStorage.getItem(SHOW_IMAGES_KEY);
  if (v !== null) showImages.value = v === '1';
});
watch(showImages, (v) => {
  localStorage.setItem(SHOW_IMAGES_KEY, v ? '1' : '0');
});

// 説明に画像 URL があるときだけ「画像を表示する」スイッチを出す
const descriptionHasImage = computed(() => hasImageUrl(props.task?.description ?? ''));

type TimelineItem =
  | { kind: 'comment'; id: string; at: string; comment: Comment }
  | { kind: 'activity'; id: string; at: string; activity: TaskActivity };

const timeline = computed<TimelineItem[]>(() => {
  const items: TimelineItem[] = comments.value.map((c) => ({
    kind: 'comment',
    id: `c:${c.id}`,
    at: c.createdAt,
    comment: c,
  }));
  if (showActivity.value) {
    for (const a of activities.value) {
      items.push({ kind: 'activity', id: `a:${a.id}`, at: a.createdAt, activity: a });
    }
  }
  return items.sort((x, y) => dayjs(x.at).valueOf() - dayjs(y.at).valueOf());
});

// このパネル内でフィールドを編集すると親が PATCH → task.updatedAt が変わるので、
// それを検知して履歴を取り直す。
watch(
  () => props.task?.updatedAt,
  (next, prev) => {
    if (next && next !== prev) refreshActivities();
  },
);

// コメントアイコンから開かれた場合、コメント欄の先頭までスクロールする。
// USlideover の body はオープン時に描画されるため、nextTick + rAF で描画後に実行する。
const commentsSection = useTemplateRef<HTMLElement>('commentsSection');
// 閲覧履歴に記録する。一覧・ボード・ガントのどこから開いても（ダッシュボードや共有リンク経由でも）
// 最終的にこのスライドオーバーで開くので、記録はここ 1 か所にまとめる。
// 別のタスクに切り替えたときも記録する。記録は投げっぱなしで、失敗しても画面は止めない。
// ソースは配列形式で渡し、各値が実際に変わったときだけ発火させる。`() => [...]` の getter だと
// 毎回新しい配列になるため、一覧の再取得で task が新しいオブジェクトに差し替わるたびに
// 同じタスクでも記録が飛び、それが他タブの再取得を呼んで無限に往復していた。
watch(
  [() => props.open, () => props.task?.id, () => props.task?.projectId] as const,
  ([open, taskId, projectId]) => {
    if (!open || !taskId || !projectId) return;
    apiRecordTaskView(api, projectId, taskId).catch(() => {});
  },
  { immediate: true },
);

watch(
  () => [props.open, props.focusComments, taskIdRef.value] as const,
  ([open, focus]) => {
    if (!open || !focus) return;
    void nextTick(() => {
      requestAnimationFrame(() => {
        commentsSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    emit('focused');
  },
);

// ===== Comments =====
const commentBody = ref('');
const posting = ref(false);

// @メンション候補: プロジェクトメンバーのうち User 紐付きの人を User.name で。
const { data: mentionUsers } = useUsers();
const userNameMap = computed(() =>
  Object.fromEntries(mentionUsers.value.map((u) => [u.id, u.name])),
);
const mentionCandidates = computed(() => {
  const seen = new Set<string>();
  const out: { id: string; name: string }[] = [];
  for (const m of Object.values(props.memberMap)) {
    if (!m.userId || seen.has(m.userId)) continue;
    seen.add(m.userId);
    out.push({ id: m.userId, name: userNameMap.value[m.userId] ?? m.displayName });
  }
  return out;
});
/** 描画ハイライト用: 候補ユーザー名（@名前 を強調） */
const mentionNames = computed(() => mentionCandidates.value.map((c) => c.name));

const postComment = async () => {
  const task = props.task;
  const memberId = props.currentMemberId;
  const body = commentBody.value.trim();
  if (!task || !memberId || !body) return;
  posting.value = true;
  try {
    await apiCreateComment(api, task.projectId, task.id, { authorMemberId: memberId, body });
    commentBody.value = '';
    emit('comments-changed');
    await refreshComments();
  } finally {
    posting.value = false;
  }
};

const editingCommentId = ref<string | null>(null);
const commentEditBuffer = ref('');
const savingEdit = ref(false);

const startEditComment = (commentId: string, body: string) => {
  editingCommentId.value = commentId;
  commentEditBuffer.value = body;
};

const cancelCommentEdit = () => {
  editingCommentId.value = null;
  commentEditBuffer.value = '';
};

const saveCommentEdit = async () => {
  const task = props.task;
  const id = editingCommentId.value;
  const body = commentEditBuffer.value.trim();
  if (!task || id === null || !body) return;
  savingEdit.value = true;
  try {
    await apiUpdateComment(api, task.projectId, task.id, id, { body });
    editingCommentId.value = null;
    commentEditBuffer.value = '';
    emit('comments-changed');
    await refreshComments();
  } finally {
    savingEdit.value = false;
  }
};

// ===== Text inline edit =====
type EditableField = 'content' | 'description';
const editingField = ref<EditableField | null>(null);
const editBuffer = ref('');
const cancelling = ref(false);

// コピー目的でテキストをドラッグ選択しただけでは編集に入らないようにする
const hasTextSelection = () => {
  const sel = window.getSelection();
  return !!sel && sel.type === 'Range' && sel.toString().trim().length > 0;
};

const startEdit = (field: EditableField, current: string | null) => {
  if (isReadonly.value) return;
  if (hasTextSelection()) return;
  editingField.value = field;
  editBuffer.value = current ?? '';
  cancelling.value = false;
};

/** 説明内のリンクをクリックしたときはリンクを開くだけにして、編集モードには入らない */
const onDescriptionClick = (e: MouseEvent) => {
  if ((e.target as HTMLElement | null)?.closest('a')) return;
  startEdit('description', props.task?.description ?? null);
};

const commitEdit = () => {
  if (cancelling.value) {
    cancelling.value = false;
    editingField.value = null;
    return;
  }
  if (!editingField.value || !props.task) {
    editingField.value = null;
    return;
  }
  const field = editingField.value;
  const value = editBuffer.value;
  if (field === 'content') {
    const trimmed = value.trim();
    if (trimmed && trimmed !== props.task.content) {
      emit('change-field', { content: trimmed });
    }
  } else if (field === 'description') {
    if (value !== props.task.description) {
      emit('change-field', { description: value });
    }
  }
  editingField.value = null;
};

const cancelEdit = () => {
  cancelling.value = true;
  editingField.value = null;
};

// 内容欄の Enter/ESC を IME ガード（共通コンポーザブル）。
// ESC は stop=true で伝播を止め、編集中にスライドインが閉じないようにする。
const { onCompositionStart, onCompositionEnd, onEnter, onEscape, isComposing } = useImeGuard();
const onContentEnter = onEnter(commitEdit);
const onContentEscape = onEscape(cancelEdit, { stop: true });

// 説明・コメント編集中の ESC はスライドオーバーへ伝播させない（閉じるのを防ぐ）。
// メンション候補を閉じただけ（MentionTextarea が preventDefault 済み）や
// IME 変換キャンセルは編集を続行し、それ以外は編集をキャンセルする
const onEditorEscape = (cancel: () => void) => (e: KeyboardEvent) => {
  e.stopPropagation();
  if (e.defaultPrevented || isComposing(e)) return;
  cancel();
};
const onDescriptionEscape = onEditorEscape(cancelEdit);
const onCommentEditEscape = onEditorEscape(cancelCommentEdit);

// ===== Links inline edit =====
const editingLinkIndex = ref<number | null>(null);
const linkEditBuffer = ref<TaskLink>({ label: '', url: '' });

// URL 貼り付け時、ラベルが空かつ既知ドメインなら自動でラベルをセットする
const onLinkUrlPaste = (e: ClipboardEvent) => {
  if (linkEditBuffer.value.label.trim()) return;
  const text = e.clipboardData?.getData('text') ?? '';
  const label = resolveLinkLabelFromUrl(text);
  if (label) linkEditBuffer.value.label = label;
};

const startAddLink = () => {
  editingLinkIndex.value = -1;
  linkEditBuffer.value = { label: '', url: '' };
};

const startEditLink = (index: number, link: TaskLink) => {
  editingLinkIndex.value = index;
  linkEditBuffer.value = { ...link };
};

const cancelLinkEdit = () => {
  editingLinkIndex.value = null;
};

const saveLink = () => {
  if (!props.task) return;
  const buffer = linkEditBuffer.value;
  const label = buffer.label.trim();
  const url = buffer.url.trim();
  if (!label || !url) return;
  const next = [...props.task.links];
  if (editingLinkIndex.value === -1) {
    next.push({ label, url });
  } else if (editingLinkIndex.value !== null) {
    next[editingLinkIndex.value] = { label, url };
  }
  emit('change-field', { links: next });
  editingLinkIndex.value = null;
};

// リンク欄の Enter/ESC も IME ガードする（ラベルの変換確定の Enter で保存されないように）。
// 内容欄と composing フラグを共有しないよう、別のインスタンスにする
const linkIme = useImeGuard();
const onLinkEnter = linkIme.onEnter(saveLink);
const onLinkEscape = linkIme.onEscape(cancelLinkEdit);

const deleteLink = (index: number) => {
  if (!props.task) return;
  const next = props.task.links.filter((_, i) => i !== index);
  emit('change-field', { links: next });
};

const toast = useToast();

const copyToClipboard = async (text: string, successTitle: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.add({ title: successTitle, color: 'success', icon: 'i-lucide-check' });
  } catch {
    toast.add({ title: 'コピーに失敗しました', color: 'error' });
  }
};

const copyLink = (url: string) => copyToClipboard(url, 'リンクをコピーしました');
const copyContent = (content: string) => copyToClipboard(content, '内容をコピーしました');

const currentTenantKey = useCurrentTenantKey();

/** /:tenantKey/:shortCode 形式の共有リンクをコピーする（Shift+クリックで Markdown リンク形式） */
const copyShareLink = (e: MouseEvent) => {
  const task = props.task;
  if (!task) return;
  const url = `${window.location.origin}/${currentTenantKey.value}/${task.shortCode}`;
  if (e.shiftKey) {
    copyToClipboard(`[#${task.seq} ${task.content}](${url})`, 'Markdown リンクをコピーしました');
  } else {
    copyToClipboard(url, 'タスクのリンクをコピーしました');
  }
};

watch(
  () => props.task?.id,
  () => {
    editingField.value = null;
    editingLinkIndex.value = null;
    cancelCommentEdit();
  },
);

// ===== Master select items =====
const statusSelectItems = computed(() =>
  Object.values(props.statusMap)
    .sort((a, b) => a.order - b.order)
    .map((s) => ({ value: s.code, label: s.label })),
);

const prioritySelectItems = computed(() =>
  Object.values(props.priorityMap)
    .sort((a, b) => a.order - b.order)
    .map((p) => ({ value: p.code, label: p.label })),
);

const memberSelectItems = computed(() =>
  Object.values(props.memberMap).map((m) => ({ value: m.id, label: m.displayName })),
);

/** 担当者用（readonly ユーザー紐づきメンバーは選べない）。依頼者は memberSelectItems を使う */
const assigneeSelectItems = computed(() =>
  assignableMembers(Object.values(props.memberMap)).map((m) => ({
    value: m.id,
    label: m.displayName,
  })),
);

const departmentSelectItems = computed(() =>
  Object.values(props.departmentMap).map((d) => ({ value: d.code, label: d.name })),
);

const tagsList = computed(() => Object.values(props.tagMap));
const flagsList = computed(() => Object.values(props.flagMap));

// IME 変換キャンセルの ESC でスライドオーバーが閉じないようにする（全入力欄共通）
const onEscapeKeyDown = useDialogImeEscapeGuard(() => props.open);
</script>

<template>
  <USlideover
    :open="open"
    :title="task ? `#${task.seq}` : ''"
    :description="task?.content ?? ''"
    :ui="{ content: 'sm:max-w-(--task-slideover-width)' }"
    :content="{ onEscapeKeyDown }"
    @update:open="(v: boolean) => $emit('update:open', v)"
  >
    <template #description>
      <div class="flex items-start gap-2">
        <span class="flex-1">{{ task?.content }}</span>
        <!-- アイコンだけのボタンは何のボタンか分からないので、並びのすべてにツールチップを付ける -->
        <UTooltip v-if="task" text="タスクのリンクをコピー（Shift+クリックで Markdown 形式）">
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-link"
            aria-label="タスクのリンクをコピー"
            @click="copyShareLink"
          />
        </UTooltip>
        <UTooltip v-if="task" text="内容をコピー">
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-copy"
            aria-label="内容をコピー"
            @click="copyContent(task.content)"
          />
        </UTooltip>
        <!-- 移動は移動元でも編集できる人だけ（移動先の条件はダイアログとサーバが確かめる） -->
        <UTooltip v-if="task && !isReadonly" text="別のプロジェクトへ移動">
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-folder-input"
            aria-label="別のプロジェクトへ移動"
            @click="moveOpen = true"
          />
        </UTooltip>
        <template v-if="task && nav">
          <UTooltip :text="`前のタスク（${nav.position}）`">
            <UButton
              size="md"
              color="neutral"
              variant="ghost"
              icon="i-lucide-chevron-up"
              aria-label="前のタスク"
              :disabled="!nav.hasPrev || nav.loading"
              @click="$emit('prev')"
            />
          </UTooltip>
          <UTooltip :text="`次のタスク（${nav.position}）`">
            <UButton
              size="md"
              color="neutral"
              variant="ghost"
              icon="i-lucide-chevron-down"
              aria-label="次のタスク"
              :disabled="!nav.hasNext || nav.loading"
              @click="$emit('next')"
            />
          </UTooltip>
        </template>
      </div>
    </template>

    <template #body>
      <SlideoverResizeHandle />
      <TaskMoveModal v-if="task" v-model:open="moveOpen" :task="task" />

      <div v-if="task" class="space-y-4 p-1">
        <!-- 内容 (editable) -->
        <div>
          <p class="text-xs text-muted mb-1">内容</p>
          <UInput
            v-if="editingField === 'content'"
            v-model="editBuffer"
            autofocus
            class="w-full"
            @blur="commitEdit"
            @compositionstart="onCompositionStart"
            @compositionend="onCompositionEnd"
            @keydown.enter="onContentEnter"
            @keydown.escape="onContentEscape"
          />
          <div
            v-else
            class="text-sm whitespace-pre-wrap text-left w-full hover:bg-elevated/40 rounded px-1 -mx-1 cursor-text"
            @click="startEdit('content', task.content)"
          >
            {{ task.content }}
          </div>
        </div>

        <!-- 説明 (editable) -->
        <div>
          <div class="mb-1 flex items-center justify-between gap-2">
            <p class="text-xs text-muted">説明</p>
            <USwitch
              v-if="descriptionHasImage"
              v-model="showImages"
              size="sm"
              label="画像を表示する"
            />
          </div>
          <div
            v-if="editingField === 'description'"
            class="space-y-2"
            @keydown.esc="onDescriptionEscape"
          >
            <MarkdownEditor
              v-model="editBuffer"
              :tasks="tasks"
              :show-images="showImages"
              :rows="5"
              autofocus
              autoresize
              placeholder="説明（Markdown 可・Cmd/Ctrl+Enter で保存）…"
              @submit="commitEdit"
            />
            <div class="flex justify-end gap-2">
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                label="キャンセル"
                @click="cancelEdit"
              />
              <UButton size="xs" color="primary" label="保存" @click="commitEdit" />
            </div>
          </div>
          <div
            v-else
            class="text-sm text-left w-full hover:bg-elevated/40 rounded px-1 -mx-1 min-h-6 cursor-text"
            @click="onDescriptionClick"
          >
            <MarkdownContent
              v-if="task.description"
              :text="task.description"
              :tasks="tasks"
              :show-images="showImages"
            />
            <span v-else class="text-muted">クリックして説明を追加</span>
          </div>
        </div>

        <USeparator />

        <div class="grid grid-cols-2 gap-4">
          <div>
            <p class="text-xs text-muted mb-1">ステータス</p>
            <SelectMenu
              v-if="statusMap[task.statusCode]"
              :disabled="isReadonly"
              :items="statusSelectItems"
              :current="task.statusCode"
              default-icon="i-lucide-circle-dashed"
              @select="(c: string | null) => c && emit('change-field', { statusCode: c })"
            >
              <UBadge
                :color="statusMap[task.statusCode]!.color"
                variant="subtle"
                :label="statusMap[task.statusCode]!.label"
                class="cursor-pointer hover:opacity-80"
              />
            </SelectMenu>
          </div>
          <div>
            <p class="text-xs text-muted mb-1">優先度</p>
            <SelectMenu
              :disabled="isReadonly"
              :items="prioritySelectItems"
              :current="task.priorityCode"
              allow-none
              default-icon="i-lucide-flag"
              @select="(c: string | null) => emit('change-field', { priorityCode: c })"
            >
              <UBadge
                v-if="task.priorityCode && priorityMap[task.priorityCode]"
                :color="priorityMap[task.priorityCode]!.color"
                variant="subtle"
                :label="priorityMap[task.priorityCode]!.label"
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
          </div>
          <div>
            <p class="text-xs text-muted mb-1">担当者</p>
            <SelectMenu
              :disabled="isReadonly"
              :items="assigneeSelectItems"
              :current="task.assigneeMemberId"
              :self-value="currentMemberId"
              allow-none
              none-label="担当者なし"
              default-icon="i-lucide-user"
              searchable
              search-placeholder="名前で検索…"
              @select="(c: string | null) => emit('change-field', { assigneeMemberId: c })"
            >
              <button class="text-sm hover:underline cursor-pointer text-left">
                {{ memberMap[task.assigneeMemberId ?? '']?.displayName ?? '担当者なし' }}
                <UBadge
                  v-if="task.assigneeMemberId && memberMap[task.assigneeMemberId]?.userId === null"
                  color="neutral"
                  size="sm"
                  variant="soft"
                  label="未紐付け"
                  class="ml-1"
                />
              </button>
            </SelectMenu>
          </div>
          <div>
            <p class="text-xs text-muted mb-1">期限</p>
            <DatePopover
              :disabled="isReadonly"
              :model-value="task.deadline"
              @update:model-value="(v: string | null) => emit('change-field', { deadline: v })"
            >
              <button
                class="text-sm tabular-nums hover:underline cursor-pointer text-left"
                :class="isOverdue ? 'text-error font-medium' : ''"
              >
                {{ fmtDate(task.deadline) }}
              </button>
            </DatePopover>
          </div>
          <div>
            <p class="text-xs text-muted mb-1">依頼部署</p>
            <SelectMenu
              :disabled="isReadonly"
              :items="departmentSelectItems"
              :current="task.requestingDeptCode"
              allow-none
              default-icon="i-lucide-building-2"
              @select="(c: string | null) => emit('change-field', { requestingDeptCode: c })"
            >
              <button class="text-sm hover:underline cursor-pointer text-left">
                {{
                  task.requestingDeptCode
                    ? (departmentMap[task.requestingDeptCode]?.name ?? '—')
                    : '—'
                }}
              </button>
            </SelectMenu>
          </div>
          <div>
            <p class="text-xs text-muted mb-1">依頼者</p>
            <SelectMenu
              :disabled="isReadonly"
              :items="memberSelectItems"
              :current="task.requesterMemberId"
              allow-none
              default-icon="i-lucide-user"
              searchable
              search-placeholder="名前で検索…"
              @select="(c: string | null) => emit('change-field', { requesterMemberId: c })"
            >
              <button class="text-sm hover:underline cursor-pointer text-left">
                {{
                  task.requesterMemberId
                    ? (memberMap[task.requesterMemberId]?.displayName ?? '—')
                    : '—'
                }}
                <UBadge
                  v-if="
                    task.requesterMemberId && memberMap[task.requesterMemberId]?.userId === null
                  "
                  color="neutral"
                  size="sm"
                  variant="soft"
                  label="未紐付け"
                  class="ml-1"
                />
              </button>
            </SelectMenu>
          </div>
          <div>
            <p class="text-xs text-muted mb-1">着手予定日</p>
            <DatePopover
              :disabled="isReadonly"
              :model-value="task.plannedStartDate"
              @update:model-value="
                (v: string | null) => emit('change-field', { plannedStartDate: v })
              "
            >
              <button
                class="text-sm tabular-nums hover:underline cursor-pointer text-left"
                :class="isPlannedStartOverdue ? 'text-error font-medium' : ''"
              >
                {{ fmtDate(task.plannedStartDate) }}
              </button>
            </DatePopover>
          </div>
          <div>
            <p class="text-xs text-muted mb-1">完了予定日</p>
            <DatePopover
              :disabled="isReadonly"
              :model-value="task.plannedCompletionDate"
              @update:model-value="
                (v: string | null) => emit('change-field', { plannedCompletionDate: v })
              "
            >
              <button
                class="text-sm tabular-nums hover:underline cursor-pointer text-left"
                :class="isPlannedCompletionOverdue ? 'text-error font-medium' : ''"
              >
                {{ fmtDate(task.plannedCompletionDate) }}
              </button>
            </DatePopover>
          </div>
          <div>
            <p class="text-xs text-muted mb-1">リリース予定日</p>
            <DatePopover
              :disabled="isReadonly"
              :model-value="task.plannedReleaseDate"
              @update:model-value="
                (v: string | null) => emit('change-field', { plannedReleaseDate: v })
              "
            >
              <button class="text-sm tabular-nums hover:underline cursor-pointer text-left">
                {{ fmtDate(task.plannedReleaseDate) }}
              </button>
            </DatePopover>
          </div>
          <div v-for="m in metricDefs" :key="m.field">
            <p class="text-xs text-muted mb-1 truncate">{{ m.label }}</p>
            <NumberPopover
              :disabled="isReadonly"
              :model-value="task[m.field]"
              :label="m.label"
              @update:model-value="(v: number | null) => emit('change-field', { [m.field]: v })"
            >
              <button class="text-sm tabular-nums hover:underline cursor-pointer text-left">
                {{ formatTaskMetric(task[m.field]) }}
              </button>
            </NumberPopover>
          </div>
          <div>
            <p class="text-xs text-muted mb-1">作成日時</p>
            <p class="text-sm">
              {{ fmtDateTime(task.createdAt) }}
            </p>
          </div>
        </div>

        <div>
          <p class="text-xs text-muted mb-1">タグ</p>
          <TagPicker
            :disabled="isReadonly"
            :tags="tagsList"
            :selected="task.tagCodes"
            @update:selected="(codes: string[]) => emit('change-field', { tagCodes: codes })"
          >
            <button class="flex flex-wrap gap-1 cursor-pointer">
              <UBadge
                v-for="code in task.tagCodes"
                :key="code"
                :color="tagMap[code]?.color ?? 'neutral'"
                variant="soft"
                :label="tagMap[code]?.name ?? code"
              />
              <UBadge
                v-if="task.tagCodes.length === 0"
                color="neutral"
                variant="outline"
                :label="isReadonly ? 'なし' : '+ タグ'"
              />
            </button>
          </TagPicker>
        </div>

        <div>
          <p class="text-xs text-muted mb-1">フラグ</p>
          <TagPicker
            :disabled="isReadonly"
            :tags="flagsList"
            :selected="task.flagCodes"
            @update:selected="(codes: string[]) => emit('change-field', { flagCodes: codes })"
          >
            <button class="flex flex-wrap gap-1 cursor-pointer">
              <UBadge
                v-for="code in task.flagCodes"
                :key="code"
                :color="flagMap[code]?.color ?? 'neutral'"
                variant="soft"
                :label="flagMap[code]?.name ?? code"
              />
              <UBadge
                v-if="task.flagCodes.length === 0"
                color="neutral"
                variant="outline"
                :label="isReadonly ? 'なし' : '+ フラグ'"
              />
            </button>
          </TagPicker>
        </div>

        <!-- Links (editable list) -->
        <div>
          <p class="text-xs text-muted mb-1">リンク</p>
          <div class="space-y-1">
            <div v-for="(link, i) in task.links" :key="i" class="flex items-center gap-2 group">
              <template v-if="editingLinkIndex === i">
                <UInput
                  v-model="linkEditBuffer.label"
                  placeholder="ラベル"
                  class="w-32"
                  @compositionstart="linkIme.onCompositionStart"
                  @compositionend="linkIme.onCompositionEnd"
                  @keydown.enter="onLinkEnter"
                  @keydown.escape="onLinkEscape"
                />
                <UInput
                  v-model="linkEditBuffer.url"
                  placeholder="https://..."
                  class="flex-1"
                  @paste="onLinkUrlPaste"
                  @compositionstart="linkIme.onCompositionStart"
                  @compositionend="linkIme.onCompositionEnd"
                  @keydown.enter="onLinkEnter"
                  @keydown.escape="onLinkEscape"
                />
                <UButton
                  size="xs"
                  color="primary"
                  icon="i-lucide-check"
                  :disabled="!linkEditBuffer.label.trim() || !linkEditBuffer.url.trim()"
                  @click="saveLink"
                />
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  icon="i-lucide-x"
                  @click="cancelLinkEdit"
                />
              </template>
              <template v-else>
                <UBadge :label="link.label" color="neutral" variant="soft" size="sm" />
                <ULink :to="link.url" target="_blank" class="text-sm flex-1 truncate">
                  {{ link.url }}
                </ULink>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  icon="i-lucide-copy"
                  aria-label="URL をコピー"
                  class="opacity-0 group-hover:opacity-100 transition"
                  @click="copyLink(link.url)"
                />
                <UButton
                  v-if="!isReadonly"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  icon="i-lucide-pencil"
                  class="opacity-0 group-hover:opacity-100 transition"
                  @click="startEditLink(i, link)"
                />
                <UButton
                  v-if="!isReadonly"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  icon="i-lucide-trash-2"
                  class="opacity-0 group-hover:opacity-100 transition"
                  @click="deleteLink(i)"
                />
              </template>
            </div>

            <div v-if="editingLinkIndex === -1" class="flex items-center gap-2">
              <!-- Tab 順を URL → ラベル → ボタン にするため、DOM 上は URL を先に置き、
                   ラベルは order-first で視覚的に先頭へ戻している。 -->
              <UInput
                v-model="linkEditBuffer.url"
                autofocus
                placeholder="https://..."
                class="flex-1"
                @paste="onLinkUrlPaste"
                @compositionstart="linkIme.onCompositionStart"
                @compositionend="linkIme.onCompositionEnd"
                @keydown.enter="onLinkEnter"
                @keydown.escape="onLinkEscape"
              />
              <UInput
                v-model="linkEditBuffer.label"
                placeholder="ラベル"
                class="w-32 order-first"
                @compositionstart="linkIme.onCompositionStart"
                @compositionend="linkIme.onCompositionEnd"
                @keydown.enter="onLinkEnter"
                @keydown.escape="onLinkEscape"
              />
              <UButton
                size="xs"
                color="primary"
                icon="i-lucide-check"
                :disabled="!linkEditBuffer.label.trim() || !linkEditBuffer.url.trim()"
                @click="saveLink"
              />
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                icon="i-lucide-x"
                @click="cancelLinkEdit"
              />
            </div>
          </div>

          <UButton
            v-if="!isReadonly && editingLinkIndex !== -1"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-plus"
            label="リンクを追加"
            class="mt-1"
            @click="startAddLink"
          />
        </div>

        <USeparator />

        <SubtaskSection
          v-if="task"
          :project-id="task.projectId"
          :task-id="task.id"
          :members="Object.values(memberMap)"
          :current-member-id="currentMemberId"
          :parent-deadline="task.deadline"
          :parent-terminal="statusMap[task.statusCode]?.isTerminal ?? false"
          :tasks="tasks"
          :flags="Object.values(flagMap)"
          @changed="onSubtasksChanged"
        />

        <USeparator />

        <TaskRelationsSection
          v-if="task"
          :project-id="task.projectId"
          :task-id="task.id"
          :tasks="tasks"
          :status-map="statusMap"
          @changed="emit('relations-changed')"
        />

        <USeparator />

        <div ref="commentsSection" class="scroll-mt-2">
          <CollapsibleSection title="コメント・履歴" icon="i-lucide-messages-square">
            <template #trailing>
              <USwitch v-model="showActivity" size="sm" label="変更履歴" />
            </template>

            <div v-if="timeline.length === 0" class="text-sm text-muted py-2">
              まだコメントや履歴はありません。
            </div>

            <div v-else class="space-y-3">
              <template v-for="item in timeline" :key="item.id">
                <!-- コメント -->
                <!-- 履歴と見分けやすいよう、コメントだけカードで囲む -->
                <div v-if="item.kind === 'comment'" class="flex gap-3 group">
                  <UAvatar
                    :alt="memberMap[item.comment.authorMemberId]?.displayName ?? '?'"
                    size="sm"
                  />
                  <div
                    class="flex-1 min-w-0 rounded-lg border border-default bg-elevated/50 px-3 py-2"
                  >
                    <div class="flex items-baseline gap-2">
                      <span class="text-sm font-medium">
                        {{ memberMap[item.comment.authorMemberId]?.displayName ?? '不明' }}
                      </span>
                      <span class="text-xs text-muted">{{
                        fmtDateTime(item.comment.createdAt)
                      }}</span>
                      <span v-if="isCommentEdited(item.comment)" class="text-xs text-muted">
                        (編集済み {{ fmtDateTime(item.comment.updatedAt) }})
                      </span>
                      <UButton
                        v-if="
                          !isReadonly &&
                          item.comment.authorMemberId === currentMemberId &&
                          editingCommentId !== item.comment.id
                        "
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        icon="i-lucide-pencil"
                        class="ml-auto opacity-0 group-hover:opacity-100 transition"
                        @click="startEditComment(item.comment.id, item.comment.body)"
                      />
                    </div>

                    <div
                      v-if="editingCommentId === item.comment.id"
                      class="mt-1 space-y-2"
                      @keydown.esc="onCommentEditEscape"
                    >
                      <MarkdownEditor
                        v-model="commentEditBuffer"
                        :candidates="mentionCandidates"
                        :tasks="tasks"
                        :mention-names="mentionNames"
                        :show-images="showImages"
                        :rows="3"
                        autofocus
                        placeholder="コメントを編集（@ でメンション・Markdown 可）…"
                        @submit="saveCommentEdit"
                      />
                      <div class="flex gap-2">
                        <UButton
                          size="sm"
                          color="primary"
                          :loading="savingEdit"
                          :disabled="!commentEditBuffer.trim()"
                          label="保存"
                          @click="saveCommentEdit"
                        />
                        <UButton
                          size="sm"
                          color="neutral"
                          variant="ghost"
                          label="キャンセル"
                          @click="cancelCommentEdit"
                        />
                      </div>
                    </div>

                    <div v-else class="mt-0.5">
                      <MarkdownContent
                        :text="item.comment.body"
                        :tasks="tasks"
                        :mention-names="mentionNames"
                        :show-images="showImages"
                      />
                    </div>
                  </div>
                </div>

                <!-- 変更履歴（コメントより控えめに、小さい文字で 1 行に詰める） -->
                <div v-else class="flex gap-3 items-start">
                  <div class="flex w-8 shrink-0 justify-center pt-0.5">
                    <UIcon name="i-lucide-history" class="size-3.5 text-dimmed" />
                  </div>
                  <p class="flex-1 min-w-0 text-xs text-muted break-words">
                    <span class="font-medium text-toned">
                      {{ item.activity.actor.name ?? '（削除済みユーザー）' }}
                    </span>
                    <template v-if="item.activity.action === 'create'"> がタスクを作成</template>
                    <template v-else-if="item.activity.action === 'delete'">
                      がタスクを削除</template
                    >
                    <template v-else>
                      <template v-for="(ch, idx) in item.activity.changes ?? []" :key="idx">
                        <span v-if="idx > 0" class="text-dimmed"> / </span>
                        <span v-else>&nbsp;</span>
                        <template
                          v-for="(part, pi) in describeAuditChange(ch, metricLabels)"
                          :key="pi"
                        >
                          <template v-if="part.kind === 'text'">{{ part.text }}</template>
                          <a
                            v-else-if="isHttpUrl(part.url)"
                            :href="part.url"
                            :title="part.url"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="text-primary hover:underline"
                            >{{ shortenUrl(part.url) }}</a
                          >
                          <span v-else :title="part.url">{{ shortenUrl(part.url) }}</span>
                        </template>
                      </template>
                    </template>
                    <span class="text-dimmed"> · {{ fmtDateTime(item.activity.createdAt) }}</span>
                  </p>
                </div>
              </template>
            </div>

            <div v-if="!isReadonly" class="mt-4 space-y-2">
              <MarkdownEditor
                v-model="commentBody"
                :candidates="mentionCandidates"
                :tasks="tasks"
                :mention-names="mentionNames"
                :show-images="showImages"
                :rows="3"
                :disabled="!currentMemberId"
                placeholder="コメントを入力（@ でメンション・Markdown 可・Cmd/Ctrl+Enter で投稿）…"
                @submit="postComment"
              />
              <div class="flex items-center justify-between">
                <span v-if="!currentMemberId" class="text-xs text-warning">
                  このプロジェクトのメンバーではないためコメントできません
                </span>
                <span v-else class="text-xs text-muted">
                  投稿者: {{ memberMap[currentMemberId!]?.displayName ?? '?' }}
                </span>
                <UButton
                  color="primary"
                  :loading="posting"
                  :disabled="!commentBody.trim() || !currentMemberId"
                  label="コメントする"
                  @click="postComment"
                />
              </div>
            </div>
          </CollapsibleSection>
        </div>
      </div>
    </template>
  </USlideover>
</template>
