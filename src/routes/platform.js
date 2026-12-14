import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { query as defaultQuery, queryOne as defaultQueryOne, transaction as defaultTransaction, runWithTenantContext as defaultRunWithTenantContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { SqlFilter, getPagination } from '../utils/filters.js';
import { generateSchoolCode, isValidSchoolCode, normalizeSchoolCode } from '../utils/schoolCode.js';
import { amountsMatchToMinorUnit, toMinorUnits } from '../utils/money.js';
import { normalizeHostname } from '../utils/schoolDomain.js';

export function createPlatformRouter(dependencies = {}) {
  const {
    query = defaultQuery,
    queryOne = defaultQueryOne,
    transaction = defaultTransaction,
    runWithTenantContext = defaultRunWithTenantContext,
  } = dependencies;
  const router = Router();

// Platform school registry, provisioning, lifecycle, feature catalog, and
// payment review APIs. All write operations record platform audit events.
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
    const duplicateCode = await client.query(
      'select id from schools where upper(school_code) = $1',
      [schoolCode]
    );
    if (duplicateCode.rowCount) throw httpError(409, 'This school code is already assigned.');

    const school = (await client.query(
      `insert into schools (name, school_code, status)
       values ($1, $2, 'active')
       returning id, name, school_code as "schoolCode", status, created_at as "createdAt"`,
      [input.name, schoolCode]
    )).rows[0];

    // Establish the new tenant inside this transaction before touching RLS tables.
import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { query as defaultQuery, queryOne as defaultQueryOne, transaction as defaultTransaction, runWithTenantContext as defaultRunWithTenantContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { SqlFilter, getPagination } from '../utils/filters.js';
import { generateSchoolCode, isValidSchoolCode, normalizeSchoolCode } from '../utils/schoolCode.js';
import { amountsMatchToMinorUnit, toMinorUnits } from '../utils/money.js';
import { normalizeHostname } from '../utils/schoolDomain.js';

export function createPlatformRouter(dependencies = {}) {
  const {
    query = defaultQuery,
    queryOne = defaultQueryOne,
    transaction = defaultTransaction,
    runWithTenantContext = defaultRunWithTenantContext,
  } = dependencies;
  const router = Router();

// Platform school registry, provisioning, lifecycle, feature catalog, and
// payment review APIs. All write operations record platform audit events.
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
    const duplicateCode = await client.query(
      'select id from schools where upper(school_code) = $1',
      [schoolCode]
    );
    if (duplicateCode.rowCount) throw httpError(409, 'This school code is already assigned.');

    const school = (await client.query(
      `insert into schools (name, school_code, status)
       values ($1, $2, 'active')
       returning id, name, school_code as "schoolCode", status, created_at as "createdAt"`,
      [input.name, schoolCode]
    )).rows[0];

    // Establish the new tenant inside this transaction before touching RLS tables.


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

// School domains are registered by platform administrators. A domain stays
// unusable for login/CORS until an administrator has verified ownership.
router.get('/schools/:schoolId/domains', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const school = await queryOne('select id from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const { rows } = await query(
    `select id, hostname, domain_kind as "domainKind",
            verification_status as "verificationStatus", status,
            is_primary as "isPrimary", verification_token as "verificationToken",
            verified_at as "verifiedAt", created_at as "createdAt"
       from school_domains
      where school_id = $1
      order by is_primary desc, created_at asc`,
    [schoolId]
  );
  res.json({ data: rows });
});

router.post('/schools/:schoolId/domains', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const input = z.object({
    hostname: z.string().trim().min(4).max(253),
    domainKind: z.enum(['platform_subdomain', 'custom']).default('custom'),
  }).parse(req.body);
  const hostname = normalizeHostname(input.hostname);
  if (!hostname) throw httpError(400, 'Enter a valid hostname without a protocol, path, port, or spaces.');

  const school = await queryOne('select id, name from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const created = await transaction(async (client) => {
    const result = await client.query(
      `insert into school_domains (school_id, hostname, domain_kind)
       values ($1, $2, $3)
       returning id, hostname, domain_kind as "domainKind",
                 verification_status as "verificationStatus", status,
                 is_primary as "isPrimary", verification_token as "verificationToken",
                 created_at as "createdAt"`,
      [schoolId, hostname, input.domainKind]
    );
    const domain = result.rows[0];
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'school.domain_added', 'school_domain', $2, $3::jsonb)`,
      [req.user.id, domain.id, JSON.stringify({ schoolId, hostname, domainKind: input.domainKind })]
    );
    return domain;
  });

  res.status(201).json({
    ...created,
    verificationInstructions: {
      recordType: 'TXT',
      recordName: `_nextech-verify.${hostname}`,
      recordValue: created.verificationToken,
      note: 'Add this DNS TXT record, verify it externally, then mark the domain verified in the platform administration workflow.',
    },
  });
});

router.patch('/schools/:schoolId/domains/:domainId', async (req, res) => {
  const { schoolId, domainId } = z.object({
    schoolId: z.string().uuid(),
    domainId: z.string().uuid(),
  }).parse(req.params);
  const input = z.object({
    status: z.enum(['active', 'disabled']).optional(),
    verificationStatus: z.enum(['pending', 'verified', 'rejected']).optional(),
    isPrimary: z.boolean().optional(),
    reason: z.string().trim().min(5).max(300),
  }).refine((value) => value.status !== undefined || value.verificationStatus !== undefined || value.isPrimary !== undefined, {
    message: 'Provide at least one domain change.',
  }).parse(req.body);

  const updated = await transaction(async (client) => {
    const current = (await client.query(
      'select id, hostname, verification_status, status from school_domains where school_id = $1 and id = $2 for update',
      [schoolId, domainId]
    )).rows[0];
    if (!current) throw httpError(404, 'School domain not found.');

    const nextStatus = input.status ?? current.status;
    const nextVerificationStatus = input.verificationStatus ?? current.verification_status;
    if (input.isPrimary && (nextStatus !== 'active' || nextVerificationStatus !== 'verified')) {
      throw httpError(409, 'Only an active, verified domain can be the primary school domain.');
    }

    if (input.isPrimary) {
      await client.query('update school_domains set is_primary = false where school_id = $1', [schoolId]);
    }
    const result = await client.query(
      `update school_domains
          set status = coalesce($1, status),
              verification_status = coalesce($2, verification_status),
              is_primary = case
                when $1 = 'disabled' or $2 = 'rejected' then false
                else coalesce($3, is_primary)
              end,
              verified_at = case when $2 = 'verified' then now()
                                 when $2 = 'rejected' then null
                                 else verified_at end,
              updated_at = now()
        where school_id = $4 and id = $5
        returning id, hostname, domain_kind as "domainKind",
                  verification_status as "verificationStatus", status,
                  is_primary as "isPrimary", verified_at as "verifiedAt"`,
      [input.status ?? null, input.verificationStatus ?? null, input.isPrimary ?? null, schoolId, domainId]
    );
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'school.domain_updated', 'school_domain', $2, $3::jsonb)`,
      [req.user.id, domainId, JSON.stringify({
        schoolId, hostname: current.hostname, reason: input.reason,
        previousStatus: current.status, previousVerificationStatus: current.verification_status,
        status: input.status ?? current.status,
        verificationStatus: input.verificationStatus ?? current.verification_status,
        isPrimary: input.isPrimary ?? undefined,
      })]
    );
    return result.rows[0];
  });

  res.json(updated);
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
  pricePerTerm: z.number().finite().min(0).max(100000000).refine(
    (value) => {
      try {
        toMinorUnits(value);
        return true;
      } catch {
        return false;
      }
    },
    'Feature prices must have no more than two decimal places.'
  ),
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
    const previous = (await client.query(
      `select feature_key as "featureKey", name, description,
              price_per_term::float as "pricePerTerm", currency, is_active as "isActive"
         from saas_features
        where id = $1
        for update`,
      [featureId]
    )).rows[0];
    if (!previous) throw httpError(404, 'Feature not found.');
    if (input.featureKey !== previous.featureKey) {
      throw httpError(409, 'Feature keys are immutable. Create a new catalogue entry to introduce a different entitlement key.');
    }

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
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'feature.updated', 'feature', $2, $3::jsonb)`,
      [req.user.id, featureId, JSON.stringify({ previous, updated: input })]
    );
    return result.rows[0];
  });
  res.json(feature);
});

const tierUpdateSchema = z.object({
  pricePerStudentKobo: z.number().int().safe().min(0).max(1000000000000).optional(),
  minimumInvoiceKobo: z.number().int().safe().min(0).max(1000000000000).optional(),
  isAvailable: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one tier setting must be supplied.');

router.get('/tiers', async (_req, res) => {
  const { rows } = await query(
    `select id, code, name,
            price_per_student_kobo as "pricePerStudentKobo",
            minimum_invoice_kobo as "minimumInvoiceKobo",
            currency, is_available as "isAvailable", sort_order as "sortOrder"
       from tiers
      order by sort_order`
  );
  res.json({ data: rows });
});

router.patch('/tiers/:id', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const input = tierUpdateSchema.parse(req.body || {});

  const updated = await transaction(async (client) => {
    const previous = (await client.query(
      `select id, code, name, price_per_student_kobo as "pricePerStudentKobo",
              minimum_invoice_kobo as "minimumInvoiceKobo",
              is_available as "isAvailable"
         from tiers
        where id = $1
        for update`,
      [id]
    )).rows[0];
    if (!previous) throw httpError(404, 'Subscription tier not found.');
    if (previous.code === 'tier_3' && input.isAvailable === true) {
      throw httpError(409, 'Tier 3 is Coming soon and cannot be enabled for the MVP.');
    }

    const next = {
      pricePerStudentKobo: input.pricePerStudentKobo ?? Number(previous.pricePerStudentKobo),
      minimumInvoiceKobo: input.minimumInvoiceKobo ?? Number(previous.minimumInvoiceKobo),
      isAvailable: previous.code === 'tier_3' ? false : (input.isAvailable ?? previous.isAvailable),
    };
    const result = await client.query(
      `update tiers
          set price_per_student_kobo = $1,
              minimum_invoice_kobo = $2,
              is_available = $3,
              updated_at = now()
        where id = $4
        returning id, code, name,
                  price_per_student_kobo as "pricePerStudentKobo",
                  minimum_invoice_kobo as "minimumInvoiceKobo",
                  currency, is_available as "isAvailable", sort_order as "sortOrder"`,
      [next.pricePerStudentKobo, next.minimumInvoiceKobo, next.isAvailable, id]
    );
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'tier.updated', 'tier', $2, $3::jsonb)`,
      [req.user.id, id, JSON.stringify({ previous, updated: next })]
    );
    return result.rows[0];
  });

  res.json(updated);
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
    const duplicateCode = await client.query(
      'select id from schools where upper(school_code) = $1 and id <> $2',
      [nextCode, schoolId]
    );
    if (duplicateCode.rowCount) throw httpError(409, 'This school code is already assigned.');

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

