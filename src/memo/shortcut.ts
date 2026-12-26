const isApple = () =>
  typeof navigator !== 'undefined' && /Mac|iP(hone|[oa]d)/.test(navigator.platform);

const ARROWS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
};

/** A ProseMirror key name (`Shift-Mod-t`) as this platform writes it, and for `aria-keyshortcuts`. */
export function describeShortcut(name: string): { text: string; aria: string } {
  const parts = name.split(/-(?!$)/);
  const key = parts.pop() ?? '';
  const apple = isApple();
  const held = new Set(parts.map((part) => (part === 'Mod' ? (apple ? 'Meta' : 'Control') : part)));
  if (held.delete('Ctrl')) held.add('Control');
  if (held.delete('Cmd')) held.add('Meta');
  const shown = ARROWS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
  const order = ['Control', 'Alt', 'Shift', 'Meta'].filter((modifier) => held.has(modifier));
  const names: Record<string, string> = apple
    ? { Control: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' }
    : { Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Meta: 'Meta' };
  return {
    text: [...order.map((modifier) => names[modifier]), shown].join(apple ? '' : '+'),
    aria: [...order, key.length === 1 ? key.toUpperCase() : key].join('+'),
  };
}
