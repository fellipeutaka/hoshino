import { sql } from "drizzle-orm";

/** List values for `in`. Takes one of D1's 100 parameters, whatever the length. */
export function valueList(values: readonly string[] | readonly number[]) {
  return sql`(select value from json_each(${JSON.stringify(values)}))`;
}
