-- Parent Portal link/profile endpoints read and write parent_school_profiles.
-- Keep access limited to the two existing runtime roles; RLS remains enabled/forced.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.parent_school_profiles TO nextech_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.parent_school_profiles TO nextech_api;
