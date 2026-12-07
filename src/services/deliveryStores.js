import { query, queryOne, currentTenantId } from '../db.js';
import { config } from '../config.js';

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to process announcement deliveries.');
  return schoolId;
}


// Turns rows (one per person) into blocks of rows with the same batch number.
function groupByBatch(rows) {
  const blocks = new Map();

  for (const row of rows) {
    if (!blocks.has(row.batch)) blocks.set(row.batch, []);

    blocks.get(row.batch).push({ id: row.id, address: row.address, name: row.name });
  }

  return [...blocks.entries()].map(([batch, items]) => ({ batch, items }));
}


/** Emails of one announcement (parents or staff), kept in announcement_deliveries. */
export function emailStore(announcementId, { onlyBatch = null, statuses = ['pending', 'failed'] } = {}) {
  return {
    async blocks() {
      const { rows } = await query(
        `select id, email as address, guardian_name as name, batch
           from announcement_deliveries
          where school_id = $1 and announcement_id = $2
            and status = any($3)
            and ($4::int is null or batch = $4)
          order by batch, created_at`,
        [currentSchoolId(), announcementId, statuses, onlyBatch]
      );

      return groupByBatch(rows);
    },

    async markSent(items) {
      await query(
        `update announcement_deliveries set status = 'sent', error = '', sent_at = now() where school_id = $1 and id = any($2)`,
        [currentSchoolId(), items.map((item) => item.id)]
      );
    },

    async markFailed(items, reason) {
      await query(
        `update announcement_deliveries set status = 'failed', error = $3 where school_id = $1 and id = any($2)`,
        [currentSchoolId(), items.map((item) => item.id), String(reason).slice(0, 400)]
      );
    },
  };
}


/** SMS messages of one announcement, kept in announcement_sms. */
export function smsStore(announcementId, { onlyBatch = null, statuses = ['pending', 'failed'] } = {}) {
  return {
    async blocks() {
      const { rows } = await query(
        `select id, phone as address, guardian_name as name, batch
           from announcement_sms
          where school_id = $1 and announcement_id = $2
            and status = any($3)
            and ($4::int is null or batch = $4)
          order by batch, created_at`,
        [currentSchoolId(), announcementId, statuses, onlyBatch]
      );

      return groupByBatch(rows);
    },

    async markSent(items, result = {}) {
      await query(
        `update announcement_sms
            set status = 'sent', error = '', sent_at = now(), provider_ref = $3, cost = $4
          where school_id = $1 and id = any($2)`,
        [currentSchoolId(), items.map((item) => item.id), String(result.ref || ''), items.length > 0 ? (Number(result.cost) || 0) / items.length : 0]
      );
    },

    async markFailed(items, reason) {
      await query(
        `update announcement_sms set status = 'failed', error = $3 where school_id = $1 and id = any($2)`,
        [currentSchoolId(), items.map((item) => item.id), String(reason).slice(0, 400)]
      );
    },
  };
}


/** How many emails may still be sent in the next 24 hours (Infinity when there is no limit). */
export async function emailQuotaLeft() {
  const limit = config.email.dailyLimit;

  if (!limit) return Infinity;

  const used = await queryOne(
    `select count(*)::int as total
       from announcement_deliveries
      where school_id = $1 and status = 'sent' and sent_at > now() - interval '24 hours'`,
    [currentSchoolId()]
  );

  return Math.max(0, limit - used.total);
}
