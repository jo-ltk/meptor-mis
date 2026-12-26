import { sql, type SQL, type SQLWrapper } from "drizzle-orm"

/**
 * The rows of a query as one JSON value, so that several small reads can share one statement. The one connection answers statements one
 * after the other, so each statement saved is a round trip saved. A column keeps its database name unless the query names it with `.as()`,
 * and dates arrive as text.
 */
export const jsonRows = <T>(query: SQLWrapper): SQL<T[]> => sql<T[]>`(SELECT coalesce(json_agg(t), '[]'::json) FROM ${query} t)`
