<template>
  <section class="workspace-home workspace-creation-home">
    <!-- 首屏：标题承载决策（H1 = 从哪个平台开始），紧随其后的目录构成问答对 -->
    <div class="workspace-hero">
      <p class="workspace-hero-kicker">AI 创作中心</p>
      <h1 class="workspace-hero-title">从哪个平台开始</h1>
      <p class="workspace-hero-sub">每个平台一个创作台，选题、生成、校对、发布都在台内完成；有没做完的稿子，接着往下写。</p>
    </div>

    <!-- 平台目录：H1 的答案，紧跟标题 -->
    <CreationPlatformMatrix @start-workflow="emit('start-workflow', $event)" />

    <!-- 继续创作：首页保留的「带状态的动作」（登录后才有进行中的项目） -->
    <CreationHomeProjects v-if="authenticated" />

    <!-- 热点灵感：带选题直达对应创作台 -->
    <CreationHotTopics :preview-count="6" @start-workflow="emit('start-workflow', $event)" />
  </section>
</template>
<script setup lang="ts">
import type { CreationHandoff } from '../../types/ai-creation'
import CreationPlatformMatrix from './CreationPlatformMatrix.vue'
import CreationHomeProjects from './CreationHomeProjects.vue'
import CreationHotTopics from './CreationHotTopics.vue'

/**
 * AI 创作中心首页（2026-10-12 现代卡片版，docs/原型/AI Content Creation Hub/index.html）：
 * 结构 = 决策标题 → 平台目录 → 继续创作 → 热点灵感；「其它起点」纯导航入口已并入顶栏
 * nav（素材/工具/助手），首页只留带状态的动作；用量与余额由顶栏与设置页承担。
 * 本组件只做装配；各区块自持取数与 handoff 上抛。
 */
defineProps<{ authenticated?: boolean }>()
const emit = defineEmits<{ 'start-workflow': [handoff: CreationHandoff] }>()
</script>
