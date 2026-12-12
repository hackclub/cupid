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
