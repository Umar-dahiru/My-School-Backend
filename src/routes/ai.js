import { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  query as defaultQuery,
  queryOne as defaultQueryOne,
  transaction as defaultTransaction,
  currentTenantId as defaultCurrentTenantId,
} from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { requireFeature as defaultRequireFeature } from '../utils/featureAccess.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { canViewClass as defaultCanViewClass } from '../utils/access.js';
import { approvedOnly } from '../utils/approval.js';
import { AiProviderError } from '../services/ai/geminiProvider.js';
import { AI_COMMENT_PROMPT_VERSION, buildReportCommentPrompt } from '../utils/aiReportComment.js';

async function defaultGenerateAiText(input) {
  const { generateAiText } = await import('../services/ai/index.js');
  return generateAiText(input);
}

const POLICY_VERSION = 'gemini-free-tier-data-use-v1';
const TERM_VALUES = ['First Term', 'Second Term', 'Third Term'];
const idSchema = z.string().uuid();

const optInSchema = z.object({
  enabled: z.boolean(),
  acceptedFreeTierDataUse: z.boolean().optional().default(false),
}).strict();

const draftInputSchema = z.object({
  studentId: idSchema,
  classId: idSchema,
  academicYear: z.string().trim().min(4).max(20),
  term: z.enum(TERM_VALUES),
  language: z.enum(['English', 'Arabic']).default('English'),
  tone: z.enum(['supportive', 'formal', 'concise']).default('supportive'),
  maxWords: z.number().int().min(30).max(120).default(70),
}).strict();

const editDraftSchema = z.object({
  draftText: z.string().trim().min(1).max(1200),
}).strict();

const approveDraftSchema = z.object({
  finalText: z.string().trim().min(1).max(1200),
}).strict();

function mapProviderError(error) {
  if (!(error instanceof AiProviderError)) return error;
  const status = error.code === 'AI_QUOTA_EXCEEDED' ? 429
    : ['AI_DISABLED', 'AI_NOT_CONFIGURED', 'AI_PROVIDER_UNAVAILABLE', 'AI_TIMEOUT', 'AI_NETWORK_ERROR'].includes(error.code) ? 503
    : 502;
  return httpError(status, error.message, { code: error.code });
}

