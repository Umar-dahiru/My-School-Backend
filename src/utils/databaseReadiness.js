/**
 * Probe database connectivity and the minimum schema required by the
 * Cloudflare post-deployment health check.
 *
 * The domain-table access probe is deliberately separate from to_regclass:
 * referencing a missing relation in the same SQL statement would fail the
 * entire schema probe instead of returning a controlled not-ready response.
 */
export function createDatabaseReadinessHandler(queryOne) {
  if (typeof queryOne !== 'function') {
    throw new TypeError('A queryOne function is required.');
  }

  return async (_req, res) => {
    let schema;

    try {
      schema = await queryOne(`
        select
          to_regclass('public.schools') is not null as "schoolSchemaReady",
          to_regclass('public.school_domains') is not null as "domainRoutingReady",
          to_regclass('public.report_fees') is not null as "reportCardFeesReady"
      `);
    } catch {
      return res.status(503).json({
        ok: false,
        databaseConnected: false,
        schoolSchemaReady: false,
        domainRoutingReady: false,
        reportCardFeesReady: false,
        domainTableAccessible: false,
      });
    }

    schema = schema || {};

    let domainTableAccessible = false;
    if (schema.domainRoutingReady) {
      try {
        const result = await queryOne(
          'select count(*)::text as "domainCount" from public.school_domains'
        );
        const count = Number(result?.domainCount);
        domainTableAccessible = Number.isFinite(count) && count >= 0;
      } catch {
        // The connection probe succeeded, but the table could not be read.
        domainTableAccessible = false;
      }
    }

    const readiness = {
      databaseConnected: true,
      schoolSchemaReady: Boolean(schema.schoolSchemaReady),
      domainRoutingReady: Boolean(schema.domainRoutingReady),
      reportCardFeesReady: Boolean(schema.reportCardFeesReady),
      domainTableAccessible,
    };
    const ok = Object.values(readiness).every(Boolean);

    return res.status(ok ? 200 : 503).json({ ok, ...readiness });
  };
}
