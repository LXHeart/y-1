#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ "${DH_E2E:-0}" == "1" || "${DH_FIX2_E2E:-0}" == "1" ]]; then
  echo '实时数字人已退役，不再启动旧实时验收栈。' >&2
  exit 2
fi
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-y1-e2e-local}"
VOICE_E2E="${VOICE_E2E:-0}"
if [[ "$VOICE_E2E" == "1" ]]; then
  [[ "$PROJECT_NAME" == "y1-task108-e2e" ]] || { echo 'VOICE_E2E requires fresh y1-task108-e2e' >&2; exit 2; }
  export CANVAS_E2E_TEXT_FIXTURE=0 HYPIT_FIX2_TEXT_FIXTURE=0 HYPIT_E2E=0 DH_E2E=0 DH_FIX2_E2E=0
fi
source "$ROOT_DIR/scripts/lib/local-stack.sh"
# Fresh means no pre-existing containers/volumes may be overwritten. The supervisor
# owns only this run's isolated resources, including resets between browser engines.
local_stack_enter "$PROJECT_NAME" "$ROOT_DIR/scripts/ci-e2e.sh" --fresh --cleanup -- "$@"
export E2E_WORKERS=1
CANVAS_E2E_TEXT_FIXTURE="${CANVAS_E2E_TEXT_FIXTURE:-0}"
export CANVAS_E2E_TEXT_FIXTURE
# C107F2-37：受控文本模型 fixture（journey G2–G5）——仅测试栈叠加，生产/日常开发不变。
HYPIT_FIX2_TEXT_FIXTURE="${HYPIT_FIX2_TEXT_FIXTURE:-0}"
export HYPIT_FIX2_TEXT_FIXTURE
export HYPIT_FIX2_PROVIDER_TOKEN="${HYPIT_FIX2_PROVIDER_TOKEN:-$(openssl rand -hex 24)}"
if [[ "$CANVAS_E2E_TEXT_FIXTURE" == "1" && "$PROJECT_NAME" != "y1-e2e-task102" ]]; then
  echo "Canvas model fixture requires the isolated y1-e2e-task102 Compose project" >&2
  exit 1
fi
FRONTEND_PORT="${FRONTEND_PORT:-18080}"
OPS_FRONTEND_PORT="${OPS_FRONTEND_PORT:-18081}"
# 任务书 #76：AI 创作中心独立 origin（第三入口 ai.html → 容器 82）
AI_FRONTEND_PORT="${AI_FRONTEND_PORT:-18082}"
MINIO_PROXY_PORT="${MINIO_PROXY_PORT:-19002}"
LOCAL_DB_PORT="${LOCAL_DB_PORT:-15432}"
export COMPOSE_PROJECT_NAME="$PROJECT_NAME"
# e2e 小内存 runner（私有仓库 2C/7G）护栏：六个默认 JVM（各可至 ~1.7G）+ Kafka 1G 堆 +
# PG/Redis/MinIO/Temporal/chromium 同挤一台会触发内核 OOM-kill（2026-09-06 实录：edge-bff
# 栈起后 ~70s 被静默击杀重启，凭据创建请求 connection reset）。
export SERVICE_JAVA_TOOL_OPTIONS="${SERVICE_JAVA_TOOL_OPTIONS:--Xmx512m}"
export E2E_KAFKA_HEAP_OPTS="${E2E_KAFKA_HEAP_OPTS:--Xmx384m -Xms128m}"
export FRONTEND_PORT OPS_FRONTEND_PORT AI_FRONTEND_PORT MINIO_PROXY_PORT LOCAL_DB_PORT
# 不能与 OPS_FRONTEND_PORT(18081) 撞——compose 里 frontend 的 81 口与 edge-bff 都从这组
# env 发布宿主端口，3f4ae1e4 起两者同为 18081 导致 frontend 容器 bind 失败（2026-09-06 实录）。
export EDGE_BFF_PORT="${EDGE_BFF_PORT:-18085}"
export KAFKA_PORT="${KAFKA_PORT:-19092}"
export REDIS_PORT="${REDIS_PORT:-16379}"
export MINIO_API_PORT="${MINIO_API_PORT:-19000}"
export MINIO_CONSOLE_PORT="${MINIO_CONSOLE_PORT:-19001}"
export TEMPORAL_GRPC_PORT="${TEMPORAL_GRPC_PORT:-17233}"
export SETTLEMENT_DAY_SECONDS="${SETTLEMENT_DAY_SECONDS:-2}"
# C11 争议窗口下限在 E2E 关闭（否则 Lv5 T+1 也被抬到 48h，结算等待全部超时）。
export MARKETPLACE_SETTLEMENT_DISPUTE_WINDOW_SECONDS="${MARKETPLACE_SETTLEMENT_DISPUTE_WINDOW_SECONDS:-0}"
export MARKETPLACE_SYSTEM_ACTOR_ACCOUNT_ID="${MARKETPLACE_SYSTEM_ACTOR_ACCOUNT_ID:-00000000-0000-0000-0000-000000000901}"
# 任务书 #76：跨应用 origin 运行时配置（nginx envsubst → /app-config.js）+ e2e 的 AI 应用锚
export AI_APP_ORIGIN="http://127.0.0.1:${AI_FRONTEND_PORT}"
export GRASSLAND_ORIGIN="http://127.0.0.1:${FRONTEND_PORT}"

