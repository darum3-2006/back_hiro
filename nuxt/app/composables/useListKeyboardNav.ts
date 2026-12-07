import type { Ref } from 'vue';

const ACTIVE_CLASS = 'bg-primary/10';

/**
 * 検索欄つきの選択リストのキーボード操作（↑↓ で候補を移動、Enter で選ぶ）。
 * フォーカスは検索欄に置いたまま、候補の「いまの位置」だけを持つ（コンボボックスと同じ操作感）。
 *
 * - 位置は行のキーで持つ。候補の増減で行がずれても、別の行を指さない
 * - 検索語を入れると firstMatchKey（最初に一致した候補）に位置を置く。一致が無ければ位置なし
 *   （「自分を割り当て」「なし」のような検索に関係ない行には置かない）
 * - マウスを動かした候補にも位置を合わせ、リストから出たら位置を消す
 * - IME 変換中・変換確定の ↑↓ / Enter は変換操作なので無視する（useImeGuard）
 *
 * ポップオーバーを開いたときだけ作られるコンポーネントの中で使う（一覧のセルごとに作らない）。
 *
 * 使い方:
 *   const nav = useListKeyboardNav({ keys, firstMatchKey, query, onSelect: (key) => ... });
 *   // template:
 *   //   <UInput v-model="query" v-bind="nav.inputAttrs.value" />
 *   //   <div v-bind="nav.listAttrs">
 *   //     <button v-for="key in keys" v-bind="nav.optionAttrs(key)" @click="..." />
 */
export const useListKeyboardNav = (opts: {
  /** 画面の上から順の行のキー */
  keys: Ref<string[]>;
  /** 検索語を入れたときに位置を置く行（最初に一致した候補）。一致なしは null */
  firstMatchKey: Ref<string | null>;
  query: Ref<string>;
  onSelect: (key: string) => void;
}) => {
  const { keys, firstMatchKey, query, onSelect } = opts;
  const active = ref<string | null>(null);
  const { isComposing, onCompositionStart, onCompositionEnd } = useImeGuard();
  const idPrefix = useId();

  const indexOf = computed(() => new Map(keys.value.map((k, i) => [k, i])));
  const optionId = (key: string) => `${idPrefix}-opt-${indexOf.value.get(key) ?? -1}`;

  // 検索語が変わったら最初に一致した候補へ。空欄に戻したら位置なし。
  // 候補が入れ替わって指していた行が消えたときも同じく置き直す
  const resetToFirstMatch = () => {
    active.value = query.value.trim() ? firstMatchKey.value : null;
  };
  watch(query, resetToFirstMatch);
  watch(keys, () => {
    if (active.value === null || !indexOf.value.has(active.value)) resetToFirstMatch();
  });

  const setActive = (key: string | null, scroll = false) => {
    active.value = key;
    if (scroll && key !== null) {
      nextTick(() => document.getElementById(optionId(key))?.scrollIntoView({ block: 'nearest' }));
    }
  };

  const move = (delta: 1 | -1) => {
    const n = keys.value.length;
    if (n === 0) return;
    const i = active.value === null ? -1 : (indexOf.value.get(active.value) ?? -1);
    // 位置なしからは ↓ で先頭、↑ で末尾へ。端では反対側に回る
    const next = i < 0 ? (delta === 1 ? 0 : n - 1) : (i + delta + n) % n;
    setActive(keys.value[next] ?? null, true);
  };

  const onKeydown = (e: KeyboardEvent) => {
    if (isComposing(e)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter' && active.value !== null) {
      e.preventDefault();
      onSelect(active.value);
    }
  };

  /** 位置を消す（マウスがリストから出たとき） */
  const clear = () => setActive(null);

  /** 検索欄に付ける属性とキー操作（読み上げで、いまの位置の候補を伝える） */
  const inputAttrs = computed(() => ({
    role: 'combobox',
    'aria-expanded': true,
    'aria-activedescendant': active.value === null ? undefined : optionId(active.value),
    onKeydown,
    onCompositionstart: onCompositionStart,
    onCompositionend: onCompositionEnd,
  }));
  /** 候補を並べる要素に付ける属性 */
  const listAttrs = { role: 'listbox', onMouseleave: clear };
  /** 候補の行に付ける属性（位置の強調・マウスでの位置合わせを含む） */
  const optionAttrs = (key: string) => ({
    id: optionId(key),
    role: 'option',
    'aria-selected': active.value === key,
    class: active.value === key ? ACTIVE_CLASS : undefined,
    onMousemove: () => setActive(key),
  });

  return { inputAttrs, listAttrs, optionAttrs };
};