router.get('/schools/:schoolId/memberships', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const { page, limit, offset } = getPagination(req, 50);
  const input = z.object({
    role: z.enum(['school_admin', 'teacher', 'academic_coordinator']).optional(),
    status: z.enum(['active', 'disabled', 'invited']).optional(),
  }).parse(req.query);
  const school = await queryOne('select id from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const filter = new SqlFilter();
  filter.add('sm.school_id = ?', schoolId);
  if (input.role) filter.add('sm.role = ?', input.role);
  if (input.status) filter.add('sm.status = ?', input.status);

  const count = await queryOne(
    `select count(*)::int as total
       from school_memberships sm
      join users u on u.id = sm.user_id
      ${filter.where}`,
    filter.params
  );
  const { rows } = await query(
    `select sm.id as "membershipId", sm.user_id as "userId",
            u.name, u.email, sm.role, sm.status,
            sm.created_at as "createdAt"
       from school_memberships sm
       join users u on u.id = sm.user_id
       ${filter.where}
      order by sm.created_at desc, u.name
      limit ${limit} offset ${offset}`,
    filter.params
  );
  res.json({ data: rows, total: count.total, page, limit });
});

router.patch('/schools/:schoolId/memberships/:membershipId/status', async (req, res) => {
  const { schoolId, membershipId } = z.object({
    schoolId: z.string().uuid(),
    membershipId: z.string().uuid(),
  }).parse(req.params);
  const input = z.object({
    status: z.enum(['active', 'disabled', 'invited']),
    reason: z.string().trim().min(3).max(300),
  }).parse(req.body);

  const updated = await transaction(async (client) => {
    const membership = (await client.query(
      `select id, user_id, role, status
         from school_memberships
        where school_id = $1 and id = $2
        for update`,
      [schoolId, membershipId]
    )).rows[0];
    if (!membership) throw httpError(404, 'School membership not found.');

    if (membership.role === 'school_admin' && membership.status === 'active' && input.status !== 'active') {
      const activeAdmins = await client.query(
        `select count(*)::int as total
           from school_memberships
          where school_id = $1 and role = 'school_admin' and status = 'active'`,
        [schoolId]
      );
      if (Number(activeAdmins.rows[0]?.total || 0) <= 1) {
        throw httpError(409, 'A school must retain at least one active school administrator.');
      }
    }

    const result = await client.query(
      `update school_memberships
          set status = $1, updated_at = now()
        where school_id = $2 and id = $3
        returning id as "membershipId", user_id as "userId", role, status`,
      [input.status, schoolId, membershipId]
    );
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'school.membership_status_changed', 'school_membership', $2, $3::jsonb)`,
      [req.user.id, membershipId, JSON.stringify({
        schoolId, userId: membership.user_id, role: membership.role,
        previousStatus: membership.status, status: input.status, reason: input.reason,
      })]
    );
    return result.rows[0];
  });
  res.json({ ...updated, reason: input.reason });
});

router.get('/schools/:schoolId/feature-orders', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const school = await queryOne('select id from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const result = await runWithTenantContext(schoolId, async () => {
    const { rows } = await query(
      `select id, academic_year as "academicYear", term, revision, status, currency,
              subtotal::float as subtotal, total::float as total,
              amount_paid::float as "amountPaid", payment_reference as "paymentReference",
              payment_evidence_url as "paymentEvidenceUrl", submitted_at as "submittedAt",
              reviewed_at as "reviewedAt", review_note as "reviewNote"
         from school_feature_orders
        where school_id = $1
        order by submitted_at desc nulls last, created_at desc`,
      [schoolId]
    );
    const orders = [];
    for (const order of rows) {
      const { rows: items } = await query(
        `select feature_key_snapshot as "featureKey",
                feature_name_snapshot as "featureName",
                price_per_term_snapshot::float as "pricePerTerm", currency
           from school_feature_order_items
          where school_id = $1 and order_id = $2
          order by feature_name_snapshot`,
        [schoolId, order.id]
      );
      orders.push({ ...order, items });
    }
    return orders;
  });

  res.json({ data: result });
});

router.post('/schools/:schoolId/feature-orders/:orderId/decision', async (req, res) => {
  const { schoolId, orderId } = z.object({
    schoolId: z.string().uuid(),
    orderId: z.string().uuid(),
  }).parse(req.params);
  const input = z.object({
    decision: z.enum(['approve', 'reject']),
    note: z.string().trim().max(500).default(''),
    expiresAt: z.string().date().optional(),
  }).superRefine((value, ctx) => {
    if (value.decision === 'approve' && !value.expiresAt) {
      ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'Set the feature access expiry date when approving payment.' });
    } else if (value.decision === 'approve' && value.expiresAt &&
      new Date(`${value.expiresAt}T23:59:59.999Z`).getTime() <= Date.now()) {
      ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'The feature access expiry date must be in the future.' });
    }
    if (value.decision === 'reject' && value.note.length < 3) {
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'Provide a reason when rejecting a payment.' });
    }
  }).parse(req.body);

  const school = await queryOne('select id from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const result = await runWithTenantContext(schoolId, async () => transaction(async (client) => {
    const order = (await client.query(
      `select id, academic_year, term, status, total, amount_paid, currency
         from school_feature_orders
        where school_id = $1 and id = $2
        for update`,
      [schoolId, orderId]
    )).rows[0];
    if (!order) throw httpError(404, 'Feature order not found.');
    if (order.status !== 'pending_review') {
      throw httpError(409, 'Only a payment submission awaiting review can be approved or rejected.');
    }

    if (input.decision === 'approve') {
      if (!amountsMatchToMinorUnit(order.total, order.amount_paid)) {
        throw httpError(409, 'The recorded payment amount does not match the order total.');
      }
      const { rows: items } = await client.query(
        `select oi.id, oi.feature_id, oi.feature_key_snapshot, oi.feature_name_snapshot,
                oi.price_per_term_snapshot, oi.currency, f.is_active as "featureActive"
           from school_feature_order_items oi
           join saas_features f on f.id = oi.feature_id
          where oi.school_id = $1 and oi.order_id = $2
          order by oi.feature_name_snapshot`,
        [schoolId, orderId]
      );
      if (!items.length) throw httpError(409, 'This order has no feature items.');
      if (items.some((item) => !item.featureActive)) {
        throw httpError(409, 'A selected feature is no longer active. Reject this order so the school can submit a revised selection.');
      }

      await client.query(
        `update school_feature_orders
            set status = 'approved', reviewed_by = $1, reviewed_at = now(),
                review_note = $2, updated_at = now()
          where school_id = $3 and id = $4`,
        [req.user.id, input.note, schoolId, orderId]
      );

      for (const item of items) {
        await client.query(
          `insert into school_feature_subscriptions
             (school_id, feature_id, order_id, order_item_id, academic_year, term,
              feature_key_snapshot, feature_name_snapshot, price_per_term_snapshot,
              currency, status, starts_at, expires_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active', now(), ($11::date + interval '1 day')::timestamptz)`,
          [schoolId, item.feature_id, orderId, item.id, order.academic_year, order.term,
            item.feature_key_snapshot, item.feature_name_snapshot, item.price_per_term_snapshot,
            item.currency, input.expiresAt]
        );
      }

      await client.query(
        `insert into school_feature_order_events
           (school_id, order_id, event_type, actor_user_id, note, details)
         values ($1, $2, 'approved', $3, $4, $5::jsonb)`,
        [schoolId, orderId, req.user.id, input.note, JSON.stringify({ expiresAt: input.expiresAt, itemCount: items.length })]
      );
    } else {
      await client.query(
        `update school_feature_orders
            set status = 'rejected', reviewed_by = $1, reviewed_at = now(),
                review_note = $2, updated_at = now()
          where school_id = $3 and id = $4`,
        [req.user.id, input.note, schoolId, orderId]
      );
      await client.query(
        `insert into school_feature_order_events
           (school_id, order_id, event_type, actor_user_id, note)
         values ($1, $2, 'rejected', $3, $4)`,
        [schoolId, orderId, req.user.id, input.note]
      );
    }

    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, $2, 'school_feature_order', $3, $4::jsonb)`,
      [req.user.id, input.decision === 'approve' ? 'feature_order.approved' : 'feature_order.rejected',
        orderId, JSON.stringify({ schoolId, note: input.note, expiresAt: input.expiresAt || null })]
    );

    return { orderId, status: input.decision === 'approve' ? 'approved' : 'rejected' };
  }));

  res.json(result);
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

  // Review public registration requests before creating a tenant.
  router.get('/school-applications', async (req, res) => {
    const input = z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional(), q: z.string().trim().max(120).optional() }).parse(req.query);
    const values = [];
    const where = [];
    if (input.status) { values.push(input.status); where.push('status = $' + values.length); }
    if (input.q) { values.push('%' + input.q + '%'); const n = values.length; where.push('(school_name ilike $' + n + ' or applicant_name ilike $' + n + ' or applicant_email ilike $' + n + ')'); }
    const result = await query(
      'select id, school_name as "schoolName", academic_year as "academicYear", address, principal, applicant_name as "applicantName", applicant_email as "applicantEmail", applicant_phone as "applicantPhone", status, review_note as "reviewNote", school_id as "schoolId", created_at as "createdAt", reviewed_at as "reviewedAt" from school_registration_applications ' + (where.length ? 'where ' + where.join(' and ') : '') + ' order by created_at desc limit 100',
      values
    );
    res.json({ data: result.rows });
  });

  router.patch('/school-applications/:applicationId/decision', async (req, res) => {
    const { applicationId } = z.object({ applicationId: z.string().uuid() }).parse(req.params);
    const input = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(500).default('') }).superRefine((value, ctx) => {
      if (value.decision === 'reject' && value.note.length < 3) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Provide a reason when rejecting an application.' });
    }).parse(req.body);
    const outcome = await transaction(async (client) => {
      const application = (await client.query('select * from school_registration_applications where id = $1 for update', [applicationId])).rows[0];
      if (!application) throw httpError(404, 'Registration application not found.');
      if (application.status !== 'pending') throw httpError(409, 'This application has already been reviewed.');
      if (input.decision === 'reject') {
        const updated = (await client.query("update school_registration_applications set status = 'rejected', review_note = $1, reviewed_by = $2, reviewed_at = now(), updated_at = now(), admin_password_hash = '' where id = $3 returning id, status, review_note as \"reviewNote\"", [input.note, req.user.id, applicationId])).rows[0];
        await client.query("insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details) values ($1, 'school.application_rejected', 'school_registration_application', $2, $3::jsonb)", [req.user.id, applicationId, JSON.stringify({ note: input.note })]);
        return { application: updated, school: null, administrator: null };
      }
      const existing = (await client.query('select id from users where lower(email) = $1 limit 1 for update', [application.applicant_email])).rows[0];
      if (existing) throw httpError(409, 'The applicant email is now in use. Resolve the account conflict before approval.');
      let school = null;
      let schoolCode = '';
      for (let attempt = 0; attempt < 8 && !school; attempt += 1) {
        schoolCode = generateSchoolCode();
        const inserted = await client.query(
          "insert into schools (name, school_code, status) values ($1, $2, 'active') on conflict do nothing returning id, name, school_code as \"schoolCode\", status, created_at as \"createdAt\"",
          [application.school_name, schoolCode]
        );
        school = inserted.rows[0] || null;
      }
      if (!school) throw httpError(503, 'A unique school code could not be generated. Please retry approval.');
  import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { query as defaultQuery, queryOne as defaultQueryOne, transaction as defaultTransaction, runWithTenantContext as defaultRunWithTenantContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { SqlFilter, getPagination } from '../utils/filters.js';
import { generateSchoolCode, isValidSchoolCode, normalizeSchoolCode } from '../utils/schoolCode.js';
import { amountsMatchToMinorUnit, toMinorUnits } from '../utils/money.js';
import { normalizeHostname } from '../utils/schoolDomain.js';

export function createPlatformRouter(dependencies = {}) {
  const {
    query = defaultQuery,
    queryOne = defaultQueryOne,
    transaction = defaultTransaction,
    runWithTenantContext = defaultRunWithTenantContext,
  } = dependencies;
  const router = Router();

// Platform school registry, provisioning, lifecycle, feature catalog, and
// payment review APIs. All write operations record platform audit events.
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
    const duplicateCode = await client.query(
      'select id from schools where upper(school_code) = $1',
      [schoolCode]
    );
    if (duplicateCode.rowCount) throw httpError(409, 'This school code is already assigned.');

    const school = (await client.query(
      `insert into schools (name, school_code, status)
       values ($1, $2, 'active')
       returning id, name, school_code as "schoolCode", status, created_at as "createdAt"`,
      [input.name, schoolCode]
    )).rows[0];

    // Establish the new tenant inside this transaction before touching RLS tables.
import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { query as defaultQuery, queryOne as defaultQueryOne, transaction as defaultTransaction, runWithTenantContext as defaultRunWithTenantContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { SqlFilter, getPagination } from '../utils/filters.js';
import { generateSchoolCode, isValidSchoolCode, normalizeSchoolCode } from '../utils/schoolCode.js';
import { amountsMatchToMinorUnit, toMinorUnits } from '../utils/money.js';
import { normalizeHostname } from '../utils/schoolDomain.js';

export function createPlatformRouter(dependencies = {}) {
  const {
    query = defaultQuery,
    queryOne = defaultQueryOne,
    transaction = defaultTransaction,
    runWithTenantContext = defaultRunWithTenantContext,
  } = dependencies;
  const router = Router();

// Platform school registry, provisioning, lifecycle, feature catalog, and
// payment review APIs. All write operations record platform audit events.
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
    const duplicateCode = await client.query(
      'select id from schools where upper(school_code) = $1',
      [schoolCode]
    );
    if (duplicateCode.rowCount) throw httpError(409, 'This school code is already assigned.');

    const school = (await client.query(
      `insert into schools (name, school_code, status)
       values ($1, $2, 'active')
       returning id, name, school_code as "schoolCode", status, created_at as "createdAt"`,
      [input.name, schoolCode]
    )).rows[0];

    // Establish the new tenant inside this transaction before touching RLS tables.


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

// School domains are registered by platform administrators. A domain stays
// unusable for login/CORS until an administrator has verified ownership.
router.get('/schools/:schoolId/domains', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const school = await queryOne('select id from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const { rows } = await query(
    `select id, hostname, domain_kind as "domainKind",
            verification_status as "verificationStatus", status,
            is_primary as "isPrimary", verification_token as "verificationToken",
            verified_at as "verifiedAt", created_at as "createdAt"
       from school_domains
      where school_id = $1
      order by is_primary desc, created_at asc`,
    [schoolId]
  );
  res.json({ data: rows });
});

router.post('/schools/:schoolId/domains', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const input = z.object({
    hostname: z.string().trim().min(4).max(253),
    domainKind: z.enum(['platform_subdomain', 'custom']).default('custom'),
  }).parse(req.body);
  const hostname = normalizeHostname(input.hostname);
  if (!hostname) throw httpError(400, 'Enter a valid hostname without a protocol, path, port, or spaces.');

  const school = await queryOne('select id, name from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const created = await transaction(async (client) => {
    const result = await client.query(
      `insert into school_domains (school_id, hostname, domain_kind)
       values ($1, $2, $3)
       returning id, hostname, domain_kind as "domainKind",
                 verification_status as "verificationStatus", status,
                 is_primary as "isPrimary", verification_token as "verificationToken",
                 created_at as "createdAt"`,
      [schoolId, hostname, input.domainKind]
    );
    const domain = result.rows[0];
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'school.domain_added', 'school_domain', $2, $3::jsonb)`,
      [req.user.id, domain.id, JSON.stringify({ schoolId, hostname, domainKind: input.domainKind })]
    );
    return domain;
  });

  res.status(201).json({
    ...created,
    verificationInstructions: {
      recordType: 'TXT',
      recordName: `_nextech-verify.${hostname}`,
      recordValue: created.verificationToken,
      note: 'Add this DNS TXT record, verify it externally, then mark the domain verified in the platform administration workflow.',
    },
  });
});

