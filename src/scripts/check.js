import 'dotenv/config';
import { pool } from '../db.js';
import { config } from '../config.js';


// Hide the password when printing the connection details.
const safeUrl = config.databaseUrl.replace(/:([^:@/]+)@/, ':****@');

console.log('Testing connection to:', safeUrl);
console.log('SSL:', config.databaseSsl ? 'on' : 'off');

try {
  const info = await pool.query('select current_database() as database, version() as version');
  console.log('Connected to database:', info.rows[0].database);
  console.log(info.rows[0].version);

  const tables = await pool.query(
    `select table_name
       from information_schema.tables
      where table_schema = 'public'
      order by table_name`
  );

  if (tables.rows.length === 0) {
    console.log('No tables yet. Run: npm run db:setup');
  } else {
    console.log('Tables found:', tables.rows.map((row) => row.table_name).join(', '));
  }
} catch (error) {
  console.error('\nConnection failed:', error.message);
  console.error('\nCommon fixes:');
  console.error('  1. Use the "Session pooler" string from Supabase (Connect button).');
  console.error('  2. Replace [YOUR-PASSWORD] with your real password and remove the brackets.');
  console.error('  3. If the password has @ # / or similar, URL-encode it or reset to a simpler one.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
