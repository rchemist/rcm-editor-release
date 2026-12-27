import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { CSSProperties, ForwardedRef } from 'react';
import { createPortal } from 'react-dom';
import { NO_LINK } from '../memo/barEditor';
import { FileChooser, chooseFiles } from '../memo/barHost';
import { barStates, KeyboardBar, type MemoBarItem } from '../memo/KeyboardBar';
import { SelectionShell, selectionButton } from '../memo/SelectionShell';
import { MemoToolbar } from '../memo/Toolbar';
import { noteKeyboardItems, noteSelectionItems, noteToolbarItems } from './items';
import { resolveNoteLabels, type NoteLabels } from './labels';
import { openNote, type NoteHandle, type NoteOptions } from './note';
import type { NoteMark } from './marks';
import { inPictureView } from './view';
import type * as Y from 'yjs';

/** An item of the selection menu. `render` is not used there. */
export interface NoteSelectionItem extends MemoBarItem<NoteHandle> {
  /** Also shown when the note is read-only, for what does not write into it. */
  readOnly?: boolean;
}

export interface NoteEditorProps extends Omit<
  NoteOptions,
  'uploadLabels' | 'missingPhotoLabel' | 'props'
> {
  /** The XML fragment holding the note. Another fragment opens another note. */
  body: Y.XmlFragment;
  labels?: Partial<NoteLabels>;
  /** Buttons above the note (default `'auto'`: fine pointers). */
  toolbar?: false | 'auto' | 'always';
  toolbarItems?: readonly MemoBarItem<NoteHandle>[];
  toolbarSticky?: boolean;
  /**
   * Draws the toolbar inside this element, e.g. the app's header, instead of above the note.
   * `null`: the element is not there yet, so there is no toolbar.
   */
  toolbarContainer?: HTMLElement | null;
  /** Buttons above the on-screen keyboard (default `'auto'`: coarse pointers). */
  keyboardBar?: 'auto' | 'always' | false;
  keyboardBarItems?: readonly MemoBarItem<NoteHandle>[];
  /** Menu of a text selection (default `true`). */
  selectionMenu?: boolean;
  /** Its items (default `noteSelectionItems(labels)`). */
  selectionMenuItems?: readonly NoteSelectionItem[];
  /** Passages to mark, as `NoteHandle.setMarks` takes them. */
  marks?: readonly NoteMark[];
  /** Words of a search to mark and scroll to. */
  find?: string;
  /** Passed to ProseMirror. Read when the note is opened. */
  editorProps?: NoteOptions['props'];
  /** The opened note, and `null` when it closes. */
  onNote?: (note: NoteHandle | null) => void;
  className?: string;
  /** Minimum height of the editing area (number = px). */
  minHeight?: number | string;
}

/** The room a cursor keeps from the edges, so the keyboard or a bar does not cover it. */
const ROOM = { top: 24, bottom: 48, left: 0, right: 0 };

function SelectionMenu({
  note,
  labels,
  items,
  readOnly = false,
}: {
  note: NoteHandle;
  labels: NoteLabels;
  items: readonly NoteSelectionItem[];
  readOnly?: boolean;
}) {
  return (
    <SelectionShell
      editor={note}
      labels={labels}
      target={note.link ?? NO_LINK}
      readOnly={readOnly}
      watch={() => `${note.view.state.selection.from},${barStates(items, note)}`}
    >
      {(rows) =>
        items
          .filter((entry) => !entry.isHidden?.(note))
          .map((entry) =>
            selectionButton(
              entry.id,
              entry.label,
              entry.icon ?? entry.label,
              entry.id === 'link' ? rows.toggle : () => entry.run(note),
              { pressed: entry.isActive?.(note), disabled: entry.isDisabled?.(note) },
            ),
          )
      }
    </SelectionShell>
  );
}

function NoteBars({
  note,
  labels,
  props,
}: {
  note: NoteHandle;
  labels: NoteLabels;
  props: NoteEditorProps;
}) {
  const { toolbar = 'auto', keyboardBar = 'auto', selectionMenu = true } = props;
  const container = props.toolbarContainer;
  const link = note.link ?? NO_LINK;

  // Attach a photo (the Mac notes shortcut).
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey) return;
      if (event.code !== 'KeyA' || !note.isEditable || inPictureView(event.target)) return;
      event.preventDefault();
      chooseFiles(note, (files) => void note.addPhotos(files));
    };
    note.view.dom.addEventListener('keydown', key);
    return () => note.view.dom.removeEventListener('keydown', key);
  }, [note]);

  const bar = toolbar !== false && (
    <MemoToolbar
      editor={note}
      labels={labels}
      mode={toolbar}
      items={props.toolbarItems ?? noteToolbarItems(labels)}
      link={link}
      sticky={props.toolbarSticky ?? false}
      lazy
    />
  );

  return (
    <>
      {container === undefined
        ? bar
        : container &&
          bar &&
          createPortal(<div className="rcm-memo rcm-note rcm-note-toolbar">{bar}</div>, container)}
      {selectionMenu && (
        <SelectionMenu
          note={note}
          labels={labels}
          items={props.selectionMenuItems ?? noteSelectionItems(labels)}
        />
      )}
      {keyboardBar !== false && (
        <KeyboardBar
          editor={note}
          labels={labels}
          mode={keyboardBar}
          items={props.keyboardBarItems ?? noteKeyboardItems(labels)}
          {...(note.link ? { link: note.link } : {})}
          lazy
        />
      )}
      {/* For Shift-Mod-A without a bar on screen. */}
      {toolbar === false && keyboardBar === false && (
        <FileChooser editor={note} testId="rcm-note-file-input" />
      )}
    </>
  );
}

