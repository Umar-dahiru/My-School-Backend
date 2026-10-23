/**
 * Safe rich text for announcements.
 *
 * The editor in the browser produces HTML. This module NEVER trusts it: it reads
 * the HTML into events, keeps only a short list of harmless tags and style
 * values, and builds new HTML from those events. Everything else is dropped, and
 * all text is escaped, so nothing the user (or an attacker) types can run code.
 *
 * Allowed: paragraphs, headings (h2/h3), bold, italic, underline, strike-through,
 * bullet and numbered lists, tables, divider lines, links (http, https, mailto,
 * tel), and the styles: text colour, highlight colour and text alignment.
 *
 * The SAME file is used by the browser (js/richhtml.js). Keep both identical.
 * Pure functions: no imports, no database, no network.
 */

const TAGS = {
  p: 'p', div: 'p', br: 'br', hr: 'hr',
  b: 'strong', strong: 'strong', i: 'em', em: 'em', u: 'u', s: 's', strike: 's', del: 's',
  h1: 'h2', h2: 'h2', h3: 'h3', h4: 'h3',
  ul: 'ul', ol: 'ol', li: 'li',
  a: 'a', span: 'span', font: 'span',
  table: 'table', thead: 'thead', tbody: 'tbody', tr: 'tr', th: 'th', td: 'td',
};

// Tags whose contents are thrown away completely (not shown as text).
const DROP_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'textarea', 'title', 'head', 'svg', 'math']);

const TEXT_BLOCKS = new Set(['p', 'h2', 'h3']);
const BOUNDARIES = new Set(['li', 'td', 'th', 'table', 'ul', 'ol']);
const STYLED = new Set(['p', 'h2', 'h3', 'li', 'td', 'th', 'span']);

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;


export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (character) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]
  ));
}

function decode(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity) => {
    const name = entity.toLowerCase();
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

    if (name in named) return named[name];

    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);

    if (!Number.isFinite(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '';
    if (code < 32 && ![9, 10, 13].includes(code)) return '';

    return String.fromCodePoint(code);
  });
}


// ---------------------------------------------------------------
// Values that are allowed inside style="..."
// ---------------------------------------------------------------
function normalizeColor(value) {
  const text = String(value).trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);

  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((d) => d + d).join('') : hex[1];

    return `#${digits}`;
  }

  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([01]|0?\.\d+|1\.0+)\s*)?\)$/.exec(text);

  if (rgb) {
    const parts = rgb.slice(1, 4).map(Number);

    if (parts.some((part) => part > 255)) return null;
    if (rgb[4] !== undefined && Number(rgb[4]) === 0) return null; // fully transparent

    return `#${parts.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
  }

  return null;
}

function normalizeAlign(value) {
  const text = String(value).trim().toLowerCase();

  if (text === 'left' || text === 'start') return 'left';
  if (text === 'center') return 'center';
  if (text === 'right' || text === 'end') return 'right';

  return null;
}

function parseStyle(value, target) {
  for (const declaration of String(value).split(';')) {
    const index = declaration.indexOf(':');

    if (index === -1) continue;

    const property = declaration.slice(0, index).trim().toLowerCase();
    const setting = declaration.slice(index + 1).trim();

    if (property === 'color') {
      const color = normalizeColor(setting);
      if (color) target.color = color;
    } else if (property === 'background-color' || property === 'background') {
      const color = normalizeColor(setting);
      if (color) target.background = color;
    } else if (property === 'text-align') {
      const align = normalizeAlign(setting);
      if (align) target.align = align;
    } else if (property === 'font-weight') {
      if (/^(bold|bolder|[6-9]00)$/i.test(setting)) target.bold = true;
    } else if (property === 'font-style') {
      if (/^(italic|oblique)/i.test(setting)) target.italic = true;
    } else if (property === 'text-decoration' || property === 'text-decoration-line') {
      if (/underline/i.test(setting)) target.underline = true;
      if (/line-through/i.test(setting)) target.strike = true;
    }
  }
}

function safeHref(value) {
  const cleaned = String(value).replace(/[\u0000-\u0020\u007f-\u009f]/g, '');

  return /^(https?:\/\/|mailto:|tel:)[^"'<>`]+$/i.test(cleaned) ? cleaned : null;
}

