import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkDatabaseAccess } from '../../scripts/quality/check-database-access'
import { validateDatabaseUrls } from '../../scripts/validate-database-access.mjs'

describe('Database service ownership', () => {
  it('assigns all current tables exactly once and rejects missing ownership or cross-domain writes', () => {
    const policy = readFileSync('contracts/database-access.v1.csv', 'utf8')
    expect(checkDatabaseAccess(process.cwd(), policy)).toBeGreaterThan(200)
    expect(() => checkDatabaseAccess(process.cwd(), policy.replace(/^identity,table,app_users,.*\n/m, ''))).toThrow('no database owner')
    expect(() => checkDatabaseAccess(process.cwd(), policy.replace('identity,read,task,SELECT,', 'identity,read,task,SELECT|UPDATE,'))).toThrow('read only')
  })
  it('rejects credential reuse, different databases and malformed URLs without leaking passwords', () => {
    const env = Object.fromEntries(['DATABASE_MIGRATION_URL', ...['EDGE', 'IDENTITY', 'MARKETPLACE', 'FINANCE', 'TRUST', 'INTELLIGENCE'].map(d => `${d}_DATABASE_URL`)]
      .map((name, i) => [name, `postgresql://role${i}:test-password-${i}@db:5432/grassland`]))
    expect(() => validateDatabaseUrls(env)).not.toThrow()
    expect(() => validateDatabaseUrls({ ...env, EDGE_DATABASE_URL: env.EDGE_DATABASE_URL.replace('test-password-1', 'test-password-2') })).toThrow('distinct database password')
    expect(() => validateDatabaseUrls({ ...env, EDGE_DATABASE_URL: env.FINANCE_DATABASE_URL })).toThrow('distinct')
    expect(() => validateDatabaseUrls({ ...env, EDGE_DATABASE_URL: env.EDGE_DATABASE_URL.replace('/grassland', '/wrong') })).toThrow('same database')
    expect(() => validateDatabaseUrls({ ...env, EDGE_DATABASE_URL: 'test-password' })).toThrow('EDGE_DATABASE_URL must be a PostgreSQL URL')
  })
})
