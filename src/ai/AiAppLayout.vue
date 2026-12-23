<template>
  <div class="ai-shell">
    <a class="skip-link" href="#main-content">跳到主要内容</a>
    <header class="app-header">
      <div class="app-bar">
        <RouterLink :to="{ name: 'create' }" class="brand" aria-label="草场 AI 创作中心首页">
          <span class="brand-seal" aria-hidden="true">草</span>
          <span class="brand-copy">
            <span class="brand-name">草场</span>
            <span class="brand-sub">AI 创作中心</span>
          </span>
        </RouterLink>

        <AiWorkspaceNavigation />

        <div class="bar-actions">
          <button class="theme-toggle" type="button" :title="themeToggleTitle" :aria-label="themeToggleTitle" @click="cycleTheme">
            <svg v-if="themeMode === 'light'" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="3.5" stroke="currentColor" stroke-width="1.3"/>
              <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
            </svg>
            <svg v-else-if="themeMode === 'dark'" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M13.5 9.2A6 6 0 016.8 2.5 6 6 0 108 14a6 6 0 005.5-4.8z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>
            </svg>
            <svg v-else width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect x="2.5" y="3" width="11" height="10" rx="2" stroke="currentColor" stroke-width="1.3"/>
              <path d="M8 3v10" stroke="currentColor" stroke-width="1.3"/>
              <path d="M8 3c2.5 0 4.5 2.2 4.5 5s-2 5-4.5 5" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>
            </svg>
          </button>

          <!-- 任务书 #76 D6：纯个人心智——无组织/门店选择器、无身份徽标；积分与充值是唯一的额度入口之一 -->
          <button v-if="isAuthenticated" type="button" class="credits-badge" title="积分与套餐"
            aria-label="积分余额与套餐" @click="showCreditsModal = true">
            <!-- 任务书 #79 C79-02：null=未加载（「…」）或失败（获取失败），不伪造 0 成功；成功 0 仍显示 0 -->
            <span class="gl-num">{{ creditBalance === null ? (creditsError ? '获取失败' : '…') : currentBalance }}</span> <span class="credits-unit">次</span>
          </button>

          <div v-if="isAuthenticated && currentUser" class="auth-pill" aria-live="polite" data-testid="auth-pill">
            <strong class="auth-pill-name">{{ currentUser.displayName || currentUser.email }}</strong>
          </div>

          <button v-if="isAuthenticated" class="auth-trigger auth-trigger-secondary" type="button"
            :disabled="loggingOut" @click="handleLogout">
            {{ loggingOut ? '退出中…' : '退出' }}
          </button>
          <button v-else class="auth-trigger auth-trigger-primary" type="button" @click="openLoginModal()">
            登录 / 注册
          </button>

          <!-- 跨应用回跳：已登录自动免登（卡 A） -->
          <button class="grassland-link" type="button" :disabled="jumpingOut" @click="openGrassland">
            {{ jumpingOut ? '正在跳转…' : '打开草场' }}
          </button>
        </div>
      </div>

      <p v-if="bannerMessage" class="auth-banner" role="status">{{ bannerMessage }}</p>
      <p v-else-if="mustChangePassword" class="auth-banner" role="status">
        当前账号首次登录须先修改密码，创作功能暂不可用——请回草场完成改密后再来。
      </p>
    </header>

    <main id="main-content" class="view-area" tabindex="-1">
      <router-view v-slot="{ Component }">
        <KeepAlive :key="creationContextEpoch">
          <component
            :is="Component"
            v-bind="currentViewProps"
            @open-view="handleOpenView"
            @start-workflow="handleStartWorkflow"
            @request-login="openLoginModal('请先登录后继续。')"
            @open-grassland="openGrassland"
          />
        </KeepAlive>
      </router-view>
    </main>

    <CreditsPackagesModal
      :open="showCreditsModal"
      :balance="currentBalance"
      @close="showCreditsModal = false"
      @balance-refreshed="handleCreditsRefreshed"
    />

    <LoginModal
      v-if="loginModalMounted"
      :visible="showLoginModal"
      :submitting="loggingIn || registering"
      :error="loginError || registerError || sendCodeError"
      :message="loginModalMessage"
      @close="closeLoginModal"
      @submit="handleLogin"
      @register="handleRegister"
      @send-code="handleSendCode"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { normalizePlatformId } from '../config/ai-platform-capabilities'
