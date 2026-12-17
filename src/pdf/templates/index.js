// Fixed report-card template registry. Each design shares the normalized report data contract.
import drawClassic from './classic.js';

export default Object.freeze({
  classic: (doc, data, options = {}) => drawClassic(doc, data, { ...options, theme: {"ink":"#172033","muted":"#647082","border":"#cbd5e1","header":"#e8eef5","green":"#2f7a5f","white":"#ffffff","style":"classic"}, compact: false }),
  modern: (doc, data, options = {}) => drawClassic(doc, data, { ...options, theme: {"ink":"#14213d","muted":"#52647c","border":"#c8d7ea","header":"#e7f0ff","green":"#1d4ed8","white":"#ffffff","style":"modern"}, compact: false }),
  minimal: (doc, data, options = {}) => drawClassic(doc, data, { ...options, theme: {"ink":"#111827","muted":"#6b7280","border":"#d1d5db","header":"#f3f4f6","green":"#374151","white":"#ffffff","style":"minimal"}, compact: false }),
  compact: (doc, data, options = {}) => drawClassic(doc, data, { ...options, theme: {"ink":"#172033","muted":"#647082","border":"#cbd5e1","header":"#e8eef5","green":"#2f7a5f","white":"#ffffff","style":"compact"}, compact: true }),
  ledger: (doc, data, options = {}) => drawClassic(doc, data, { ...options, theme: {"ink":"#111827","muted":"#4b5563","border":"#6b7280","header":"#e5e7eb","green":"#1f2937","white":"#ffffff","style":"ledger"}, compact: false }),
  heritage: (doc, data, options = {}) => drawClassic(doc, data, { ...options, theme: {"ink":"#172033","muted":"#596579","border":"#c9b77a","header":"#f4efdf","green":"#142b4a","white":"#ffffff","style":"heritage"}, compact: false }),
  nursery: (doc, data, options = {}) => drawClassic(doc, data, { ...options, theme: {"ink":"#253047","muted":"#667085","border":"#d8dbe8","header":"#fff0e6","green":"#8b6bb1","white":"#ffffff","style":"nursery"}, compact: false }),
});
