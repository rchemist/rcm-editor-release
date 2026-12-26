/** Types of pictures by the ending of their name, for files that come without one. */
const TYPES: Record<string, string> = {
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  jfif: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  webp: 'image/webp',
};

/**
 * The file as a picture with an `image/` type, or null. A system that does not know a format (HEIC on
 * Windows) gives no type or a general one: then the ending of the name decides, and the same bytes
 * come back under that type. A type that says something else is believed.
 */
function asPicture(file: File): File | null {
  if (file.type.startsWith('image/')) return file;
  if (file.type && file.type !== 'application/octet-stream') return null;
  const ending = /\.([^.]+)$/.exec(file.name)?.[1]!.toLowerCase();
  const type = ending && Object.hasOwn(TYPES, ending) ? TYPES[ending] : undefined;
  return type ? new File([file], file.name, { type, lastModified: file.lastModified }) : null;
}

/** Splits files into pictures, ready to upload, and those that are none, as they came. */
export function sortFiles(files: Iterable<File>): { pictures: File[]; others: File[] } {
  const pictures: File[] = [];
  const others: File[] = [];
  for (const file of files) {
    const picture = asPicture(file);
    if (picture) pictures.push(picture);
    else others.push(file);
  }
  return { pictures, others };
}
