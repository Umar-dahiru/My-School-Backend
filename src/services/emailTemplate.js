/**
 * Builds the subject, plain text and HTML of an announcement email.
 *
 * The announcement body stays plain text in the database. These simple
 * patterns turn into layout when the email is built:
 *
 *   # Heading            large heading
 *   ## Subheading        smaller heading
 *   - item  or * item    bullet list
 *   1. item              numbered list
 *   | A | B |            table (first row is the header; a |---|---| line is optional)
 *   ---                  divider line
 *   **bold**             bold text
 *   _italic_             italic text
 *   ++underline++        underlined text
 *
 * Anything else is a normal paragraph. Old announcements without these
 * patterns look the same as before (line breaks are kept).
 *
 * Pure functions only: no database, no network, no config.
 */

import { sanitizeHtml, htmlToText } from '../utils/richHtml.js';
import { LOGO_CID } from '../utils/attachments.js';

const BRAND = '#0f6b5c';

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (character) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]
  ));
}

// _italic_ only counts at word edges, so snake_case_words are left alone.
const ITALIC = /(^|[^\w])_([^_\s](?:[^_]*[^_\s])?)_(?!\w)/g;
const UNDERLINE = /\+\+([^\s+](?:[^+]*[^\s+])?)\+\+/g;

// Escape first, then allow the formatting marks. Nothing the user types can become a tag.
function inline(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(UNDERLINE, '<u>$1</u>')
    .replace(ITALIC, '$1<em>$2</em>');
}

function plainInline(text) {
  return String(text)
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(UNDERLINE, '$1')
    .replace(ITALIC, '$1$2');
}

const isBullet = (line) => /^\s*[-*]\s+\S/.test(line);
const isNumbered = (line) => /^\s*\d+[.)]\s+\S/.test(line);
const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line);
const isDivider = (line) => /^\s*-{3,}\s*$/.test(line);
const isSeparatorRow = (cells) => cells.every((cell) => /^:?-{2,}:?$/.test(cell));

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}


/**
 * Turn the body text into a list of blocks.
 */
export function parseBlocks(body) {
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let paragraph = [];
  let index = 0;

  const flush = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', lines: paragraph });
      paragraph = [];
    }
  };

  while (index < lines.length) {
    const line = lines[index];

    if (line.trim() === '') {
      flush();
      index += 1;
    } else if (isDivider(line)) {
      flush();
      blocks.push({ type: 'divider' });
      index += 1;
    } else if (/^\s*#{1,2}\s+\S/.test(line)) {
      flush();
      const level = line.trim().startsWith('##') ? 2 : 1;
      blocks.push({ type: 'heading', level, text: line.replace(/^\s*#{1,2}\s+/, '').trim() });
      index += 1;
    } else if (isTableRow(line) && index + 1 < lines.length && isTableRow(lines[index + 1])) {
      flush();
      const rows = [];

      while (index < lines.length && isTableRow(lines[index])) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }

      const hasSeparator = rows.length > 1 && isSeparatorRow(rows[1]);
      const head = rows[0];
      const bodyRows = rows.slice(hasSeparator ? 2 : 1);

      blocks.push({ type: 'table', head, rows: bodyRows });
    } else if (isBullet(line) || isNumbered(line)) {
      flush();
      const ordered = isNumbered(line);
      const items = [];

      while (index < lines.length && (ordered ? isNumbered(lines[index]) : isBullet(lines[index]))) {
        items.push(lines[index].replace(/^\s*([-*]|\d+[.)])\s+/, '').trim());
        index += 1;
      }

      blocks.push({ type: 'list', ordered, items });
    } else {
      paragraph.push(line);
      index += 1;
    }
  }

  flush();

  return blocks;
}


// ---------------------------------------------------------------
// HTML (inline styles and tables only, because email apps ignore the rest)
// ---------------------------------------------------------------
const FONT = "font-family:Arial,Helvetica,sans-serif;";

