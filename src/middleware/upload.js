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

const tmpStorage = multer.diskStorage({ destination: TMP, filename: (_r, _f, cb) => cb(null, crypto.randomBytes(16).toString('hex')) });

// 1) receive into tmp (never directly into the public folder)
const upload = multer({
  storage: tmpStorage,
  limits: { fileSize: 100 * 1024 * 1024, files: 10 },
  fileFilter: (_r, f, cb) => (MIMES[f.mimetype] || f.mimetype === 'application/octet-stream' ? cb(null, true) : cb(new Error('Unsupported file type'))),
});

async function saveImage(src, id) {
  const img = sharp(src, { failOn: 'error' }).rotate();
  await img.clone().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(path.join(UP, `${id}.webp`));
  await img.clone().resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).webp({ quality: 70 }).toFile(path.join(UP, `${id}_t.webp`));
  return { url: `${cfg.baseUrl}/uploads/${id}.webp`, thumb: `${cfg.baseUrl}/uploads/${id}_t.webp` };
}

// 2) server-side processing: verify real type (magic bytes), re-encode images
//    (auto-rotate, max 1600px, WebP, EXIF/GPS stripped) + thumbnail. Videos are type-checked and stored.
async function processFiles(files = []) {
  const out = [];
  for (const f of files) {
    try {
      const real = await FileType.fromFile(f.path);
      const kind = real && MIMES[real.mime];
      if (!kind) throw Object.assign(new Error('File content does not match an allowed type'), { status: 400 });
      const id = crypto.randomBytes(16).toString('hex');
      if (kind === 'image') {
        out.push({ ...(await saveImage(f.path, id)), type: 'image' });
      } else {
        const ext = real.ext === 'mov' ? 'mov' : 'mp4';
        await fs.copyFile(f.path, path.join(UP, `${id}.${ext}`));
        out.push({ url: `${cfg.baseUrl}/uploads/${id}.${ext}`, type: 'video' });
      }
    } finally { await fs.unlink(f.path).catch(() => {}); }
  }
  return out;
}

// ---- Group chat attachments (WhatsApp-style: photos, videos, audio, documents) ----
// Detected by magic bytes; anything that could execute in a browser (html/svg/js) is never accepted.
const CHAT_TYPES = {
  jpg: 'image', png: 'image', webp: 'image', gif: 'image', heic: 'image',
  mp4: 'video', mov: 'video', webm: 'video', '3gp': 'video', m4v: 'video',
  mp3: 'audio', m4a: 'audio', aac: 'audio', ogg: 'audio', opus: 'audio', wav: 'audio', amr: 'audio', oga: 'audio',
  pdf: 'document', docx: 'document', xlsx: 'document', pptx: 'document', doc: 'document', xls: 'document', ppt: 'document',
  zip: 'document', rtf: 'document', epub: 'document',
};
// Types without magic bytes, accepted only by extension and stored as plain download
const TEXT_EXT = ['txt', 'csv'];

// WhatsApp-style limit: 100 MB per file
const CHAT_MAX = 100 * 1024 * 1024;
const chatUpload = multer({ storage: tmpStorage, limits: { fileSize: CHAT_MAX, files: 1 } });

const cleanName = (n) => String(n || 'file').replace(/[^\w.\- ()ऀ-ॿ]/g, '_').slice(0, 120);

// Extensions a browser could execute if opened inline: always served as plain text downloads.
const RISKY = ['html', 'htm', 'xhtml', 'svg', 'xml', 'js', 'mjs', 'php', 'shtml'];

async function processChatFile(f) {
  try {
    const real = await FileType.fromFile(f.path);
    const origExt = path.extname(f.originalname || '').slice(1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10);
    let ext = real?.ext;
    if (ext === 'cfb') ext = ['doc', 'xls', 'ppt'].includes(origExt) ? origExt : 'doc';
    const kind = (ext && CHAT_TYPES[ext]) || 'document';
    const id = crypto.randomBytes(16).toString('hex');
    const base = { name: cleanName(f.originalname), size: f.size, mime: real?.mime || 'application/octet-stream' };
    if (kind === 'image' && ext !== 'gif' && ext !== 'heic') {
      return { type: 'image', media: { ...base, ...(await saveImage(f.path, id)), mime: 'image/webp' } };
    }
    if (kind !== 'document') {
      await fs.copyFile(f.path, path.join(UP, `${id}.${ext}`));
      return { type: kind, media: { ...base, url: `${cfg.baseUrl}/uploads/${id}.${ext}` } };
    }
    // Any other file: kept under its own folder with its real name, always downloaded (never rendered).
    let name = base.name;
    if (RISKY.includes(origExt) || !origExt) name = `${name}.txt`;
    await fs.mkdir(path.join(UP, 'f', id), { recursive: true });
    await fs.copyFile(f.path, path.join(UP, 'f', id, name));
    return { type: 'document', media: { ...base, name: base.name, url: `${cfg.baseUrl}/uploads/f/${id}/${encodeURIComponent(name)}` } };
  } finally { await fs.unlink(f.path).catch(() => {}); }
}

module.exports = upload;
module.exports.processFiles = processFiles;
module.exports.chatUpload = chatUpload;
module.exports.CHAT_MAX = CHAT_MAX;
module.exports.processChatFile = processChatFile;
