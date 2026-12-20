// Create or update an artist's login.
//   npm run artist -- Mambwe mambwe@example.com
// You'll be asked to type a password (at least 8 characters).
require('dotenv').config({ quiet: true });
const readline = require('readline');
const { pool } = require('../src/db');
const { hashPassword } = require('../src/auth');

const [name, email] = process.argv.slice(2);
if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.log('Usage: npm run artist -- <Name> <email>   e.g.  npm run artist -- Mambwe mambwe@example.com');
  process.exit(1);
}
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question(`Password for ${name}: `, async (pw) => {
  rl.close();
  try {
    if (!pw || pw.length < 8) throw new Error('Password must be at least 8 characters.');
    const { rows } = await pool.query(
      `INSERT INTO artists (name, email, password_hash) VALUES ($1, lower($2), $3)
       ON CONFLICT (name) DO UPDATE SET email = lower($2), password_hash = $3 RETURNING id, name, email`,
      [name, email, hashPassword(pw)]);
    console.log(`Login ready for ${rows[0].name} (${rows[0].email}).`);
  } catch (e) {
    console.error('Could not save:', e.message);
    process.exitCode = 1;
  } finally { await pool.end(); }
});
