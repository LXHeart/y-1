<template>
  <section class="workspace-band workspace-hot-band" aria-labelledby="workspace-hot-title" :aria-busy="loading">
    <div class="workspace-band-head">
      <h2 id="workspace-hot-title" class="workspace-band-title">热点灵感</h2>
      <span class="workspace-hot-meta">
        <span v-if="updatedAt" class="workspace-hot-updated">更新于 {{ updatedAt }}</span>
        <button type="button" class="workspace-linkish" :disabled="loading" @click="loadHotItems()">
          {{ loading ? '刷新中…' : '刷新' }}
        </button>
      </span>
    </div>

    <div v-if="groups.length > 1" class="workspace-hot-tabs" role="tablist" aria-label="热点榜单" @keydown="handleTabKeydown">
      <button v-for="group in groups" :id="`home-hot-tab-${group.platform}`" :key="group.platform" type="button" role="tab"
        class="workspace-chip" :aria-selected="activePlatform === group.platform" aria-controls="home-hot-panel"
        :tabindex="activePlatform === group.platform ? 0 : -1"
        @click="activePlatform = group.platform; showAll = false">{{ group.label }}</button>
    </div>

    <p v-if="error" class="workspace-hot-error" role="alert">{{ hasContent ? '热点更新失败，保留上次结果。' : '热点加载失败。' }}{{ error }} 请重试刷新。</p>
    <p v-if="hint" class="workspace-hot-hint">{{ hint }}</p>
    <p v-if="loading && !hasContent" class="workspace-hot-message" role="status">正在取热点…</p>

    <template v-else-if="hasContent">
      <ol id="home-hot-panel" class="workspace-hot-grid" :role="groups.length > 1 ? 'tabpanel' : undefined"
        :aria-labelledby="groups.length > 1 ? `home-hot-tab-${activePlatform}` : undefined">
        <li v-for="item in visibleItems" :key="`${item.rank}-${item.title}`" class="workspace-hcard">
          <div class="workspace-hcard-top">
            <span class="workspace-hot-rank gl-num">{{ item.rank }}</span>
            <p class="workspace-hcard-title">{{ item.title }}</p>
          </div>
          <div v-if="activeWorkbench" class="workspace-hcard-foot">
            <button type="button" class="gl-btn-secondary" :aria-label="`用「${item.title}」进${activeWorkbench.label}创作台`"
              @click="startWithTopic(item.title)">去{{ activeWorkbench.label }}创作台 →</button>
          </div>
          <!-- 无平台归属的榜单（60s 全网榜）：走 entry=hot 深链，由创作面选平台后预填选题 -->
          <div v-else-if="!groups.length" class="workspace-hcard-foot">
            <RouterLink class="gl-btn-secondary" :to="{ name: 'create', query: { entry: 'hot', title: item.title } }"
              :aria-label="`用「${item.title}」创作`">去创作 →</RouterLink>
          </div>
        </li>
      </ol>
      <button v-if="activeItems.length > props.previewCount" type="button" class="gl-btn-secondary workspace-hot-expand"
        :aria-expanded="showAll" aria-controls="home-hot-panel" @click="showAll = !showAll">
        {{ showAll ? '收起' : `展开全部 ${activeItems.length} 条` }}
      </button>
      <EmptyState v-if="!activeItems.length" title="这个榜单暂无热点" description="换个榜单，或稍后刷新。" />
    </template>
    <EmptyState v-else-if="!error" title="暂无热点" description="稍后刷新看看，也可以先从上面的平台创作台开始。" />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import EmptyState from '../../components/shared/EmptyState.vue'
import { useHomepageHotItems } from '../../composables/useHomepageHotItems'
import { handleTabKeydown } from '../../lib/tab-navigation'
import { AI_PLATFORM_DEFINITIONS, resolveWorkflow } from '../../config/ai-platform-capabilities'
import { buildCreationHandoff } from '../../views/ai-center/creation/useCreationRecipeEntry'
import type { CreationHandoff } from '../../types/ai-creation'

/**
 * 热点灵感（2026-10-12 整幅榜单区块）：有平台归属的榜单（知乎/抖音/微博…）按组切 tab；
 * 榜单平台有对应创作台时每条热点带选题直达（handoff），没有则显式说明只是灵感来源
 * （原型 layout-audit 3.1：默认榜必须落在有动作的平台上）。60s 全网榜无平台归属，
 * 保留 entry=hot 深链由创作面选平台。
 */
const props = withDefaults(defineProps<{ previewCount?: number }>(), { previewCount: 6 })
const emit = defineEmits<{ 'start-workflow': [handoff: CreationHandoff] }>()

const { items, groups, fetchedAt, loading, error, loadHotItems } = useHomepageHotItems({ keepPreviousData: true })
const activePlatform = ref('')
const showAll = ref(false)

/** 榜单平台 → 对应创作台定义（微博等灵感平台无对应项，返回 null）。 */
const workbenchOf = (platform: string) => AI_PLATFORM_DEFINITIONS.find(item => item.id === platform) ?? null
const hasContent = computed(() => items.value.length > 0 || groups.value.length > 0)
const activeGroup = computed(() => groups.value.find(group => group.platform === activePlatform.value))
const activeItems = computed(() => activeGroup.value?.items ?? items.value)
const visibleItems = computed(() => showAll.value ? activeItems.value : activeItems.value.slice(0, props.previewCount))
const activeWorkbench = computed(() => (activeGroup.value ? workbenchOf(activeGroup.value.platform) : null))

/** 默认选中首个「有创作台」的榜单（audit 3.1），全部没有时退回首榜。 */
watch(groups, next => {
  if (next.some(group => group.platform === activePlatform.value)) return
  activePlatform.value = (next.find(group => workbenchOf(group.platform)) ?? next[0])?.platform ?? ''
}, { immediate: true })

const hint = computed(() => {
  if (!activeGroup.value || !groups.value.length || activeWorkbench.value) return ''
  const usable = groups.value.filter(group => workbenchOf(group.platform)).map(group => group.label)
  return usable.length
    ? `${activeGroup.value.label}只是灵感来源，没有创作台；切到${usable.join('或')}可以直接带着选题进创作台。`
    : `${activeGroup.value.label}只是灵感来源，没有创作台。`
})

const updatedAt = computed(() => {
  const date = new Date(fetchedAt.value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
})
onMounted(() => { void loadHotItems() })

// 与平台目录同一 handoff 机制：热点标题作为选题（prefill.topic）带入创作台
let entryRevision = 0
const nextRevision = () => (entryRevision = Math.max(entryRevision + 1, Date.now()))

function startWithTopic(topic: string): void {
  const platform = activeWorkbench.value
  if (!platform) return
  const formId = platform.forms[0]?.id
  if (!formId) return
  const workflow = resolveWorkflow(platform.id, formId, 'independent')
  if (workflow.status !== 'available' || !workflow.workflowId || !workflow.targetView) return
  const handoff = buildCreationHandoff({
    entry: null,
    taskSourceLocked: false,
    platformId: platform.id,
    contentFormId: formId,
    sourceType: 'independent',
    topic: topic.trim(),
    pickedHotTitle: topic.trim(),
    instructions: '',
    referenceUrl: '',
    referencePlatform: 'douyin',
    videoWorkflowId: 'video-script',
    stores: [],
    storeId: '',
    storeProfile: null,
    contextSnapshotId: '',
    materialIds: [],
    workflow,
    nextRevision,
  }, null)
  if (handoff) emit('start-workflow', handoff)
}
</script>
