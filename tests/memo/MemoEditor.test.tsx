import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createRef } from 'react';
import type { JSONContent } from '@tiptap/core';
import { MemoEditor } from '../../src/memo/index';
import type { MemoEditorChange, MemoEditorHandle } from '../../src/memo/index';

afterEach(() => cleanup());

async function mount(props: Parameters<typeof MemoEditor>[0] = {}) {
  const ref = createRef<MemoEditorHandle>();
  const utils = render(<MemoEditor ref={ref} immediatelyRender {...props} />);
  await act(async () => {});
  const editor = ref.current!.editor!;
  return { ...utils, ref, editor };
}

const paragraph = (text: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

describe('MemoEditor', () => {
  it('loads JSON, drops unknown content and emits memo JSON on change', async () => {
    const onChange = vi.fn<(c: MemoEditorChange) => void>();
    const { editor } = await mount({
      changeDebounceMs: 0,
      onChange,
      defaultValue: {
        type: 'doc',
        content: [{ type: 'footnote', content: [paragraph('kept')] }, paragraph('x')],
      },
    });
    expect(editor.getJSON().content?.map((n) => n.type)).toEqual(['paragraph', 'paragraph']);
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, '!');
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    const json = onChange.mock.calls[0]![0].json;
    expect(json.type).toBe('doc');
    expect(JSON.stringify(json)).toContain('x!');
  });

  it('controlled value: an echo of the emitted JSON does not reload, a new value does', async () => {
    let last: JSONContent | undefined;
    const onChange = (c: MemoEditorChange) => {
      last = c.json;
    };
    const first = { type: 'doc', content: [paragraph('a')] };
    const { editor, rerender, ref } = await mount({ value: first, onChange, changeDebounceMs: 0 });
    act(() => {
      editor.commands.setTextSelection(2);
      editor.commands.insertContent('b');
    });
    const selection = editor.state.selection.from;
    rerender(<MemoEditor ref={ref} immediatelyRender value={last} onChange={onChange} />);
    expect(editor.state.selection.from).toBe(selection);
    rerender(
      <MemoEditor
        ref={ref}
        immediatelyRender
        value={{ type: 'doc', content: [paragraph('new')] }}
        onChange={onChange}
      />,
    );
    expect(editor.getText()).toBe('new');
  });

  it('debounced changes flush on flush()', async () => {
    const onChange = vi.fn();
    const { editor, ref } = await mount({ onChange, changeDebounceMs: 10_000 });
    act(() => {
      editor.commands.insertContent('z');
    });
    expect(onChange).not.toHaveBeenCalled();
    act(() => ref.current!.flush());
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('exposes the selection state on the root and through onSelectionChange', async () => {
    const onSelectionChange = vi.fn();
    const { editor, container } = await mount({
      defaultValue: { type: 'doc', content: [paragraph('hello')] },
      onSelectionChange,
    });
    const root = container.querySelector('[data-rcm-memo]')!;
    expect(root.getAttribute('data-selection')).toBe('0');
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: 4 });
    });
    expect(root.getAttribute('data-selection')).toBe('1');
    expect(onSelectionChange).toHaveBeenLastCalledWith({ empty: false });
  });

  it('reports pending uploads until the uploader settles', async () => {
    let resolve: undefined | ((v: { src: string; width: number; height: number }) => void);
    const uploadImage = () =>
      new Promise<{ src: string; width: number; height: number }>((r) => (resolve = r));
    const onPending = vi.fn();
    const { editor, ref } = await mount({ uploadImage, onPendingUploadsChange: onPending });
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    act(() => {
      editor.commands.uploadFiles([file]);
    });
    expect(ref.current!.pendingUploads()).toBe(1);
    expect(JSON.stringify(editor.getJSON())).not.toContain('blob:');
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
    await act(async () => {
      resolve!({ src: 'a_1', width: 40, height: 30 });
      await ref.current!.whenUploadsSettled();
    });
    expect(ref.current!.pendingUploads()).toBe(0);
    expect(onPending).toHaveBeenLastCalledWith(0);
    const image = editor.getJSON().content?.find((n) => n.type === 'image');
    expect(image?.attrs).toMatchObject({ src: 'a_1', width: 40, height: 30 });
  });

  it('readonly hides the menus and refuses typing', async () => {
    const { editor, container } = await mount({ readonly: true, keyboardBar: 'always' });
    expect(editor.isEditable).toBe(false);
    expect(container.querySelector('[data-testid="rcm-keyboard-bar"]')).toBeNull();
  });
});
