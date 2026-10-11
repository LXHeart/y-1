// 部署凭据校验（根目录 validate-* 族）：7 个 *_DATABASE_URL（DATABASE_MIGRATION_URL 加
// EDGE/IDENTITY/MARKETPLACE/FINANCE/TRUST/INTELLIGENCE 六个运行时 URL）须指向同一数据库
// 端点，且登录与密码互异、运行时账号不得为 postgres/public。纯本地判定：不打印或记录
// 凭据，也不连接任何数据库。由 scripts/validate-production-secrets.sh 以 node 调用；
// 契约测试见 tests/deployment/database-access.contract.test.ts。
// 分工（勿混淆）：表归属与 SQL 访问策略校验见 scripts/quality/check-database-access.ts
// （由 npm run contracts:check 调用）。
export function validateDatabaseUrls(env) {
  const names = ['DATABASE_MIGRATION_URL', ...['EDGE', 'IDENTITY', 'MARKETPLACE', 'FINANCE', 'TRUST', 'INTELLIGENCE'].map(d => `${d}_DATABASE_URL`)]
  const users = new Set()
  const passwords = new Set()
  let endpoint
  for (const name of names) {
    let url
    try { url = new URL(env[name]) } catch { throw new Error(`${name} must be a PostgreSQL URL`) }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.username || !url.password || url.pathname.length < 2) {
      throw new Error(`${name} needs a database, login and password`)
    }
    const target = `${url.hostname}:${url.port || '5432'}${url.pathname}`
    if (endpoint && target !== endpoint) throw new Error(`${name} must address the same database endpoint as the migrator`)
    endpoint = target
    const user = decodeURIComponent(url.username)
    if (users.has(user)) throw new Error(`${name} must use a distinct database login`)
    if (name !== 'DATABASE_MIGRATION_URL' && ['postgres', 'public'].includes(user)) throw new Error(`${name} must use a runtime login`)
    const password = decodeURIComponent(url.password)
    if (passwords.has(password)) throw new Error(`${name} must use a distinct database password`)
    passwords.add(password)
    users.add(user)
  }
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  try { validateDatabaseUrls(process.env); console.log('Database URL separation is valid') }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