router.patch('/schools/:schoolId/domains/:domainId', async (req, res) => {
  const { schoolId, domainId } = z.object({
    schoolId: z.string().uuid(),
    domainId: z.string().uuid(),
  }).parse(req.params);
  const input = z.object({
    status: z.enum(['active', 'disabled']).optional(),
    verificationStatus: z.enum(['pending', 'verified', 'rejected']).optional(),
    isPrimary: z.boolean().optional(),
    reason: z.string().trim().min(5).max(300),
  }).refine((value) => value.status !== undefined || value.verificationStatus !== undefined || value.isPrimary !== undefined, {
    message: 'Provide at least one domain change.',
  }).parse(req.body);

  const updated = await transaction(async (client) => {
    const current = (await client.query(
      'select id, hostname, verification_status, status from school_domains where school_id = $1 and id = $2 for update',
      [schoolId, domainId]
    )).rows[0];
    if (!current) throw httpError(404, 'School domain not found.');

    const nextStatus = input.status ?? current.status;
    const nextVerificationStatus = input.verificationStatus ?? current.verification_status;
    if (input.isPrimary && (nextStatus !== 'active' || nextVerificationStatus !== 'verified')) {
      throw httpError(409, 'Only an active, verified domain can be the primary school domain.');
    }

    if (input.isPrimary) {
      await client.query('update school_domains set is_primary = false where school_id = $1', [schoolId]);
    }
    const result = await client.query(
      `update school_domains
          set status = coalesce($1, status),
              verification_status = coalesce($2, verification_status),
              is_primary = case
                when $1 = 'disabled' or $2 = 'rejected' then false
                else coalesce($3, is_primary)
              end,
              verified_at = case when $2 = 'verified' then now()
                                 when $2 = 'rejected' then null
                                 else verified_at end,
              updated_at = now()
        where school_id = $4 and id = $5
        returning id, hostname, domain_kind as "domainKind",
                  verification_status as "verificationStatus", status,
                  is_primary as "isPrimary", verified_at as "verifiedAt"`,
      [input.status ?? null, input.verificationStatus ?? null, input.isPrimary ?? null, schoolId, domainId]
    );
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'school.domain_updated', 'school_domain', $2, $3::jsonb)`,
      [req.user.id, domainId, JSON.stringify({
        schoolId, hostname: current.hostname, reason: input.reason,
        previousStatus: current.status, previousVerificationStatus: current.verification_status,
        status: input.status ?? current.status,
        verificationStatus: input.verificationStatus ?? current.verification_status,
        isPrimary: input.isPrimary ?? undefined,
      })]
    );
    return result.rows[0];
  });

  res.json(updated);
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
  pricePerTerm: z.number().finite().min(0).max(100000000).refine(
    (value) => {
      try {
        toMinorUnits(value);
        return true;
      } catch {
        return false;
      }
    },
    'Feature prices must have no more than two decimal places.'
  ),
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
    const previous = (await client.query(
      `select feature_key as "featureKey", name, description,
              price_per_term::float as "pricePerTerm", currency, is_active as "isActive"
         from saas_features
        where id = $1
        for update`,
      [featureId]
    )).rows[0];
    if (!previous) throw httpError(404, 'Feature not found.');
    if (input.featureKey !== previous.featureKey) {
      throw httpError(409, 'Feature keys are immutable. Create a new catalogue entry to introduce a different entitlement key.');
    }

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
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'feature.updated', 'feature', $2, $3::jsonb)`,
      [req.user.id, featureId, JSON.stringify({ previous, updated: input })]
    );
    return result.rows[0];
  });
  res.json(feature);
});