function styleText(style) {
  let text = '';

  if (style.color) text += `color:${style.color};`;
  if (style.background) text += `background-color:${style.background};`;
  if (style.align) text += `text-align:${style.align};`;

  return text;
}


// ---------------------------------------------------------------
// Step 1: HTML text -> clean, balanced events
// ---------------------------------------------------------------
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/y;
const ATTRIBUTE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function readAttributes(raw, source) {
  const result = { style: {}, href: null };

  for (const match of source.matchAll(ATTRIBUTE)) {
    const name = match[1].toLowerCase();
    const value = decode(match[2] ?? match[3] ?? match[4] ?? '');

    if (name === 'style') parseStyle(value, result.style);
    else if (name === 'align') {
      const align = normalizeAlign(value);
      if (align) result.style.align = align;
    } else if (name === 'color' && raw === 'font') {
      const color = normalizeColor(value);
      if (color) result.style.color = color;
    } else if (name === 'href' && raw === 'a') {
      result.href = safeHref(value);
    }
  }

  return result;
}


export function parse(html) {
  const source = String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<![^>]*>/g, '')
    .replace(/<\?[^>]*>/g, '');

  const events = [];
  const stack = []; // { name, emit, event }

  const nearest = (names) => {
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      if (names.includes(stack[index].name)) return index;
    }

    return -1;
  };

  const popTo = (index) => {
    while (stack.length > index) {
      const entry = stack.pop();

      if (entry.emit) {
        // An empty paragraph or heading is removed instead of closed.
        if (TEXT_BLOCKS.has(entry.name) && events[events.length - 1] === entry.event) {
          events.pop();
        } else {
          events.push({ t: 'close', tag: entry.name });
        }
      }

      for (let index = entry.extras.length - 1; index >= 0; index -= 1) {
        events.push({ t: 'close', tag: entry.extras[index] });
      }
    }
  };

  const closeOpenTextBlock = () => {
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      const name = stack[index].name;

      if (TEXT_BLOCKS.has(name)) {
        popTo(index);
        return;
      }

      if (BOUNDARIES.has(name)) return;
    }
  };

  const pushText = (raw) => {
    const text = decode(raw).replace(CONTROL, '');

    if (text === '') return;

    // The nearest tag that is really written out (ignoring harmless spans we dropped).
    let top = '';

    for (let index = stack.length - 1; index >= 0; index -= 1) {
      if (stack[index].emit) {
        top = stack[index].name;
        break;
      }
    }

    // Blank space between list or table tags is only layout.
    if (text.trim() === '' && ['ul', 'ol', 'table', 'thead', 'tbody', 'tr'].includes(top)) return;

    events.push({ t: 'text', text });
  };

  const openTag = (rawName, tagName, attributes) => {
    let name = tagName;

    if (name === 'li') {
      const index = nearest(['ul', 'ol', 'li']);

      if (index === -1) name = 'p';
      else if (stack[index].name === 'li') popTo(index);
    }

    if (name === 'td' || name === 'th') {
      let index = nearest(['td', 'th', 'tr', 'table']);

      if (index !== -1 && stack[index].name !== 'tr' && stack[index].name !== 'table') {
        popTo(index);
        index = nearest(['td', 'th', 'tr', 'table']);
      }

      if (index === -1 || stack[index].name !== 'tr') return; // a cell outside a row is ignored
    }

    if (name === 'tr') {
      const index = nearest(['tr', 'thead', 'tbody', 'table']);

      if (index === -1) return;
      if (stack[index].name === 'tr') popTo(index);
      if (nearest(['thead', 'tbody', 'table']) === -1) return;
    }

    if (name === 'thead' || name === 'tbody') {
      const index = nearest(['thead', 'tbody', 'table']);

      if (index === -1) return;
      if (stack[index].name !== 'table') popTo(index);
    }

    if (['p', 'h2', 'h3', 'ul', 'ol', 'table', 'hr'].includes(name)) closeOpenTextBlock();

    if (name === 'br' || name === 'hr') {
      events.push({ t: 'void', tag: name });
      return;
    }

    const style = STYLED.has(name) ? attributes.style : {};
    let emit = true;

    if (name === 'span' && !styleText(style)) emit = false;
    if (name === 'a' && !attributes.href) emit = false;

    // style="font-weight:bold" and friends (the editor can write these) become real tags
    const extras = [];

    if (name === 'span') {
      if (attributes.style.bold) extras.push('strong');
      if (attributes.style.italic) extras.push('em');
      if (attributes.style.underline) extras.push('u');
      if (attributes.style.strike) extras.push('s');
    }

    for (const extra of extras) {
      events.push({ t: 'open', tag: extra, style: {}, href: null });
    }

    const event = { t: 'open', tag: name, style, href: name === 'a' ? attributes.href : null };

    if (emit) events.push(event);

    stack.push({ name, emit, event, extras });
  };

  const closeTag = (name) => {
    const stopAt = ['li', 'td', 'th', 'table', 'ul', 'ol'];
    const inside = ['p', 'h2', 'h3', 'strong', 'em', 'u', 's', 'a', 'span'].includes(name);

    for (let index = stack.length - 1; index >= 0; index -= 1) {
      if (stack[index].name === name) {
        popTo(index);
        return;
      }

      if (inside && stopAt.includes(stack[index].name)) return;
    }
  };

  let position = 0;
  let textStart = 0;

  while (position < source.length) {
    const lt = source.indexOf('<', position);

    if (lt === -1) break;

    TAG.lastIndex = lt;

    const match = TAG.exec(source);

    if (!match) {
      position = lt + 1; // a lone "<" stays as text
      continue;
    }

    pushText(source.slice(textStart, lt));

    const closing = match[1] === '/';
    const rawName = match[2].toLowerCase();

    position = TAG.lastIndex;
    textStart = position;

    if (DROP_CONTENT.has(rawName)) {
      if (!closing) {
        const end = new RegExp(`</${rawName}\\s*>`, 'i').exec(source.slice(position));

        position = end ? position + end.index + end[0].length : source.length;
        textStart = position;
      }

      continue;
    }

    const name = TAGS[rawName];

    if (!name) continue; // unknown tag: dropped, its text stays

    if (closing) {
      if (name !== 'br' && name !== 'hr') closeTag(name);
    } else {
      openTag(rawName, name, readAttributes(rawName, match[3] || ''));
    }
  }

  pushText(source.slice(textStart));
  popTo(0);

  return events;
}


