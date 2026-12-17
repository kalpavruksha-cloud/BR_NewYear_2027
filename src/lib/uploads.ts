import 'server-only';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { serviceClient } from './supabase';

export const MAX_IMAGE = 3 * 1024 * 1024;
const mime = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
type Bucket = 'event-artwork' | 'payment-qr' | 'payment-screenshots';

export function formFile(form: FormData, name: string) {
  const value = form.get(name);
  return value instanceof File && value.size > 0 ? value : null;
}

export async function uploadImage(bucket: Bucket, folder: string, file: File, maximum = MAX_IMAGE) {
  if (file.size === 0 || file.size > maximum || !Object.values(mime).some((type) => type === file.type)) throw new Error('INVALID_IMAGE');
  let output: Buffer;
  let format: keyof typeof mime;
  try {
    const input = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 18_000_000, failOn: 'warning' });
    const meta = await input.metadata();
    const candidate = meta.format as keyof typeof mime;
    if (!mime[candidate] || file.type !== mime[candidate] || (meta.pages ?? 1) > 1) throw new Error('INVALID_IMAGE');
    format = candidate;
    if (bucket === 'payment-qr') {
      // Decode to validate the file while preserving the exact pixel matrix of the issued QR.
      await input.clone().raw().toBuffer();
      output = Buffer.from(await file.arrayBuffer());
    } else {
      output = await input.rotate().resize({ width: 2200, height: 2200, fit: 'inside', withoutEnlargement: true }).toFormat(format).toBuffer();
    }
  } catch {
    throw new Error('INVALID_IMAGE');
  }
  if (output.byteLength > MAX_IMAGE) throw new Error('INVALID_IMAGE');
  const path = folder + '/' + randomUUID() + '.' + (format === 'jpeg' ? 'jpg' : format);
  const response = await serviceClient().storage.from(bucket).upload(path, output, {
    contentType: mime[format], upsert: false, cacheControl: bucket === 'event-artwork' ? '31536000' : '0',
  });
  if (response.error) throw new Error('Upload failed. Try the image again.');
  return path;
}

export async function deleteUpload(bucket: Bucket, path: string) {
  const { error } = await serviceClient().storage.from(bucket).remove([path]);
  if (error) console.error('Unable to remove an unattached upload', bucket);
}
