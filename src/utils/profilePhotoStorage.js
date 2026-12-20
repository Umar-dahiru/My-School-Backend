// Profile photos deliberately reuse the student photo KV adapter and namespace.
import { currentStudentPhotoStorage } from './studentPhotoStorage.js';

export function currentProfilePhotoStorage() {
  return currentStudentPhotoStorage();
}