export E2E_EMAIL="${E2E_EMAIL:-e2e-ci@test.local}"
# API 面 spec（clone/recovery/studio/entrypoints）默认 E2E_ACCOUNT 登录——桥接到
# 本脚本种下的 e2e-ci 账号（否则落到不存在的 e2e@test.local → 401 → toBeTruthy 假，
# V-09 首跑实录）。
export E2E_ACCOUNT="${E2E_ACCOUNT:-${E2E_EMAIL}}"
export E2E_PASSWORD="${E2E_PASSWORD:-E2e!$(openssl rand -hex 16)}"
export E2E_DISPLAY_NAME="${E2E_DISPLAY_NAME:-CI E2E User}"
export E2E_ADMIN_EMAIL="${E2E_ADMIN_EMAIL:-e2e-admin-ci@test.local}"
export E2E_ADMIN_PASSWORD="${E2E_ADMIN_PASSWORD:-Admin!$(openssl rand -hex 16)}"
export E2E_ADMIN_DISPLAY_NAME="${E2E_ADMIN_DISPLAY_NAME:-CI E2E Admin}"
export PUBLIC_FORWARDED_PROTO=http
export TRUSTED_PROXY_CIDR=127.0.0.1/32
export FRONTEND_ORIGIN="http://127.0.0.1:${FRONTEND_PORT}"
export PUBLIC_BACKEND_ORIGIN="$FRONTEND_ORIGIN"
export CORS_ORIGIN="$FRONTEND_ORIGIN"
export MINIO_PUBLIC_BASE_URL="http://127.0.0.1:${MINIO_PROXY_PORT}"
export SESSION_COOKIE_SECURE=never
export SESSION_COOKIE_SAME_SITE=Lax
export DATABASE_URL='postgresql://grassland:grassland@postgres-local:5432/grassland'
export LOCAL_DB_USER=grassland LOCAL_DB_PASSWORD=grassland LOCAL_DB_NAME=grassland
export NODE_ENV=production
export DOUYIN_USER_AGENT='CI E2E'
export BILIBILI_USER_AGENT='CI E2E'
export DOUYIN_PROXY_TOKEN_SECRET="$(openssl rand -hex 32)"
export BILIBILI_PROXY_TOKEN_SECRET="$(openssl rand -hex 32)"
export MINIO_ROOT_USER=ci-minio
export MINIO_ROOT_PASSWORD="$(openssl rand -hex 32)"
export MINIO_ACCESS_KEY=ci-media-runtime
# MinIO service-account secrets must be 8-40 characters (root password has no
# this limit); keep the isolated E2E credential within that provider boundary.
export MINIO_SECRET_KEY="$(openssl rand -hex 20)"
# 任务书 #58：QWEN_* env 已删——平台模型假端点（qwen-e2e.invalid）经治理台控制面 API 三件套
# 落库（见 configure_platform_ai）：origin → 凭据（明文经 API 服务端信封加密）→ text/primary 行。
# ee9032b 起平台 client 构造期对 provider 域名做 DNS pinning 强解析：.invalid 假域名恒解析失败，
# 预置固定表（ai.dns-pinning.trusted-domains）跳过系统 DNS。真实 AI 调用连 127.0.0.1 拒连，
# 走网络错误降级——与 pinning 前「解析失败」行为等价，e2e 不打真 AI。
export AI_DNS_PINNING_TRUSTED_DOMAINS='qwen-e2e.invalid=127.0.0.1'
# 控制面三件套用的假凭据（仅落库加密，从不打真上游）；e2e-admin 口令与 e2e-seed.ts 共用。
export PLATFORM_AI_E2E_BASE_URL='https://qwen-e2e.invalid/v1'
export PLATFORM_AI_E2E_API_KEY="$(openssl rand -hex 32)"
export PLATFORM_AI_E2E_ORIGIN='https://qwen-e2e.invalid'
if [[ "$CANVAS_E2E_TEXT_FIXTURE" == "1" ]]; then
  export CANVAS_E2E_PROVIDER_TOKEN="$(openssl rand -hex 32)"
  export PLATFORM_AI_E2E_BASE_URL='http://localhost:18999/v1'
  export PLATFORM_AI_E2E_ORIGIN='http://localhost:18999'
  export PLATFORM_AI_E2E_API_KEY="$CANVAS_E2E_PROVIDER_TOKEN"
