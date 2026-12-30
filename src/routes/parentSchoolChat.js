import { Router } from 'express';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { query, queryOne, runWithPlatformContext, runWithTenantContext } from '../db.js';
import { createSubscriptionAccess } from '../middleware/tierAccess.js';
import { httpError } from '../middleware/errors.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { FEATURE_TIER_LEVELS } from '../utils/featureAccess.js';
import { currentWorkerBindings } from '../utils/cloudflareBindings.js';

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

async function withSchoolAccess(req, schoolId, callback, { write = false } = {}) {
  await assertSchoolIdentity(req, schoolId);
  return runWithTenantContext(
    schoolId,
    async () => {
      const access = await subscriptionAccess.load({ user: { schoolId } });
      if (access.state === 'missing' || access.state === 'ended' || access.tierLevel < CHAT_REQUIRED_TIER) {
        throw httpError(402, 'Parent-school chat requires an active Tier 2 or Tier 3 subscription.');
      }
      if (write && !access.writeAllowed) {
        throw httpError(402, 'Your school subscription is read-only until renewal.');
      }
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
  const row = await queryOne(
    `select c.id, c.school_id as "schoolId", c.parent_id as "parentId",
            c.student_id as "studentId", c.recipient_kind as "recipientKind",
            c.recipient_user_id as "recipientUserId", c.status,
            st.full_name as "studentName", p.full_name as "parentName"
       from parent_school_chat_conversations c
       join students st on st.school_id = c.school_id and st.id = c.student_id
       join parent_accounts p on p.id = c.parent_id
      where c.school_id = $1 and c.id = $3 and ${condition}`,
    [schoolId, parent ? req.user.id : req.user.id, conversationId]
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
      req.user.role === 'admin' ? [schoolId] : [schoolId, req.user.id]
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
         join classes c on c.school_id = st.school_id and c.id = st.class_id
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
    const result = await query(
      `select id, sender_kind as "senderKind", sender_parent_id as "senderParentId",
              sender_user_id as "senderUserId", body, created_at as "createdAt"
         from parent_school_chat_messages
        where school_id = $1 and conversation_id = $2
          and expires_at > now()
        order by created_at asc, id asc
        limit 100`,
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
