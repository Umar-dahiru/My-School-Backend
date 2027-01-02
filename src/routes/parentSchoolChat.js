import { Router } from 'express';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { query, queryOne, runWithPlatformContext, runWithTenantContext } from '../db.js';
import { createSubscriptionAccess } from '../middleware/tierAccess.js';
import { httpError } from '../middleware/errors.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { FEATURE_TIER_LEVELS } from '../utils/featureAccess.js';
import { currentWorkerBindings } from '../utils/cloudflareBindings.js';
import { logActivity } from '../utils/activity.js';

const router = Router();
const subscriptionAccess = createSubscriptionAccess();
const CHAT_REQUIRED_TIER = FEATURE_TIER_LEVELS[FEATURE_KEYS.PARENT_SCHOOL_CHAT];
const schoolIdSchema = z.string().uuid();
const conversationIdSchema = z.string().uuid();
const conversationSchema = z.object({
  studentId: z.string().uuid(),
  recipientKind: z.enum(['teacher', 'office']),
});
const messageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});
const reportSchema = z.object({
  messageId: z.string().uuid(),
  reason: z.string().trim().min(3).max(200),
  details: z.string().trim().max(1000).optional().default(''),
});
const preferencesSchema = z.object({
  quietHoursEnabled: z.boolean(),
  quietStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  quietEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timeZone: z.string().trim().min(1).max(64).default('Africa/Lagos'),
});

function createRelayToken(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', process.env.JWT_SECRET).update(encoded).digest('base64url');
  return encoded + '.' + signature;
}

async function assertSchoolIdentity(req, schoolId) {
  if (req.user?.isParent) {
    const linked = await runWithPlatformContext(() => queryOne(
      `select 1
         from parent_student_links
        where school_id = $1 and parent_id = $2 and status = 'approved'
        limit 1`,
      [schoolId, req.user.id]
    ));
    if (!linked) throw httpError(403, 'An approved child link is required for this school.');
    return;
  }

  if (!req.user?.schoolId || req.user.schoolId !== schoolId) {
    throw httpError(403, 'This school is outside your active membership.');
  }
  if (!['admin', 'teacher'].includes(req.user.role)) {
    throw httpError(403, 'You do not have permission to use parent-school chat.');
  }
}

export function assertParentSchoolChatAccess(access, user, { write = false } = {}) {
  if (access.state === 'missing' || ['read_only', 'suspended'].includes(access.state) || access.tierLevel < CHAT_REQUIRED_TIER) {
    const message = user?.isParent || user?.role === 'parent'
      ? 'This feature is paused. Contact the school.'
      : user?.role === 'teacher'
        ? "Your school's subscription has ended. Please ask your school admin."
        : 'Parent-school chat is paused until the school renews its subscription.';
    throw httpError(402, message, { code: 'SUBSCRIPTION_FEATURE_PAUSED' });
  }
  if (write && !access.writeAllowed) {
    const message = user?.isParent || user?.role === 'parent'
      ? 'This feature is paused. Contact the school.'
      : user?.role === 'teacher'
        ? "Your school's subscription has ended. Please ask your school admin."
        : "Your school's subscription is read-only. Renew to restore changes.";
    throw httpError(402, message, { code: 'SUBSCRIPTION_READ_ONLY' });
  }
  return access;
}

async function withSchoolAccess(req, schoolId, callback, { write = false } = {}) {
  await assertSchoolIdentity(req, schoolId);
  return runWithTenantContext(
    schoolId,
    async () => {
      const access = await subscriptionAccess.load({ user: { schoolId } });
      assertParentSchoolChatAccess(access, req.user, { write });
      return callback();
    },
    req.user?.isParent ? null : req.user.id,
  );
}