const tierUpdateSchema = z.object({
  pricePerStudentKobo: z.number().int().safe().min(0).max(1000000000000).optional(),
  minimumInvoiceKobo: z.number().int().safe().min(0).max(1000000000000).optional(),
  isAvailable: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one tier setting must be supplied.');

router.get('/tiers', async (_req, res) => {
  const { rows } = await query(
    `select id, code, name,
            price_per_student_kobo as "pricePerStudentKobo",
            minimum_invoice_kobo as "minimumInvoiceKobo",
            currency, is_available as "isAvailable", sort_order as "sortOrder"
       from tiers
      order by sort_order`
  );
  res.json({ data: rows });
});

router.patch('/tiers/:id', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const input = tierUpdateSchema.parse(req.body || {});

  const updated = await transaction(async (client) => {
    const previous = (await client.query(
      `select id, code, name, price_per_student_kobo as "pricePerStudentKobo",
              minimum_invoice_kobo as "minimumInvoiceKobo",
              is_available as "isAvailable"
         from tiers
        where id = $1
        for update`,
      [id]
    )).rows[0];
    if (!previous) throw httpError(404, 'Subscription tier not found.');
    if (previous.code === 'tier_3' && input.isAvailable === true) {
      throw httpError(409, 'Tier 3 is Coming soon and cannot be enabled for the MVP.');
    }

    const next = {
      pricePerStudentKobo: input.pricePerStudentKobo ?? Number(previous.pricePerStudentKobo),
      minimumInvoiceKobo: input.minimumInvoiceKobo ?? Number(previous.minimumInvoiceKobo),
      isAvailable: previous.code === 'tier_3' ? false : (input.isAvailable ?? previous.isAvailable),
    };
    const result = await client.query(
      `update tiers
          set price_per_student_kobo = $1,
              minimum_invoice_kobo = $2,
              is_available = $3,
              updated_at = now()
        where id = $4
        returning id, code, name,
                  price_per_student_kobo as "pricePerStudentKobo",
                  minimum_invoice_kobo as "minimumInvoiceKobo",
                  currency, is_available as "isAvailable", sort_order as "sortOrder"`,
      [next.pricePerStudentKobo, next.minimumInvoiceKobo, next.isAvailable, id]
    );
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'tier.updated', 'tier', $2, $3::jsonb)`,
      [req.user.id, id, JSON.stringify({ previous, updated: next })]
    );
    return result.rows[0];
  });

  res.json(updated);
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
    const duplicateCode = await client.query(
      'select id from schools where upper(school_code) = $1 and id <> $2',
      [nextCode, schoolId]
    );
    if (duplicateCode.rowCount) throw httpError(409, 'This school code is already assigned.');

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

router.get('/schools/:schoolId/memberships', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const { page, limit, offset } = getPagination(req, 50);
  const input = z.object({
    role: z.enum(['school_admin', 'teacher', 'academic_coordinator']).optional(),
    status: z.enum(['active', 'disabled', 'invited']).optional(),
  }).parse(req.query);
  const school = await queryOne('select id from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const filter = new SqlFilter();
  filter.add('sm.school_id = ?', schoolId);
  if (input.role) filter.add('sm.role = ?', input.role);
  if (input.status) filter.add('sm.status = ?', input.status);

  const count = await queryOne(
    `select count(*)::int as total
       from school_memberships sm
      join users u on u.id = sm.user_id
      ${filter.where}`,
    filter.params
  );
  const { rows } = await query(
    `select sm.id as "membershipId", sm.user_id as "userId",
            u.name, u.email, sm.role, sm.status,
            sm.created_at as "createdAt"
       from school_memberships sm
       join users u on u.id = sm.user_id
       ${filter.where}
      order by sm.created_at desc, u.name
      limit ${limit} offset ${offset}`,
    filter.params
  );
  res.json({ data: rows, total: count.total, page, limit });
});

router.patch('/schools/:schoolId/memberships/:membershipId/status', async (req, res) => {
  const { schoolId, membershipId } = z.object({
    schoolId: z.string().uuid(),
    membershipId: z.string().uuid(),
  }).parse(req.params);
  const input = z.object({
    status: z.enum(['active', 'disabled', 'invited']),
    reason: z.string().trim().min(3).max(300),
  }).parse(req.body);

  const updated = await transaction(async (client) => {
    const membership = (await client.query(
      `select id, user_id, role, status
         from school_memberships
        where school_id = $1 and id = $2
        for update`,
      [schoolId, membershipId]
    )).rows[0];
    if (!membership) throw httpError(404, 'School membership not found.');

    if (membership.role === 'school_admin' && membership.status === 'active' && input.status !== 'active') {
      const activeAdmins = await client.query(
        `select count(*)::int as total
           from school_memberships
          where school_id = $1 and role = 'school_admin' and status = 'active'`,
        [schoolId]
      );
      if (Number(activeAdmins.rows[0]?.total || 0) <= 1) {
        throw httpError(409, 'A school must retain at least one active school administrator.');
      }
    }

    const result = await client.query(
      `update school_memberships
          set status = $1, updated_at = now()
        where school_id = $2 and id = $3
        returning id as "membershipId", user_id as "userId", role, status`,
      [input.status, schoolId, membershipId]
    );
    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'school.membership_status_changed', 'school_membership', $2, $3::jsonb)`,
      [req.user.id, membershipId, JSON.stringify({
        schoolId, userId: membership.user_id, role: membership.role,
        previousStatus: membership.status, status: input.status, reason: input.reason,
      })]
    );
    return result.rows[0];
  });
  res.json({ ...updated, reason: input.reason });
});

