/**
 * Fake memo host for the playground and e2e: an uploader that stores ids, a resolver that maps
 * them back to object URLs, and a link metadata fetcher for `https://example.com/…`.
 *
 * Query params: `uploadDelay` (ms, comma list: one value per upload call, the last one repeats),
 * `cardDelay` (ms), `fail=1` (every upload fails).
 */
import type { FetchLinkCard, RcmUploader } from '@rchemist/editor/memo';

const params = new URLSearchParams(window.location.search);
const uploadDelays = (params.get('uploadDelay') ?? '300').split(',').map(Number);
const cardDelay = Number(params.get('cardDelay') ?? '500');

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const urls = new Map<string, string>();
let assetCount = 0;
let localCount = 0;
let uploadCalls = 0;

export const fakeControls = {
  failUploads: params.get('fail') === '1',
};

async function imageSize(file: File): Promise<{ width?: number; height?: number }> {
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return {};
  }
}

export const uploadImage: RcmUploader = async (file) => {
  const delay = uploadDelays[Math.min(uploadCalls, uploadDelays.length - 1)] ?? 0;
  uploadCalls += 1;
  // The id is taken at call time, so ids follow the pick order whatever finishes first.
  assetCount += 1;
  const src = `a_${assetCount}`;
  const fail = fakeControls.failUploads;
  await sleep(delay);
  if (fail) throw new Error('fake upload failure');
  urls.set(src, URL.createObjectURL(file));
  return { src, ...(await imageSize(file)) };
};

/** Keeps a file as an offline photo would be: returns its `local_<n>` id. */
export function putLocalAsset(file: Blob): string {
  localCount += 1;
  const src = `local_${localCount}`;
  urls.set(src, URL.createObjectURL(file));
  return src;
}

export const resolveAsset = (src: string): string | null => urls.get(src) ?? null;

export const fetchLinkCard: FetchLinkCard = async (url) => {
  await sleep(cardDelay);
  if (!url.startsWith('https://example.com/')) return null;
  return { title: 'Example page', description: 'A page used by the playground', site: 'Example' };
};
