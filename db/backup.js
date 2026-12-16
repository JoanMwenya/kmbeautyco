// Saves a copy of the database to backups/backup-YYYY-MM-DD-HHMM.sql. Run with: npm run backup
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const dir = path.join(__dirname, '..', 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
const file = path.join(dir, `backup-${stamp}.sql`);
const r = spawnSync('pg_dump', ['--dbname=' + process.env.DATABASE_URL, '-f', file], { stdio: 'inherit', shell: process.platform === 'win32' });
if (r.status !== 0) { console.error('Backup failed. Is pg_dump on your PATH? (see README, step 2)'); process.exit(1); }
console.log('Backup saved to', file);
