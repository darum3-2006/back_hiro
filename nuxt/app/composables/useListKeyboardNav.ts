import type { Ref } from 'vue';

/**
 * 検索欄つきの選択リストのキーボード操作（↑↓ で候補を移動、Enter で選ぶ）。
 * フォーカスは検索欄に置いたまま、候補の「いまの位置」だけを持つ（コンボボックスと同じ操作感）。
 *
 * - 位置は行のキーで持つ。候補の増減で行がずれても、別の行を指さない
 * - 検索語を入れると firstMatchKey（最初に一致した候補）に位置を置く。一致が無ければ位置なし
 *   （「自分を割り当て」「なし」のような検索に関係ない行には置かない）
 * - マウスを動かした候補にも位置を合わせ、リストから出たら位置を消す
 * - IME 変換中・変換確定の ↑↓ / Enter は変換操作なので無視する
 *
 * 使い方:
 *   const nav = useListKeyboardNav({ keys, firstMatchKey, query, onSelect: (key) => ... });
 *   // template:
 *   //   <UInput v-model="query" v-bind="nav.inputAttrs.value" @keydown="nav.onKeydown"
 *   //     @compositionstart="nav.onCompositionStart" @compositionend="nav.onCompositionEnd" />
 *   //   <div :ref="nav.listRef" role="listbox" @mouseleave="nav.clear">
 *   //     <button v-for="key in keys" v-bind="nav.optionAttrs(key)"
 *   //       :class="nav.isActive(key) && '…'" @mousemove="nav.setActive(key)" />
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
  const list = ref<HTMLElement | null>(null);
  const { isComposing, onCompositionStart, onCompositionEnd } = useImeGuard();
  const idPrefix = useId();

  const listRef = (el: unknown) => {
    list.value = el instanceof HTMLElement ? el : null;
  };

  const hasQuery = () => query.value.trim() !== '';

  // 検索語が変わったら最初に一致した候補へ。空欄に戻したら位置なし
  watch(query, () => {
    active.value = hasQuery() ? firstMatchKey.value : null;
  });
  // 候補が入れ替わったとき（読み込み・絞り込み）、指していた行が消えたら置き直す
  watch(keys, (ks) => {
    if (active.value !== null && ks.includes(active.value)) return;
    active.value = hasQuery() ? firstMatchKey.value : null;
  });

  const optionId = (key: string) => `${idPrefix}-opt-${keys.value.indexOf(key)}`;

  const scrollIntoView = () => {
    const key = active.value;
    if (key === null) return;
    nextTick(() => {
      list.value?.querySelector(`[id="${optionId(key)}"]`)?.scrollIntoView({ block: 'nearest' });
    });
  };

  const move = (delta: 1 | -1) => {
    const ks = keys.value;
    const n = ks.length;
    if (n === 0) return;
    const i = active.value === null ? -1 : ks.indexOf(active.value);
    // 位置なしからは ↓ で先頭、↑ で末尾へ。端では反対側に回る
    const next = i < 0 ? (delta === 1 ? 0 : n - 1) : (i + delta + n) % n;
    active.value = ks[next] ?? null;
    scrollIntoView();
  };

  const onKeydown = (e: KeyboardEvent) => {
    // keyCode 229: Safari では変換確定の Enter が compositionend の後に isComposing=false で届く
    if (isComposing(e) || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter' && active.value !== null && keys.value.includes(active.value)) {
      e.preventDefault();
      onSelect(active.value);
    }
  };

  const isActive = (key: string) => active.value === key;
  const setActive = (key: string) => {
    active.value = key;
  };
  /** 位置を消す（開き直したとき・マウスがリストから出たとき） */
  const clear = () => {
    active.value = null;
  };

  /** 検索欄に付ける属性（読み上げで、いまの位置の候補を伝える） */
  const inputAttrs = computed(() => ({
    role: 'combobox',
    'aria-expanded': true,
    'aria-activedescendant': active.value === null ? undefined : optionId(active.value),
  }));
  /** 候補の行に付ける属性 */
  const optionAttrs = (key: string) => ({
    id: optionId(key),
    role: 'option',
    'aria-selected': isActive(key),
  });

  return {
    listRef,
    onKeydown,
    onCompositionStart,
    onCompositionEnd,
    isActive,
    setActive,
    clear,
    inputAttrs,
    optionAttrs,
  };
};
