-- Parent Portal, term-attendance and report publishing routes use these tables
-- through the restricted Cloudflare Worker role. Keep tenant RLS policies intact.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.parent_school_profiles,
  public.term_attendance_sheets,
  public.term_attendance_records,
  public.report_card_verification_tokens
TO nextech_worker;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.report_card_settings,
  public.report_periods
TO nextech_worker;

-- The separate Neon SQL connector role follows the same table-level grants.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.parent_school_profiles,
  public.term_attendance_sheets,
  public.term_attendance_records,
  public.report_card_verification_tokens
TO nextech_api;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.report_card_settings,
  public.report_periods
TO nextech_api;
