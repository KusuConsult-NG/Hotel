/**
 * Backup and restore of the SQLite database and uploaded media.
 *
 * A backup is a directory `backup-<UTC timestamp>/` holding:
 *   hotel-tv.db     consistent snapshot taken with `VACUUM INTO` (safe while the server runs)
 *   uploads/        copy of the uploads directory
 *   manifest.json   sizes, SHA-256 of the database file, row counts, missing media
 * Backups contain guest personal data and integration secrets: they are written with
 * owner-only permissions and must be stored encrypted / access-controlled off the server.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DB_FILE = 'hotel-tv.db';
const COUNT_TABLES = ['properties', 'rooms', 'users', 'guests', 'reservations', 'devices', 'media_assets', 'audit_logs'];

export function dataPaths(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()) {
  const dataDir = path.resolve(cwd, 'data');
  return {
    dbPath: env.DB_PATH ? path.resolve(env.DB_PATH) : path.join(dataDir, DB_FILE),
    uploadsDir: env.UPLOADS_DIR ? path.resolve(env.UPLOADS_DIR) : path.join(dataDir, 'uploads'),
    backupDir: env.BACKUP_DIR ? path.resolve(env.BACKUP_DIR) : path.join(dataDir, 'backups'),
  };
}

export interface BackupManifest {
  format: 1;
  createdAt: string;
  dbFile: string;
  dbBytes: number;
  dbSha256: string;
  integrity: string;
  rowCounts: Record<string, number>;
  uploadsFiles: number;
  uploadsBytes: number;
  /** Media rows whose file was not in the uploads directory when the backup was taken. */
  missingMedia: string[];
}

const sha256 = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function inspect(dbFile: string) {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const integrity = String((db.prepare('PRAGMA integrity_check').get() as Record<string, unknown>).integrity_check);
    const rowCounts: Record<string, number> = {};
    for (const table of COUNT_TABLES) {
      const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (exists) rowCounts[table] = Number((db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c);
    }
    const hasMedia = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'media_assets'").get();
    const mediaFiles = hasMedia
      ? (db.prepare('SELECT filename FROM media_assets WHERE deleted_at IS NULL').all() as { filename: string }[]).map((r) => r.filename)
      : [];
    return { integrity, rowCounts, mediaFiles };
  } finally {
    db.close();
  }
}

function copyTree(from: string, to: string) {
  fs.mkdirSync(to, { recursive: true, mode: 0o700 });
  if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true, force: true });
}

function restrict(dir: string) {
  fs.chmodSync(dir, 0o700);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) restrict(full);
    else fs.chmodSync(full, 0o600);
  }
}

/** Take a backup; returns its directory and manifest. Removes the oldest beyond `keep`. */
export function createBackup(opts: { dbPath: string; uploadsDir: string; backupDir: string; keep?: number; now?: Date }) {
  if (!fs.existsSync(opts.dbPath)) throw new Error(`Database not found: ${opts.dbPath}`);
  const stamp = (opts.now ?? new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  fs.mkdirSync(opts.backupDir, { recursive: true, mode: 0o700 });
  const target = path.join(opts.backupDir, `backup-${stamp}`);
  if (fs.existsSync(target)) throw new Error(`Backup already exists: ${target}`);
  const tmp = `${target}.partial`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });

  // VACUUM INTO writes a consistent copy even while the server is writing (WAL mode).
  const src = new DatabaseSync(opts.dbPath);
  try {
    src.exec(`VACUUM INTO '${path.join(tmp, DB_FILE).replace(/'/g, "''")}'`);
  } finally {
    src.close();
  }
  copyTree(opts.uploadsDir, path.join(tmp, 'uploads'));

  const dbFile = path.join(tmp, DB_FILE);
  const { integrity, rowCounts, mediaFiles } = inspect(dbFile);
  if (integrity !== 'ok') throw new Error(`Backup integrity check failed: ${integrity}`);
  const uploads = listFiles(path.join(tmp, 'uploads'));
  const manifest: BackupManifest = {
    format: 1,
    createdAt: new Date().toISOString(),
    dbFile: DB_FILE,
    dbBytes: fs.statSync(dbFile).size,
    dbSha256: sha256(dbFile),
    integrity,
    rowCounts,
    uploadsFiles: uploads.length,
    uploadsBytes: uploads.reduce((n, f) => n + fs.statSync(f).size, 0),
    missingMedia: mediaFiles.filter((f) => !fs.existsSync(path.join(tmp, 'uploads', f))),
  };
  fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2));
  restrict(tmp);
  fs.renameSync(tmp, target); // only complete backups get the final name

  const keep = opts.keep ?? 14;
  const all = fs
    .readdirSync(opts.backupDir)
    .filter((n) => /^backup-\d{8}T\d{6}Z$/.test(n))
    .sort();
  const removed = all.slice(0, Math.max(0, all.length - keep));
  for (const name of removed) fs.rmSync(path.join(opts.backupDir, name), { recursive: true, force: true });
  return { dir: target, manifest, removed };
}

/** Check a backup without touching live data. Throws with the reason when it is not usable. */
export function verifyBackup(dir: string): BackupManifest {
  const manifestFile = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestFile)) throw new Error(`No manifest.json in ${dir}`);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as BackupManifest;
  const dbFile = path.join(dir, manifest.dbFile);
  if (!fs.existsSync(dbFile)) throw new Error('Backup database file is missing');
  if (sha256(dbFile) !== manifest.dbSha256) throw new Error('Backup database checksum does not match the manifest');
  const { integrity, rowCounts } = inspect(dbFile);
  if (integrity !== 'ok') throw new Error(`Backup integrity check failed: ${integrity}`);
  for (const [table, count] of Object.entries(manifest.rowCounts)) {
    if (rowCounts[table] !== count) throw new Error(`Row count of ${table} differs from the manifest`);
  }
  return manifest;
}

/**
 * Restore a backup. The server must be stopped. Existing data is not deleted: it is moved to
 * `<name>.pre-restore-<timestamp>` next to the original, so a wrong restore can be undone.
 */
export function restoreBackup(opts: { from: string; dbPath: string; uploadsDir: string; force?: boolean; now?: Date }) {
  const manifest = verifyBackup(opts.from);
  const hasData = fs.existsSync(opts.dbPath);
  if (hasData && !opts.force) throw new Error(`${opts.dbPath} exists; pass --force to replace it (it is kept as a .pre-restore copy)`);
  const stamp = (opts.now ?? new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const kept: string[] = [];
  const moveAside = (p: string) => {
    if (!fs.existsSync(p)) return;
    const aside = `${p}.pre-restore-${stamp}`;
    fs.renameSync(p, aside);
    kept.push(aside);
  };
  moveAside(opts.dbPath);
  // A WAL/SHM pair left from the old database would be applied to the restored file.
  moveAside(`${opts.dbPath}-wal`);
  moveAside(`${opts.dbPath}-shm`);
  moveAside(opts.uploadsDir);

  fs.mkdirSync(path.dirname(opts.dbPath), { recursive: true });
  fs.copyFileSync(path.join(opts.from, manifest.dbFile), opts.dbPath);
  fs.chmodSync(opts.dbPath, 0o600);
  copyTree(path.join(opts.from, 'uploads'), opts.uploadsDir);
  if (sha256(opts.dbPath) !== manifest.dbSha256) throw new Error('Restored database checksum mismatch');
  return { manifest, kept };
}
