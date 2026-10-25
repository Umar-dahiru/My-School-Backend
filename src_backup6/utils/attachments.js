/**
 * Rules for files attached to announcements (images and PDFs only).
 * Pure functions, no database or network.
 */
export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 4 * 1024 * 1024; // 4 MB each (Brevo's limit for attachments)

export const ALLOWED_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
];

const EXTENSIONS = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};


/**
 * Look at the first bytes of the file to find out what it really is.
 * The type the browser claims is NOT trusted. Returns null for anything else
 * (SVG, HTML, scripts, Word files, ...).
 */
export function detectFileType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buffer[0] === 0x89 && buffer.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';

  if (
    buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buffer.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}


/**
 * A safe file name: no folders, no odd characters, and an extension that
 * matches the real file type.
 */
export function cleanFileName(name, type) {
  const extension = EXTENSIONS[type] || 'bin';

  let base = String(name || '')
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f"<>:|?*]/g, '')
    .trim()
    .slice(0, 120);

  if (!base) base = 'attachment';

  const matches = extension === 'jpg' ? /\.(jpe?g)$/i : new RegExp(`\\.${extension}$`, 'i');

  return matches.test(base) ? base : `${base}.${extension}`;
}


/**
 * The school logo is saved in the settings as a small PNG or JPEG "data URL".
 * Email programs do not show those, so it is sent as an inline picture
 * (referred to as cid:schoollogo). Returns null when there is no usable logo.
 */
export const LOGO_CID = 'schoollogo';

export function logoFromDataUrl(dataUrl) {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));

  if (!match) return null;

  const content = Buffer.from(match[2], 'base64');
  const type = detectFileType(content);

  if (type !== `image/${match[1]}`) return null; // must really be that kind of image

  return {
    filename: `logo.${match[1] === 'jpeg' ? 'jpg' : 'png'}`,
    contentType: type,
    content,
    cid: LOGO_CID,
  };
}



// ---------------------------------------------------------------
// Voice message (a recording for the voice-call channel): MP3 or WAV
// ---------------------------------------------------------------
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB, TextFlow's limit
export const AUDIO_TYPES = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave'];

/** MP3 or WAV, found from the first bytes. Returns "audio/mpeg", "audio/wav" or null. */
export function detectAudioType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  if (buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WAVE') {
    return 'audio/wav';
  }

  if (buffer.subarray(0, 3).toString('latin1') === 'ID3') return 'audio/mpeg';
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return 'audio/mpeg'; // MP3 frame sync

  return null;
}

export function cleanAudioName(name, type) {
  const extension = type === 'audio/wav' ? 'wav' : 'mp3';
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f"<>:|?*]/g, '').trim().slice(0, 120) || 'voice-message';

  return new RegExp(`\\.${extension}$`, 'i').test(base) ? base : `${base}.${extension}`;
}
