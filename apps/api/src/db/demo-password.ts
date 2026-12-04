/** Replaces the password of every synthetic demo account with SEED_PASSWORD (single-container demo host). */
import { hashPassword } from '../modules/auth/tokens';
import { createPool } from './index';

const password = process.env.SEED_PASSWORD ?? '';
if (password.length < 12) throw new Error('SEED_PASSWORD must be at least 12 characters');
const db = createPool(process.env.DATABASE_URL ?? '');
const result = await db.query("UPDATE users SET password_hash=$1 WHERE email LIKE '%@streamsphere.test'", [await hashPassword(password)]);
console.log(`Demo password applied to ${result.rowCount} synthetic accounts`);
await db.end();
