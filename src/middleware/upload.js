const multer = require('multer');
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const sharp = require('sharp');
const FileType = require('file-type');
const cfg = require('../config');

const UP = path.join(__dirname, '../../uploads');
const TMP = path.join(__dirname, '../../tmp');
const MIMES = { 'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image', 'video/mp4': 'video', 'video/quicktime': 'video' };

// 1) receive into tmp (never directly into the public folder)
const upload = multer({
  storage: multer.diskStorage({ destination: TMP, filename: (_r, _f, cb) => cb(null, crypto.randomBytes(16).toString('hex')) }),
  limits: { fileSize: 100 * 1024 * 1024, files: 10 },
  fileFilter: (_r, f, cb) => (MIMES[f.mimetype] ? cb(null, true) : cb(new Error('Unsupported file type'))),
});

// 2) server-side processing: verify real type (magic bytes), re-encode images
//    (auto-rotate, max 1600px, WebP, EXIF/GPS stripped) + 400px thumbnail. Videos are type-checked and stored.
async function processFiles(files = []) {
  const out = [];
  for (const f of files) {
    try {
      const real = await FileType.fromFile(f.path);
      const kind = real && MIMES[real.mime];
      if (!kind) throw Object.assign(new Error('File content does not match an allowed type'), { status: 400 });
      const id = crypto.randomBytes(16).toString('hex');
      if (kind === 'image') {
        const img = sharp(f.path, { failOn: 'error' }).rotate();
        await img.clone().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(path.join(UP, `${id}.webp`));
        await img.clone().resize({ width: 400, height: 400, fit: 'cover' }).webp({ quality: 70 }).toFile(path.join(UP, `${id}_t.webp`));
        out.push({ url: `${cfg.baseUrl}/uploads/${id}.webp`, thumb: `${cfg.baseUrl}/uploads/${id}_t.webp`, type: 'image' });
      } else {
        const ext = real.ext === 'mov' ? 'mov' : 'mp4';
        await fs.copyFile(f.path, path.join(UP, `${id}.${ext}`));
        out.push({ url: `${cfg.baseUrl}/uploads/${id}.${ext}`, type: 'video' });
      }
    } finally { await fs.unlink(f.path).catch(() => {}); }
  }
  return out;
}
module.exports = upload;
module.exports.processFiles = processFiles;
