import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { query, queryOne, transaction } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { SqlFilter, getPagination } from '../utils/filters.js';
import { generateSchoolCode, isValidSchoolCode, normalizeSchoolCode } from '../utils/schoolCode.js';

const router = Router();

// Platform school registry and provisioning. Billing and lifecycle mutations
// remain separate milestones with dedicated audit controls.
const provisionSchema = z.object({
  name: z.string().trim().min(2).max(160),
  schoolCode: z.string().trim().optional(),
  academicYear: z.string().trim().min(4).max(20),
  address: z.string().trim().max(500).default(''),
  principal: z.string().trim().max(160).default('The Principal'),
  adminName: z.string().trim().min(2).max(160),
  adminEmail: z.string().trim().email().transform((value) => value.toLowerCase()),
  adminPassword: z.string().min(12).max(128),
});

router.post('/schools', async (req, res) => {
  const input = provisionSchema.parse(req.body);
  const schoolCode = input.schoolCode
    ? normalizeSchoolCode(input.schoolCode)
    : generateSchoolCode();

  if (!isValidSchoolCode(schoolCode)) {
    throw httpError(400, 'School code must use the format NXT-XXXXXX.');
  }

  const passwordHash = await bcrypt.hash(input.adminPassword, 12);
  const created = await transaction(async (client) => {
    const school = (await client.query(
      `insert into schools (name, school_code, status)
       values ($1, $2, 'active')
       returning id, name, school_code as "schoolCode", status, created_at as "createdAt"`,
      [input.name, schoolCode]
    )).rows[0];

    // Establish the new tenant inside this transaction before touching RLS tables.
    await client.query("select set_config('app.tenant_id', $1, true)", [school.id]);

    let user = (await client.query(
      `select id, name, email, status
         from users
        where lower(email) = $1
        limit 1
        for update`,
      [input.adminEmail]
    )).rows[0];

    if (user && user.status !== 'active') {
      throw httpError(409, 'The administrator email belongs to a disabled global account.');
    }

    if (user) {
      const platformAccount = await client.query(
        'select user_id from platform_admins where user_id = $1 and status = \'active\'',
        [user.id]
      );
      if (platformAccount.rowCount) {
        throw httpError(409, 'A platform administrator identity cannot be assigned as a school administrator.');
      }
      const membership = await client.query(
        'select id from school_memberships where school_id = $1 and user_id = $2',
        [school.id, user.id]
      );
      if (membership.rowCount) throw httpError(409, 'This administrator already has a membership in the new school.');
    } else {
      user = (await client.query(
        `insert into users (role, name, email, password_hash, status)
         values ('admin', $1, $2, $3, 'active')
         returning id, name, email, status`,
        [input.adminName, input.adminEmail, passwordHash]
      )).rows[0];
    }

    const membership = (await client.query(
      `insert into school_memberships (school_id, user_id, role, status)
       values ($1, $2, 'school_admin', 'active')
       returning id`,
      [school.id, user.id]
    )).rows[0];

    await client.query(
      `insert into settings (school_id, school_name, address, academic_year, principal)
       values ($1, $2, $3, $4, $5)`,
      [school.id, input.name, input.address, input.academicYear, input.principal]
    );

    await client.query(
      `insert into school_code_history (school_id, previous_code, new_code, changed_by, reason)
       values ($1, null, $2, $3, 'Initial school provisioning')`,
      [school.id, schoolCode, req.user.id]
    );

    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'school.provisioned', 'school', $2, $3::jsonb)`,
      [req.user.id, school.id, JSON.stringify({ schoolCode, administratorEmail: user.email })]
    );

    return { school, administrator: { id: user.id, name: user.name, email: user.email }, membershipId: membership.id };
  });

  res.status(201).json(created);
});

router.get('/schools', async (req, res) => {
  const { page, limit, offset } = getPagination(req, 50);
  const input = z.object({
    q: z.string().trim().max(120).optional(),
    status: z.enum(['active', 'suspended', 'archived']).optional(),
  }).parse(req.query);
  const filter = new SqlFilter();

  if (input.q) filter.add('(name ilike ? or school_code ilike ?)', `%${input.q}%`, `%${input.q}%`);
  if (input.status) filter.add('status = ?', input.status);

  const count = await queryOne(
    `select count(*)::int as total from schools ${filter.where}`,
    filter.params
  );
  const { rows } = await query(
    `select id, name, school_code as "schoolCode", status,
            created_at as "createdAt", updated_at as "updatedAt"
       from schools
       ${filter.where}
      order by created_at desc, name
      limit ${limit} offset ${offset}`,
    filter.params
  );

  res.json({ data: rows, total: count.total, page, limit });
});

const featureSchema = z.object({
  featureKey: z.string().trim().regex(/^[a-z][a-z0-9_]{1,79}$/),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).default(''),
  pricePerTerm: z.number().finite().min(0).max(100000000),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default('NGN'),
  isActive: z.boolean().default(true),
});

router.get('/features', async (_req, res) => {
  const { rows } = await query(
    `select id, feature_key as "featureKey", name, description,
            price_per_term::float as "pricePerTerm", currency,
            is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
       from saas_features
      order by name`
  );
  res.json({ data: rows });
});

router.post('/features', async (req, res) => {
  const input = featureSchema.parse(req.body);
  const feature = await transaction(async (client) => {
    const result = await client.query(
      `insert into saas_features
         (feature_key, name, description, price_per_term, currency, is_active, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7, $7)
       returning id, feature_key as "featureKey", name, description,
                 price_per_term::float as "pricePerTerm", currency, is_active as "isActive"`,
      [input.featureKey, input.name, input.description, input.pricePerTerm, input.currency, input.isActive, req.user.id]
    );
    const row = result.rows[0];
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'feature.created', 'feature', $2, $3::jsonb)`,
      [req.user.id, row.id, JSON.stringify(input)]
    );
    return row;
  });
  res.status(201).json(feature);
});

