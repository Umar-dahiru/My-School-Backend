-- Student passport photos are optional. R2 stores the binary; PostgreSQL stores only its private object key.
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS photo_path text;

COMMENT ON COLUMN students.photo_path IS
  'Private Cloudflare R2 object key for the student passport photo; never a public URL.';