fi
if [[ "$VOICE_E2E" == "1" ]]; then
  export VOICE_PROVIDER_TOKEN="$(openssl rand -hex 32)"
  export PLATFORM_AI_E2E_BASE_URL='http://localhost:18999/v1'
  export PLATFORM_AI_E2E_ORIGIN='http://localhost:18999'
  export PLATFORM_AI_E2E_API_KEY="$VOICE_PROVIDER_TOKEN"
fi
export E2E_SEED_PASSWORD="${E2E_PASSWORD:-test-password-2026}"
export E2E_SEED_ADMIN_EMAIL='e2e-admin@test.local'
# The isolated stack uses Temporal's plaintext development server. Explicitly
# clear production mTLS paths so the SDK does not interpret a host directory
# or inherited environment value as a certificate file.
export TEMPORAL_ENABLE_HTTPS=false
export TEMPORAL_MTLS_CERT_CHAIN_FILE=
export TEMPORAL_MTLS_KEY_FILE=
export TEMPORAL_MTLS_SERVER_NAME=
export TEMPORAL_NAMESPACE=default
# C100-08：高负载下 workflow 首跑类加载超 SDK 默认 1s 死锁窗 → TMPRL1101 误杀重试风暴；
# e2e 栈放宽到 60s；生产默认 1000 不动。
export TEMPORAL_DEADLOCK_DETECTION_TIMEOUT_MS="${TEMPORAL_DEADLOCK_DETECTION_TIMEOUT_MS:-60000}"
export IDENTITY_ACCESS_TOKEN_SECRET="$(openssl rand -hex 32)"
# 三浏览器矩阵共享 127.0.0.1：登录防滥用限流放宽到矩阵口径（隔离栈自建 Redis，默认值不动生产）。
export IDENTITY_SECURITY_LOGIN_RATE_LIMIT_IP_MAX=200
export IDENTITY_SECURITY_LOGIN_RATE_LIMIT_ACCOUNT_IP_MAX=100
export IDENTITY_KYB_MEDIA_VALIDATION_TIMEOUT_MS=10000
export CRYPTO_KEK_BASE64="$(openssl rand -base64 32 | tr -d '\n')"
export SESSION_SECRET="$(openssl rand -hex 32)"
export TRUST_EVIDENCE_PSEUDONYM_SECRET="$(openssl rand -hex 32)"

