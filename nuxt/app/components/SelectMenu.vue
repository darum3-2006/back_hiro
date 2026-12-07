<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui';

interface SelectItem {
  value: string;
  label: string;
}

const props = defineProps<{
  items: SelectItem[];
  current: string | null;
  allowNone?: boolean;
  defaultIcon?: string;
  noneLabel?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  /** 「自分を割り当て」ショートカットの値（現在ユーザーの member id 等）。候補に含まれ、未選択のときだけ表示 */
  selfValue?: string | null;
  selfLabel?: string;
  /** true ならメニューを開かず、スロットを表示するだけ（readonly ユーザー等） */
  disabled?: boolean;
  /** true ならクリックされるまで Popover を生成しない（一覧セル等、大量に並べる場合用。useLazyPopover 参照） */
  lazy?: boolean;
}>();

const emit = defineEmits<{
  select: [value: string | null];
}>();

// 「自分を割り当て」ショートカットを出すか（selfValue が候補にあり、まだ選択中でない）
const showSelf = computed(
  () =>
    !!props.selfValue &&
    props.selfValue !== props.current &&
    props.items.some((i) => i.value === props.selfValue),
);

const menuItems = computed<DropdownMenuItem[][]>(() => {
  const main: DropdownMenuItem[] = props.items.map((item) => {
    const isCurrent = item.value === props.current;
    return {
      label: item.label,
      icon: isCurrent ? 'i-lucide-check' : (props.defaultIcon ?? undefined),
      class: isCurrent ? 'bg-elevated/80 font-semibold' : '',
      onSelect: () => {
        if (isCurrent) return;
        emit('select', item.value);
      },
    };
  });
  const groups: DropdownMenuItem[][] = [];
  if (showSelf.value) {
    groups.push([
      {
        label: props.selfLabel ?? '自分を割り当て',
        icon: 'i-lucide-user-check',
        onSelect: () => emit('select', props.selfValue ?? null),
      },
    ]);
  }
  groups.push(main);
  if (props.allowNone) {
    const noneIsCurrent = props.current === null;
    groups.push([
      {
        label: props.noneLabel ?? 'なし',
        icon: noneIsCurrent ? 'i-lucide-check' : 'i-lucide-x',
        class: noneIsCurrent ? 'bg-elevated/80 font-semibold' : '',
        onSelect: () => {
          if (noneIsCurrent) return;
          emit('select', null);
        },
      },
    ]);
  }
  return groups;
});

const { activated, open, activate } = useLazyPopover();

const handleSelect = (value: string | null) => {
  emit('select', value);
  open.value = false;
};
</script>

<template>
  <span v-if="disabled" class="pointer-events-none">
    <slot />
  </span>
  <span v-else-if="lazy && !activated" class="contents" @click="activate">
    <slot />
  </span>
  <UPopover v-else-if="searchable" v-model:open="open">
    <slot />
    <template #content>
      <SelectMenuSearchList
        :items="items"
        :current="current"
        :allow-none="allowNone"
        :none-label="noneLabel"
        :default-icon="defaultIcon"
        :search-placeholder="searchPlaceholder"
        :self-value="showSelf ? (selfValue ?? null) : null"
        :self-label="selfLabel"
        @select="handleSelect"
      />
    </template>
  </UPopover>
  <UDropdownMenu
    v-else
    v-model:open="open"
    :items="menuItems"
    :ui="{ content: 'max-h-80 overflow-y-auto' }"
  >
    <slot />
  </UDropdownMenu>
</template>
