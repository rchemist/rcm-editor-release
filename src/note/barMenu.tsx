// A bar button that opens a menu of other bar items. Only note mode loads it.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { runFrom } from '../memo/barHost';
import { barStates } from '../memo/KeyboardBar';
import type { MemoBarItem, MemoBarSlot } from '../memo/KeyboardBar';
import { describeShortcut } from '../memo/shortcut';
import type { NoteHandle } from './note';

type Item = MemoBarItem<NoteHandle>;

export interface NoteBarMenuOptions {
  id: string;
  /** Name of the opening button and of the menu. */
  label: string;
  icon?: ReactNode;
  /** Tooltip of the opening button (default: `label`). */
  title?: string;
  /** Added to the opening button. */
  className?: string;
  /** The entries. An entry with `isActive` shows a check mark while active. */
  items: readonly Item[];
  /** Text shown on the opening button, e.g. the style of the current line. */
  value?(note: NoteHandle): string | undefined;
  /** Besides this, the button is left out while every entry is hidden. */
  isHidden?(note: NoteHandle): boolean;
}

/** Groups bar items under one button, for `toolbarItems` and `keyboardBarItems`. */
export function noteBarMenu(options: NoteBarMenuOptions): Item {
  const { items, value } = options;
  const shown = (note: NoteHandle) => items.filter((item) => !item.isHidden?.(note));
  return {
    id: options.id,
    label: options.label,
    icon: options.icon,
    title: options.title,
    className: options.className,
    run: () => {},
    isHidden: (note) => (options.isHidden?.(note) ?? false) || shown(note).length === 0,
    isDisabled: (note) => shown(note).every((item) => item.isDisabled?.(note) ?? false),
    state: (note) => `${barStates(items, note)}${value?.(note) ?? ''}`,
    render: (slot) => <BarMenu {...slot} menu={options} />,
  };
}

const GAP = 6;

/** Puts the menu next to its button, inside what the on-screen keyboard leaves visible. */
function place(box: HTMLElement, opener: HTMLElement, preferAbove: boolean) {
  const at = opener.getBoundingClientRect();
  const vv = window.visualViewport;
  const minX = vv?.offsetLeft ?? 0;
  const minY = vv?.offsetTop ?? 0;
  const maxX = minX + (vv?.width ?? window.innerWidth);
  const maxY = minY + (vv?.height ?? window.innerHeight);
  const above = at.top - minY - 2 * GAP;
  const below = maxY - at.bottom - 2 * GAP;
  const full = box.scrollHeight + box.offsetHeight - box.clientHeight;
  const up = preferAbove ? full <= above || above >= below : full > below && above > below;
  const room = Math.max(0, up ? above : below);
  const left = Math.max(minX + GAP, Math.min(at.left, maxX - box.offsetWidth - GAP));
  const top = up ? at.top - GAP - Math.min(full, room) : at.bottom + GAP;
  box.style.maxHeight = `${room}px`;
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  // An ancestor with a filter or a transform moves the origin of `position: fixed`.
  const placed = box.getBoundingClientRect();
  box.style.left = `${2 * left - placed.left}px`;
  box.style.top = `${2 * top - placed.top}px`;
}

/** Focuses the active entry, or the first. */
function focusEntry(box: HTMLElement) {
  const entry =
    box.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled)') ??
    box.querySelector<HTMLElement>('button:not(:disabled)');
  entry?.focus({ preventScroll: true });
}

