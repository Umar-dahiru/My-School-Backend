import {
  query as defaultQuery,
  transaction as defaultTransaction,
  runWithTenantContext as defaultRunWithTenantContext,
} from '../db.js';

/**
 * Expire subscriptions for every tenant in an isolated tenant transaction.
 * Re-running is safe: only active subscriptions past expires_at are updated,
 * and an expiry event is written only for rows changed by that update.
 */
export async function expireFeatureSubscriptions({
  query = defaultQuery,
  transaction = defaultTransaction,
  runWithTenantContext = defaultRunWithTenantContext,
} = {}) {
  const { rows: schools } = await query(
    'select id from schools order by id'
  );
  let subscriptionsExpired = 0;
  const failures = [];

  for (const school of schools) {
    try {
      const count = await runWithTenantContext(school.id, () => transaction(async (client) => {
        const result = await client.query(
          `with expired as (
             update school_feature_subscriptions
                set status = 'expired'
              where school_id = $1
                and status = 'active'
                and expires_at is not null
                and expires_at <= now()
              returning school_id, order_id, feature_id, feature_name_snapshot, expires_at
           )
           insert into school_feature_order_events
             (school_id, order_id, event_type, actor_user_id, note, details)
           select school_id, order_id, 'expired', null, 'Feature term expired',
                  jsonb_build_object(
                    'featureId', feature_id,
                    'featureName', feature_name_snapshot,
                    'expiresAt', expires_at
                  )
             from expired
           returning id`,
          [school.id],
        );
        return result.rowCount || 0;
      }));
      subscriptionsExpired += count;
    } catch (error) {
      failures.push({ schoolId: school.id, message: error.message || 'Unknown expiry error' });
    }
  }

  return {
    schoolsProcessed: schools.length,
    subscriptionsExpired,
    failures,
  };
}