function staffConversationCondition(user) {
  if (user.role === 'admin') {
    return `(c.recipient_kind = 'office')`;
  }
  return `(c.recipient_kind = 'teacher' and c.recipient_user_id = $2
    and exists (
      select 1 from students assigned_student
      join classes assigned_class
        on assigned_class.school_id = assigned_student.school_id
       and assigned_class.id = assigned_student.class_id
      where assigned_student.school_id = c.school_id
        and assigned_student.id = c.student_id
        and assigned_class.class_teacher_id = $2
    ))`;
}

async function loadVisibleConversation(req, schoolId, conversationId) {
  const parent = Boolean(req.user?.isParent);
  const condition = parent
    ? `c.parent_id = $2
       and exists (
         select 1 from parent_student_links l
          where l.school_id = c.school_id and l.student_id = c.student_id
            and l.parent_id = c.parent_id and l.status = 'approved'
       )`
    : `${staffConversationCondition(req.user)}
       and exists (
         select 1 from parent_student_links l
          where l.school_id = c.school_id and l.student_id = c.student_id
            and l.parent_id = c.parent_id and l.status = 'approved'
       )`;
  const officeAdmin = !parent && req.user.role === 'admin';
  const conversationParameter = officeAdmin ? '$2' : '$3';
  const row = await queryOne(
    `select c.id, c.school_id as "schoolId", c.parent_id as "parentId",
            c.student_id as "studentId", c.recipient_kind as "recipientKind",
            c.recipient_user_id as "recipientUserId", c.status,
            st.full_name as "studentName", p.full_name as "parentName"
       from parent_school_chat_conversations c
       join students st on st.school_id = c.school_id and st.id = c.student_id
       join parent_accounts p on p.id = c.parent_id
      where c.school_id = $1 and c.id = ${conversationParameter} and ${condition}`,
    officeAdmin ? [schoolId, conversationId] : [schoolId, req.user.id, conversationId]
  );
  if (!row) throw httpError(404, 'Conversation not found.');
  return row;
}

router.get('/schools/:schoolId/conversations', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const data = await withSchoolAccess(req, schoolId, async () => {
    if (req.user.isParent) {
      const result = await query(
        `select c.id, c.student_id as "studentId", st.full_name as "studentName",
                c.recipient_kind as "recipientKind", c.status,
                c.updated_at as "updatedAt",
                (select count(*)::int from parent_school_chat_messages unread
                  where unread.school_id = c.school_id and unread.conversation_id = c.id
                    and unread.sender_kind = 'staff'
                    and unread.created_at > coalesce(c.last_parent_read_at, c.created_at)) as "unreadCount",
                exists (select 1 from parent_school_chat_blocks b
                  where b.school_id = c.school_id and b.conversation_id = c.id
                    and b.blocker_kind = 'parent' and b.blocker_parent_id = $2 and b.active = true) as "isBlockedByMe",
                exists (select 1 from parent_school_chat_blocks b
                  where b.school_id = c.school_id and b.conversation_id = c.id and b.active = true) as "isBlocked",
                (select m.body from parent_school_chat_messages m
                  where m.school_id = c.school_id and m.conversation_id = c.id
                  order by m.created_at desc, m.id desc limit 1) as "lastMessage"
           from parent_school_chat_conversations c
           join students st on st.school_id = c.school_id and st.id = c.student_id
          where c.school_id = $1 and c.parent_id = $2
            and exists (
              select 1 from parent_student_links l
               where l.school_id = c.school_id and l.student_id = c.student_id
                 and l.parent_id = c.parent_id and l.status = 'approved'
            )
          order by c.updated_at desc, c.id desc`,
        [schoolId, req.user.id]
      );
      return result.rows;
    }

    const condition = staffConversationCondition(req.user);
    const result = await query(
      `select c.id, c.student_id as "studentId", st.full_name as "studentName",
              c.parent_id as "parentId", p.full_name as "parentName",
              c.recipient_kind as "recipientKind", c.status,
              c.updated_at as "updatedAt",
              (select count(*)::int from parent_school_chat_messages unread
                where unread.school_id = c.school_id and unread.conversation_id = c.id
                  and unread.sender_kind = 'parent'
                  and unread.created_at > coalesce(c.last_staff_read_at, c.created_at)) as "unreadCount",
              exists (select 1 from parent_school_chat_blocks b
                where b.school_id = c.school_id and b.conversation_id = c.id
                  and b.blocker_kind = 'staff' and b.blocker_user_id = $2 and b.active = true) as "isBlockedByMe",
              exists (select 1 from parent_school_chat_blocks b
                where b.school_id = c.school_id and b.conversation_id = c.id and b.active = true) as "isBlocked",
              (select m.body from parent_school_chat_messages m
                where m.school_id = c.school_id and m.conversation_id = c.id
                order by m.created_at desc, m.id desc limit 1) as "lastMessage"
         from parent_school_chat_conversations c
         join students st on st.school_id = c.school_id and st.id = c.student_id
         join parent_accounts p on p.id = c.parent_id
        where c.school_id = $1 and ${condition}
          and exists (
            select 1 from parent_student_links l
             where l.school_id = c.school_id and l.student_id = c.student_id
               and l.parent_id = c.parent_id and l.status = 'approved'
          )
        order by c.updated_at desc, c.id desc`,
      [schoolId, req.user.id]
    );
    return result.rows;
  });
  res.json({ data });
});

