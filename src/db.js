const { Pool, types } = require('pg');
types.setTypeParser(1082, (v) => v); // keep DATE columns as 'YYYY-MM-DD' text, no time zone shifts
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
module.exports = { pool };