export function createAiRouter(dependencies = {}) {
  const {
    query = defaultQuery,
    queryOne = defaultQueryOne,
    transaction = defaultTransaction,
    currentTenantId = defaultCurrentTenantId,
    requireFeature = defaultRequireFeature,
    canViewClass = defaultCanViewClass,
    generateText = defaultGenerateAiText,
    aiConfig = null,
  } = dependencies;

  const router = Router();
  router.use(requireFeature(FEATURE_KEYS.AI_ASSISTANT));

  function schoolId() {
    const id = currentTenantId();
    if (!id) throw httpError(401, 'School context is required.');
    return id;
  }

  function assertProviderReady() {
    if (aiConfig && (!aiConfig.enabled || !aiConfig.apiKey)) {
      throw httpError(503, 'AI assistance is not configured for this deployment. Manual comments remain available.');
    }
  }

  async function loadSchoolOptIn(id = schoolId()) {
    const settings = await queryOne(
      `select enabled, policy_version as "policyVersion",
              opted_in_at as "optedInAt", opted_in_by as "optedInBy"
         from ai_feature_settings
        where school_id = $1`,
      [id]
    );
    if (!settings?.enabled || !settings.optedInAt || settings.policyVersion !== POLICY_VERSION) {
      throw httpError(403, 'Your school administrator must explicitly enable AI assistance after reviewing the free-tier data-use notice.');
    }
    return settings;
  }

  async function assertClassAccess(user, classId) {
    const classRow = await queryOne(
      'select id, name, level from classes where school_id = $1 and id = $2',
      [schoolId(), classId]
    );
    if (!classRow) throw httpError(404, 'Class not found.');
    if (!(await canViewClass(user, classId))) {
      throw httpError(403, 'This is not one of your assigned classes.');
    }
    return classRow;
  }

  async function buildAcademicContext(user, input) {
    const id = schoolId();
    await loadSchoolOptIn(id);
    const classRow = await assertClassAccess(user, input.classId);

    const student = await queryOne(
      `select s.id
         from students s
        where s.school_id = $1 and s.id = $2
          and (
            exists (
              select 1 from assessments a
               where a.school_id = $1 and a.student_id = s.id
                 and a.class_id = $3 and a.academic_year = $4 and a.term = $5
            )
            or exists (
              select 1 from student_class_history h
               where h.school_id = $1 and h.student_id = s.id
                 and h.class_id = $3 and h.academic_year = $4
            )
            or (
              s.class_id = $3 and s.status = 'Active'
              and $4 = (select academic_year from settings where school_id = $1)
            )
          )`,
      [id, input.studentId, input.classId, input.academicYear, input.term]
    );
    if (!student) throw httpError(404, 'The student has no record in this class for the selected academic period.');

    const approvalSetting = await queryOne(
      'select require_approval as required from settings where school_id = $1',
      [id]
    );
    const { rows: subjects } = await query(
      `select sub.name as subject,
              round(avg(a.total)::numeric, 1)::float as average,
              count(a.total)::int as count
         from assessments a
         join subjects sub on sub.school_id = a.school_id and sub.id = a.subject_id
        where a.school_id = $1 and a.student_id = $2 and a.class_id = $3
          and a.academic_year = $4 and a.term = $5
          and ${approvedOnly('a', '$6')}
        group by sub.name
        having count(a.total) > 0
        order by average desc, sub.name
        limit 12`,
      [id, input.studentId, input.classId, input.academicYear, input.term, Boolean(approvalSetting?.required)]
    );

    if (!subjects.length) {
      throw httpError(409, 'There are no eligible recorded subject results for this student and period. Enter or approve results first, or use the manual comment workflow.');
    }

    const totalCount = subjects.reduce((sum, item) => sum + Number(item.count), 0);
    const overallAverage = subjects.reduce((sum, item) => sum + (Number(item.average) * Number(item.count)), 0) / totalCount;
    const strongest = subjects[0];
    const weakest = subjects.at(-1);
    const subjectSummaries = subjects.map((item) => ({
      subject: item.subject,
      summary: `Recorded average: ${Number(item.average).toFixed(1)}% across ${Number(item.count)} result(s).`,
    }));

    return {
      educationLevel: classRow.level,
      classLabel: classRow.name,
      academicYear: input.academicYear,
      term: input.term,
      language: input.language,
      overallPerformance: `The weighted average across ${totalCount} recorded subject result(s) is ${overallAverage.toFixed(1)}%.`,
      subjectSummaries,
      strengths: strongest && strongest.subject !== weakest?.subject
        ? [`Highest recorded subject average: ${strongest.subject} (${Number(strongest.average).toFixed(1)}%).`]
        : [],
      improvementAreas: weakest && strongest?.subject !== weakest.subject
        ? [`Subject needing the most attention based on recorded averages: ${weakest.subject} (${Number(weakest.average).toFixed(1)}%).`]
        : [],
      tone: input.tone,
      maxWords: input.maxWords,
    };
  }

  async function reserveUsage(id, userId) {
    return transaction(async (client) => {
      const setting = (await client.query(
        'select enabled, policy_version as "policyVersion" from ai_feature_settings where school_id = $1 for update',
        [id]
      )).rows[0];
      if (!setting?.enabled || setting.policyVersion !== POLICY_VERSION) {
        throw httpError(403, 'AI assistance is not enabled under the current school privacy policy.');
      }

      const count = (await client.query(
        `select count(*)::int as count
           from ai_usage_events
          where school_id = $1
            and created_at >= date_trunc('month', now())
            and error_code <> 'GLOBAL_RATE_LIMIT'`,
        [id]
      )).rows[0]?.count || 0;
      const monthlyLimit = Math.max(1, Number(aiConfig?.monthlyLimit) || 50);
      if (Number(count) >= monthlyLimit) {
        await client.query(
          `insert into ai_usage_events
             (school_id, user_id, request_status, error_code)
           values ($1, $2, 'quota_exceeded', 'SCHOOL_MONTHLY_LIMIT')`,
          [id, userId]
        );
        return { limited: true, reason: 'SCHOOL_MONTHLY_LIMIT' };
      }

      // This transaction-local flag grants access only to the global quota
      // table. Other school tables continue to require app.tenant_id.
      await client.query("select set_config('app.ai_quota_context', 'true', true)");
      await client.query(
        "delete from ai_platform_quota_buckets where bucket_start < now() - interval '2 days'"
      );

      await client.query('savepoint ai_global_quota_reservation');
      const provider = 'gemini';
      const model = 'gemini-3.8-flash';
      const minuteLimit = Math.max(1, Number(aiConfig?.globalRequestsPerMinute) || 10);
      const dayLimit = Math.max(1, Number(aiConfig?.globalRequestsPerDay) || 100);
      const minuteReservation = await client.query(
        `insert into ai_platform_quota_buckets
           (provider, model, bucket_type, bucket_start, request_count)
         values ($1, $2, 'minute', date_trunc('minute', now()), 1)
         on conflict (provider, model, bucket_type, bucket_start) do update
           set request_count = ai_platform_quota_buckets.request_count + 1,
               updated_at = now()
         where ai_platform_quota_buckets.request_count < $3
         returning request_count`,
        [provider, model, minuteLimit]
      );
      const dayReservation = minuteReservation.rows.length ? await client.query(
        `insert into ai_platform_quota_buckets
           (provider, model, bucket_type, bucket_start, request_count)
         values ($1, $2, 'day', date_trunc('day', now()), 1)
         on conflict (provider, model, bucket_type, bucket_start) do update
           set request_count = ai_platform_quota_buckets.request_count + 1,
               updated_at = now()
         where ai_platform_quota_buckets.request_count < $3
         returning request_count`,
        [provider, model, dayLimit]
      ) : { rows: [] };

      if (!minuteReservation.rows.length || !dayReservation.rows.length) {
        await client.query('rollback to savepoint ai_global_quota_reservation');
        await client.query(
          `insert into ai_usage_events
             (school_id, user_id, request_status, error_code)
           values ($1, $2, 'quota_exceeded', 'GLOBAL_RATE_LIMIT')`,
          [id, userId]
        );
        return { limited: true, reason: 'GLOBAL_RATE_LIMIT' };
      }
      await client.query('release savepoint ai_global_quota_reservation');

      const reservation = (await client.query(
        `insert into ai_usage_events
           (school_id, user_id, request_status)
         values ($1, $2, 'blocked')
         returning id`,
        [id, userId]
      )).rows[0];
      return { usageId: reservation.id, limited: false };
    });
  }

  async function finishUsage(usageId, status, usage = null, errorCode = '') {
    await query(
      `update ai_usage_events
          set request_status = $1,
              input_tokens = $2,
              output_tokens = $3,
              error_code = $4
        where school_id = $5 and id = $6`,
      [
        status,
        Number.isInteger(usage?.promptTokenCount) ? usage.promptTokenCount : null,
        Number.isInteger(usage?.candidatesTokenCount) ? usage.candidatesTokenCount : null,
        String(errorCode || '').slice(0, 80),
        schoolId(),
        usageId,
      ]
    );
  }

  async function generateAndSaveDraft(user, input, originalDraft = null) {
    assertProviderReady();
    const id = schoolId();
    const context = await buildAcademicContext(user, input);
    const prompt = buildReportCommentPrompt(context);
    const fingerprint = createHash('sha256').update(JSON.stringify(context)).digest('hex');
    const reservation = await reserveUsage(id, user.id);
    if (reservation.limited) {
      if (reservation.reason === 'GLOBAL_RATE_LIMIT') {
        throw httpError(429, 'Nextech has reached its shared Gemini Free-tier request limit. Please try again later; manual comments remain available.');
      }
      throw httpError(429, 'Your school has reached its monthly AI draft allowance. Manual comments remain available.');
    }

    try {
      const generated = await generateText({
        systemInstruction: prompt.systemInstruction,
        prompt: prompt.prompt,
        maxOutputTokens: Math.min(800, Math.max(32, Number(aiConfig?.maxOutputTokens) || 400)),
        temperature: 0.3,
      });
      const output = z.string().trim().min(1).max(1200).safeParse(generated?.text);
      if (!output.success) {
        throw httpError(502, 'The AI provider returned a draft that failed validation. Please use manual comments or try again.', {
          code: 'AI_OUTPUT_INVALID',
        });
      }
      const draftText = output.data;
      const draft = await queryOne(
        `insert into ai_comment_drafts
           (school_id, student_id, class_id, academic_year, term, comment_type,
            draft_text, status, provider, model, prompt_version, context_fingerprint, created_by)
         values ($1, $2, $3, $4, $5, 'overall', $6, 'draft', 'gemini',
                 'gemini-3.8-flash', $7, $8, $9)
         returning id, student_id as "studentId", class_id as "classId",
                   academic_year as "academicYear", term, comment_type as "commentType",
                   draft_text as "draftText", status, prompt_version as "promptVersion",
                   created_at as "createdAt", updated_at as "updatedAt"`,
        [id, input.studentId, input.classId, input.academicYear, input.term,
          draftText, prompt.promptVersion, fingerprint, user.id]
      );
      await finishUsage(reservation.usageId, 'succeeded', generated.usage).catch(() => {});
      return { ...draft, regeneratedFrom: originalDraft?.id || null };
    } catch (error) {
      const mapped = mapProviderError(error);
      const status = mapped.status === 429 ? 'quota_exceeded' : 'failed';
      await finishUsage(reservation.usageId, status, null, mapped.details?.code || error.code || 'AI_REQUEST_FAILED')
        .catch(() => {});
      throw mapped;
    }
  }

  router.get('/settings', async (_req, res) => {
    const settings = await queryOne(
      `select enabled, policy_version as "policyVersion",
              opted_in_at as "optedInAt", opted_in_by as "optedInBy",
              updated_at as "updatedAt"
         from ai_feature_settings where school_id = $1`,
      [schoolId()]
    );
    res.json({
      enabled: Boolean(settings?.enabled),
      policyVersion: settings?.policyVersion || '',
      optedInAt: settings?.optedInAt || null,
      optedInBy: settings?.optedInBy || null,
      updatedAt: settings?.updatedAt || null,
      requiredPolicyVersion: POLICY_VERSION,
      deploymentReady: aiConfig ? Boolean(aiConfig.enabled && aiConfig.apiKey) : null,
    });
  });

  router.put('/settings', adminOnly, async (req, res) => {
    const input = optInSchema.parse(req.body);
    if (input.enabled && input.acceptedFreeTierDataUse !== true) {
      throw httpError(400, 'The school administrator must explicitly accept the Gemini Free-tier data-use notice before enabling AI.');
    }
    const id = schoolId();
    const setting = await queryOne(
      `insert into ai_feature_settings
         (school_id, enabled, policy_version, opted_in_by, opted_in_at, updated_by, updated_at)
       values ($1, $2, $3, $4, $5, $4, now())
       on conflict (school_id) do update
         set enabled = excluded.enabled,
             policy_version = excluded.policy_version,
             opted_in_by = excluded.opted_in_by,
             opted_in_at = excluded.opted_in_at,
             updated_by = excluded.updated_by,
             updated_at = now()
       returning enabled, policy_version as "policyVersion",
                 opted_in_at as "optedInAt", updated_at as "updatedAt"`,
      [id, input.enabled, input.enabled ? POLICY_VERSION : '',
        input.enabled ? req.user.id : null, input.enabled ? new Date() : null]
    );
    res.json(setting);
  });

  router.post('/report-comments/draft', async (req, res) => {
    const input = draftInputSchema.parse(req.body);
    const draft = await generateAndSaveDraft(req.user, input);
    res.status(201).json(draft);
  });

  router.get('/report-comments', async (req, res) => {
    const filters = z.object({
      studentId: idSchema.optional(),
      classId: idSchema.optional(),
    }).strict().parse(req.query);
    let sql = `select id, student_id as "studentId", class_id as "classId",
                       academic_year as "academicYear", term,
                       comment_type as "commentType", draft_text as "draftText",
                       status, prompt_version as "promptVersion",
                       created_by as "createdBy", created_at as "createdAt",
                       updated_at as "updatedAt"
                  from ai_comment_drafts
                 where school_id = $1`;
    const params = [schoolId()];
    if (filters.studentId) {
      params.push(filters.studentId);
      sql += ` and student_id = $${params.length}`;
    }
    if (filters.classId) {
      params.push(filters.classId);
      sql += ` and class_id = $${params.length}`;
    }
    if (req.user.role !== 'admin') {
      params.push(req.user.id);
      sql += ` and created_by = $${params.length}`;
    }
    sql += ' order by created_at desc limit 50';
    const { rows } = await query(sql, params);
    const accessible = [];
    for (const row of rows) {
      if (await canViewClass(req.user, row.classId)) accessible.push(row);
    }
    res.json({ data: accessible });
  });

  router.get('/report-comments/:draftId', async (req, res) => {
    const { draftId } = z.object({ draftId: idSchema }).parse(req.params);
    const draft = await queryOne(
      `select id, student_id as "studentId", class_id as "classId",
              academic_year as "academicYear", term, comment_type as "commentType",
              draft_text as "draftText", status, prompt_version as "promptVersion",
              created_by as "createdBy", created_at as "createdAt",
              updated_at as "updatedAt"
         from ai_comment_drafts
        where school_id = $1 and id = $2`,
      [schoolId(), draftId]
    );
    if (!draft) throw httpError(404, 'AI comment draft not found.');
    if (!(await canViewClass(req.user, draft.classId))) throw httpError(403, 'This is not one of your assigned classes.');
    if (req.user.role !== 'admin' && draft.createdBy !== req.user.id) throw httpError(403, 'You can only access drafts you created.');
    res.json(draft);
  });

  router.put('/report-comments/:draftId', async (req, res) => {
    const { draftId } = z.object({ draftId: idSchema }).parse(req.params);
    const input = editDraftSchema.parse(req.body);
    const existing = await queryOne(
      'select id, class_id as "classId", created_by as "createdBy", status from ai_comment_drafts where school_id = $1 and id = $2',
      [schoolId(), draftId]
    );
    if (!existing) throw httpError(404, 'AI comment draft not found.');
    if (!(await canViewClass(req.user, existing.classId))) throw httpError(403, 'This is not one of your assigned classes.');
    if (req.user.role !== 'admin' && existing.createdBy !== req.user.id) throw httpError(403, 'You can only edit drafts you created.');
    if (existing.status !== 'draft') throw httpError(409, 'Only an unapproved draft can be edited.');
    const updated = await queryOne(
      `update ai_comment_drafts
          set draft_text = $1, updated_at = now()
        where school_id = $2 and id = $3 and status = 'draft'
        returning id, draft_text as "draftText", status, updated_at as "updatedAt"`,
      [input.draftText, schoolId(), draftId]
    );
    res.json(updated);
  });

  router.post('/report-comments/:draftId/regenerate', async (req, res) => {
    const { draftId } = z.object({ draftId: idSchema }).parse(req.params);
    const existing = await queryOne(
      `select id, student_id as "studentId", class_id as "classId",
              academic_year as "academicYear", term, status, created_by as "createdBy"
         from ai_comment_drafts where school_id = $1 and id = $2`,
      [schoolId(), draftId]
    );
    if (!existing) throw httpError(404, 'AI comment draft not found.');
    if (!(await canViewClass(req.user, existing.classId))) throw httpError(403, 'This is not one of your assigned classes.');
    if (req.user.role !== 'admin' && existing.createdBy !== req.user.id) throw httpError(403, 'You can only regenerate drafts you created.');
    if (existing.status !== 'draft') throw httpError(409, 'Only an unapproved draft can be regenerated.');
    const input = draftInputSchema.parse({
      studentId: existing.studentId,
      classId: existing.classId,
      academicYear: existing.academicYear,
      term: existing.term,
    });
    const draft = await generateAndSaveDraft(req.user, input, existing);
    res.status(201).json(draft);
  });

  router.post('/report-comments/:draftId/approve', async (req, res) => {
    const { draftId } = z.object({ draftId: idSchema }).parse(req.params);
    const input = approveDraftSchema.parse(req.body);
    const existing = await queryOne(
      `select id, student_id as "studentId", class_id as "classId",
              academic_year as "academicYear", term,
              created_by as "createdBy", draft_text as "draftText", status
         from ai_comment_drafts where school_id = $1 and id = $2`,
      [schoolId(), draftId]
    );
    if (!existing) throw httpError(404, 'AI comment draft not found.');
    if (!(await canViewClass(req.user, existing.classId))) throw httpError(403, 'This is not one of your assigned classes.');
    if (req.user.role !== 'admin' && existing.createdBy !== req.user.id) throw httpError(403, 'You can only approve drafts you created.');
    if (existing.status !== 'draft') throw httpError(409, 'Only an unapproved draft can be approved.');

    const approved = await transaction(async (client) => {
      const locked = (await client.query(
        'select id, status, student_id, class_id, academic_year, term from ai_comment_drafts where school_id = $1 and id = $2 for update',
        [schoolId(), draftId]
      )).rows[0];
      if (!locked || locked.status !== 'draft') throw httpError(409, 'This draft has already been approved or discarded.');
      const approval = (await client.query(
        `insert into ai_comment_approvals
           (school_id, draft_id, final_text, approved_by, edited)
         values ($1, $2, $3, $4, $5)
         returning id, final_text as "finalText", approved_by as "approvedBy",
                   approved_at as "approvedAt", edited`,
        [schoolId(), draftId, input.finalText, req.user.id, input.finalText !== existing.draftText]
      )).rows[0];
      await client.query(
        `insert into report_head_teacher_comments
           (school_id, student_id, class_id, academic_year, term, comment, updated_by)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (school_id, student_id, class_id, academic_year, term) do update
           set comment = excluded.comment,
               updated_by = excluded.updated_by,
               updated_at = now()`,
        [schoolId(), locked.student_id, locked.class_id, locked.academic_year,
          locked.term, input.finalText, req.user.id]
      );
      await client.query(
        `delete from report_card_verification_tokens
          where school_id = $1 and student_id = $2 and class_id = $3
            and academic_year = $4 and term = $5`,
        [schoolId(), locked.student_id, locked.class_id, locked.academic_year, locked.term]
      );
      await client.query(
        `update ai_comment_drafts set status = 'approved', updated_at = now()
          where school_id = $1 and id = $2`,
        [schoolId(), draftId]
      );
      return approval;
    });
    res.json({ draftId, status: 'approved', approval: approved, reportCardUpdated: true });
  });

  router.delete('/report-comments/:draftId', async (req, res) => {
    const { draftId } = z.object({ draftId: idSchema }).parse(req.params);
    const existing = await queryOne(
      'select id, class_id as "classId", created_by as "createdBy", status from ai_comment_drafts where school_id = $1 and id = $2',
      [schoolId(), draftId]
    );
    if (!existing) throw httpError(404, 'AI comment draft not found.');
    if (!(await canViewClass(req.user, existing.classId))) throw httpError(403, 'This is not one of your assigned classes.');
    if (req.user.role !== 'admin' && existing.createdBy !== req.user.id) throw httpError(403, 'You can only discard drafts you created.');
    if (existing.status !== 'draft') throw httpError(409, 'Only an unapproved draft can be discarded.');
    await query(
      `update ai_comment_drafts set status = 'discarded', updated_at = now()
        where school_id = $1 and id = $2 and status = 'draft'`,
      [schoolId(), draftId]
    );
    res.json({ id: draftId, status: 'discarded' });
  });

  return router;
}

export default createAiRouter();
