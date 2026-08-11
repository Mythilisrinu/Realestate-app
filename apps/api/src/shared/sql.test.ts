import { describe, expect, it } from 'vitest';
import { SqlBuilder } from './sql.js';

describe('SqlBuilder', () => {
  it('numbers placeholders sequentially across conditions', () => {
    const builder = new SqlBuilder();
    builder.where(([p]) => `city_id = ${p}`, 7);
    builder.where(([p]) => `price <= ${p}`, 9_000_000);

    expect(builder.whereClause()).toBe('WHERE city_id = $1\n  AND price <= $2');
    expect(builder.params()).toEqual([7, 9_000_000]);
  });

  it('supports multi-value conditions such as a keyset tuple comparison', () => {
    const builder = new SqlBuilder();
    builder.where(([value, id]) => `(price, id) > (${value}::numeric, ${id}::uuid)`, 1000, 'abc');

    expect(builder.whereClause()).toBe('WHERE (price, id) > ($1::numeric, $2::uuid)');
    expect(builder.params()).toEqual([1000, 'abc']);
  });

  it('binds values outside a condition without emitting one', () => {
    const builder = new SqlBuilder();
    builder.where(() => `status = 'PUBLISHED'`);
    const limit = builder.bind(25);

    expect(limit).toBe('$1');
    expect(builder.size).toBe(1);
    expect(builder.params()).toEqual([25]);
  });

  it('emits no WHERE keyword when there are no conditions', () => {
    expect(new SqlBuilder().whereClause()).toBe('');
  });

  it('never interpolates a value into the statement text', () => {
    const builder = new SqlBuilder();
    // A classic injection attempt must end up as data, not as SQL.
    builder.where(([p]) => `title = ${p}`, "'; DROP TABLE properties; --");

    expect(builder.whereClause()).toBe('WHERE title = $1');
    expect(builder.whereClause()).not.toContain('DROP TABLE');
  });
});
