import app from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { startResumer } from './services/channelJobs.js';


// Make sure the database is reachable before accepting requests.
try {
  await pool.query('select 1');
} catch (error) {
  console.error('Cannot connect to the database:', error.message);
  console.error('Run "npm run db:check" for help fixing the connection.');
  process.exit(1);
}


const server = app.listen(config.port, () => {
  console.log(`SmartSchool API running on http://localhost:${config.port}`);

  // Carry on with announcements that were waiting (daily email limit, busy provider).
  startResumer();
});


// Close everything cleanly when the server is stopped.
function shutDown() {
  server.close(() => {
    pool.end().then(() => process.exit(0));
  });
}

process.on('SIGINT', shutDown);
process.on('SIGTERM', shutDown);