// ---------------------------------------------------------------
// Step 2a: events -> safe HTML
// ---------------------------------------------------------------
const FONT = 'font-family:Arial,Helvetica,sans-serif;';

// Email programs ignore style sheets, so each tag gets its own inline style.
const EMAIL = {
  p: `${FONT}margin:0 0 14px;font-size:15px;line-height:1.55;color:#222222;`,
  h2: `${FONT}margin:22px 0 8px;font-size:20px;line-height:1.3;color:#0f6b5c;`,
  h3: `${FONT}margin:18px 0 6px;font-size:17px;line-height:1.3;color:#0f6b5c;`,
  ul: `${FONT}margin:0 0 14px;padding-left:22px;font-size:15px;line-height:1.55;color:#222222;`,
  ol: `${FONT}margin:0 0 14px;padding-left:22px;font-size:15px;line-height:1.55;color:#222222;`,
  li: 'margin:0 0 6px;',
  a: 'color:#0f6b5c;text-decoration:underline;',
  table: `${FONT}border-collapse:collapse;width:100%;font-size:14px;`,
  th: `${FONT}padding:9px 10px;border:1px solid #dfe5e3;background:#0f6b5c;color:#ffffff;text-align:left;vertical-align:top;`,
  td: `${FONT}padding:9px 10px;border:1px solid #dfe5e3;color:#222222;text-align:left;vertical-align:top;`,
};

const EMAIL_HR = 'border:none;border-top:1px solid #e3e3e3;margin:18px 0;';