/**
 * The note editor (`@rchemist/editor/note`): one flat note in a Yjs fragment the host owns. Typing
 * re-renders nothing; the bars re-render when what they show changes.
 */
export const NoteEditor = forwardRef(function NoteEditor(
  props: NoteEditorProps,
  ref: ForwardedRef<NoteHandle | null>,
) {
  const { body, find, readOnly = false } = props;
  const labels = resolveNoteLabels(props.labels);
  const mount = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<NoteHandle | null>(null);
  const [locked, setLocked] = useState(false);
  const latest = useRef(props);
  latest.current = props;

  useLayoutEffect(() => {
    const first = latest.current;
    const l = resolveNoteLabels(first.labels);
    const host = first.editorProps ?? {};
    let alive = true;
    setLocked(false);
    const opened = openNote(mount.current!, body, {
      ...first,
      // Callbacks are read when called, so a new function needs no reopening.
      isReadOnly: () => latest.current.isReadOnly?.() ?? false,
      ...(first.uploadImage
        ? { uploadImage: (file, context) => latest.current.uploadImage!(file, context) }
        : {}),
      ...(first.resolveAsset ? { resolveAsset: (src) => latest.current.resolveAsset?.(src) } : {}),
      ...(first.isImageSrc
        ? { isImageSrc: (src) => latest.current.isImageSrc?.(src) ?? false }
        : {}),
      ...(first.onFilesRejected
        ? { onFilesRejected: (files) => latest.current.onFilesRejected?.(files) }
        : {}),
      ...(first.onFiles
        ? {
            onFiles: (files, insert) => latest.current.onFiles?.(files, insert),
          }
        : {}),
      ...(first.describeFile
        ? { describeFile: (file) => latest.current.describeFile?.(file) }
        : {}),
      ...(first.onOpenFile ? { onOpenFile: (file) => latest.current.onOpenFile?.(file) } : {}),
      ...(first.pictureView
        ? { pictureView: (src, at) => latest.current.pictureView?.(src, at) ?? null }
        : {}),
      onUploadError: (error, file) => latest.current.onUploadError?.(error, file),
      onPendingUploadsChange: (count) => latest.current.onPendingUploadsChange?.(count),
      onImage: (src) => latest.current.onImage?.(src),
      onMarkPress: (ids, rect) => latest.current.onMarkPress?.(ids, rect),
      onMarksChange: (changed) => latest.current.onMarksChange?.(changed),
      onState: () => latest.current.onState?.(),
      onApplied: (before, after) => latest.current.onApplied?.(before, after),
      onReadOnly: (problems) => {
        setLocked(true);
        latest.current.onReadOnly?.(problems);
      },
      uploadLabels: {
        uploading: l.uploading,
        failed: l.uploadFailed,
        retry: l.uploadRetry,
        dismiss: l.uploadDismiss,
      },
      missingPhotoLabel: l.photoMissing,
      props: {
        scrollThreshold: ROOM,
        scrollMargin: ROOM,
        ...host,
        attributes: {
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': l.editorArea,
          tabindex: '0',
          spellcheck: 'true',
          autocapitalize: 'sentences',
          ...(typeof host.attributes === 'object' ? host.attributes : {}),
        },
      },
    });
    setNote(opened);
    latest.current.onNote?.(opened);
    // The keyboard coming up takes room away: the cursor must not end up under it.
    const reveal = () => {
      if (!opened.view.hasFocus()) return;
      requestAnimationFrame(
        () => alive && opened.view.dispatch(opened.view.state.tr.scrollIntoView()),
      );
    };
    window.visualViewport?.addEventListener('resize', reveal);
    return () => {
      alive = false;
      window.visualViewport?.removeEventListener('resize', reveal);
      latest.current.onNote?.(null);
      setNote(null);
      opened.destroy();
    };
  }, [body, readOnly]);

  useEffect(() => {
    if (note && find !== undefined) note.find(find.split(/\s+/));
  }, [note, find]);

  const { marks } = props;
  useEffect(() => {
    if (note && marks) note.setMarks(marks);
  }, [note, marks]);

  useImperativeHandle<NoteHandle | null, NoteHandle | null>(ref, () => note, [note]);

  const readOnlyItems = (props.selectionMenuItems ?? []).filter((entry) => entry.readOnly);
  const height = typeof props.minHeight === 'number' ? `${props.minHeight}px` : props.minHeight;
  const classes = ['rcm-editor', 'rcm-memo', 'rcm-note'];
  if (readOnly || locked) classes.push('rcm-editor--readonly');
  if (props.className) classes.push(props.className);

  return (
    <div
      className={classes.join(' ')}
      data-rcm-note=""
      style={height ? ({ '--rcm-editor-min-height': height } as CSSProperties) : undefined}
    >
      {note && !readOnly && !locked && <NoteBars note={note} labels={labels} props={props} />}
      {note &&
        (readOnly || locked) &&
        props.selectionMenu !== false &&
        readOnlyItems.length > 0 && (
          <SelectionMenu note={note} labels={labels} items={readOnlyItems} readOnly />
        )}
      <div ref={mount} />
    </div>
  );
});
