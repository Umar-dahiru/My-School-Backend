import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db.js';
import { adminOnly, requireRole } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { requireFeature } from '../utils/featureAccess.js';
import { logActivity } from '../utils/activity.js';
import { currentProfilePhotoStorage } from '../utils/profilePhotoStorage.js';

const router = Router();
const roleMap = { teacher: 'teacher', admin: 'school_admin' };
const photoSchema = z.object({ dataUrl: z.string().min(1).max(140_000) });
const requireProfilePictures = requireFeature('profile_pictures');

function storage() {
  const value = currentProfilePhotoStorage();
  if (!value) throw httpError(503, 'Profile photo storage is not configured. Please contact the platform administrator.');
  return value;
}

function decodeJpeg(dataUrl) {
  const match = /^data:image\\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl || '');
  if (!match) throw httpError(400, 'Upload a JPEG profile picture.');
  let binary;
  try { binary = atob(match[1]); } catch { throw httpError(400, 'The uploaded picture is not valid JPEG data.'); }
  if (!binary || binary.length > 100 * 1024) throw httpError(413, 'Profile pictures must be 100 KB or smaller.');
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw httpError(400, 'The uploaded file is not a valid JPEG image.');
  }
  return bytes;
}

function encodeBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function setPrivatePhotoHeaders(res) {
  res.set('Cache-Control', 'private, max-age=60, must-revalidate');
  res.set('Vary', 'Authorization');
  res.set('X-Content-Type-Options', 'nosniff');
}

async function readPhoto(path, res) {
  if (!path) throw httpError(404, 'No profile picture is set.');
  let bytes;
  try { bytes = await storage().get(path); }
  catch (error) {
    console.error('Profile photo KV read failed:', error.message);
    throw httpError(503, 'Profile photo storage is temporarily unavailable.');
  }
  if (!bytes) throw httpError(404, 'The saved profile picture is no longer available.');
  setPrivatePhotoHeaders(res);
  return res.json({ dataUrl: 'data:image/jpeg;base64,' + encodeBase64(bytes) });
}

async function savePhoto(path, dataUrl) {
  const bytes = decodeJpeg(dataUrl);
  try { await storage().save({ path, bytes }); }
  catch (error) {
    console.error('Profile photo KV save failed:', error.message);
    throw httpError(503, 'Profile photo storage is temporarily unavailable.');
  }
}

async function deletePhoto(path) {
  if (!path) return;
  try { await storage().delete(path); }
  catch (error) {
    console.error('Profile photo KV delete failed:', error.message);
    throw httpError(503, 'The profile picture was cleared, but stored-file cleanup is pending.');
  }
}

// A school member can manage only their own profile picture.
router.get('/me', requireRole('admin', 'teacher'), requireProfilePictures, async (req, res) => {
  const membership = await queryOne(
    'select profile_photo_path as "photoPath" from school_memberships where school_id = $1 and user_id = $2',
    [req.user.schoolId, req.user.id]
  );
  return readPhoto(membership?.photoPath, res);
});

router.post('/me', requireRole('admin', 'teacher'), requireProfilePictures, async (req, res) => {
  const { dataUrl } = photoSchema.parse(req.body);
  const path = `profiles/${req.user.schoolId}/${req.user.membershipRole === 'school_admin' ? 'admin' : 'teacher'}${req.user.id}.jpg`;
  await savePhoto(path, dataUrl);
  await query(
    'update school_memberships set profile_photo_path = $1, updated_at = now() where school_id = $2 and user_id = $3',
    [path, req.user.schoolId, req.user.id]
  );
  await logActivity(req.user, 'Profile picture updated', req.user.name);
  setPrivatePhotoHeaders(res);
  return res.json({ ok: true, hasPhoto: true, dataUrl });
});

