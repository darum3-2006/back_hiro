<script setup lang="ts">
import type { TaskFilters } from '~/composables/useTaskFilters';

const props = defineProps<{
  filters: TaskFilters;
  /** 全件数 / 絞り込み後件数（既定の件数表示用。#count を使う場合は不要） */
  total?: number;
  filtered?: number;
}>();

// 値はすべて ref / computed / 関数 / 安定配列なので、分割代入してもリアクティブは保たれる。
const {
  search,
  showCompleted,
  statusFilter,
  hasActiveFilter,
  chipFilters,
  pinnedChipKeys,
  clearFilterValues,
} = props.filters;

/** 追加直後に編集ポップオーバーを自動で開くのは 1 回だけ。その対象 */
const justAddedKey = ref<string | null>(null);

const visibleFilters = computed(() =>
  chipFilters.filter((f) => f.isActive.value || pinnedChipKeys.value.includes(f.key)),
);

const addableFilters = computed(() =>
  chipFilters.filter((f) => !f.isActive.value && !pinnedChipKeys.value.includes(f.key)),
);

const addQuery = ref('');
const addableMatches = computed(() => {
  const q = addQuery.value.trim().toLowerCase();
  if (!q) return addableFilters.value;
  return addableFilters.value.filter((f) => f.label.toLowerCase().includes(q));
});

// 値を編集したチップは、値を全部外しても「指定なし」で残す。共有ビュー・URL 由来で
// 表示されていたチップ（pinned に入っていない）が、編集中に消えてしまわないようにする
const keepShown = (key: string) => {
  if (!pinnedChipKeys.value.includes(key)) pinnedChipKeys.value = [...pinnedChipKeys.value, key];
};

const addOpen = ref(false);
const addFilter = (key: string) => {
  keepShown(key);
  justAddedKey.value = key;
  addOpen.value = false;
  addQuery.value = '';
};

// 「フィルタを追加」の一覧も ↑↓ で移動、Enter で追加できるようにする
const addNav = useListKeyboardNav({
  keys: computed(() => addableMatches.value.map((f) => f.key)),
  firstMatchKey: computed(() => addableMatches.value[0]?.key ?? null),
  query: addQuery,
  onSelect: addFilter,
});

const removeFilter = (key: string) => {
  const target = chipFilters.find((f) => f.key === key);
  target?.clear();
  pinnedChipKeys.value = pinnedChipKeys.value.filter((k) => k !== key);
  if (justAddedKey.value === key) justAddedKey.value = null;
};

// 値だけ消して、どのフィルタで絞っていたかのチップは「指定なし」で残す
const clearAll = () => {
  clearFilterValues();
  justAddedKey.value = null;
};
</script>

<template>
  <div class="flex flex-wrap items-center gap-2 border-b border-default px-4 py-3">
    <UInput
      v-model="search"
      placeholder="内容を検索"
      icon="i-lucide-search"
      class="min-w-64"
      :ui="{ trailing: 'pe-1' }"
    >
      <template v-if="search" #trailing>
        <UButton
          icon="i-lucide-x"
          size="sm"
          color="neutral"
          variant="ghost"
          aria-label="検索内容をクリア"
          @click="search = ''"
        />
      </template>
    </UInput>

    <!-- 有効なフィルタだけがチップとして出る。未使用のフィルタは場所を取らない -->
    <template v-for="f in visibleFilters" :key="f.key">
      <TaskFilterChip
        v-if="f.kind === 'date'"
        v-model:range="f.range.value"
        :label="f.chipLabel"
        :icon="f.icon"
        date-range
        :open-on-mount="justAddedKey === f.key"
        @update:range="keepShown(f.key)"
        @remove="removeFilter(f.key)"
      />
      <TaskFilterChip
        v-else
        v-model:include="f.include.value"
        v-model:exclude="f.exclude.value"
        :label="f.chipLabel"
        :icon="f.icon"
        :items="f.items.value"
        :tri-state="f.triState"
        :search-placeholder="`${f.label}を検索…`"
        :open-on-mount="justAddedKey === f.key"
        @update:include="keepShown(f.key)"
        @update:exclude="keepShown(f.key)"
        @remove="removeFilter(f.key)"
      />
    </template>

    <!-- 項目を選ぶとこのメニューが閉じ、同時に追加したチップのプルダウンが開く。閉じるときに
         フォーカスを「+ フィルタ」ボタンへ戻すと、開いたばかりのプルダウンから外へフォーカスが
         移ったと判定されてすぐ閉じてしまうので、戻さない -->
    <UPopover
      v-model:open="addOpen"
      :ui="{ content: 'p-0 w-56' }"
      :content="{ onCloseAutoFocus: (e: Event) => e.preventDefault() }"
    >
      <UButton
        color="neutral"
        variant="outline"
        icon="i-lucide-plus"
        label="フィルタ"
        :disabled="addableFilters.length === 0"
      />
      <template #content>
        <div class="border-b border-default p-1">
          <UInput
            v-model="addQuery"
            placeholder="フィルタ名で検索…"
            icon="i-lucide-search"
            size="sm"
            variant="none"
            autofocus
            v-bind="addNav.inputAttrs.value"
          />
        </div>
        <div class="max-h-72 overflow-y-auto p-1" v-bind="addNav.listAttrs">
          <button
            v-for="f in addableMatches"
            :key="f.key"
            type="button"
            class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm"
            v-bind="addNav.optionAttrs(f.key)"
            @click="addFilter(f.key)"
          >
            <UIcon
              :name="f.icon ?? (f.kind === 'date' ? 'i-lucide-calendar-range' : 'i-lucide-filter')"
              class="size-4 shrink-0 text-dimmed"
            />
            <span class="truncate">{{ f.label }}</span>
          </button>
          <p v-if="addableMatches.length === 0" class="px-2 py-4 text-center text-xs text-muted">
            該当するフィルタがありません
          </p>
        </div>
      </template>
    </UPopover>

    <UCheckbox v-model="showCompleted" label="完了も表示" :disabled="statusFilter.length > 0" />

    <UButton
      v-if="hasActiveFilter"
      color="neutral"
      variant="ghost"
      icon="i-lucide-x"
      label="すべてクリア"
      @click="clearAll"
    />

    <div class="ml-auto flex items-center gap-3">
      <slot name="actions" />
      <slot name="count">
        <span class="text-sm text-muted">{{ filtered }} / {{ total }} 件</span>
      </slot>
    </div>
  </div>
</template>