router.post('/schools/:schoolId/conversations', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  if (!req.user.isParent) throw httpError(403, 'Only a parent can start a parent-school conversation.');
  const input = conversationSchema.parse(req.body);

  const conversation = await withSchoolAccess(req, schoolId, async () => {
    const link = await queryOne(
      `select st.id, st.class_id as "classId", sm.user_id as "classTeacherId"
         from parent_student_links l
         join students st on st.school_id = l.school_id and st.id = l.student_id
         left join classes c on c.school_id = st.school_id and c.id = st.class_id
         left join school_memberships sm on sm.school_id = c.school_id and sm.user_id = c.class_teacher_id
          and sm.status = 'active' and sm.role = 'teacher'
        where l.school_id = $1 and l.student_id = $2
          and l.parent_id = $3 and l.status = 'approved'`,
      [schoolId, input.studentId, req.user.id]
    );
    if (!link) throw httpError(403, 'You can only message a school about a child with an approved link.');

    if (input.recipientKind === 'teacher' && !link?.classTeacherId) {
      throw httpError(409, 'A class teacher has not been assigned to this class yet.');
    }

    const recipientUserId = input.recipientKind === 'teacher' ? link.classTeacherId : null;
    await query(
      `insert into parent_school_chat_conversations
        (school_id, parent_id, student_id, recipient_kind, recipient_user_id)
       values ($1, $2, $3, $4, $5)
       on conflict do nothing`,
      [schoolId, req.user.id, input.studentId, input.recipientKind, recipientUserId]
    );
    const existing = await queryOne(
      `select id, student_id as "studentId", recipient_kind as "recipientKind",
              recipient_user_id as "recipientUserId", status,
              created_at as "createdAt", updated_at as "updatedAt"
         from parent_school_chat_conversations
        where school_id = $1 and parent_id = $2 and student_id = $3
          and recipient_kind = $4
          and recipient_user_id is not distinct from $5
        limit 1`,
      [schoolId, req.user.id, input.studentId, input.recipientKind, recipientUserId]
    );
    return existing;
  }, { write: true });

  res.status(201).json(conversation);
});

router.post('/schools/:schoolId/conversations/:conversationId/read', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const conversationId = conversationIdSchema.parse(req.params.conversationId);
  await withSchoolAccess(req, schoolId, async () => {
    await loadVisibleConversation(req, schoolId, conversationId);
    const column = req.user.isParent ? 'last_parent_read_at' : 'last_staff_read_at';
    await query(
      'update parent_school_chat_conversations set ' + column + ' = now() where school_id = $1 and id = $2',
      [schoolId, conversationId]
    );
  });
  res.json({ ok: true });
});