router.put('/features/:featureId', async (req, res) => {
  const { featureId } = z.object({ featureId: z.string().uuid() }).parse(req.params);
  const input = featureSchema.parse(req.body);
  const feature = await transaction(async (client) => {
    const result = await client.query(
      `update saas_features
          set feature_key = $1, name = $2, description = $3,
              price_per_term = $4, currency = $5, is_active = $6,
              updated_by = $7, updated_at = now()
        where id = $8
        returning id, feature_key as "featureKey", name, description,
                  price_per_term::float as "pricePerTerm", currency, is_active as "isActive"`,
      [input.featureKey, input.name, input.description, input.pricePerTerm, input.currency, input.isActive, req.user.id, featureId]
    );
    if (!result.rowCount) throw httpError(404, 'Feature not found.');
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'feature.updated', 'feature', $2, $3::jsonb)`,
      [req.user.id, featureId, JSON.stringify(input)]
    );
    return result.rows[0];
  });
  res.json(feature);
});

router.patch('/schools/:schoolId/status', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const input = z.object({
    status: z.enum(['active', 'suspended', 'archived']),
    reason: z.string().trim().min(3).max(300),
  }).parse(req.body);

  const updated = await transaction(async (client) => {
    const result = await client.query(
      `update schools
          set status = $1, updated_at = now()
        where id = $2
        returning id, name, school_code as "schoolCode", status, updated_at as "updatedAt"`,
      [input.status, schoolId]
    );
    if (!result.rowCount) throw httpError(404, 'School not found.');
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'school.status_changed', 'school', $2, $3::jsonb)`,
      [req.user.id, schoolId, JSON.stringify({ status: input.status, reason: input.reason })]
    );
    return result.rows[0];
  });

  res.json({ ...updated, reason: input.reason, changedBy: req.user.id });
});

router.post('/schools/:schoolId/rotate-code', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const input = z.object({
    schoolCode: z.string().trim().optional(),
    reason: z.string().trim().min(3).max(300),
  }).parse(req.body || {});
  const nextCode = input.schoolCode
    ? normalizeSchoolCode(input.schoolCode)
    : generateSchoolCode();

  if (!isValidSchoolCode(nextCode)) {
    throw httpError(400, 'School code must use the format NXT-XXXXXX.');
  }

  const updated = await transaction(async (client) => {
    const current = (await client.query(
      'select id, school_code from schools where id = $1 for update',
      [schoolId]
    )).rows[0];
    if (!current) throw httpError(404, 'School not found.');
    if (current.school_code === nextCode) {
      throw httpError(409, 'The new school code must be different from the current code.');
    }

    const result = await client.query(
      `update schools set school_code = $1, updated_at = now()
        where id = $2
        returning id, name, school_code as "schoolCode", status`,
      [nextCode, schoolId]
    );

    await client.query(
      `insert into school_code_history (school_id, previous_code, new_code, changed_by, reason)
       values ($1, $2, $3, $4, $5)`,
      [schoolId, current.school_code, nextCode, req.user.id, input.reason]
    );

    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'school.code_rotated', 'school', $2, $3::jsonb)`,
      [req.user.id, schoolId, JSON.stringify({ previousCode: current.school_code, newCode: nextCode, reason: input.reason })]
    );

    return result.rows[0];
  });

  res.json(updated);
});

router.get('/schools/:schoolId', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const school = await queryOne(
    `select id, name, school_code as "schoolCode", status,
            created_at as "createdAt", updated_at as "updatedAt"
       from schools
      where id = $1`,
    [schoolId]
  );
  if (!school) throw httpError(404, 'School not found.');

  const counts = await queryOne(
    `select count(*)::int as memberships,
            count(*) filter (where role = 'school_admin' and status = 'active')::int as "activeAdmins",
            count(*) filter (where role = 'teacher' and status = 'active')::int as "activeTeachers"
       from school_memberships
      where school_id = $1`,
    [schoolId]
  );

  res.json({ ...school, counts });
});

router.get('/audit-logs', async (req, res) => {
  const { page, limit, offset } = getPagination(req, 50);
  const filter = new SqlFilter();
  const input = z.object({
    entityType: z.string().trim().max(80).optional(),
    action: z.string().trim().max(100).optional(),
  }).parse(req.query);
  if (input.entityType) filter.add('entity_type = ?', input.entityType);
  if (input.action) filter.add('action = ?', input.action);

  const count = await queryOne(
    `select count(*)::int as total from platform_audit_logs ${filter.where}`,
    filter.params
  );
  const { rows } = await query(
    `select id, actor_user_id as "actorUserId", action, entity_type as "entityType",
            entity_id as "entityId", details, created_at as "createdAt"
       from platform_audit_logs
       ${filter.where}
      order by created_at desc
      limit ${limit} offset ${offset}`,
    filter.params
  );
  res.json({ data: rows, total: count.total, page, limit });
});

router.get('/schools/:schoolId/code-history', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const school = await queryOne('select id from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const { rows } = await query(
    `select id, previous_code as "previousCode", new_code as "newCode",
            changed_by as "changedBy", reason, created_at as "createdAt"
       from school_code_history
      where school_id = $1
      order by created_at desc`,
    [schoolId]
  );

  res.json({ data: rows });
});

export default router;
