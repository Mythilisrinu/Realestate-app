/**
 * Minimal, parameter-safe SQL fragment builder.
 *
 * The search endpoint composes a different WHERE clause per request from ~12
 * optional filters. Concatenating strings there is how SQL injection and
 * off-by-one placeholder bugs happen, so every condition is registered through
 * this builder, which owns placeholder numbering and never interpolates a
 * value into the statement text.
 */
export class SqlBuilder {
  private readonly conditions: string[] = [];
  private readonly values: unknown[] = [];

  /**
   * `render` receives the placeholder(s) for the values it was given, e.g.
   *   builder.where(([p]) => `city_id = ${p}`, cityId)
   */
  where(render: (placeholders: string[]) => string, ...values: unknown[]): this {
    const placeholders = values.map((value) => {
      this.values.push(value);
      return `$${this.values.length}`;
    });
    this.conditions.push(render(placeholders));
    return this;
  }

  /** Registers a value without a condition (for SELECT/ORDER BY expressions). */
  bind(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }

  whereClause(prefix = 'WHERE'): string {
    return this.conditions.length ? `${prefix} ${this.conditions.join('\n  AND ')}` : '';
  }

  params(): unknown[] {
    return [...this.values];
  }

  get size(): number {
    return this.conditions.length;
  }
}