router.post('/schools/:schoolId/conversations/:conversationId/block', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const conversationId = conversationIdSchema.parse(req.params.conversationId);
  await withSchoolAccess(req, schoolId, async () => {
    await loadVisibleConversation(req, schoolId, conversationId);
    const parent = Boolean(req.user.isParent);
    await query(
      `insert into parent_school_chat_blocks
        (school_id, conversation_id, blocker_kind, blocker_parent_id, blocker_user_id)
       values ($1, $2, $3, $4, $5) on conflict do nothing`,
      [schoolId, conversationId, parent ? 'parent' : 'staff', parent ? req.user.id : null, parent ? null : req.user.id]
    );
    await query(
      `update parent_school_chat_blocks set active = true, updated_at = now()
        where school_id = $1 and conversation_id = $2 and blocker_kind = $3
          and blocker_parent_id is not distinct from $4 and blocker_user_id is not distinct from $5`,
      [schoolId, conversationId, parent ? 'parent' : 'staff', parent ? req.user.id : null, parent ? null : req.user.id]
    );
  }, { write: true });
  res.json({ blocked: true });
});

router.post('/schools/:schoolId/conversations/:conversationId/unblock', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const conversationId = conversationIdSchema.parse(req.params.conversationId);
  await withSchoolAccess(req, schoolId, async () => {
    await loadVisibleConversation(req, schoolId, conversationId);
    const parent = Boolean(req.user.isParent);
    await query(
      `update parent_school_chat_blocks set active = false, updated_at = now()
        where school_id = $1 and conversation_id = $2 and blocker_kind = $3
          and blocker_parent_id is not distinct from $4 and blocker_user_id is not distinct from $5`,
      [schoolId, conversationId, parent ? 'parent' : 'staff', parent ? req.user.id : null, parent ? null : req.user.id]
    );
  }, { write: true });
  res.json({ blocked: false });
});

router.post('/schools/:schoolId/conversations/:conversationId/reports', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const conversationId = conversationIdSchema.parse(req.params.conversationId);
  const report = await withSchoolAccess(req, schoolId, async () => {
    await loadVisibleConversation(req, schoolId, conversationId);
    const input = reportSchema.parse(req.body);
    const message = await queryOne(
      'select id, body from parent_school_chat_messages where school_id = $1 and conversation_id = $2 and id = $3',
      [schoolId, conversationId, input.messageId]
    );
    if (!message) throw httpError(404, 'The reported message was not found in this conversation.');
    const parent = Boolean(req.user.isParent);
    return queryOne(
      `insert into parent_school_chat_reports
        (school_id, conversation_id, message_id, message_snapshot, reporter_kind, reporter_parent_id, reporter_user_id, reason, details)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning id, status, created_at as "createdAt"`,
      [schoolId, conversationId, input.messageId, message.body, parent ? 'parent' : 'staff',
        parent ? req.user.id : null, parent ? null : req.user.id, input.reason, input.details]
    );
  }, { write: true });
  res.status(201).json(report);
});

router.get('/schools/:schoolId/reports', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  if (req.user.role !== 'admin') throw httpError(403, 'Only the school office can list reported chat messages.');
  const data = await withSchoolAccess(req, schoolId, async () => {
    const result = await query(
      `select id, conversation_id as "conversationId", message_id as "messageId",
              reporter_kind as "reporterKind", reason, details, status,
              created_at as "createdAt"
         from parent_school_chat_reports
        where school_id = $1
        order by created_at desc, id desc
        limit 100`,
      [schoolId]
    );
    return result.rows;
  });
  res.json({ data });
});

