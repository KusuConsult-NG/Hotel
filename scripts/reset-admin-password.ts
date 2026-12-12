/**
 * Reset (and re-activate) a staff account's password.
 *
 *   npm run admin:reset-password -- <email>            # generates a strong random password
 *   NEW_PASSWORD='…' npm run admin:reset-password -- <email>
 *
 * Uses the same DB_PATH as the server. The new password is printed once.
 */
import crypto from 'node:crypto';
import { getDb, setUserPassword } from '../server/db.js';

const email = process.argv[2];
if (!email) {
  console.error('Usage: npm run admin:reset-password -- <email>');
  process.exit(1);
}

getDb();
const password = process.env.NEW_PASSWORD || crypto.randomBytes(15).toString('base64url');
try {
  if (!setUserPassword(email, password)) {
    console.error(`No user with email ${email}`);
    process.exit(1);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
console.log(`Password for ${email} reset and account activated.`);
if (!process.env.NEW_PASSWORD) console.log(`New password (shown once): ${password}`);