router.get('/schools/:schoolId/feature-orders', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const school = await queryOne('select id from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const result = await runWithTenantContext(schoolId, async () => {
    const { rows } = await query(
      `select id, academic_year as "academicYear", term, revision, status, currency,
              subtotal::float as subtotal, total::float as total,
              amount_paid::float as "amountPaid", payment_reference as "paymentReference",
              payment_evidence_url as "paymentEvidenceUrl", submitted_at as "submittedAt",
              reviewed_at as "reviewedAt", review_note as "reviewNote"
         from school_feature_orders
        where school_id = $1
        order by submitted_at desc nulls last, created_at desc`,
      [schoolId]
    );
    const orders = [];
    for (const order of rows) {
      const { rows: items } = await query(
        `select feature_key_snapshot as "featureKey",
                feature_name_snapshot as "featureName",
                price_per_term_snapshot::float as "pricePerTerm", currency
           from school_feature_order_items
          where school_id = $1 and order_id = $2
          order by feature_name_snapshot`,
        [schoolId, order.id]
      );
      orders.push({ ...order, items });
    }
    return orders;
  });

  res.json({ data: result });
});

router.post('/schools/:schoolId/feature-orders/:orderId/decision', async (req, res) => {
  const { schoolId, orderId } = z.object({
    schoolId: z.string().uuid(),
    orderId: z.string().uuid(),
  }).parse(req.params);
  const input = z.object({
    decision: z.enum(['approve', 'reject']),
    note: z.string().trim().max(500).default(''),
    expiresAt: z.string().date().optional(),
  }).superRefine((value, ctx) => {
    if (value.decision === 'approve' && !value.expiresAt) {
      ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'Set the feature access expiry date when approving payment.' });
    } else if (value.decision === 'approve' && value.expiresAt &&
      new Date(`${value.expiresAt}T23:59:59.999Z`).getTime() <= Date.now()) {
      ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'The feature access expiry date must be in the future.' });
    }
    if (value.decision === 'reject' && value.note.length < 3) {
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'Provide a reason when rejecting a payment.' });
    }
  }).parse(req.body);

  const school = await queryOne('select id from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const result = await runWithTenantContext(schoolId, async () => transaction(async (client) => {
    const order = (await client.query(
      `select id, academic_year, term, status, total, amount_paid, currency
         from school_feature_orders
        where school_id = $1 and id = $2
        for update`,
      [schoolId, orderId]
    )).rows[0];
    if (!order) throw httpError(404, 'Feature order not found.');
    if (order.status !== 'pending_review') {
      throw httpError(409, 'Only a payment submission awaiting review can be approved or rejected.');
    }

    if (input.decision === 'approve') {
      if (!amountsMatchToMinorUnit(order.total, order.amount_paid)) {
        throw httpError(409, 'The recorded payment amount does not match the order total.');
      }
      const { rows: items } = await client.query(
        `select oi.id, oi.feature_id, oi.feature_key_snapshot, oi.feature_name_snapshot,
                oi.price_per_term_snapshot, oi.currency, f.is_active as "featureActive"
           from school_feature_order_items oi
           join saas_features f on f.id = oi.feature_id
          where oi.school_id = $1 and oi.order_id = $2
          order by oi.feature_name_snapshot`,
        [schoolId, orderId]
      );
      if (!items.length) throw httpError(409, 'This order has no feature items.');
      if (items.some((item) => !item.featureActive)) {
        throw httpError(409, 'A selected feature is no longer active. Reject this order so the school can submit a revised selection.');
      }

      await client.query(
        `update school_feature_orders
            set status = 'approved', reviewed_by = $1, reviewed_at = now(),
                review_note = $2, updated_at = now()
          where school_id = $3 and id = $4`,
        [req.user.id, input.note, schoolId, orderId]
      );

      for (const item of items) {
        await client.query(
          `insert into school_feature_subscriptions
             (school_id, feature_id, order_id, order_item_id, academic_year, term,
              feature_key_snapshot, feature_name_snapshot, price_per_term_snapshot,
              currency, status, starts_at, expires_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active', now(), ($11::date + interval '1 day')::timestamptz)`,
          [schoolId, item.feature_id, orderId, item.id, order.academic_year, order.term,
            item.feature_key_snapshot, item.feature_name_snapshot, item.price_per_term_snapshot,
            item.currency, input.expiresAt]
        );
      }

      await client.query(
        `insert into school_feature_order_events
           (school_id, order_id, event_type, actor_user_id, note, details)
         values ($1, $2, 'approved', $3, $4, $5::jsonb)`,
        [schoolId, orderId, req.user.id, input.note, JSON.stringify({ expiresAt: input.expiresAt, itemCount: items.length })]
      );
    } else {
      await client.query(
        `update school_feature_orders
            set status = 'rejected', reviewed_by = $1, reviewed_at = now(),
                review_note = $2, updated_at = now()
          where school_id = $3 and id = $4`,
        [req.user.id, input.note, schoolId, orderId]
      );
      await client.query(
        `insert into school_feature_order_events
           (school_id, order_id, event_type, actor_user_id, note)
         values ($1, $2, 'rejected', $3, $4)`,
        [schoolId, orderId, req.user.id, input.note]
      );
    }

    await client.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, $2, 'school_feature_order', $3, $4::jsonb)`,
      [req.user.id, input.decision === 'approve' ? 'feature_order.approved' : 'feature_order.rejected',
        orderId, JSON.stringify({ schoolId, note: input.note, expiresAt: input.expiresAt || null })]
    );

    return { orderId, status: input.decision === 'approve' ? 'approved' : 'rejected' };
  }));

  res.json(result);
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

  // Review public registration requests before creating a tenant.
  router.get('/school-applications', async (req, res) => {
    const input = z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional(), q: z.string().trim().max(120).optional() }).parse(req.query);
    const values = [];
    const where = [];
    if (input.status) { values.push(input.status); where.push('status = $' + values.length); }
    if (input.q) { values.push('%' + input.q + '%'); const n = values.length; where.push('(school_name ilike $' + n + ' or applicant_name ilike $' + n + ' or applicant_email ilike $' + n + ')'); }
    const result = await query(
      'select id, school_name as "schoolName", academic_year as "academicYear", address, principal, applicant_name as "applicantName", applicant_email as "applicantEmail", applicant_phone as "applicantPhone", status, review_note as "reviewNote", school_id as "schoolId", created_at as "createdAt", reviewed_at as "reviewedAt" from school_registration_applications ' + (where.length ? 'where ' + where.join(' and ') : '') + ' order by created_at desc limit 100',
      values
    );
    res.json({ data: result.rows });
  });

  router.patch('/school-applications/:applicationId/decision', async (req, res) => {
    const { applicationId } = z.object({ applicationId: z.string().uuid() }).parse(req.params);
    const input = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(500).default('') }).superRefine((value, ctx) => {
      if (value.decision === 'reject' && value.note.length < 3) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Provide a reason when rejecting an application.' });
    }).parse(req.body);
    const outcome = await transaction(async (client) => {
      const application = (await client.query('select * from school_registration_applications where id = $1 for update', [applicationId])).rows[0];
      if (!application) throw httpError(404, 'Registration application not found.');
      if (application.status !== 'pending') throw httpError(409, 'This application has already been reviewed.');
      if (input.decision === 'reject') {
        const updated = (await client.query("update school_registration_applications set status = 'rejected', review_note = $1, reviewed_by = $2, reviewed_at = now(), updated_at = now(), admin_password_hash = '' where id = $3 returning id, status, review_note as \"reviewNote\"", [input.note, req.user.id, applicationId])).rows[0];
        await client.query("insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details) values ($1, 'school.application_rejected', 'school_registration_application', $2, $3::jsonb)", [req.user.id, applicationId, JSON.stringify({ note: input.note })]);
        return { application: updated, school: null, administrator: null };
      }
      const existing = (await client.query('select id from users where lower(email) = $1 limit 1 for update', [application.applicant_email])).rows[0];
      if (existing) throw httpError(409, 'The applicant email is now in use. Resolve the account conflict before approval.');
      let school = null;
      let schoolCode = '';
      for (let attempt = 0; attempt < 8 && !school; attempt += 1) {
        schoolCode = generateSchoolCode();
        const inserted = await client.query(
          "insert into schools (name, school_code, status) values ($1, $2, 'active') on conflict do nothing returning id, name, school_code as \"schoolCode\", status, created_at as \"createdAt\"",
          [application.school_name, schoolCode]
        );
        school = inserted.rows[0] || null;
      }
      if (!school) throw httpError(503, 'A unique school code could not be generated. Please retry approval.');
  
      const user = (await client.query("insert into users (role, name, email, password_hash, status) values ('admin', $1, $2, $3, 'active') returning id, name, email", [application.applicant_name, application.applicant_email, application.admin_password_hash])).rows[0];
      const membership = (await client.query("insert into school_memberships (school_id, user_id, role, status) values ($1, $2, 'school_admin', 'active') returning id", [school.id, user.id])).rows[0];
      await client.query('insert into settings (school_id, school_name, address, academic_year, principal) values ($1, $2, $3, $4, $5)', [school.id, application.school_name, application.address, application.academic_year, application.principal]);
      await client.query("insert into school_code_history (school_id, previous_code, new_code, changed_by, reason) values ($1, null, $2, $3, 'Approved public school registration')", [school.id, school.schoolCode, req.user.id]);
      const updated = (await client.query("update school_registration_applications set status = 'approved', review_note = $1, reviewed_by = $2, reviewed_at = now(), school_id = $3, updated_at = now(), admin_password_hash = '' where id = $4 returning id, status, review_note as \"reviewNote\", school_id as \"schoolId\"", [input.note, req.user.id, school.id, applicationId])).rows[0];
      await client.query("insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details) values ($1, 'school.application_approved', 'school_registration_application', $2, $3::jsonb)", [req.user.id, applicationId, JSON.stringify({ schoolId: school.id, schoolCode: school.schoolCode, administratorEmail: user.email })]);
      return { application: updated, school, administrator: { ...user, membershipId: membership.id } };
    });
    res.json(outcome);
  });
  return router;
}

export default createPlatformRouter();
