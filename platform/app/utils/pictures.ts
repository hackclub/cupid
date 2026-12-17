/**
 * A picture someone picked, as a PNG at most maxSide pixels on its longer side
 * and at most maxBytes: made smaller until it fits.
 */
export async function pngOf(file: Blob, { maxSide = 1280, maxBytes = 1024 * 1024 } = {}): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('That file isn’t a picture we can read. Try a PNG or JPEG.');
  }
  try {
    let scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    for (let i = 0; i < 6; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!png) break;
      if (png.size <= maxBytes) return png;
      scale *= 0.75;
    }
  } finally {
    bitmap.close();
  }
  throw new Error('That picture is too big. Try a smaller one.');
}

/**
 * A shop picture someone picked, at most maxSide pixels on its longer side,
 * as WebP: the shop shows it a few hundred pixels wide, and a photo saved as
 * PNG can weigh a megabyte. The original is kept when it's already smaller,
 * when it's a GIF (it may move), or when the browser can't make WebP.
 */
export async function shopPictureOf(file: File, { maxSide = 800, quality = 0.85 } = {}): Promise<Blob> {
  if (file.type === 'image/gif') return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const webp = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    return webp && webp.type === 'image/webp' && webp.size < file.size ? webp : file;
  } finally {
    bitmap.close();
  }
}