import { consumeCrossAppTokenFromUrl, stripUrlParams, useCrossAppJump } from '../composables/useCrossAppToken'
import { useAuth } from '../composables/useAuth'
import { useCredits } from '../composables/useCredits'
import { useModelSource } from '../composables/useModelSource'
import { useLoginModalController } from '../composables/useLoginModalController'
import { useTheme, type ThemeMode } from '../composables/useTheme'
import type { CreationEntry, CreationHandoff } from '../types/ai-creation'

const CreditsPackagesModal = defineAsyncComponent(() => import('../components/CreditsPackagesModal.vue'))
const LoginModal = defineAsyncComponent(() => import('../components/LoginModal.vue'))
const AiWorkspaceNavigation = defineAsyncComponent(() => import('./components/AiWorkspaceNavigation.vue'))

const route = useRoute()
const router = useRouter()
const modelSourceState = useModelSource()

const {
  currentUser, isAuthenticated, mustChangePassword,
  loggingOut, logoutError, clearLogoutError,
  loadCurrentUser, logout,
} = useAuth()

const bannerMessage = ref('')
const jumpingOut = ref(false)
const showCreditsModal = ref(false)
const creationContextEpoch = ref(0)
const creationEntry = ref<CreationEntry | null>(null)
const creationHandoff = ref<CreationHandoff | null>(null)
let creationRevision = Date.now()

const {
  showLoginModal, loginModalMounted, loginModalMessage,
  loggingIn, registering,
  loginError, registerError, sendCodeError,
  openLoginModal, closeLoginModal, handleLogin, handleRegister, handleSendCode,
} = useLoginModalController({
  onLoginSuccess: () => { bannerMessage.value = '' },
  onRegisterSuccess: () => { bannerMessage.value = '注册成功，已自动登录——现在可以开始创作了。' },
})

const { balance: creditBalance, currentBalance, error: creditsError, loadBalance: loadCreditBalance } = useCredits()
const { mode: themeMode, setMode: setThemeMode } = useTheme()
const { jumpToGrassland } = useCrossAppJump()

function cycleTheme(): void {
  const order: ThemeMode[] = ['light', 'dark', 'system']
  const currentIndex = order.indexOf(themeMode.value)
  setThemeMode(order[(currentIndex + 1) % order.length])
}

const themeToggleTitle = computed(() => {
  if (themeMode.value === 'light') return '浅色模式 — 点击切换'
  if (themeMode.value === 'dark') return '深色模式 — 点击切换'
  return '跟随系统 — 点击切换'
})

const currentViewName = computed(() => (route.name as string) || 'create')

const currentViewProps = computed<Record<string, unknown>>(() => {
  if (route.meta.workspace) {
    return { authenticated: isAuthenticated.value, entry: creationEntry.value, mode: 'personal' }
  }
  if (creationHandoff.value?.targetView === currentViewName.value) {
    return { creationHandoff: creationHandoff.value }
  }
  return {}
})

onMounted(async () => {
  // URL 带 xat 时优先核销换会话（卡 A；任务书 #86 传目标应用 audience）；读到即先清参再请求，
  // 失败落游客态由登录入口接住。
  await consumeCrossAppTokenFromUrl('ai')
  await loadCurrentUser()

  // 门店深链（任务书 #76 卡 C）：?entry=store&org=&store= → 组装 store 源 entry，
  // hydrateStoreContext 在创作面内做可及性校验（不可达 → contextError，不静默放行）。
  // 直读 location.search（整页深链是本场景的主形态，且不依赖路由导航时序）。
  const entry = buildEntryFromQuery(new URLSearchParams(window.location.search))
  if (entry) {
    creationEntry.value = { ...entry, revision: nextCreationRevision() }
    stripUrlParams(['entry', 'org', 'store', 'title', 'platform'])
    if (entry.source.type === 'store' && !isAuthenticated.value) {
      openLoginModal('门店创作需要先登录——登录后将自动带入门店上下文。')
    }
  }
})

/**
 * 账号变化（登录/换账号/登出/整页加载）：重置创作上下文并强制重建 KeepAlive 缓存；
 * 积分按 accountId 每账号拉一次（任务书 #79 C79-02）——原 onMounted + isAuthenticated
 * 双触发在 A→B（都已登录）时不触发布尔 watch，余额会停留上一账号数值。
 */
watch(() => currentUser.value?.id ?? null, (accountId, previousAccountId) => {
  if (accountId !== previousAccountId) {
    modelSourceState.reset()
    creationEntry.value = null
    creationHandoff.value = null
    creationContextEpoch.value += 1
    if (accountId) void loadCreditBalance()
  }
}, { immediate: true })

