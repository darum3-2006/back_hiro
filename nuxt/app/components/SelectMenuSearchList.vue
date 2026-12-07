<script setup lang="ts">
/**
 * SelectMenu の検索つきモードの中身（検索欄 + 候補）。ポップオーバーを開いたときだけ作られるので、
 * 一覧のセルに SelectMenu を大量に並べても、検索・キー操作の準備は開いた 1 つ分しか走らない。
 * ↑↓ で候補を移動、Enter で選ぶ（useListKeyboardNav）。
 */
const props = defineProps<{
  items: { value: string; label: string }[];
  current: string | null;
  allowNone?: boolean;
  noneLabel?: string;
  defaultIcon?: string;
  searchPlaceholder?: string;
  /** 「自分を割り当て」の値。null なら出さない（出すかどうかは SelectMenu が決める） */
  selfValue: string | null;
  selfLabel?: string;
}>();

const emit = defineEmits<{
  select: [value: string | null];
}>();

const query = ref('');
const filteredItems = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return props.items;
  return props.items.filter((i) => i.label.toLowerCase().includes(q));
});

// ↑↓ / Enter で選ぶ行（画面の上から順: 自分を割り当て → 候補 → なし）。キー → 選ぶ値
const SELF_KEY = '__self__';
const NONE_KEY = '__none__';
const itemKey = (value: string) => `item:${value}`;
const rows = computed(
  () =>
    new Map<string, string | null>([
      ...(props.selfValue !== null ? [[SELF_KEY, props.selfValue] as const] : []),
      ...filteredItems.value.map((i) => [itemKey(i.value), i.value] as const),
      ...(props.allowNone ? [[NONE_KEY, null] as const] : []),
    ]),
);
const nav = useListKeyboardNav({
  keys: computed(() => [...rows.value.keys()]),
  // 検索語を入れたら、検索に一致した最初の候補へ（自分を割り当て・なしには置かない）
  firstMatchKey: computed(() => {
    const first = filteredItems.value[0];
    return first ? itemKey(first.value) : null;
  }),
  query,
  onSelect: (key) => emit('select', rows.value.get(key) ?? null),
});
</script>

<template>
  <div class="flex flex-col w-64 max-h-80 p-1" v-bind="nav.listAttrs">
    <UInput
      v-model="query"
      :placeholder="searchPlaceholder ?? '検索…'"
      icon="i-lucide-search"
      size="sm"
      autofocus
      class="mb-1"
      v-bind="nav.inputAttrs.value"
    />
    <button
      v-if="selfValue !== null"
      type="button"
      class="w-full text-left text-sm px-2 py-1.5 mb-1 rounded flex items-center gap-2 text-primary"
      v-bind="nav.optionAttrs(SELF_KEY)"
      @click="emit('select', selfValue)"
    >
      <UIcon name="i-lucide-user-check" class="size-4 shrink-0" />
      <span>{{ selfLabel ?? '自分を割り当て' }}</span>
    </button>
    <div class="overflow-y-auto flex-1 min-h-0">
      <button
        v-for="item in filteredItems"
        :key="item.value"
        type="button"
        class="w-full text-left text-sm px-2 py-1.5 rounded flex items-center gap-2"
        :class="item.value === current ? 'bg-elevated/80 font-semibold' : ''"
        v-bind="nav.optionAttrs(itemKey(item.value))"
        @click="emit('select', item.value)"
      >
        <UIcon
          :name="item.value === current ? 'i-lucide-check' : (defaultIcon ?? 'i-lucide-circle')"
          class="size-4 shrink-0"
        />
        <span class="truncate">{{ item.label }}</span>
      </button>
      <div v-if="filteredItems.length === 0" class="text-xs text-muted px-2 py-2">該当なし</div>
    </div>
    <template v-if="allowNone">
      <USeparator class="my-1" />
      <button
        type="button"
        class="w-full text-left text-sm px-2 py-1.5 rounded flex items-center gap-2"
        :class="current === null ? 'bg-elevated/80 font-semibold' : ''"
        v-bind="nav.optionAttrs(NONE_KEY)"
        @click="emit('select', null)"
      >
        <UIcon :name="current === null ? 'i-lucide-check' : 'i-lucide-x'" class="size-4 shrink-0" />
        <span>{{ noneLabel ?? 'なし' }}</span>
      </button>
    </template>
  </div>
</template>