export function sanitizeHtml(html, { email = false } = {}) {
  let out = '';

  for (const event of parse(html)) {
    if (event.t === 'text') {
      out += escapeHtml(event.text);
    } else if (event.t === 'void') {
      out += event.tag === 'br' ? '<br>' : (email ? `<hr style="${EMAIL_HR}">` : '<hr>');
    } else if (event.t === 'close') {
      out += event.tag === 'table' ? '</table></div>' : `</${event.tag}>`;
    } else {
      const user = styleText(event.style);
      const style = (email ? EMAIL[event.tag] || '' : '') + user;
      const attributes = style ? ` style="${escapeHtml(style)}"` : '';

      if (event.tag === 'table') {
        out += email
          ? `<div style="overflow-x:auto;margin:0 0 16px;"><table cellpadding="0" cellspacing="0"${attributes}>`
          : '<div class="rt"><table>';
      } else if (event.tag === 'a') {
        out += `<a href="${escapeHtml(event.href)}" target="_blank" rel="noopener noreferrer"${attributes}>`;
      } else {
        out += `<${event.tag}${attributes}>`;
      }
    }
  }

  return out;
}


// ---------------------------------------------------------------
// Step 2b: events -> plain text (email text part, WhatsApp, character count)
// ---------------------------------------------------------------

/** Only the visible words, for "is it empty?" and length checks. */
export function visibleText(html) {
  return parse(html)
    .filter((event) => event.t === 'text')
    .map((event) => event.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}


/**
 * Plain text version. With { whatsapp: true } bold, italic and strike-through
 * use WhatsApp's own marks (*bold*, _italic_, ~strike~).
 */
export function htmlToText(html, { whatsapp = false } = {}) {
  const lines = [];
  const lists = [];
  let line = '';
  let head = '';
  let cell = null;
  let row = null;
  let link = null;

  const target = () => (cell !== null ? 'cell' : 'line');
  const add = (text) => { if (cell !== null) cell += text; else line += text; };

  const flush = () => {
    const text = line.replace(/\s+/g, ' ').trim();

    if (text) lines.push(head + text);

    line = '';
    head = '';
  };

  const blank = () => {
    if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
  };

  for (const event of parse(html)) {
    if (event.t === 'text') {
      add(event.text);
    } else if (event.t === 'void') {
      if (event.tag === 'br') {
        if (cell !== null) cell += ' '; else flush();
      } else {
        flush();
        lines.push('----------');
        blank();
      }
    } else if (event.t === 'open') {
      const tag = event.tag;

      if (TEXT_BLOCKS.has(tag)) {
        flush();
        if (whatsapp && tag !== 'p') add('*');
      } else if (tag === 'strong') { if (whatsapp) add('*'); }
      else if (tag === 'em') { if (whatsapp) add('_'); }
      else if (tag === 's') { if (whatsapp) add('~'); }
      else if (tag === 'a') link = { href: event.href, start: target() === 'cell' ? cell.length : line.length };
      else if (tag === 'ul' || tag === 'ol') { flush(); lists.push({ ordered: tag === 'ol', count: 0 }); }
      else if (tag === 'li') {
        flush();

        const list = lists[lists.length - 1] || { ordered: false, count: 0 };

        list.count += 1;
        head = '  '.repeat(Math.max(0, lists.length - 1)) + (list.ordered ? `${list.count}. ` : '- ');
      } else if (tag === 'table') flush();
      else if (tag === 'tr') row = [];
      else if (tag === 'td' || tag === 'th') cell = '';
    } else {
      const tag = event.tag;

      if (TEXT_BLOCKS.has(tag)) {
        if (whatsapp && tag !== 'p') add('*');
        flush();
        blank();
      } else if (tag === 'strong') { if (whatsapp) add('*'); }
      else if (tag === 'em') { if (whatsapp) add('_'); }
      else if (tag === 's') { if (whatsapp) add('~'); }
      else if (tag === 'a') {
        if (link && link.href) {
          const shown = (cell !== null ? cell : line).slice(link.start).trim();

          if (shown !== link.href) add(` (${link.href})`);
        }

        link = null;
      } else if (tag === 'li') flush();
      else if (tag === 'ul' || tag === 'ol') {
        flush();
        lists.pop();
        if (lists.length === 0) blank();
      } else if (tag === 'td' || tag === 'th') {
        if (row && cell !== null) row.push(cell.replace(/\s+/g, ' ').trim());
        cell = null;
      } else if (tag === 'tr') {
        if (row && row.length) lines.push(row.join(' | '));
        row = null;
      } else if (tag === 'table') blank();
    }
  }

  flush();

  while (lines.length && lines[lines.length - 1] === '') lines.pop();

  return lines.join('\n');
}
