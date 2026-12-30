/**
 * Focus in a list whose rows go away once done. A row has `data-line-key`, its
 * button `data-line-action`; the block around them takes `tabIndex={-1}`.
 */
type Block = React.RefObject<HTMLElement | null>;

const rowsIn = (block: Block) => [
  ...(block.current?.querySelectorAll<HTMLElement>("[data-line-key]") ?? []),
];
/** Keys on screen, in order. */
export const keysIn = (block: Block) => rowsIn(block).map((row) => row.dataset.lineKey ?? "");
export const buttonOf = (block: Block, key: string) =>
  rowsIn(block)
    .find((row) => row.dataset.lineKey === key)
    ?.querySelector<HTMLElement>("[data-line-action]");
/** The line after `key` in `order` that is still there, else the one before, else the list. */
export function focusAfter(block: Block, key: string, order: readonly string[]) {
  const at = order.indexOf(key);
  const near = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0)).reverse()];
  const next = near.map((k) => buttonOf(block, k)).find(Boolean);
  if (next) next.focus();
  else block.current?.focus({ preventScroll: true });
}
