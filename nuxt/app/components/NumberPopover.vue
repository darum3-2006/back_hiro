<script setup lang="ts">
import { parseTaskMetricInput, taskMetricInputValue } from '~/utils/task-metrics';

/**
 * KPI・工数の数値を編集するポップオーバー（DatePopover と同じ使い方）。
 * スロットをクリックすると入力欄が開き、Enter / 「保存」で確定、空欄で未入力に戻す。
 * 入力ルール（小数点以下 2 桁まで・マイナス可・範囲）は parseTaskMetricInput に合わせる。
 */
const props = defineProps<{
  modelValue: number | null;
  /** 入力欄の見出し（KPI 名など） */
  label: string;
  /** true なら入力欄を開かず、スロットを表示するだけ（readonly ユーザー等） */
  disabled?: boolean;
  /** true ならクリックされるまで Popover を生成しない（一覧セル等。useLazyPopover 参照） */
  lazy?: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: number | null];
}>();

const { activated, open, activate } = useLazyPopover();

const draft = ref('');
const error = ref<string | null>(null);

// 開くたびに現在値から入力し直す（前回の入力途中やエラーを持ち越さない）
watch(
  open,
  (v) => {
    if (!v) return;
    draft.value = taskMetricInputValue(props.modelValue);
    error.value = null;
  },
  { immediate: true },
);

const save = () => {
  const r = parseTaskMetricInput(draft.value);
  if (!r.ok) {
    error.value = r.message;
    return;
  }
  open.value = false;
  if (r.value !== props.modelValue) emit('update:modelValue', r.value);
};
</script>

<template>
  <span v-if="disabled" class="pointer-events-none">
    <slot />
  </span>
  <span v-else-if="lazy && !activated" class="contents" @click="activate">
    <slot />
  </span>
  <UPopover v-else v-model:open="open">
    <slot />
    <template #content>
      <form class="p-2 space-y-2 w-56" @submit.prevent="save">
        <p class="text-xs text-muted">{{ label }}</p>
        <UInput
          v-model="draft"
          inputmode="decimal"
          autofocus
          placeholder="空欄で未入力"
          :color="error ? 'error' : undefined"
          :highlight="Boolean(error)"
          class="w-full"
          :ui="{ base: 'tabular-nums' }"
          @update:model-value="error = null"
        />
        <p v-if="error" class="text-xs text-error">{{ error }}</p>
        <p v-else class="text-xs text-dimmed">小数点以下 2 桁まで・マイナス可</p>
        <div class="flex justify-end gap-1">
          <UButton
            size="sm"
            color="neutral"
            variant="ghost"
            label="キャンセル"
            @click="open = false"
          />
          <UButton size="sm" type="submit" label="保存" />
        </div>
      </form>
    </template>
  </UPopover>
</template>
