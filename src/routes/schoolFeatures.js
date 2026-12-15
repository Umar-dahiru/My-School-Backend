import { Router } from 'express';
import { z } from 'zod';
import { query as defaultQuery, queryOne as defaultQueryOne, transaction as defaultTransaction, currentTenantId as defaultCurrentTenantId } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { toMinorUnits, amountsMatchToMinorUnit } from '../utils/money.js';

export function createSchoolFeaturesRouter(dependencies = {}) {
  const {
    query = defaultQuery,
    queryOne = defaultQueryOne,
    transaction = defaultTransaction,
    currentTenantId = defaultCurrentTenantId,
  } = dependencies;
  const router = Router();
  router.use(adminOnly);
  router.use((_req, _res, next) => {
    next(httpError(410, 'Per-feature billing has been retired. Choose a Nextech subscription tier instead.'));
  });

const TERMS = ['First Term', 'Second Term', 'Third Term'];
const periodSchema = z.object({
  academicYear: z.string().trim().min(4).max(20),
  term: z.enum(TERMS),
});

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required.');
  return schoolId;
}

async function currentPeriod(input = {}) {
  const schoolId = currentSchoolId();
  await query(
    `with expired as (
       update school_feature_subscriptions
          set status = 'expired'
        where school_id = $1 and status = 'active'
          and expires_at is not null and expires_at <= now()
        returning school_id, order_id, feature_id, feature_name_snapshot, expires_at
     )
     insert into school_feature_order_events
       (school_id, order_id, event_type, actor_user_id, note, details)
     select school_id, order_id, 'expired', null, 'Feature term expired',
            jsonb_build_object('featureId', feature_id, 'featureName', feature_name_snapshot, 'expiresAt', expires_at)
       from expired`,
    [schoolId]
  );

  if (input.academicYear && input.term) return periodSchema.parse(input);
  const settings = await queryOne(
    'select academic_year as "academicYear", current_term as term from settings where school_id = $1',
    [currentSchoolId()]
  );
  if (!settings) throw httpError(409, 'School academic settings are not configured.');
  return periodSchema.parse({
    academicYear: input.academicYear || settings.academicYear,
    term: input.term || settings.term,
  });
}

async function loadOrder(orderId, schoolId) {
  const order = await queryOne(
    `select id, academic_year as "academicYear", term, revision, status, currency,
            subtotal::float as subtotal, total::float as total,
            amount_paid::float as "amountPaid", payment_reference as "paymentReference",
            payment_evidence_url as "paymentEvidenceUrl", submitted_at as "submittedAt",
            reviewed_at as "reviewedAt", review_note as "reviewNote"
       from school_feature_orders
      where school_id = $1 and id = $2`,
    [schoolId, orderId]
  );
  if (!order) throw httpError(404, 'Feature order not found.');
  const { rows: items } = await query(
    `select id, feature_id as "featureId", feature_key_snapshot as "featureKey",
            feature_name_snapshot as "featureName",
            price_per_term_snapshot::float as "pricePerTerm", currency
       from school_feature_order_items
      where school_id = $1 and order_id = $2
      order by feature_name_snapshot`,
    [schoolId, orderId]
  );
  return { ...order, items };
}

router.get('/catalog', async (req, res) => {
  const period = await currentPeriod(req.query);
  const schoolId = currentSchoolId();
  const { rows } = await query(
    `select f.id, f.feature_key as "featureKey", f.name, f.description,
            f.price_per_term::float as "pricePerTerm", f.currency,
            sub.status as "subscriptionStatus", sub.expires_at as "expiresAt"
       from saas_features f
       left join school_feature_subscriptions sub
         on sub.school_id = $1 and sub.feature_id = f.id
        and sub.academic_year = $2 and sub.term = $3
      where f.is_active = true
      order by f.name`,
    [schoolId, period.academicYear, period.term]
  );
  res.json({ period, data: rows });
});

router.get('/orders', async (_req, res) => {
  const schoolId = currentSchoolId();
  const { rows } = await query(
    `select id, academic_year as "academicYear", term, revision, status, currency,
            subtotal::float as subtotal, total::float as total,
            amount_paid::float as "amountPaid", submitted_at as "submittedAt",
            reviewed_at as "reviewedAt", review_note as "reviewNote",
            created_at as "createdAt"
       from school_feature_orders
      where school_id = $1
      order by academic_year desc, term, revision desc`,
    [schoolId]
  );
  res.json({ data: rows });
});

