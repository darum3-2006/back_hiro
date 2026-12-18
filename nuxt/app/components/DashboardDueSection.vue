<script setup lang="ts">
import type { DashboardTask } from '~/types/dashboard';

interface ProjectGroup {
  projectId: string;
  projectName: string;
  tasks: DashboardTask[];
}

const props = defineProps<{
  title: string;
  /**
   * 判定に使っている日付フィールドの表示名。行に出る日付が何かを示す。
   * 基準が固定で見出しから読み取れるもの（動きなし）では渡さない。
   */
  basisLabel?: string;
  icon: string;
  tone: 'error' | 'warning' | 'neutral';
  groups: ProjectGroup[];
  total: number;
  loading: boolean;
  /** 閉じているときに見せる件数 */
  previewCount: number;
  /** 開いたときの上限。超える分は一覧へ渡す */
  expandedCount: number;
  emptyText: string;
  taskLink: (task: DashboardTask) => string;
  listLink: (projectId: string) => string;
}>();

/**
 * プロジェクトごとの展開状態。既定は閉じ（= previewCount 件だけ見える）。
 * 閉じていても中身が数件見えるので、開閉は「このプロジェクトをもっと見る / 畳む」の意味になる。
 */
const expanded = ref<Set<string>>(new Set());
const isExpanded = (projectId: string) => expanded.value.has(projectId);
const toggle = (projectId: string) => {
  const next = new Set(expanded.value);
  if (next.has(projectId)) next.delete(projectId);
  else next.add(projectId);
  expanded.value = next;
};

const visibleTasks = (g: ProjectGroup): DashboardTask[] =>
  g.tasks.slice(0, isExpanded(g.projectId) ? props.expandedCount : props.previewCount);

/** 表示しきれない残り。0 ならリンクを出さない */
const hiddenCount = (g: ProjectGroup): number => g.tasks.length - visibleTasks(g).length;

const TONE_CLASS = { error: 'text-error', warning: 'text-warning', neutral: 'text-muted' } as const;
const toneClass = computed(() => TONE_CLASS[props.tone]);
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <UIcon :name="icon" class="size-4 shrink-0" :class="toneClass" />
          <span class="font-medium">{{ title }}</span>
          <!-- 行の日付が何の値かは、スクロールしても見えるカード見出しに置く -->
          <span v-if="basisLabel" class="truncate text-xs text-muted">基準: {{ basisLabel }}</span>
        </div>
        <span class="shrink-0 text-sm tabular-nums text-muted">{{ total }} 件</span>
      </div>
    </template>

    <div v-if="loading" class="py-6 text-center text-sm text-muted">読み込み中…</div>
    <div v-else-if="groups.length === 0" class="py-6 text-center text-sm text-muted">
      {{ emptyText }}
    </div>

    <div v-else class="space-y-3">
      <div v-for="g in groups" :key="g.projectId" class="rounded-md border border-default">
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-t-md bg-elevated/60 px-3 py-2 text-left"
          :aria-expanded="isExpanded(g.projectId)"
          @click="toggle(g.projectId)"
        >
          <UIcon
            name="i-lucide-chevron-down"
            class="size-4 shrink-0 text-muted transition-transform"
            :class="isExpanded(g.projectId) ? '' : '-rotate-90'"
          />
          <span class="truncate text-sm font-semibold">{{ g.projectName }}</span>
          <span class="ml-auto shrink-0 text-xs tabular-nums text-muted">
            {{ g.tasks.length }} 件
          </span>
        </button>

        <ul class="divide-y divide-default">
          <li
            v-for="t in visibleTasks(g)"
            :key="t.subtask ? `subtask:${t.subtask.id}` : t.shortCode"
          >
            <NuxtLink
              :to="taskLink(t)"
              class="flex items-center gap-2 px-3 py-1.5 hover:bg-elevated/40"
            >
              <span class="shrink-0 text-xs tabular-nums text-dimmed">#{{ t.seq }}</span>
              <!-- サブタスクは「親タスク名 › サブタスク名」。親名は補足なので薄く、先に省略させる -->
              <template v-if="t.subtask">
                <span class="min-w-0 max-w-[40%] truncate text-xs text-muted" :title="t.content">
                  {{ t.content }}
                </span>
                <UIcon name="i-lucide-chevron-right" class="size-3 shrink-0 text-dimmed" />
                <span class="truncate text-sm">{{ t.subtask.title }}</span>
              </template>
              <span v-else class="truncate text-sm">{{ t.content }}</span>
              <!-- サブタスクはステータスを持たないので、ステータスの代わりに種別を出す -->
              <UBadge
                v-if="t.subtask"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-lucide-list-checks"
                label="サブタスク"
                class="ml-auto shrink-0"
              />
              <UBadge
                v-else
                :color="t.statusColor"
                variant="subtle"
                size="sm"
                :label="t.statusLabel"
                class="ml-auto shrink-0"
              />
              <!-- 幅を固定して行ごとに日付の位置を揃える。長い名前は省略し、全文は title で見せる -->
              <span
                class="w-24 shrink-0 truncate text-xs"
                :class="t.assigneeName ? 'text-muted' : 'text-dimmed'"
                :title="t.assigneeName ?? undefined"
              >
                {{ t.assigneeName ?? '未割り当て' }}
              </span>
              <span class="shrink-0 tabular-nums text-xs text-muted">
                {{ fmtDate(t.targetDate) }}
              </span>
              <slot name="meta" :task="t" />
            </NuxtLink>
          </li>
        </ul>

        <!-- 残りはダッシュボード内で展開せず、絞り込み済みのタスク一覧へ渡す。
             あちらならソート・列選択・フィルタ追加まで使えるため。 -->
        <NuxtLink
          v-if="hiddenCount(g) > 0"
          :to="listLink(g.projectId)"
          class="flex items-center gap-1 px-3 py-1.5 text-xs text-primary hover:underline"
        >
          <UIcon name="i-lucide-arrow-right" class="size-3.5" />
          他 {{ hiddenCount(g) }} 件を一覧で見る
        </NuxtLink>
      </div>
    </div>
  </UCard>
</template>