for key in \
  IDENTITY_ASSERTION_KEY_EDGE_USER_IDENTITY \
  IDENTITY_ASSERTION_KEY_EDGE_USER_MARKETPLACE \
  IDENTITY_ASSERTION_KEY_EDGE_USER_FINANCE \
  IDENTITY_ASSERTION_KEY_EDGE_USER_TRUST \
  IDENTITY_ASSERTION_KEY_EDGE_USER_INTELLIGENCE \
  IDENTITY_ASSERTION_KEY_MARKETPLACE_SERVICE_FINANCE \
  IDENTITY_ASSERTION_KEY_MARKETPLACE_SERVICE_TRUST \
  IDENTITY_ASSERTION_KEY_MARKETPLACE_SERVICE_INTELLIGENCE \
  IDENTITY_ASSERTION_KEY_MARKETPLACE_SERVICE_IDENTITY \
  IDENTITY_ASSERTION_KEY_IDENTITY_SERVICE_FINANCE \
  IDENTITY_ASSERTION_KEY_IDENTITY_SERVICE_MARKETPLACE \
  IDENTITY_ASSERTION_KEY_IDENTITY_SERVICE_TRUST \
  IDENTITY_ASSERTION_KEY_IDENTITY_SERVICE_INTELLIGENCE \
  IDENTITY_ASSERTION_KEY_TRUST_SERVICE_FINANCE \
  IDENTITY_ASSERTION_KEY_TRUST_SERVICE_MARKETPLACE \
  IDENTITY_ASSERTION_KEY_TRUST_SERVICE_IDENTITY \
  IDENTITY_ASSERTION_KEY_INTELLIGENCE_SERVICE_MARKETPLACE \
  IDENTITY_ASSERTION_KEY_INTELLIGENCE_SERVICE_FINANCE \
  IDENTITY_ASSERTION_KEY_INTELLIGENCE_SERVICE_IDENTITY; do
  printf -v "$key" '%s' "$(openssl rand -hex 32)"
  export "$key"
done

dc() {
  local -a compose_files=(-f "$ROOT_DIR/docker-compose.yml")
  if [[ "$VOICE_E2E" == "1" ]]; then compose_files+=(-f "$ROOT_DIR/tests/e2e/fixtures/creation-voice.compose.yml"); fi
  if [[ "$CANVAS_E2E_TEXT_FIXTURE" == "1" ]]; then
    compose_files+=(-f "$ROOT_DIR/tests/e2e/fixtures/canvas-model.compose.yml")
  fi
  if [[ "$HYPIT_FIX2_TEXT_FIXTURE" == "1" ]]; then
    compose_files+=(-f "$ROOT_DIR/tests/e2e/fixtures/hypit-fix2-model.compose.yml")
  fi
  # 任务书 #107-3 C107-24（§13.3 登记）：默认关闭的 Hypit 测试扩展点——仅 HYPIT_E2E=1
  # 时叠加真实 Node broker + intelligence HYPIT 面 + edge 旗标子集
  # （deploy/hypit/compose.test.yml）；缺省栈行为不变。
  if [[ "${HYPIT_E2E:-0}" == "1" ]]; then
    compose_files+=(-f "$ROOT_DIR/deploy/hypit/compose.test.yml")
  fi
  node "$ROOT_DIR/scripts/local-stack.mjs" compose --project-name "$PROJECT_NAME" --env-file /dev/null "${compose_files[@]}" -- "$@"
}