router.post('/schools/:schoolId/reports/:reportId/review', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const reportId = conversationIdSchema.parse(req.params.reportId);
  if (req.user.role !== 'admin') throw httpError(403, 'Only the school office can review reported chat messages.');
  const report = await withSchoolAccess(req, schoolId, async () => {
    const row = await queryOne(
      `select r.id, r.conversation_id as "conversationId", r.message_id as "messageId",
              r.reason, r.details, r.status, r.message_snapshot as "messageBody",
              r.reporter_kind as "reporterKind", r.created_at as "createdAt"
         from parent_school_chat_reports r
        where r.school_id = $1 and r.id = $2`,
      [schoolId, reportId]
    );
    if (!row) throw httpError(404, 'Chat report not found.');
    await query(
      `update parent_school_chat_reports
          set status = 'reviewed', reviewed_by = $3, reviewed_at = now()
        where school_id = $1 and id = $2`,
      [schoolId, reportId, req.user.id]
    );
    await logActivity(req.user, 'Parent-school chat report reviewed', 'Reviewed reported chat message ' + reportId);
    return row;
  }, { write: true });
  res.json({ ...report, status: 'reviewed' });
});

router.get('/schools/:schoolId/preferences', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const data = await withSchoolAccess(req, schoolId, async () => {
    const parent = Boolean(req.user.isParent);
    const row = await queryOne(
      `select quiet_hours_enabled as "quietHoursEnabled",
              to_char(quiet_start, 'HH24:MI') as "quietStart",
              to_char(quiet_end, 'HH24:MI') as "quietEnd",
              time_zone as "timeZone"
         from parent_school_chat_preferences
        where school_id = $1 and actor_kind = $2
          and parent_id is not distinct from $3 and user_id is not distinct from $4`,
      [schoolId, parent ? 'parent' : 'staff', parent ? req.user.id : null, parent ? null : req.user.id]
    );
    return row || { quietHoursEnabled: false, quietStart: '21:00', quietEnd: '07:00', timeZone: 'Africa/Lagos' };
  });
  res.json({ data });
});

router.put('/schools/:schoolId/preferences', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const data = await withSchoolAccess(req, schoolId, async () => {
    const input = preferencesSchema.parse(req.body);
    const parent = Boolean(req.user.isParent);
    return queryOne(
      `insert into parent_school_chat_preferences
        (school_id, actor_kind, parent_id, user_id, quiet_hours_enabled, quiet_start, quiet_end, time_zone)
       values ($1, $2, $3, $4, $5, $6::time, $7::time, $8)
       on conflict do nothing
       returning quiet_hours_enabled as "quietHoursEnabled",
                 to_char(quiet_start, 'HH24:MI') as "quietStart",
                 to_char(quiet_end, 'HH24:MI') as "quietEnd",
                 time_zone as "timeZone"`,
      [schoolId, parent ? 'parent' : 'staff', parent ? req.user.id : null, parent ? null : req.user.id,
        input.quietHoursEnabled, input.quietStart, input.quietEnd, input.timeZone]
    ).then(async inserted => {
      if (inserted) return inserted;
      await query(
        `update parent_school_chat_preferences
            set quiet_hours_enabled = $5, quiet_start = $6::time, quiet_end = $7::time,
                time_zone = $8, updated_at = now()
          where school_id = $1 and actor_kind = $2
            and parent_id is not distinct from $3 and user_id is not distinct from $4`,
        [schoolId, parent ? 'parent' : 'staff', parent ? req.user.id : null, parent ? null : req.user.id,
          input.quietHoursEnabled, input.quietStart, input.quietEnd, input.timeZone]
      );
      return input;
    });
  }, { write: true });
  res.json({ data });
});

router.post('/schools/:schoolId/conversations/:conversationId/realtime-token', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const conversationId = conversationIdSchema.parse(req.params.conversationId);
  const result = await withSchoolAccess(req, schoolId, async () => {
    await loadVisibleConversation(req, schoolId, conversationId);
    const expiresAt = Date.now() + 120000;
    return {
      token: createRelayToken({
        schoolId,
        conversationId,
        actorId: req.user.id,
        actorKind: req.user.isParent ? 'parent' : 'staff',
        expiresAt,
      }),
      expiresAt,
    };
  });
  res.json(result);
});