function BarMenu({
  editor: note,
  prefix,
  above,
  button,
  menu,
}: MemoBarSlot<NoteHandle> & { menu: NoteBarMenuOptions }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  /** Opened from the keyboard: focus goes into the menu. A press leaves it in the note. */
  const enter = useRef(false);
  const id = useId();
  const value = menu.value?.(note);

  // Every render: the bar may have moved, or the entries changed.
  useLayoutEffect(() => {
    if (!open || !box.current || !opener.current) return;
    place(box.current, opener.current, above);
    if (!enter.current) return;
    enter.current = false;
    focusEntry(box.current);
  });

  useEffect(() => {
    if (!open) return;
    const within = (target: EventTarget | null) =>
      target instanceof Node &&
      !!(box.current?.contains(target) || opener.current?.contains(target));
    const close = () => setOpen(false);
    const outside = (event: PointerEvent) => {
      if (!within(event.target)) close();
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      // Escape of a composition belongs to the input method.
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (box.current?.contains(document.activeElement)) opener.current?.focus();
      close();
    };
    const move = (event: Event) => {
      if (event.target === box.current || !box.current || !opener.current) return;
      place(box.current, opener.current, above);
    };
    const dom = note.view.dom;
    const vv = window.visualViewport;
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    dom.addEventListener('beforeinput', close);
    window.addEventListener('scroll', move, true);
    window.addEventListener('resize', move);
    vv?.addEventListener('resize', move);
    vv?.addEventListener('scroll', move);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
      dom.removeEventListener('beforeinput', close);
      window.removeEventListener('scroll', move, true);
      window.removeEventListener('resize', move);
      vv?.removeEventListener('resize', move);
      vv?.removeEventListener('scroll', move);
    };
  }, [open, note, above]);

  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    // The arrow keys of the toolbar around it are not for the menu.
    event.stopPropagation();
    if (event.key === 'Tab') {
      // Focus moves on from the button, not from an entry that is about to go away.
      opener.current?.focus();
      return setOpen(false);
    }
    const entries = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    );
    const at = entries.indexOf(event.target as HTMLButtonElement);
    let next: number;
    if (event.key === 'ArrowDown') next = (at + 1) % entries.length;
    else if (event.key === 'ArrowUp') next = (at - 1 + entries.length) % entries.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = entries.length - 1;
    else return;
    event.preventDefault();
    entries[next]?.focus();
  };

  const choose = (item: Item) => {
    if (box.current?.contains(document.activeElement)) opener.current?.focus();
    setOpen(false);
    runFrom(prefix, () => item.run(note));
  };

  return (
    <>
      <button
        {...button}
        ref={opener}
        aria-label={value ? `${menu.label}: ${value}` : menu.label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          enter.current = !open && document.activeElement === opener.current;
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          event.stopPropagation();
          if (box.current) return focusEntry(box.current);
          enter.current = true;
          setOpen(true);
        }}
      >
        {menu.icon ?? (value ? null : menu.label)}
        {value && <span className="rcm-bar-menu__value">{value}</span>}
        <span className="rcm-bar-menu__caret" aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={box}
          id={id}
          className="rcm-bar-menu"
          role="menu"
          aria-label={menu.label}
          data-testid={`${prefix}-${menu.id}-menu`}
          onKeyDown={onMenuKey}
        >
          {menu.items
            .filter((item) => !item.isHidden?.(note))
            .map((item) => (
              <button
                key={item.id}
                type="button"
                className={`rcm-bar-menu__item ${item.className ?? ''}`.trim()}
                role={item.isActive ? 'menuitemcheckbox' : 'menuitem'}
                aria-checked={item.isActive?.(note)}
                aria-keyshortcuts={item.shortcut && describeShortcut(item.shortcut).aria}
                aria-label={item.label}
                title={item.title}
                data-testid={`${prefix}-${item.id}`}
                disabled={item.isDisabled?.(note)}
                tabIndex={-1}
                onClick={() => choose(item)}
              >
                <span className="rcm-bar-menu__icon">{item.icon}</span>
                <span className="rcm-bar-menu__label">{item.label}</span>
                {item.shortcut && (
                  <span className="rcm-bar-menu__shortcut">
                    {describeShortcut(item.shortcut).text}
                  </span>
                )}
              </button>
            ))}
        </div>
      )}
    </>
  );
}