# Full public E2E requires frontend -> Edge -> five Java services by the actual
# dependency graph. Optional suites add only their explicitly enabled sidecars.
# redis 必须显式在列：内部断言 replay guard（RedisAssertionReplayGuard）对共享
# redis 不可达 fail-closed（拒绝断言 → 全部认证 API 401「未登录」），而 Java 服务
# 对它只是 URL 软依赖、compose depends_on 不含它——缺了它整条认证链静默断（V-09
# 首跑实录：login 200 但所有带断言请求 401）。
E2E_SERVICES=(frontend redis identity-service marketplace-service finance-service trust-service intelligence-service)
if [[ "$VOICE_E2E" == "1" ]]; then E2E_SERVICES+=(creation-voice-provider); fi
if [[ "$CANVAS_E2E_TEXT_FIXTURE" == "1" ]]; then E2E_SERVICES+=(canvas-text-provider); fi
# hypit-fix2 文本模型 fixture 同理：overlay 里的 sidecar 不在依赖图上，不显式点名
# 就不会被拉起——planner/综合分析全连空 → journey 链 15m 超时假死（V-09 实录）。
if [[ "$HYPIT_FIX2_TEXT_FIXTURE" == "1" ]]; then E2E_SERVICES+=(hypit-fix2-text-provider); fi
if [[ "${HYPIT_E2E:-0}" == "1" ]]; then E2E_SERVICES+=(hypit-backend hypit-author-runner); fi

capture_failure_logs() {
  local status="$1"
  if [[ "$status" -eq 0 ]]; then
    return
  fi
  mkdir -p test-artifacts
  dc ps > test-artifacts/compose-ps.txt 2>&1 || true
  dc ps -a > test-artifacts/compose-ps-all.txt 2>&1 || true
  # 容器死因取证：exit code + OOMKilled + 重启数——静默死亡+自动重启的容器只有这里能看清
  dc ps -aq 2>/dev/null | xargs -r docker inspect \
    --format '{{.Name}} status={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}' \
    > test-artifacts/compose-inspect.txt 2>&1 || true
  dc logs --no-color --tail=300 > test-artifacts/compose.log 2>&1 || true
  if [[ "$CANVAS_E2E_TEXT_FIXTURE" == "1" ]]; then
    local evidence="test-artifacts/task-102/commands/e2e-${engine:-setup}-$(date -u +%Y%m%dT%H%M%SZ)"
    mkdir -p "$evidence"
    cp test-artifacts/compose*.txt test-artifacts/compose.log "$evidence/" 2>/dev/null || true
  fi
}

cleanup() {
  local status=$?
  capture_failure_logs "$status"
  # The outer supervisor cleans even when the shell receives INT/TERM.
  exit "$status"
}
trap cleanup EXIT

wait_for_postgres() {
  local max_attempts="${1:-60}"
  local attempts=0
  while (( attempts < max_attempts )); do
    if dc exec -T postgres-local pg_isready -U "$LOCAL_DB_USER" -d "$LOCAL_DB_NAME" >/dev/null 2>&1; then
      return 0
    fi
    attempts=$((attempts + 1))
    sleep 2
  done
  echo "Timed out waiting for postgres-local" >&2
  return 1
}

dc up -d postgres-local
wait_for_postgres 60

HOST_DATABASE_URL="postgresql://${LOCAL_DB_USER}:${LOCAL_DB_PASSWORD}@127.0.0.1:${LOCAL_DB_PORT}/${LOCAL_DB_NAME}"

if [[ "${SKIP_JAVA_BUILD:-0}" != "1" ]]; then
  (
    cd platform-java
    # Local macOS machines may still default to Java 8 even when the project JDK is installed.
    source "$ROOT_DIR/scripts/lib/java-runtime.sh"
    ensure_java_runtime 25
    ./gradlew \
      :services:database-bootstrap:bootJar \
      :services:edge-bff:bootJar \
      :services:identity-service:bootJar \
      :services:marketplace-service:bootJar \
      :services:finance-service:bootJar \
      :services:trust-service:bootJar \
      :services:intelligence-service:bootJar \
      --no-daemon --no-parallel --max-workers=1 --console=plain
  )
fi

dc build database-bootstrap
dc run --rm database-bootstrap

# 镜像只构建一次；栈的 up/wait/seed 在 per-engine 循环里做（见下）
dc build "${E2E_SERVICES[@]}"

