import { BadRequestException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import { join } from 'path';

/** Prescription photos live here. They are NOT served publicly (see main.ts). */
export const PRESCRIPTION_DIR = join(process.cwd(), 'uploads', 'prescription');
/** How paths are stored in ClientPrescription.images (kept for older records). */
export const STORED_PREFIX = '/uploads/prescription/';
export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 8 * 1024 * 1024;

/** Only names we create ourselves, so a request can never point outside the folder. */
export const SAFE_NAME = /^prescription-[A-Za-z0-9-]+\.(jpe?g|png|gif|webp)$/;

const TYPES: Array<{ ext: string; mime: string; test: (b: Buffer) => boolean }> = [
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', mime: 'image/png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: 'gif', mime: 'image/gif', test: (b) => b.subarray(0, 4).toString('ascii') === 'GIF8' },
  { ext: 'webp', mime: 'image/webp', test: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
];

export const MIME_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

/**
 * Checks each upload really is a photo (by its bytes, not its name or the
 * browser's claim) and saves it under a random name. Returns the stored paths.
 */
export async function savePrescriptionImages(files: Express.Multer.File[]): Promise<string[]> {
  if (!files?.length) throw new BadRequestException({ statusCode: 400, message: 'Add at least one photo of the prescription', field: 'files' });
  if (files.length > MAX_FILES) throw new BadRequestException({ statusCode: 400, message: `Up to ${MAX_FILES} photos per prescription`, field: 'files' });
  const typed = files.map((file) => {
    const type = TYPES.find((t) => file.buffer && file.buffer.length > 12 && t.test(file.buffer));
    if (!type) throw new BadRequestException({ statusCode: 400, message: `${file.originalname || 'A file'} is not a JPG, PNG, WEBP or GIF photo`, field: 'files' });
    return { file, type };
  });
  await fs.mkdir(PRESCRIPTION_DIR, { recursive: true });
  const saved: string[] = [];
  try {
    for (const { file, type } of typed) {
      const name = `prescription-${Date.now()}-${randomBytes(9).toString('hex')}.${type.ext}`;
      await fs.writeFile(join(PRESCRIPTION_DIR, name), file.buffer, { flag: 'wx' });
      saved.push(name);
    }
  } catch (e) {
    await Promise.all(saved.map((n) => fs.unlink(join(PRESCRIPTION_DIR, n)).catch(() => undefined)));
    throw e;
  }
  return saved.map((n) => `${STORED_PREFIX}${n}`);
}

/** "/uploads/prescription/x.jpg" -> "x.jpg" (or null when it isn't one of ours). */
export const fileNameOf = (stored: unknown): string | null => {
  const name = String(stored ?? '').split('/').pop() ?? '';
  return SAFE_NAME.test(name) ? name : null;
};
