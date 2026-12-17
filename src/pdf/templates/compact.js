import drawClassic from './classic.js';

// Compact template shares the same data contract and layout sections, with tighter spacing.
export default function drawCompact(doc, data) {
  return drawClassic(doc, data, { compact: true });
}
