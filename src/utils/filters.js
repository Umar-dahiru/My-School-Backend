/**
 * Small helper that builds a safe SQL "WHERE" clause.
 *
 *   filter.add('s.class_id = ?', classId);
 *   filter.add('(s.name ilike ? or s.code ilike ?)', search, search);
 *
 * Values are always bound parameters. A single supplied value is reused for
 * every placeholder in that condition; multiple values bind left-to-right.
 */
export class SqlFilter {
  constructor() {
    this.conditions = [];
    this.params = [];
  }

  add(condition, ...values) {
    const placeholderCount = (condition.match(/\?/g) || []).length;
    if (placeholderCount === 0) {
      throw new Error('A SQL filter condition must contain at least one placeholder.');
    }
    if (values.length === 0) {
      throw new Error('A SQL filter condition requires a bound value.');
    }
    if (values.length > 1 && values.length !== placeholderCount) {
      throw new Error(`Expected ${placeholderCount} filter values, received ${values.length}.`);
    }

    const firstIndex = this.params.length + 1;
    if (values.length === 1) {
      this.params.push(values[0]);
      this.conditions.push(condition.replaceAll('?', `$${firstIndex}`));
    } else {
      let nextIndex = firstIndex;
      const sql = condition.replaceAll('?', () => `$${nextIndex++}`);
      this.params.push(...values);
      this.conditions.push(sql);
    }

    return this;
  }

  get where() {
    if (this.conditions.length === 0) {
      return '';
    }

    return `WHERE ${this.conditions.join(' AND ')}`;
  }
}

/**
 * Read ?page= and ?limit= from the request.
 */
export function getPagination(req, maxLimit = 200) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, parseInt(req.query.limit, 10) || 20));

  return { page, limit, offset: (page - 1) * limit };
}

/**
 * Turn empty strings into null so the database stores a real NULL.
 */
export function emptyToNull(value) {
  return value === '' || value === undefined ? null : value;
}
