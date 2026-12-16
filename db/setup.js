// Creates the tables. Run with: npm run db:setup
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const { pool } = require('../src/db');

(async () => {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
  const { rows } = await pool.query('SELECT name FROM artists ORDER BY id');
  console.log('Database ready. Artists:', rows.map((r) => r.name).join(', '));
  await pool.end();
})().catch((e) => { console.error('Database setup failed:', e.message); process.exit(1); });