wait_for_public_endpoint() {
  local path="$1"
  local expected_status="${2:-}"
  local attempts=0
  while (( attempts < 120 )); do
    local code
    code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 3 "http://127.0.0.1:${FRONTEND_PORT}${path}" || true)"
    if [[ "$code" =~ ^[0-9]+$ ]] && (( code > 0 && code < 500 )) \
      && [[ -z "$expected_status" || "$code" == "$expected_status" ]]; then
      return 0
    fi
    attempts=$((attempts + 1))
    sleep 2
  done
  echo "Timed out waiting for ${path}" >&2
  return 1
}

# 栈的 up/wait/seed 由 per-engine 循环里的 reset_stack 统一做（三引擎各自干净状态）。
wait_for_java_schema() {
  local max_attempts="${1:-120}"
  local attempts=0
  while (( attempts < max_attempts )); do
    if dc exec -T postgres-local psql \
      -U "$LOCAL_DB_USER" -d "$LOCAL_DB_NAME" -v ON_ERROR_STOP=1 -Atqc \
      "SELECT CASE WHEN to_regclass('public.task_application') IS NOT NULL
                    AND to_regclass('public.reputation_level_rule') IS NOT NULL
                    AND to_regclass('public.refresh_token') IS NOT NULL
                  THEN 'ready' ELSE 'waiting' END" 2>/dev/null | grep -qx ready; then
      return 0
    fi
    attempts=$((attempts + 1))
    sleep 2
  done
  echo "Timed out waiting for Java service schemas" >&2
  return 1
}

# 浏览器矩阵（第八批工程项）：三引擎共享同一套 spec，但**每引擎重置栈**——specs 断言
# 新播种的干净状态（空任务列表等），同栈连跑三遍会被前一引擎写入的状态污染。
E2E_ENGINES="${E2E_ENGINES:-chromium firefox webkit}"
# 任务书 #98 C98-06：可选 spec 限定（空格分隔的路径透传给 playwright；缺省空 = 全量）。
# task98-full-chain 例外：整栈链路依赖冷静期秒级压缩
# （MARKETPLACE_COMMERCE_SPLIT_COOLDOWN_SECONDS_OVERRIDE，仅 ci-e2e-98-only.sh 提供），
# 默认矩阵的真实 2 天冷静期会让「分账完成」轮询必然超时——缺省排除，走专用变体；
# 显式传 E2E_SPECS 点名时不受限（98-only 变体即此路径）。
E2E_SPECS="${E2E_SPECS:-$(ls tests/e2e/*.spec.ts | grep -v 'task98-full-chain' | tr '\n' ' ')}"

reset_stack() {
  node "$ROOT_DIR/scripts/local-stack.mjs" reset
  mkdir -p test-artifacts
  dc up -d --wait --wait-timeout 600 "${E2E_SERVICES[@]}" > test-artifacts/compose-up.log 2>&1
  wait_for_public_endpoint /health 200
  wait_for_public_endpoint /api/auth/captcha 200
  wait_for_java_schema 120
  DATABASE_URL="$HOST_DATABASE_URL" npm run e2e:seed:auth >/dev/null
  DATABASE_URL="$HOST_DATABASE_URL" npx tsx scripts/e2e-seed.ts >/dev/null
  if [[ "$CANVAS_E2E_TEXT_FIXTURE" == "1" ]]; then
    local fixture_ready=0
    for (( attempt=0; attempt<60; attempt++ )); do
      if dc exec -T canvas-text-provider node -e "fetch('http://127.0.0.1:18999/__health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))" >/dev/null 2>&1; then
        fixture_ready=1
        break
      fi
      sleep 2
    done
    if [[ "$fixture_ready" != "1" ]]; then echo "Canvas text fixture did not become ready" >&2; return 1; fi
  fi
  configure_platform_ai
  wait_for_public_endpoint /api/tasks/feed 401
  wait_for_public_endpoint /api/finance/wallets/me 401
  wait_for_public_endpoint /api/trust/disputes 405
  wait_for_public_endpoint /api/media/media 404
}