router.delete('/me', requireRole('admin', 'teacher'), requireProfilePictures, async (req, res) => {
  const membership = await queryOne(
    'select profile_photo_path as "photoPath" from school_memberships where school_id = $1 and user_id = $2',
    [req.user.schoolId, req.user.id]
  );
  await query('update school_memberships set profile_photo_path = null, updated_at = now() where school_id = $1 and user_id = $2', [req.user.schoolId, req.user.id]);
  if (membership?.photoPath) await deletePhoto(membership.photoPath);
  await logActivity(req.user, 'Profile picture removed', req.user.name);
  return res.json({ ok: true, hasPhoto: false });
});

// School staff can see staff pictures in their own school. Parent pictures are
// visible only to school staff/admin and only after an approved school link.
router.get('/:role/:id', requireRole('admin', 'teacher'), requireProfilePictures, async (req, res) => {
  const role = req.params.role;
  const id = z.string().uuid().parse(req.params.id);
  if (role === 'parent') {
    if (!['admin', 'teacher'].includes(req.user.role)) throw httpError(403, 'School staff access is required.');
    const parent = await queryOne(
      `select p.profile_photo_path as "photoPath"
         from parent_school_profiles p
        where p.school_id = $1 and p.parent_id = $2
          and exists (
            select 1 from parent_student_links l
             where l.school_id = p.school_id and l.parent_id = p.parent_id and l.status = 'approved'
          )`,
      [req.user.schoolId, id]
    );
    return readPhoto(parent?.photoPath, res);
  }
  const membershipRole = roleMap[role];
  if (!membershipRole) throw httpError(404, 'Profile not found.');
  const member = await queryOne(
    'select profile_photo_path as "photoPath" from school_memberships where school_id = $1 and user_id = $2 and role = $3',
    [req.user.schoolId, id, membershipRole]
  );
  return readPhoto(member?.photoPath, res);
});

// Only school administrators can set or remove pictures for other staff.
router.post('/:role/:id', adminOnly, requireProfilePictures, async (req, res) => {
  const role = req.params.role;
  const membershipRole = roleMap[role];
  if (!membershipRole) throw httpError(400, 'Only teacher or administrator pictures can be managed here.');
  const id = z.string().uuid().parse(req.params.id);
  const { dataUrl } = photoSchema.parse(req.body);
  const member = await queryOne(
    'select id from school_memberships where school_id = $1 and user_id = $2 and role = $3',
    [req.user.schoolId, id, membershipRole]
  );
  if (!member) throw httpError(404, 'Staff member not found in this school.');
  const path = `profiles/${req.user.schoolId}/${role}${id}.jpg`;
  await savePhoto(path, dataUrl);
  await query(
    'update school_memberships set profile_photo_path = $1, updated_at = now() where school_id = $2 and user_id = $3',
    [path, req.user.schoolId, id]
  );
  await logActivity(req.user, 'Staff profile picture updated', id);
  setPrivatePhotoHeaders(res);
  return res.json({ ok: true, hasPhoto: true, dataUrl });
});

router.delete('/:role/:id', adminOnly, requireProfilePictures, async (req, res) => {
  const role = req.params.role;
  const membershipRole = roleMap[role];
  if (!membershipRole) throw httpError(400, 'Only teacher or administrator pictures can be managed here.');
  const id = z.string().uuid().parse(req.params.id);
  const member = await queryOne(
    'select profile_photo_path as "photoPath" from school_memberships where school_id = $1 and user_id = $2 and role = $3',
    [req.user.schoolId, id, membershipRole]
  );
  if (!member) throw httpError(404, 'Staff member not found in this school.');
  await query('update school_memberships set profile_photo_path = null, updated_at = now() where school_id = $1 and user_id = $2 and role = $3', [req.user.schoolId, id, membershipRole]);
  if (member.photoPath) await deletePhoto(member.photoPath);
  await logActivity(req.user, 'Staff profile picture removed', id);
  return res.json({ ok: true, hasPhoto: false });
});

export default router;
