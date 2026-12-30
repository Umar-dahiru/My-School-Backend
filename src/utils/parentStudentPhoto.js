/**
 * Store a parent-supplied student photo only if the database row is still empty.
 * The conditional update is the concurrency boundary; a losing upload is deleted.
 */
export async function saveStudentPhotoIfEmpty({ storage, path, bytes, updatePhotoPath }) {
  await storage.save({ path, bytes });
  let updated;
  try {
    updated = await updatePhotoPath();
  } catch (error) {
    try { await storage.delete(path); }
    catch (cleanupError) { console.error('Orphan student photo cleanup failed:', cleanupError.message); }
    throw error;
  }
  if (!updated) {
    try { await storage.delete(path); }
    catch (cleanupError) { console.error('Orphan student photo cleanup failed:', cleanupError.message); }
    return false;
  }
  return true;
}
