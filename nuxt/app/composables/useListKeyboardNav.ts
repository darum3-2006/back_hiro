import type { Ref } from 'vue';

/**
 * 検索欄つきの選択リストのキーボード操作（↑↓ で候補を移動、Enter で選ぶ）。
 * フォーカスは検索欄に置いたまま、候補の「いまの位置」だけを持つ（コンボボックスと同じ操作感）。
 *
 * - 検索語を入れると先頭の候補に位置を置く（入力して Enter ですぐ選べる）
 * - マウスを動かした候補にも位置を合わせる（キーとマウスで強調が 2 つにならないように）
 * - IME 変換中の ↑↓ / Enter は変換操作なので無視する
 *
 * 使い方:
 *   const nav = useListKeyboardNav(count, query, (i) => select(i));
 *   // template:
 *   //   <UInput v-model="query" @keydown="nav.onKeydown"
 *   //     @compositionstart="nav.onCompositionStart" @compositionend="nav.onCompositionEnd" />
 *   //   <div :ref="nav.listRef">
 *   //     <button v-for="(x, i) in items" :data-nav-index="i" :class="nav.active.value === i && '…'"
 *   //       @mousemove="nav.active.value = i" />
 */
export const useListKeyboardNav = (
  count: Ref<number>,
  query: Ref<string>,
  onSelect: (index: number) => void,
) => {
  const active = ref(-1);
  const list = ref<HTMLElement | null>(null);
  const { isComposing, onCompositionStart, onCompositionEnd } = useImeGuard();

  const listRef = (el: unknown) => {
    list.value = el instanceof HTMLElement ? el : null;
  };

  // 検索語が変わったら、候補があれば先頭に、空欄に戻したら位置なしにする
  watch(query, (q) => {
    active.value = q.trim() && count.value > 0 ? 0 : -1;
  });
  // 候補が減って位置がはみ出したら末尾に寄せる
  watch(count, (n) => {
    if (active.value >= n) active.value = n - 1;
  });

  const scrollIntoView = () => {
    nextTick(() => {
      list.value
        ?.querySelector(`[data-nav-index="${active.value}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    });
  };

  const move = (delta: 1 | -1) => {
    const n = count.value;
    if (n === 0) return;
    // 位置なしからは ↓ で先頭、↑ で末尾へ。端では反対側に回る
    active.value = active.value < 0 ? (delta === 1 ? 0 : n - 1) : (active.value + delta + n) % n;
    scrollIntoView();
  };

  const onKeydown = (e: KeyboardEvent) => {
    if (isComposing(e)) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter' && active.value >= 0 && active.value < count.value) {
      e.preventDefault();
      onSelect(active.value);
    }
  };

  /** 開き直したとき等に位置を消す */
  const reset = () => {
    active.value = -1;
  };

  return { active, listRef, onKeydown, onCompositionStart, onCompositionEnd, reset };
};
