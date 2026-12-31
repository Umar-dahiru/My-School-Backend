import {
  query as defaultQuery,
  queryOne as defaultQueryOne,
  runWithPlatformContext as defaultRunWithPlatformContext,
  runWithTenantContext as defaultRunWithTenantContext,
} from '../db.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function instant(value) {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function reminderEvents(subscription, now) {
  const end = subscription.status === 'trial'
    ? instant(subscription.trialEndsAt)
    : instant(subscription.endsAt);
  if (!end) return [];
  const graceEnd = instant(subscription.graceEndsAt) ?? end + 14 * DAY_MS;
  const dueDate = subscription.status === 'trial' ? end : end - DAY_MS;
  const events = [
    {
      key: 'seven-days-before-end',
      at: end - 7 * DAY_MS,
      kind: subscription.status === 'trial' ? 'subscription_trial' : 'subscription_due',
      title: subscription.status === 'trial' ? 'Your trial ends in 7 days' : 'Subscription ends in 7 days',
      body: 'Your school subscription period is approaching its end. Open Billing to review the plan and renewal invoice.',
    },
    {
      key: 'due-date',
      at: dueDate,
      kind: 'subscription_due',
      title: 'Subscription due date',
      body: 'Your subscription period ends today. You can continue using the system during the 14-day grace period.',
    },
    {
      key: 'grace-start',
      at: end,
      kind: 'subscription_grace',
      title: 'Your 14-day grace period has started',
      body: 'All school features remain available during grace. Renew before the grace period ends to avoid read-only access.',
    },
    {
      key: 'read-only',
      at: graceEnd,
      kind: 'subscription_read_only',
      title: 'Your school is now in read-only mode',
      body: 'Your school data remains available to view, print and export. Renew to restore changes and paused features.',
    },
  ];
  return events.filter((event) => now >= event.at && now < event.at + DAY_MS);
}

export function createSubscriptionLifecycleReminders(dependencies = {}) {
  const {
    query = defaultQuery,
    queryOne = defaultQueryOne,
    runWithPlatformContext = defaultRunWithPlatformContext,
    runWithTenantContext = defaultRunWithTenantContext,
    now = () => new Date(),
  } = dependencies;

  return async function runSubscriptionLifecycleReminders() {
    const currentTime = now();
    const { rows: schools } = await runWithPlatformContext(() => query('select id from schools order by id'));
    let notificationsCreated = 0;
    const failures = [];

    for (const school of schools) {
      try {
        const created = await runWithTenantContext(school.id, async () => {
          const subscription = await queryOne(
            `select ss.id, ss.status, ss.trial_ends_at as "trialEndsAt",
                    ss.ends_at as "endsAt", ss.grace_ends_at as "graceEndsAt",
                    ss.admin_suspended_at as "adminSuspendedAt"
               from school_subscriptions ss
              where ss.school_id = $1 order by ss.created_at desc limit 1`,
            [school.id]
          );
          if (!subscription || subscription.adminSuspendedAt) return 0;
          const events = reminderEvents(subscription, currentTime.getTime());
          if (!events.length) return 0;
          const { rows: admins } = await query(
            `select user_id as "userId" from school_memberships
              where school_id = $1 and role = 'school_admin' and status = 'active'`,
            [school.id]
          );
          let count = 0;
          for (const event of events) {
            const eventDate = new Date(event.at).toISOString().slice(0, 10);
            for (const admin of admins) {
              const result = await query(
                `insert into school_notifications
                   (school_id, target_user_id, kind, title, body, dedupe_key)
                 values ($1, $2, $3, $4, $5, $6)
                 on conflict (school_id, target_user_id, dedupe_key) do nothing`,
                [school.id, admin.userId, event.kind, event.title, event.body, event.key + '-' + eventDate]
              );
              count += result.rowCount || 0;
            }
          }
          return count;
        }, null);
        notificationsCreated += created;
      } catch (error) {
        failures.push({ schoolId: school.id, message: error.message || 'Unknown reminder error' });
      }
    }
    return { schoolsProcessed: schools.length, notificationsCreated, failures };
  };
}

export const runSubscriptionLifecycleReminders = createSubscriptionLifecycleReminders();
