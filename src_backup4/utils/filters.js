/**
 * Small helper that builds a safe SQL "WHERE" clause.
 *
 *   const filter = new SqlFilter();
 *   filter.add('s.class_id = ?', classId);
 *   filter.add('s.status = ?', 'Active');
 *   query(`select ... from students s ${filter.where}`, filter.params);
 *
 * Every value goes through a numbered parameter ($1, $2 ...),
 * so user input is never pasted into the SQL text.
 */
export class SqlFilter {
  constructor() {
    this.conditions = [];
    this.params = [];
  }

  add(condition, value) {
    this.params.push(value);
    this.conditions.push(condition.replaceAll('?', `$${this.params.length}`));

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
