<template>
  <section class="workspace-band" aria-labelledby="workspace-resume-title">
    <div class="workspace-band-head">
      <h2 id="workspace-resume-title" class="workspace-band-title">继续创作</h2>
      <p class="workspace-band-note">带着进度回到上次停下的位置</p>
      <RouterLink class="workspace-band-more" :to="{ name: 'projects' }">全部项目 →</RouterLink>
    </div>

    <p v-if="projectsError" class="workspace-resume-message" role="alert">
      {{ projectsError }}
      <button type="button" class="gl-btn-secondary" @click="workspace.loadProjects()">重试</button>
    </p>
    <p v-else-if="loading" class="workspace-resume-message" role="status">正在载入最近创作…</p>

    <template v-else>
      <div v-if="recentProjects.length" class="workspace-rows">
        <article v-for="item in recentProjects" :key="item.id" class="workspace-row">
          <div class="workspace-row-top">
            <span class="workspace-row-mark" :class="{ 'is-live': item.status === 'in_progress' }">{{ platformText(item) }} · {{ statusText(item) }}</span>
            <span class="workspace-row-meta">{{ [capabilityText(item), relativeTime(item.updatedAt)].filter(Boolean).join(' · ') }}</span>
          </div>
          <h3 class="workspace-row-title">{{ item.title || '未命名创作' }}</h3>
          <div class="workspace-row-foot">
            <button type="button" class="gl-btn-primary workspace-row-go" :disabled="pendingId === item.id" @click="continueItem(item)">
              {{ pendingId === item.id ? '恢复中…' : '继续 →' }}
            </button>
          </div>
        </article>
      </div>
      <EmptyState v-else title="还没有进行中的创作" description="上面的平台创作台可以随时开始，做过一半的稿子会停在这里。" />
    </template>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import EmptyState from '../../components/shared/EmptyState.vue'
import { CAPABILITY_LABELS, projectContinueRoute, useCreationWorkspace } from '../../lib/creation-workspace'
import { platformDisplayLabel } from '../../config/ai-platform-capabilities'
import type { CreationProject, CreationProjectStatus } from '../../types/creation'

/**
 * 继续创作（2026-10-12 行式布局）：数据复用最近项目列表（C-03，服务端权威），
 * 只展示真实字段（平台/状态/能力/时间），不虚构分镜或步骤进度；恢复走 §10.2
 * 交接协议——loadProject 取权威草稿 → setPendingContinue → 按 projectContinueRoute
 * 跳落点，与 AiCreationCenter.continueProject 同口径。
 */
const workspace = useCreationWorkspace()
const router = useRouter()
const projects = workspace.projects
const loading = workspace.projectsLoading
const projectsError = workspace.projectsError
const pendingId = ref('')
const recentProjects = computed(() => projects.value.slice(0, 3))

onMounted(() => { if (!projects.value.length) void workspace.loadProjects() })

const STATUS_LABELS: Record<CreationProjectStatus, string> = {
  draft: '草稿', in_progress: '进行中', completed: '已完成', archived: '已归档',
}

function platformText(item: CreationProject): string {
  return platformDisplayLabel(item.platform ?? '')
}
function statusText(item: CreationProject): string {
  return STATUS_LABELS[item.status] || '草稿'
}
function capabilityText(item: CreationProject): string {
  return CAPABILITY_LABELS[item.capability] || '创作'
}
function relativeTime(iso: string): string {
  const at = new Date(iso).getTime()
  if (!Number.isFinite(at)) return ''
  const minutes = Math.floor((Date.now() - at) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  return new Date(iso).toLocaleDateString('zh-CN')
}

async function continueItem(item: CreationProject): Promise<void> {
  if (pendingId.value) return
  pendingId.value = item.id
  try {
    const draft = await workspace.loadProject(item.id)
    if (!draft) {
      workspace.removeLocal(item.id) // 404/无权：从列表移除且不泄露原因（§6.4）
      return
    }
    workspace.setPendingContinue(draft)
    const target = projectContinueRoute(draft, { aiApp: document.documentElement.dataset.app === 'ai' })
    if (target) await router.push(target)
  } finally {
    pendingId.value = ''
  }
}
</script>
