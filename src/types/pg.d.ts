/**
 * Minimal ambient types for the `pg` driver.
 *
 * `pg` is a transitive dependency of Payload's Postgres adapter and is not
 * listed in this project's direct dependencies, so `@types/pg` is not
 * installed. The integration suites import it dynamically only to run a few
 * raw-SQL fixture cleanups; this declaration keeps `tsc --noEmit` honest
 * without adding a runtime/dev dependency.
 */
declare module 'pg' {
  export interface QueryResult<R = any> {
    rows: R[]
    rowCount: number | null
  }

  export class Client {
    constructor(config?: { connectionString?: string })
    connect(): Promise<void>
    query<R = any>(sql: string, params?: unknown[]): Promise<QueryResult<R>>
    end(): Promise<void>
  }

  export class Pool {
    constructor(config?: { connectionString?: string })
    connect(): Promise<Client>
    query<R = any>(sql: string, params?: unknown[]): Promise<QueryResult<R>>
    end(): Promise<void>
  }

  const pg: { Client: typeof Client; Pool: typeof Pool }
  export default pg
}