function renderBlockHtml(block) {
  if (block.type === 'heading') {
    const size = block.level === 1 ? 20 : 17;

    return `<h${block.level + 1} style="${FONT}margin:24px 0 8px;font-size:${size}px;color:${BRAND};">${inline(block.text)}</h${block.level + 1}>`;
  }

  if (block.type === 'divider') {
    return '<hr style="border:none;border-top:1px solid #e3e3e3;margin:20px 0;">';
  }

  if (block.type === 'list') {
    const tag = block.ordered ? 'ol' : 'ul';
    const items = block.items
      .map((item) => `<li style="margin:0 0 6px;">${inline(item)}</li>`)
      .join('');

    return `<${tag} style="${FONT}margin:0 0 16px;padding-left:22px;font-size:15px;line-height:1.55;color:#222;">${items}</${tag}>`;
  }

  if (block.type === 'table') {
    const cell = 'padding:9px 10px;border:1px solid #dfe5e3;font-size:14px;text-align:left;vertical-align:top;';
    const head = block.head
      .map((text) => `<th style="${cell}background:${BRAND};color:#ffffff;">${inline(text)}</th>`)
      .join('');
    const rows = block.rows
      .map((row, number) => {
        const background = number % 2 === 1 ? '#f4f8f7' : '#ffffff';
        const cells = block.head.map((_, column) =>
          `<td style="${cell}background:${background};color:#222;">${inline(row[column] ?? '')}</td>`
        ).join('');

        return `<tr>${cells}</tr>`;
      })
      .join('');

    // The wrapper lets a wide table scroll sideways on a phone instead of breaking the layout.
    return `<div style="overflow-x:auto;margin:0 0 16px;"><table role="presentation" cellpadding="0" cellspacing="0" style="${FONT}border-collapse:collapse;width:100%;"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  const text = block.lines.map(inline).join('<br>');

  return `<p style="${FONT}margin:0 0 16px;font-size:15px;line-height:1.55;color:#222;">${text}</p>`;
}


function renderHtml({ title, content, schoolName, withLogo, logoUrl }) {
  const school = escapeHtml(schoolName);

  // The logo is a small picture sent inside the email (see logoFromDataUrl).
  const logoSource = logoUrl ? escapeHtml(logoUrl) : withLogo ? `cid:${LOGO_CID}` : '';
  const logo = logoSource
    ? `<td style="padding-right:12px;vertical-align:middle;"><img src="${logoSource}" alt="" height="44" style="display:block;height:44px;width:auto;border:0;border-radius:8px;background:#ffffff;padding:3px;"></td>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f2f5f4;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f5f4;">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;">
        <tr><td style="background:${BRAND};padding:16px 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            ${logo}
            <td style="${FONT}color:#ffffff;font-size:16px;font-weight:bold;vertical-align:middle;">${school}</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:28px;">
          <h1 style="${FONT}margin:0 0 20px;font-size:24px;line-height:1.3;color:#111;">${escapeHtml(title)}</h1>
          ${content}
        </td></tr>
        <tr><td style="${FONT}padding:16px 28px;background:#f7f7f7;border-top:1px solid #e3e3e3;color:#777;font-size:12px;">Sent by ${school}. Please do not reply to this email.</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}


// ---------------------------------------------------------------
// Plain text version (shown by apps that do not show HTML)
// ---------------------------------------------------------------
function renderBlockText(block) {
  if (block.type === 'heading') return block.text.toUpperCase().replace(/\*\*/g, '');
  if (block.type === 'divider') return '----------';

  if (block.type === 'list') {
    return block.items
      .map((item, number) => `${block.ordered ? `${number + 1}.` : '-'} ${plainInline(item)}`)
      .join('\n');
  }

  if (block.type === 'table') {
    return [block.head, ...block.rows]
      .map((row) => row.map(plainInline).join(' | '))
      .join('\n');
  }

  return block.lines.map(plainInline).join('\n');
}


/**
 * bodyFormat "html"  = a message written in the visual editor (cleaned HTML)
 * bodyFormat "text"  = an older message written with the simple text marks
 * withLogo           = the logo is attached as an inline picture
 * logoUrl            = or: the logo is loaded from this web address (works with every provider)
 */
export function buildAnnouncementEmail({ title, body, bodyFormat = 'text', schoolName, withLogo = false, logoUrl = '' }) {
  const isHtml = bodyFormat === 'html';

  const content = isHtml
    ? sanitizeHtml(body, { email: true })
    : parseBlocks(body).map(renderBlockHtml).join('\n');

  const message = isHtml ? htmlToText(body) : parseBlocks(body).map(renderBlockText).join('\n\n');

  return {
    subject: `${schoolName}: ${title}`,
    text: [title, message, schoolName].join('\n\n'),
    html: renderHtml({ title, content, schoolName, withLogo, logoUrl }),
  };
}
