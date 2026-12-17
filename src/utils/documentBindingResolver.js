import { DOCUMENT_BINDINGS, DOCUMENT_TABLE_BINDINGS, validateDocumentTemplate } from './documentTemplate.js';

const MAX_RESOLVED_TABLE_ROWS = 1000;
const TABLE_FIELDS = Object.freeze([
  'subject.name',
  'subject.ca1',
  'subject.ca2',
  'subject.ca3',
  'subject.exam',
  'subject.total',
  'subject.grade',
  'subject.remark',
]);

function readOwnPath(source, path) {
  let value = source;
  for (const key of path.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

function scalarValue(value, binding) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  throw new TypeError(`Document binding "${binding}" must resolve to a scalar value.`);
}

function compare(left, operator, right) {
  if (operator === 'exists') return left !== undefined && left !== null && left !== '';
  if (operator === 'eq') return left === right;
  if (operator === 'neq') return left !== right;
  if (operator === 'gt') return typeof left === 'number' && typeof right === 'number' && left > right;
  if (operator === 'gte') return typeof left === 'number' && typeof right === 'number' && left >= right;
  if (operator === 'lt') return typeof left === 'number' && typeof right === 'number' && left < right;
  if (operator === 'lte') return typeof left === 'number' && typeof right === 'number' && left <= right;
  return false;
}

function resolveComponent(component, data) {
  if (component.type === 'text') {
    const resolvedText = component.binding
      ? scalarValue(readOwnPath(data, component.binding), component.binding)
      : component.text;
    const visible = component.visibleWhen
      ? compare(
        readOwnPath(data, component.visibleWhen.binding),
        component.visibleWhen.operator,
        component.visibleWhen.value
      )
      : true;
    return { ...component, resolvedText, visible };
  }

  if (component.type === 'table') {
    const rows = readOwnPath(data, component.rowsBinding);
    if (rows === undefined || rows === null) return { ...component, resolvedRows: [] };
    if (!Array.isArray(rows)) {
      throw new TypeError(`Document table binding "${component.rowsBinding}" must resolve to an array.`);
    }
    if (rows.length > MAX_RESOLVED_TABLE_ROWS) {
      throw new RangeError(`Document table binding "${component.rowsBinding}" exceeds ${MAX_RESOLVED_TABLE_ROWS} rows.`);
    }
    const resolvedRows = rows.map((row, index) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new TypeError(`Document table row ${index} must be an object.`);
      }
      return Object.fromEntries(component.columns.map((column) => [
        column.field,
        scalarValue(readOwnPath(row, column.field), column.field),
      ]));
    });
    return { ...component, resolvedRows };
  }

  return { ...component };
}

/**
 * Resolve only the schema's approved binding paths against a preassembled,
 * tenant-authorized data object. This function does not query the database,
 * authorize tenant access, render HTML, or sanitize output for a renderer.
 */
export function resolveDocumentTemplate(templateInput, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('Document binding data must be an object.');
  }

  const template = validateDocumentTemplate(templateInput);
  const approvedPaths = new Set([...DOCUMENT_BINDINGS, ...DOCUMENT_TABLE_BINDINGS]);
  const components = [
    ...template.header,
    ...template.sections.flatMap((section) => section.components),
    ...template.footer,
  ];
  for (const component of components) {
    if (component.binding && !approvedPaths.has(component.binding)) {
      throw new Error('Document contains an unapproved binding.');
    }
    if (component.visibleWhen && !approvedPaths.has(component.visibleWhen.binding)) {
      throw new Error('Document contains an unapproved visibility binding.');
    }
    if (component.type === 'table' && !approvedPaths.has(component.rowsBinding)) {
      throw new Error('Document contains an unapproved table binding.');
    }
    if (component.type === 'table' && component.columns.some((column) => !TABLE_FIELDS.includes(column.field))) {
      throw new Error('Document contains an unapproved table field.');
    }
  }

  return {
    schemaVersion: template.schemaVersion,
    page: template.page,
    header: template.header.map((component) => resolveComponent(component, data)),
    sections: template.sections.map((section) => ({
      ...section,
      components: section.components.map((component) => resolveComponent(component, data)),
    })),
    footer: template.footer.map((component) => resolveComponent(component, data)),
  };
}
