// Host image sources: how a `src` becomes a display URL. No tiptap, shared by every mode.

/**
 * Maps an image `src` to the URL the editor displays. Called only for `asset:` references
 * (`asset:sha256:<hex>`, docparser §5); the document keeps the original `src`.
 * Return a URL (sync or as a promise), or null/undefined when the asset is not available.
 * A resolver that also has `add(assets)` (e.g. `createDocparserAssetResolver()` from
 * `@rchemist/editor/docparser`) receives the assets of `insertDocument(…, { assets })`.
 */
export type ResolveAsset = (
  src: string,
) => string | null | undefined | Promise<string | null | undefined>;

/** `src` values handed to `resolveAsset`. */
export function isAssetSrc(src: unknown): src is string {
  return typeof src === 'string' && src.startsWith('asset:');
}

// --- asset re-resolution --------------------------------------------------------------------

const assetListeners = new WeakMap<object, Set<() => void>>();
const wrappedAdd = new WeakSet<object>();

/**
 * Tells every image view using `resolver` to try again the images it showed as missing. Called
 * after `resolver.add(...)` automatically (the editor wraps the resolver's `add` once); call it
 * yourself when assets arrive some other way.
 */
export function refreshAssets(resolver: ResolveAsset | null | undefined): void {
  if (!resolver) return;
  for (const listener of [...(assetListeners.get(resolver) ?? [])]) listener();
}

/** @internal Shared with the memo image view. */
export function subscribeAssets(resolver: ResolveAsset | null, listener: () => void): () => void {
  if (!resolver) return () => {};
  let set = assetListeners.get(resolver);
  if (!set) assetListeners.set(resolver, (set = new Set()));
  set.add(listener);
  const holder = resolver as ResolveAsset & { add?: (...args: unknown[]) => unknown };
  if (typeof holder.add === 'function' && !wrappedAdd.has(resolver)) {
    const original = holder.add;
    try {
      holder.add = function (this: unknown, ...args: unknown[]) {
        const out = original.apply(this, args);
        refreshAssets(resolver);
        return out;
      };
      wrappedAdd.add(resolver);
    } catch {
      // A frozen resolver: re-resolution then needs an explicit refreshAssets().
    }
  }
  return () => {
    set.delete(listener);
  };
}

export type AssetState = 'none' | 'pending' | 'resolved' | 'missing';

/**
 * @internal Resolves `src` for display; calls `apply` once with the URL to show and the
 * resolution state. `isResolvable` picks the srcs handed to the resolver (default `asset:`).
 */
export function createSourceResolver(
  getResolver: () => ResolveAsset | null,
  isResolvable: (src: unknown) => src is string = isAssetSrc,
) {
  let token = 0;
  return (src: unknown, apply: (url: string | null, state: AssetState) => void) => {
    const current = ++token;
    const resolver = getResolver();
    if (!isResolvable(src)) {
      apply(typeof src === 'string' && src !== '' ? src : null, 'none');
      return;
    }
    // A missing asset shows no src: `asset:` is not loadable (one console error per image).
    if (!resolver) {
      apply(null, 'missing');
      return;
    }
    let result: ReturnType<ResolveAsset>;
    try {
      result = resolver(src);
    } catch {
      apply(null, 'missing');
      return;
    }
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      apply(null, 'pending');
      (result as Promise<string | null | undefined>).then(
        (url) => {
          if (current === token) apply(url || null, url ? 'resolved' : 'missing');
        },
        () => {
          if (current === token) apply(null, 'missing');
        },
      );
      return;
    }
    const url = result as string | null | undefined;
    apply(url || null, url ? 'resolved' : 'missing');
  };
}

/** Default host-src test of memo and note images: anything that is not a directly loadable URL. */
export function isHostImageSrc(src: string): boolean {
  return src !== '' && !/^(?:https?:|data:|blob:)/i.test(src);
}