# 任务书 #58 决策 K：栈起来后经治理台控制面 API 完成「三件套」——受信端点 → 凭据（明文经 API
# 服务端信封加密，KEK 已由 CRYPTO_KEK_BASE64 提供）→ text/primary 模型行。不采用手工拼密文 SQL。
# 冷启动韧性（107-fix-2 V-09 实录 2026-10-01）：栈 up --wait 健康后的首请求仍可能
# 抖动——firefox/webkit 两引擎在同一 trusted-origin POST 上 000 超时早退（0 字节、
# 无响应），chromium 同机同步骤却过。三件套全部幂等（已存在 409=成功），对传输层
# 失败（000）与 5xx 做有界重试，不让整引擎会话死于一次抖动。
configure_platform_ai() {
  local base="http://127.0.0.1:${FRONTEND_PORT}"
  local jar
  jar="$(mktemp)"
  local attempt login_code
  login_code=""
  for attempt in 1 2 3 4; do
    login_code="$(curl -sS -o /dev/null -w '%{http_code}' -c "$jar" \
      -H 'Content-Type: application/json' \
      -d "{\"email\":\"${E2E_SEED_ADMIN_EMAIL}\",\"password\":\"${E2E_SEED_PASSWORD}\"}" \
      --max-time 10 "$base/api/auth/login" || true)"
    [[ "$login_code" == "200" ]] && break
    sleep 5
  done
  if [[ "$login_code" != "200" ]]; then
    echo "platform AI control-plane login failed (status=${login_code})" >&2
    rm -f "$jar"
    return 1
  fi
  # 1) 受信端点（已存在 → 409 视为成功；新库首跑必然 201）
  local origin_code origin_body
  origin_code=""
  for attempt in 1 2 3 4; do
    origin_body="$(curl -sS -w '\n%{http_code}' -b "$jar" \
      -H 'Content-Type: application/json' \
      -d "{\"origin\":\"${PLATFORM_AI_E2E_ORIGIN}\",\"label\":\"CI e2e 测试端点\"}" \
      --max-time 10 "$base/api/admin/ai/trusted-origins" || true)"
    origin_code="$(printf '%s' "$origin_body" | tail -1)"
    [[ "$origin_code" == "201" || "$origin_code" == "409" ]] && break
    sleep 5
  done
  if [[ "$origin_code" != "201" && "$origin_code" != "409" ]]; then
    # 失败证据带响应体（401 是断言缺/坏还是会话无效，看 body 才能归因）。
    echo "platform AI trusted-origin create failed (status=${origin_code}) body=$(printf '%s' "$origin_body" | head -1 | head -c 400)" >&2
    rm -f "$jar"
    return 1
  fi
  # 2) 平台凭据（带密钥，服务端信封加密落库）。幂等性说明：响应丢失后的重试会落
  # 重复行（name 无唯一约束），fresh 栈 per-engine 重置下无害；测试只认本次返回 id。
  local credential_id
  credential_id=""
  for attempt in 1 2 3 4; do
    credential_id="$(curl -sS -b "$jar" \
      -H 'Content-Type: application/json' \
      -d "{\"name\":\"qwen-e2e\",\"provider\":\"openai-completions\",\"baseUrl\":\"${PLATFORM_AI_E2E_BASE_URL}\",\"apiKey\":\"${PLATFORM_AI_E2E_API_KEY}\"}" \
      --max-time 10 "$base/api/admin/ai/credentials" \
      | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.parse(d).id||"")}catch{console.log("")}})' || true)"
    [[ -n "$credential_id" ]] && break
    sleep 5
  done
  if [[ -z "$credential_id" ]]; then
    echo "platform AI credential create failed" >&2
    rm -f "$jar"
    return 1
  fi
  # 3) text/primary 模型行（挂上面凭据；已有行 → 409 视为幂等成功）
  local model_code
  model_code=""
  for attempt in 1 2 3 4; do
    model_code="$(curl -sS -o /dev/null -w '%{http_code}' -b "$jar" \
      -H 'Content-Type: application/json' \
      -d "{\"capability\":\"text\",\"modelRole\":\"primary\",\"credentialId\":\"${credential_id}\",\"model\":\"qwen-plus\"}" \
      --max-time 10 "$base/api/admin/ai/models" || true)"
    [[ "$model_code" == "201" || "$model_code" == "409" ]] && break
    sleep 5
  done
  rm -f "$jar"
  if [[ "$model_code" != "201" && "$model_code" != "409" ]]; then
    echo "platform AI model create failed (status=${model_code})" >&2
    return 1
  fi
}

