/**
 * Take a backup of the database and uploads.
 *   npm run backup                 → data/backups/backup-<timestamp>/   (or BACKUP_DIR)
 *   BACKUP_KEEP=30 npm run backup  → keep the newest 30 (default 14)
 * Safe while the server is running. Docker: docker compose exec app npm run backup
 */
import { createBackup, dataPaths } from './backup-lib.js';

const paths = dataPaths();
const keep = process.env.BACKUP_KEEP ? Number(process.env.BACKUP_KEEP) : 14;
if (!Number.isInteger(keep) || keep < 1) {
  console.error('BACKUP_KEEP must be a positive integer');
  process.exit(2);
}
try {
  const { dir, manifest, removed } = createBackup({ ...paths, keep });
  console.log(`Backup written: ${dir}`);
  console.log(
    `  database ${manifest.dbBytes} bytes (sha256 ${manifest.dbSha256.slice(0, 12)}…), integrity ${manifest.integrity}; ` +
      `${manifest.uploadsFiles} media files; rows ${JSON.stringify(manifest.rowCounts)}`
  );
  if (manifest.missingMedia.length) console.warn(`  warning: ${manifest.missingMedia.length} media file(s) were already missing on disk`);
  if (removed.length) console.log(`  removed ${removed.length} old backup(s): ${removed.join(', ')}`);
  console.log('  Contains guest data and secrets: copy it to encrypted, access-controlled storage off this server.');
} catch (err) {
  console.error(`Backup failed: ${(err as Error).message}`);
  process.exit(1);
}