router.get('/orders/:orderId/events', async (req, res) => {
  const { orderId } = z.object({ orderId: z.string().uuid() }).parse(req.params);
  const schoolId = currentSchoolId();
  const order = await queryOne(
    'select id from school_feature_orders where school_id = $1 and id = $2',
    [schoolId, orderId]
  );
  if (!order) throw httpError(404, 'Feature order not found.');
  const { rows } = await query(
    `select id, event_type as "eventType", actor_user_id as "actorUserId",
            note, details, created_at as "createdAt"
       from school_feature_order_events
      where school_id = $1 and order_id = $2
      order by created_at`,
    [schoolId, orderId]
  );
  res.json({ data: rows });
});

router.get('/orders/current', async (req, res) => {
  const period = await currentPeriod(req.query);
  const order = await queryOne(
    'select id from school_feature_orders where school_id = $1 and academic_year = $2 and term = $3 order by revision desc limit 1',
    [currentSchoolId(), period.academicYear, period.term]
  );
  res.json({ period, order: order ? await loadOrder(order.id, currentSchoolId()) : null });
});

router.put('/orders/current', async (req, res) => {
  const input = periodSchema.extend({
    featureIds: z.array(z.string().uuid()).min(1).max(50),
  }).parse(req.body);
  if (new Set(input.featureIds).size !== input.featureIds.length) {
    throw httpError(400, 'A feature can only be selected once.');
  }

  const schoolId = currentSchoolId();
  const orderId = await transaction(async (client) => {
    // Serialize order revisions for this school and academic period. Locking
    // the latest row alone does not protect the first order when no row exists.
    await client.query(
      'select pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`school-feature-order:${schoolId}:${input.academicYear}:${input.term}`]
    );

    const existing = (await client.query(
      `select id, revision, status from school_feature_orders
        where school_id = $1 and academic_year = $2 and term = $3
        order by revision desc limit 1 for update`,
      [schoolId, input.academicYear, input.term]
    )).rows[0];

    if (existing?.status === 'pending_review') {
      throw httpError(409, 'A feature order is already awaiting payment review for this term.');
    }

    const features = (await client.query(
      `select id, feature_key, name, price_per_term, currency
         from saas_features
        where is_active = true and id = any($1::uuid[])
        order by name`,
      [input.featureIds]
    )).rows;
    if (features.length !== input.featureIds.length) {
      throw httpError(400, 'One or more selected features are unavailable.');
    }

    const activeSelections = await client.query(
      `select feature_id from school_feature_subscriptions
        where school_id = $1 and academic_year = $2 and term = $3
          and status = 'active' and (expires_at is null or expires_at > now())
          and feature_id = any($4::uuid[])`,
      [schoolId, input.academicYear, input.term, input.featureIds]
    );
    if (activeSelections.rowCount) {
      throw httpError(409, 'One or more selected modules are already active for this term. Choose only additional modules.');
    }

    const currencies = new Set(features.map((feature) => feature.currency.trim()));
    if (currencies.size !== 1) {
      throw httpError(409, 'Selected features must use the same billing currency.');
    }

    const currency = features[0].currency;
    const totalCents = features.reduce((sum, feature) => sum + toMinorUnits(feature.price_per_term), 0);
    const total = totalCents / 100;
    const revision = existing ? existing.revision + 1 : 1;
    if (existing && existing.status === 'draft') {
      await client.query(
        `update school_feature_orders set status = 'cancelled', updated_at = now()
          where school_id = $1 and id = $2`,
        [schoolId, existing.id]
      );
      await client.query(
        `insert into school_feature_order_events
           (school_id, order_id, event_type, actor_user_id, note, details)
         values ($1, $2, 'cancelled', $3, 'Superseded by a new feature selection', $4::jsonb)`,
        [schoolId, existing.id, req.user.id, JSON.stringify({ supersededByRevision: revision })]
      );
    }

    const order = (await client.query(
      `insert into school_feature_orders
         (school_id, academic_year, term, revision, status, currency, subtotal, total, created_by)
       values ($1, $2, $3, $4, 'draft', $5, $6, $6, $7)
       returning id`,
      [schoolId, input.academicYear, input.term, revision, currency, total, req.user.id]
    )).rows[0];

    for (const feature of features) {
      await client.query(
        `insert into school_feature_order_items
           (school_id, order_id, feature_id, feature_key_snapshot, feature_name_snapshot,
            price_per_term_snapshot, currency)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [schoolId, order.id, feature.id, feature.feature_key, feature.name, feature.price_per_term, feature.currency]
      );
    }

    await client.query(
      `insert into school_feature_order_events
         (school_id, order_id, event_type, actor_user_id, note, details)
       values ($1, $2, $3, $4, '', $5::jsonb)`,
      [schoolId, order.id, existing ? 'items_changed' : 'created', req.user.id,
        JSON.stringify({ featureIds: input.featureIds, total, currency, revision })]
    );

    return order.id;
  });

  res.json(await loadOrder(orderId, schoolId));
});

router.post('/orders/:orderId/submit-payment', async (req, res) => {
  const { orderId } = z.object({ orderId: z.string().uuid() }).parse(req.params);
  const input = z.object({
    paymentReference: z.string().trim().max(160).default(''),
    amountPaid: z.number().finite().min(0).refine(
      (value) => {
        try {
          toMinorUnits(value);
          return true;
        } catch {
          return false;
        }
      },
      'Payment amount must have no more than two decimal places.'
    ),
    paymentEvidenceUrl: z.preprocess(
      (value) => value === '' ? undefined : value,
      z.string().trim().max(1000).url()
        .refine((value) => value.startsWith('https://'), 'Use a secure HTTPS evidence link.')
        .optional()
    ),
  }).parse(req.body);
  const schoolId = currentSchoolId();

  await transaction(async (client) => {
    const order = (await client.query(
      `select id, total, currency, status, revision, academic_year, term
         from school_feature_orders
        where school_id = $1 and id = $2
        for update`,
      [schoolId, orderId]
    )).rows[0];
    if (!order) throw httpError(404, 'Feature order not found.');
    if (Number(order.total) > 0 && input.paymentReference.length < 3) {
      throw httpError(400, 'Enter a valid payment reference for this paid module order.');
    }
    if (Number(order.total) === 0 && input.amountPaid !== 0) {
      throw httpError(400, 'No payment is due for this zero-cost module order.');
    }
    if (!['draft', 'rejected'].includes(order.status)) {
      throw httpError(409, 'This order is not awaiting payment submission.');
    }
    const latestRevision = (await client.query(
      'select max(revision) as revision from school_feature_orders where school_id = $1 and academic_year = $2 and term = $3',
      [schoolId, order.academic_year, order.term]
    )).rows[0].revision;
    if (Number(order.revision) !== Number(latestRevision)) {
      throw httpError(409, 'This feature order has been superseded by a newer revision.');
    }
    const activeItems = await client.query(
      `select count(*)::int as total
         from school_feature_order_items oi
         join saas_features f on f.id = oi.feature_id
        where oi.school_id = $1 and oi.order_id = $2 and f.is_active = true`,
      [schoolId, orderId]
    );
    const itemCount = await client.query(
      'select count(*)::int as total from school_feature_order_items where school_id = $1 and order_id = $2',
      [schoolId, orderId]
    );
    if (activeItems.rows[0].total !== itemCount.rows[0].total) {
      throw httpError(409, 'A selected feature is no longer available. Create a revised order before submitting payment.');
    }
    const amountPaidCents = toMinorUnits(input.amountPaid);
    if (!amountsMatchToMinorUnit(order.total, input.amountPaid)) {
      throw httpError(400, 'The submitted payment amount must match the order total.');
    }

    await client.query(
      `update school_feature_orders
          set status = 'pending_review', amount_paid = $1, payment_reference = $2,
              payment_evidence_url = $3, submitted_at = now(),
              reviewed_by = null, reviewed_at = null, review_note = '', updated_at = now()
        where school_id = $4 and id = $5`,
      [amountPaidCents / 100, input.paymentReference, input.paymentEvidenceUrl || '', schoolId, orderId]
    );
    await client.query(
      `insert into school_feature_order_events
         (school_id, order_id, event_type, actor_user_id, note, details)
       values ($1, $2, 'payment_submitted', $3, '', $4::jsonb)`,
      [schoolId, orderId, req.user.id, JSON.stringify({
        amountPaid: amountPaidCents / 100,
        currency: order.currency,
        paymentReference: input.paymentReference,
        paymentEvidenceUrl: input.paymentEvidenceUrl || '',
      })]
    );
  });

  res.json(await loadOrder(orderId, schoolId));
});

router.get('/subscriptions', async (req, res) => {
  const period = await currentPeriod(req.query);
  const { rows } = await query(
    `select id, feature_key_snapshot as "featureKey", feature_name_snapshot as "featureName",
            academic_year as "academicYear", term, price_per_term_snapshot::float as "pricePerTerm",
            currency, status, starts_at as "startsAt", expires_at as "expiresAt"
       from school_feature_subscriptions
      where school_id = $1 and academic_year = $2 and term = $3
      order by feature_name_snapshot`,
    [currentSchoolId(), period.academicYear, period.term]
  );
  res.json({ period, data: rows });
});

  return router;
}

export default createSchoolFeaturesRouter();