router.get('/schools/:schoolId/conversations/:conversationId/messages', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const conversationId = conversationIdSchema.parse(req.params.conversationId);
  const data = await withSchoolAccess(req, schoolId, async () => {
    await loadVisibleConversation(req, schoolId, conversationId);
    const afterId = req.query.afterId ? conversationIdSchema.parse(req.query.afterId) : null;
    if (afterId) {
      const cursor = await queryOne(
        'select created_at as "createdAt" from parent_school_chat_messages where school_id = $1 and conversation_id = $2 and id = $3 and expires_at > now()',
        [schoolId, conversationId, afterId]
      );
      if (cursor) {
        const result = await query(
          `select id, sender_kind as "senderKind", sender_parent_id as "senderParentId",
                  sender_user_id as "senderUserId", body, created_at as "createdAt"
             from parent_school_chat_messages
            where school_id = $1 and conversation_id = $2 and expires_at > now()
              and (created_at, id) > ($3::timestamptz, $4::uuid)
            order by created_at asc, id asc
            limit 100`,
          [schoolId, conversationId, cursor.createdAt, afterId]
        );
        return result.rows;
      }
    }
    const result = await query(
      `select id, "senderKind", "senderParentId", "senderUserId", body, "createdAt"
         from (
           select id, sender_kind as "senderKind", sender_parent_id as "senderParentId",
                  sender_user_id as "senderUserId", body, created_at as "createdAt"
             from parent_school_chat_messages
            where school_id = $1 and conversation_id = $2 and expires_at > now()
            order by created_at desc, id desc
            limit 100
         ) recent_messages
        order by "createdAt" asc, id asc`,
      [schoolId, conversationId]
    );
    return result.rows;
  });
  res.json({ data });
});

router.post('/schools/:schoolId/conversations/:conversationId/messages', async (req, res) => {
  const schoolId = schoolIdSchema.parse(req.params.schoolId);
  const conversationId = conversationIdSchema.parse(req.params.conversationId);
  const message = await withSchoolAccess(req, schoolId, async () => {
    const input = messageSchema.parse(req.body);
    const conversation = await loadVisibleConversation(req, schoolId, conversationId);
    if (conversation.status !== 'open') throw httpError(409, 'This conversation is closed.');
    const activeBlock = await queryOne(
      'select 1 from parent_school_chat_blocks where school_id = $1 and conversation_id = $2 and active = true limit 1',
      [schoolId, conversationId]
    );
    if (activeBlock) throw httpError(403, 'Messaging is blocked in this conversation.');

    const parent = Boolean(req.user.isParent);
    const result = await queryOne(
      `insert into parent_school_chat_messages
        (school_id, conversation_id, sender_kind, sender_parent_id, sender_user_id, body)
       values ($1, $2, $3, $4, $5, $6)
       returning id, sender_kind as "senderKind", body, created_at as "createdAt"`,
      [schoolId, conversationId, parent ? 'parent' : 'staff',
        parent ? req.user.id : null, parent ? null : req.user.id, input.body]
    );
    await query(
      'update parent_school_chat_conversations set updated_at = now() where school_id = $1 and id = $2',
      [schoolId, conversationId]
    );
    const relay = currentWorkerBindings()?.PARENT_SCHOOL_CHAT_RELAY;
    if (relay) {
      try {
        const stub = relay.get(relay.idFromName(String(schoolId)));
        await stub.fetch('https://parent-school-chat-relay/broadcast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId, message: result }),
        });
      } catch {
        // The Neon message is already persisted; polling remains the delivery fallback.
      }
    }
    return result;
  }, { write: true });

  res.status(201).json(message);
});

export function createParentSchoolChatRouter() {
  return router;
}
