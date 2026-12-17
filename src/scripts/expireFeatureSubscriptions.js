import 'dotenv/config';
import { pool } from '../db.js';
import { expireFeatureSubscriptions } from '../services/featureSubscriptionExpiry.js';

if (process.env.RUN_FEATURE_EXPIRY_JOB !== 'true') {
  console.error('Refusing to run subscription expiry. Set RUN_FEATURE_EXPIRY_JOB=true in the dedicated scheduler environment.');
  process.exitCode = 1;
} else {
  try {
    const result = await expireFeatureSubscriptions();
    console.log(JSON.stringify(result));
    if (result.failures.length) process.exitCode = 1;
  } catch (error) {
    console.error('Subscription expiry job failed:', error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
