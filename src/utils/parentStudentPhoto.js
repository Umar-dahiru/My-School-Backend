import { httpError } from '../middleware/errors.js';

/**
 * Shared policy gate for parent uploads and reads of a linked child's photo.
 */
export function assertParentStudentPhotoEligibility({ isParent, approvedLink, featureEnabled }) {
  if (!isParent) throw httpError(403, 'A Parent Portal account is required.');
  if (!approvedLink) throw httpError(403, 'An approved parent link to this child is required.');
  if (!featureEnabled) throw httpError(402, 'Student passport photos require an active Tier 3 subscription for this school.');
  return true;
}

export function assertParentCanAddStudentPhoto({ isParent, approvedLink, featureEnabled, photoExists }) {
  assertParentStudentPhotoEligibility({ isParent, approvedLink, featureEnabled });
  if (photoExists) throw httpError(409, 'Contact the school to change this photo.');
  return true;
}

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
    catch (cleanupError) { console.error('Orphan student photo cleanup failed:', cleanupError.message); throw new Error('The photo was not attached and storage cleanup failed.', { cause: cleanupError }); }
    throw error;
  }
  if (!updated) {
    try { await storage.delete(path); }
    catch (cleanupError) { console.error('Orphan student photo cleanup failed:', cleanupError.message); throw new Error('The photo was not attached and storage cleanup failed.', { cause: cleanupError }); }
    return false;
  }
  return true;
}
