// A second Y.Doc in the same page: stands in for another device writing to the same note.
import * as Y from 'yjs';

export type RemoteTarget = 'other' | 'same-before' | 'same-after';

const LOCAL = Symbol('from-local');
const TEXT_BLOCKS = ['line', 'table_cell', 'table_header'];

/** `deliver` hands the other device's changes to the open note, which decides when to take them. */
export function createPeer(
  local: Y.Doc,
  fragmentName: string,
  deliver: (update: Uint8Array) => void,
) {
  const remote = new Y.Doc();
  Y.applyUpdate(remote, Y.encodeStateAsUpdate(local), LOCAL);
  // Its own changes come back through here too, which changes nothing.
  const toRemote = (update: Uint8Array) => Y.applyUpdate(remote, update, LOCAL);
  local.on('update', toRemote);
  remote.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== LOCAL) deliver(update);
  });
  const root = remote.getXmlFragment(fragmentName);

  /** Every element that can hold text, in document order. */
  function textBlocks(parent: Y.XmlFragment): Y.XmlElement[] {
    return parent.toArray().flatMap((child) => {
      if (!(child instanceof Y.XmlElement)) return [];
      return TEXT_BLOCKS.includes(child.nodeName) ? [child] : textBlocks(child);
    });
  }

  function at(path: readonly number[]): Y.XmlElement | undefined {
    let node: Y.XmlFragment = root;
    for (const index of path) {
      const child: unknown = index < node.length ? node.get(index) : undefined;
      if (!(child instanceof Y.XmlElement)) return undefined;
      node = child;
    }
    return node instanceof Y.XmlElement ? node : undefined;
  }

  return {
    doc: remote,
    /**
     * Insert text as the other device. `cursorPath` is the child index at each level down to the
     * textblock holding the local cursor. Returns false when there is no such place.
     */
    insert(cursorPath: readonly number[], target: RemoteTarget, text: string): boolean {
      const current = at(cursorPath);
      const block =
        target === 'other'
          ? textBlocks(root)
              .filter((b) => b !== current)
              .at(-1)
          : current;
      if (!block) return false;
      remote.transact(() => {
        let content: unknown = block.length > 0 ? block.get(0) : undefined;
        if (!(content instanceof Y.XmlText)) {
          content = new Y.XmlText();
          block.insert(0, [content as Y.XmlText]);
        }
        const ytext = content as Y.XmlText;
        ytext.insert(target === 'same-before' ? 0 : ytext.length, text);
      });
      return true;
    },
    /** Something this version of the app has never heard of. */
    insertUnknown() {
      remote.transact(() => root.insert(root.length, [new Y.XmlElement('drawing')]));
    },
    destroy() {
      local.off('update', toRemote);
      remote.destroy();
    },
  };
}
