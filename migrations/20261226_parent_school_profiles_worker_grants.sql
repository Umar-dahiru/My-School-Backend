-- The Cloudflare Worker uses request-scoped tenant/platform context and forced RLS.
-- Bring clean installs into line with the existing dev Worker role's table grants.
-- Do not change nextech_api or bootstrap credentials/roles.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nextech_worker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nextech_worker;

-- The historical report template tables are deliberately immutable backups.
REVOKE INSERT, UPDATE, DELETE ON TABLE
  public.report_templates,
  public.report_template_versions
FROM nextech_worker;
GRANT SELECT ON TABLE
  public.report_templates,
  public.report_template_versions
TO nextech_worker;