/** 视图切换焦点管理（原型 layout-audit 3.4）：主导航跳转后焦点进新视图，不停留在已隐藏的导航链接上。 */
watch(() => route.name as string, (name, previous) => {
  if (!name || name === previous) return
  void nextTick(() => document.getElementById('main-content')?.focus({ preventScroll: true }))
})

function nextCreationRevision(): number {
  creationRevision = Math.max(creationRevision + 1, Date.now())
  return creationRevision
}

/**
 * 深链 → CreationEntry（任务书 #76：参数形态定死）。
 * - `entry=store&org={organizationId}&store={storeId}`：门店锁定态（商家工作台入口）；
 * - `entry=hot&title={热点标题}[&platform={平台}]`：草场首页热点的预填带入。
 */
function buildEntryFromQuery(query: URLSearchParams): CreationEntry | null {
  const kind = query.get('entry') ?? ''
  if (kind === 'store') {
    const organizationId = (query.get('org') ?? '').trim()
    const storeId = (query.get('store') ?? '').trim()
    if (!organizationId || !storeId) return null
    return {
      revision: Date.now(), platformId: null, contentFormId: null,
      source: { type: 'store', organizationId, storeId },
    }
  }
  if (kind === 'hot') {
    const title = (query.get('title') ?? '').trim().slice(0, 200)
    if (!title) return null
    const platform = (query.get('platform') ?? '').trim()
    return {
      revision: Date.now(),
      platformId: platform ? normalizePlatformId(platform) : null,
      contentFormId: null,
      source: { type: 'hot-topic', title },
      prefill: { topic: title },
    }
  }
  return null
}

/** 工具视图「返回创作中心」等跨视图事件：共享视图只发 open-view，由壳映射到本应用创作面。 */
function handleOpenView(view: string): void {
  // 独立创作会话（创作首页平台卡/平台深链）返回时清掉壳层 entry：旧创作中心配置页已废弃，
  // create 路由应落回新创作首页；任务/门店/热点/复刻上下文的中心视图仍由 entry 驱动，不清。
  if (view === 'ai-center' && creationEntry.value?.source.type === 'independent') {
    creationEntry.value = null
  }
  void router.push({ name: view === 'ai-center' ? 'create' : view })
}

/** 与草场 DefaultLayout 同机制（D4：勿发明新状态机）：handoff 存壳层，KeepAlive 保状态。 */
function handleStartWorkflow(rawHandoff: CreationHandoff): void {
  // 【F2】「从已有内容开始」的小红书/知乎会话（原稿导入/修订/建议流/studio）留旧视图
  // 全链：新创作台只承接 create 会话。改写须在存 creationHandoff 前（currentViewProps
  // 以改写后值匹配）。
  const studioPlatform = (rawHandoff.targetView === 'xhs-studio' && rawHandoff.platformId === 'xiaohongshu')
    || (rawHandoff.targetView === 'zhihu-studio' && rawHandoff.platformId === 'zhihu')
  const handoff = studioPlatform
    && (rawHandoff.recipe != null
      || (rawHandoff.processingMode != null && rawHandoff.processingMode !== 'create'))
    ? { ...rawHandoff, targetView: 'article' as const }
    : rawHandoff
  creationEntry.value = {
    revision: handoff.revision, platformId: handoff.platformId,
    contentFormId: handoff.contentFormId,
    source: { ...handoff.source },
    prefill: handoff.prefill ? { ...handoff.prefill } : undefined,
    taskContext: handoff.taskContext,
    contextSnapshotId: handoff.contextSnapshotId,
    materialIds: handoff.materialIds ? [...handoff.materialIds] : undefined,
  }
  creationHandoff.value = {
    ...handoff, source: { ...handoff.source },
    prefill: handoff.prefill ? { ...handoff.prefill } : undefined,
  }
  void router.push({ name: handoff.targetView })
}

async function openGrassland(): Promise<void> {
  jumpingOut.value = true
  await jumpToGrassland('/')
  // 跳转失败（如被浏览器拦截）时复位按钮；正常跳转后页面卸载，无需复位
  jumpingOut.value = false
}

async function handleLogout(): Promise<void> {
  clearLogoutError()
  const ok = await logout()
  if (!ok) {
    bannerMessage.value = logoutError.value || '退出登录失败，请稍后重试。'
    return
  }
  creationEntry.value = null
  creationHandoff.value = null
  void router.push({ name: 'create' })
  bannerMessage.value = '你已退出登录——游客仍可试用部分创作能力。'
}

function handleCreditsRefreshed(): void {
  void loadCreditBalance()
}
</script>