for engine in $E2E_ENGINES; do
  echo "==> e2e engine: ${engine}"
  reset_stack
  engine_status=0
  # 引擎会话若在 playwright 前早退（configure/seed 失败），残留的上一引擎 junit 会被
  # 证据复制误当成「本引擎结果」（V-09 实录 firefox 早退却带上 chromium 的 18 用例）。
  rm -f test-artifacts/playwright-results.xml
  BASE_URL="http://127.0.0.1:${FRONTEND_PORT}" OPS_BASE_URL="http://127.0.0.1:${OPS_FRONTEND_PORT}" AI_BASE_URL="http://127.0.0.1:${AI_FRONTEND_PORT}" E2E_DATABASE_URL="$HOST_DATABASE_URL" E2E_SHOT_DIR="${E2E_SHOT_DIR:-}" \
    npm run e2e -- --project="${engine}" ${E2E_SPECS} || engine_status=$?
  if [[ "$VOICE_E2E" == "1" ]]; then
    mkdir -p "test-artifacts/task-108/e2e/$engine"
    cp test-artifacts/playwright-results.xml "test-artifacts/task-108/e2e/$engine/"
    dc exec -T creation-voice-provider node -e 'fetch("http://127.0.0.1:18999/__calls",{headers:{Authorization:"Bearer "+process.env.VOICE_PROVIDER_TOKEN}}).then(r=>r.json()).then(v=>console.log(JSON.stringify(v)))' > "test-artifacts/task-108/e2e/$engine/provider-calls.json"
    if [[ "$engine_status" -eq 0 ]]; then
    node - "test-artifacts/task-108/e2e/$engine/provider-calls.json" <<'NODE'
const fs = require('node:fs')
const { calls } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const voiced = calls.filter(call => call.voiceSections === 1)
if (voiced.length < 42 || voiced.some(call => !call.hasFactBoundary)) {
  throw new Error(`voice fixture evidence incomplete: ${voiced.length}/42 profile requests with fact boundary required`)
}
NODE
    fi
  fi
  if [[ -n "${TASK103_EVIDENCE_DIR:-}" ]]; then
    evidence="${TASK103_EVIDENCE_DIR}/${engine}"
    mkdir -p "$evidence"
    cp test-artifacts/playwright-results.xml "$evidence/" 2>/dev/null || true
    cp test-artifacts/task-103/fixtures/run-manifest.json "$evidence/" 2>/dev/null || true
    cp test-artifacts/task-103/e2e/fact-check.json "$evidence/" 2>/dev/null || true
    if [[ -d test-artifacts/playwright ]]; then cp -R test-artifacts/playwright "$evidence/"; fi
  fi
  if [[ "$CANVAS_E2E_TEXT_FIXTURE" == "1" ]]; then
    evidence="test-artifacts/task-102/commands/e2e-${engine}-$(date -u +%Y%m%dT%H%M%SZ)"
    mkdir -p "$evidence"
    cp test-artifacts/playwright-results.xml "$evidence/" 2>/dev/null || true
    if [[ "$engine_status" -ne 0 ]]; then cp -R test-artifacts/playwright "$evidence/" 2>/dev/null || true; fi
  fi
  if [[ "$engine_status" -ne 0 ]]; then exit "$engine_status"; fi
  if [[ "$CANVAS_E2E_TEXT_FIXTURE" == "1" && "$engine" == "chromium" ]]; then
    BASE_URL="http://127.0.0.1:${FRONTEND_PORT}" AI_BASE_URL="http://127.0.0.1:${AI_FRONTEND_PORT}" \
      CANVAS_SHOT_DIR="test-artifacts/task-102/shots/fixture-visual" node scripts/acceptance/verify-video-canvas.mjs
  fi
done
