<template>
  <section class="workspace-band" aria-labelledby="workspace-platform-title">
    <div class="workspace-band-head">
      <h2 id="workspace-platform-title" class="workspace-band-title">平台创作台</h2>
      <p class="workspace-band-note">{{ platformCount }} 个平台，选择后进入对应创作台</p>
    </div>
    <nav class="workspace-entries" aria-label="平台创作台目录">
      <button
        v-for="platform in AI_PLATFORM_DEFINITIONS" :key="platform.id" type="button"
        class="workspace-pcard" data-testid="platform-entry"
        :aria-label="`进入${platform.label}创作台（支持${formsText(platform)}）`"
        @click="startEntry(platform)"
      >
        <span class="workspace-pcard-name">{{ platform.label }}创作台</span>
        <span class="workspace-pcard-forms">{{ formsText(platform) }}</span>
        <span class="workspace-pcard-desc">{{ DESCRIPTIONS[platform.id] }}</span>
        <span class="workspace-pcard-go" aria-hidden="true">进入</span>
      </button>
    </nav>
  </section>
</template>
<script setup lang="ts">
import { AI_PLATFORM_DEFINITIONS, resolveWorkflow } from '../../config/ai-platform-capabilities'
import { buildCreationHandoff } from '../../views/ai-center/creation/useCreationRecipeEntry'
import type { AiPlatformId, CreationHandoff } from '../../types/ai-creation'

/**
 * 平台创作台目录（2026-10-12 现代卡片版）：九个平台平级呈现、显式 3×3（移动端横滑），
 * 不做可用性分组；点卡片按平台首个内容形式组装 handoff 直达创作大页（绕过「选择发布
 * 平台」中间步骤），平台与形式以 src/config/ai-platform-capabilities.ts 为唯一事实源。
 */
const emit = defineEmits<{ 'start-workflow': [handoff: CreationHandoff] }>()

const DESCRIPTIONS: Record<AiPlatformId, string> = {
  xiaohongshu: '笔记选题、生成、校对到发布',
  zhihu: '选题生成与稿纸校对',
  douyin: '短视频脚本与图文',
  dianping: '探店评价与分享',
  kuaishou: '生活短视频与脚本',
  'wechat-channels': '视频内容与口播脚本',
  bilibili: '视频选题与创作脚本',
  'wechat-official': '文章排版与配图',
  moments: '日常分享与配文',
}

const platformCount = AI_PLATFORM_DEFINITIONS.length

function formsText(platform: (typeof AI_PLATFORM_DEFINITIONS)[number]): string {
  return platform.forms.map(form => form.label).join(' · ')
}

// 与创作中心「开始创作」同机制：handoff 上抛壳层直达创作大页（选题在台内完成）
let entryRevision = 0
const nextRevision = () => (entryRevision = Math.max(entryRevision + 1, Date.now()))

function startEntry(platform: (typeof AI_PLATFORM_DEFINITIONS)[number]): void {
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
    topic: '',
    pickedHotTitle: '',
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
