/**
 * 数据库访问契约校验（scripts/quality/ 门禁族）。
 *
 * 本校验＝读 contracts/database-access.v1.csv，对照 platform-java 各服务
 * db/bootstrap 与 db/migration SQL 清单（复用同目录 lifecycle-inventory 扫描）
 * 校验表归属与跨域只读策略：每表恰一个域 owner、跨域 read 与 flyway history 仅
 * SELECT、函数权限与登记一致。由 npm run contracts:check 调用（contracts:check
 * 是 npm run lint 主链末段）；契约测试见 tests/deployment/database-access.contract.test.ts。
 *
 * 分工（勿混淆）：7 个 *_DATABASE_URL 凭据分离校验见仓库根
 * scripts/validate-database-access.mjs（由 validate-production-secrets.sh 调用）。
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { scanSqlInventory } from './lifecycle-inventory'

export function checkDatabaseAccess(root: string, source = readFileSync(resolve(root, 'contracts/database-access.v1.csv'), 'utf8')) {
  const domains = ['identity', 'marketplace', 'finance', 'trust', 'intelligence']
  const roots = ['database-bootstrap', ...domains.map(d => `${d}-service`)].map(service => ({
    service: service === 'database-bootstrap' ? 'bootstrap' : service.replace('-service', ''),
    dir: resolve(root, `platform-java/services/${service}/src/main/resources/db/${service === 'database-bootstrap' ? 'bootstrap' : 'migration'}`),
    versioned: true,
  }))
  const inventory = scanSqlInventory(root, roots)
  if (inventory.unsupported.length) throw new Error('Unsupported SQL requires database ownership review')
  const owners = new Map<string, string>()
  const functions = new Set<string>()
  const known = new Set(inventory.tables.map(t => t.id.replace('public.', '')))
  for (const line of source.trim().split('\n').slice(1)) {
    const [domain, kind, name, permissions, reason] = line.split(',')
    if (![...domains, 'edge'].includes(domain) || !reason || !/^[a-z_][a-z_0-9]*$/.test(name)) throw new Error(`Invalid access policy entry: ${name}`)
    if (!['table', 'read', 'history', 'function'].includes(kind)) throw new Error(`Unknown access policy kind: ${kind}`)
    if (kind === 'read' || kind === 'history') {
      if (permissions !== 'SELECT') throw new Error(`Cross-domain/history access must be read only: ${name}`)
    }
    if (kind === 'function') {
      const expected = name === 'ledger_maintenance_delete_journals' ? 'NONE' : 'EXECUTE'
      if (domain === 'edge' || functions.has(name) || permissions !== expected) throw new Error(`Unexpected function permissions: ${name}`)
      functions.add(name)
    }
    if (kind === 'table') {
      if (domain === 'edge' || owners.has(name)) throw new Error(`Table must have one domain owner: ${name}`)
      if (!known.has(name)) throw new Error(`Unknown owned table: ${name}`)
      const expected = ['journal', 'posting'].includes(name) ? 'SELECT|INSERT' : 'SELECT|INSERT|UPDATE|DELETE'
      if (permissions !== expected) throw new Error(`Unexpected runtime permissions: ${name}`)
      owners.set(name, domain)
    }
  }
  for (const table of known) if (!owners.has(table)) throw new Error(`Table has no database owner: ${table}`)
  return owners.size
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(`Database ownership verified: ${checkDatabaseAccess(process.cwd())} tables`)
}