<style scoped>
/* 顶栏（原型 2026-10-12 现代卡片版）：sticky 单栏 = 品牌 + 主导航 + 右侧动作组 */
.ai-shell {
  position: relative;
  z-index: 1;
  width: min(var(--layout-content), calc(100% - var(--space-xl)));
  margin: 0 auto;
  padding: 0 0 var(--space-xl);
}
.app-header { position: sticky; top: 0; z-index: 30; padding-top: env(safe-area-inset-top, 0px); background: var(--color-bg); border-bottom: var(--border-width) solid var(--color-border); margin-bottom: var(--space-xl); }
.app-bar { display: flex; align-items: center; gap: var(--space-lg); min-height: var(--header-height); }
.brand { display: flex; align-items: center; gap: var(--space-xs); flex: none; color: inherit; text-decoration: none; }
.brand-seal { display: grid; place-items: center; width: var(--avatar-size); height: var(--avatar-size); border-radius: var(--radius-md); background: var(--color-accent); color: var(--color-on-accent); font-family: var(--font-display); font-size: var(--type-card-title); font-weight: var(--weight-heading); }
.brand-copy { display: grid; line-height: var(--leading-caption); }
.brand-name { font-family: var(--font-display); font-size: var(--type-card-title); font-weight: var(--weight-heading); color: var(--color-text); }
.brand-sub { font-size: var(--type-caption); color: var(--color-text-muted); }
.bar-actions { display: flex; align-items: center; gap: var(--space-xs); margin-left: auto; flex-wrap: wrap; justify-content: flex-end; }

.credits-badge { display: inline-flex; align-items: baseline; gap: var(--space-xxs); min-height: var(--control-height); padding: 0 var(--space-md); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-pill); background: var(--color-surface); box-shadow: var(--shadow-card); color: var(--color-text); font-size: var(--type-body-sm); font-weight: var(--weight-label); cursor: pointer; transition: border-color var(--duration-fast) var(--ease-out), color var(--duration-fast) var(--ease-out); }
.credits-badge:hover { border-color: var(--color-accent); color: var(--color-accent-2); }
.credits-badge .gl-num { font-size: var(--type-body); font-weight: var(--weight-heading); }
.credits-unit { color: var(--color-text-muted); font-size: var(--type-caption); }

.auth-pill { display: inline-flex; align-items: center; min-height: var(--control-height); padding: 0 var(--space-sm); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); background: var(--color-surface); }
.auth-pill-name { min-width: 0; max-width: 16ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text); font-size: var(--type-caption); font-weight: var(--weight-label); }
.auth-trigger, .theme-toggle, .grassland-link { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-xxs); min-height: var(--control-height); padding: 0 var(--space-sm); border: var(--border-width) solid transparent; border-radius: var(--radius-md); background: none; color: var(--color-text-secondary); cursor: pointer; font-size: var(--type-button); font-weight: var(--weight-label); letter-spacing: 0; white-space: nowrap; transition: background var(--duration-fast) var(--ease-out), color var(--duration-fast) var(--ease-out), border-color var(--duration-fast) var(--ease-out); }
.theme-toggle { width: var(--control-height); padding: 0; }
.auth-trigger:hover, .theme-toggle:hover, .grassland-link:hover { background: var(--color-surface-hover); color: var(--color-text); }
.auth-trigger:focus-visible, .theme-toggle:focus-visible, .grassland-link:focus-visible, .credits-badge:focus-visible, .brand:focus-visible { outline: var(--focus-width) solid var(--focus-color); outline-offset: var(--focus-offset); }
.auth-trigger-primary { background: var(--color-accent); border-color: var(--color-accent); color: var(--color-on-accent); font-weight: var(--weight-heading); }
.auth-trigger-primary:hover { background: var(--color-primary-active); color: var(--color-on-accent); }
.auth-banner { margin: 0; padding: var(--space-sm) var(--space-md); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); background: var(--surface-muted); color: var(--color-text-secondary); font-size: var(--type-body-sm); animation: fade-in var(--duration-normal) var(--ease-out); }
.view-area { animation: slide-up var(--duration-dramatic) var(--ease-out); }
@media (max-width: 1023px) {
  .app-bar { flex-wrap: wrap; gap: var(--space-xs) var(--space-md); padding-block: var(--space-sm); min-height: 0; }
  .ai-shell { width: calc(100% - var(--space-md) * 2); }
}
@media (max-width: 767px) {
  .brand-sub { display: none; }
  .grassland-link { padding: 0 var(--space-xxs); }
}
</style>
