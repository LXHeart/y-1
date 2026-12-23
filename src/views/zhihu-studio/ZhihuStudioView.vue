<template>
  <div class="zhihu-studio gl-field">
    <ZhihuStudioTopBar
      :save-state="autosave.saveState.value"
      :conflict="autosave.conflictNotice.value"
      :readonly="autosave.readonly.value"
      :draft-title="draftTitle"
      :content-mode="engine.contentMode.value"
      :task-question-locked="autosave.taskQuestionLocked.value"
      @back="goCreationCenter"
      @save-draft="onSaveDraft"
      @reset="resetSession"
      @retry="autosave.retry"
      @reload="autosave.reloadRemote"
      @set-mode="requestContentMode"
    >
      <template #steps>
        <ZhihuStudioStepsBar
          :steps="ZHIHU_STUDIO_STEPS"
          :current="steps.current.value"
          :reached="steps.reached.value"
          :pick-label="answerMode ? '问题' : '选题'"
          @select="steps.go"
        />
      </template>
    </ZhihuStudioTopBar>

    <div v-if="toast" class="zhihu-toast" role="status" aria-live="polite">{{ toast }}</div>

    <div class="zhihu-layout">
      <aside class="zhihu-side">
        <ZhihuSideConfigPanel
          :answer-mode="answerMode"
          :question="engine.question.value"
          :question-ref="engine.questionRef.value"
          :question-locked="autosave.taskQuestionLocked.value"
          :topic="engine.topic.value"
          :genre-options="tuning.genreOptions.value"
          :style-options="tuning.styleOptions.value"
          v-model:genre="engine.genre.value"
          v-model:style="engine.style.value"
          v-model:audience="tuning.audience.value"
          :loading="engine.styleSkillsLoading.value"
          :error="engine.styleSkillsError.value"
          :balance="creditBalance"
          :balance-error="credits.error.value"
          :format-summary="format.formatRuleSummary.value"
          :can-generate="canGenerate"
          :generating="generating"
          :generate-label="generateLabel"
          @update:question="engine.setQuestion"
          @update:topic="onTopicInput"
          @retry="tuning.retry"
          @generate="onGenerate"
          @request-login="emit('request-login')"
        />
      </aside>

      <section class="zhihu-stage glass-card">
        <!-- 常驻工具栏（C6）：动作由视图统一接线——onGenerate 含「titles 空时 notify 引擎
             error」分支且不在 provide 的 context 内，故工具栏只 emit 不自算。 -->
        <ZhihuStageToolbar
          :step="steps.current.value"
          :titles-count="engine.titles.value.length"
          :titles-loading="engine.titlesLoading.value"
          :generating="generating"
          :can-generate="canGenerate"
          :generate-label="generateLabel"
          :copying="clipboard.copying.value"
          :copy-disabled="copyDisabled"
          :save-state="autosave.saveState.value"
          :strip-text="stripText"
          :strip-tone="stripTone"
          @refresh-titles="onRefreshTitles"
          @regenerate="onGenerate"
          @copy="onCopyAll"
          @save-draft="onSaveDraft"
        />
        <!-- 四步切换（C6）：Transition 单根要求每分支单根容器；mode=out-in 防新旧步并存。
             stage 的 gap 管「工具栏↔步容器」，步内间距由 .zhihu-view 自身 gap 承担（同值）。 -->
        <Transition name="zhihu-view" mode="out-in">
          <div v-if="steps.current.value === 'pick'" key="pick" class="zhihu-view">
            <!-- 选题步中栏：创作简报（表达身份/已确认经历/商业关系）与我的文风（VOICE_PLATFORMS
                 含 zhihu，genre 随形态分叉 answer|article——旧视图同款接线）。 -->
            <CreationBriefEditor
              v-model="engine.brief.value"
              :disabled="autosave.readonly.value"
              :before-role-change="voicePanel?.confirmDiscard"
            />
            <VoiceProfilePanel
              ref="voicePanel"
              v-model="engine.brief.value"
              platform="zhihu"
              :genre="answerMode ? 'answer' : 'article'"
              :draft-id="autosave.draftId.value"
              :disabled="autosave.readonly.value"
              :original="engine.content.value"
              :edited="engine.content.value"
            />
          </div>
          <div v-else-if="steps.current.value === 'generate'" key="generate" class="zhihu-view">
            <ZhihuTitleCandidates />
            <ZhihuPaperBody @enter-proof="steps.go('proof')" />
            <ZhihuTopicTagsEditor v-if="!answerMode" />
            <ZhihuCompliancePanel mode="inline" />
          </div>
          <div v-else-if="steps.current.value === 'proof'" key="proof" class="zhihu-view">
            <!-- C6 proof 双栏（.zhihu-proof-grid 全局类，≤1023px 单栏回落时预览在前，
                 长清单不把预览推出首屏）：左=稿纸 hero 大预览（无卡脚），右=合规检查+校对清单。 -->
            <div class="zhihu-proof-grid">
              <ZhihuPaperPreview size="hero" />
              <div class="zhihu-proof-side">
                <ZhihuCompliancePanel mode="check" />
                <ZhihuProofChecklist @go-edit="() => steps.go('generate')" />
              </div>
            </div>
          </div>
          <div v-else-if="steps.current.value === 'publish'" key="publish" class="zhihu-view">
            <!-- 发布步双态：配图（stage='images'，未 finish）→ 交付导出（completed）。 -->
            <ZhihuImagesPanel v-if="!engine.completed.value" @open-lightbox="openLightbox" />
            <ZhihuPublishPanel v-else />
          </div>
        </Transition>
      </section>

      <aside class="zhihu-preview">
        <ZhihuPaperPreview />
        <!-- 预览卡脚两枚真实动作（C6）：与工具栏同源接线（复制同 useZhihuClipboard）；
             正文空禁用复制（硬性规则 5：空内容不得给出成功提示）。 -->
        <div class="zhihu-preview-actions">
          <button
            type="button"
            class="gl-btn-secondary"
            data-test="zhihu-preview-copy"
            :disabled="clipboard.copying.value || copyDisabled"
            @click="onCopyAll"
          >{{ clipboard.copying.value ? '复制中…' : '复制全文' }}</button>
          <button
            type="button"
            class="gl-btn-secondary"
            data-test="zhihu-preview-save"
            @click="onSaveDraft"
          >存为草稿</button>
        </div>
      </aside>
    </div>

    <ArticleLightbox :src="lightboxSrc" @close="closeLightbox" />
  </div>
</template>

<script setup lang="ts">
/**
 * 知乎专属创作台视图骨架：三栏布局（左选题台 / 中按步工作区 / 右页面预览）+ 四步显隐 +
 * 顶栏回答/文章形态切换。纯装配：引擎/持久化/步骤机在 provideZhihuStudioContext 内组合并
 * provide。配图在发布步（stage='images' → publish 自动跳转），与小红书跳配图的差异点。
 * C6 装配对齐 xhs 姊妹版：步骤条嵌顶栏 #steps 槽、Transition+单根 .zhihu-view 步容器、
 * 常驻工具栏接线、proof 双栏（hero 无卡脚）、右栏卡脚与步切换回顶——行为红线零触碰
 * （provide 顺序/props/emits/积分/lightbox/voicePanel/toast 通道原样）。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useCredits } from '../../composables/useCredits'
import ArticleLightbox from '../article/components/ArticleLightbox.vue'
import CreationBriefEditor from '../../components/CreationBriefEditor.vue'
import VoiceProfilePanel from '../../components/creation/VoiceProfilePanel.vue'
import { provideZhihuStudioContext } from './composables/useZhihuStudioContext'
import { useZhihuClipboard } from './composables/useZhihuClipboard'
import ZhihuStudioTopBar from './components/ZhihuStudioTopBar.vue'
import ZhihuStudioStepsBar from './components/ZhihuStudioStepsBar.vue'
import ZhihuStageToolbar from './components/ZhihuStageToolbar.vue'
import ZhihuSideConfigPanel from './components/ZhihuSideConfigPanel.vue'
import ZhihuTitleCandidates from './components/ZhihuTitleCandidates.vue'
import ZhihuPaperBody from './components/ZhihuPaperBody.vue'
import ZhihuTopicTagsEditor from './components/ZhihuTopicTagsEditor.vue'
import ZhihuCompliancePanel from './components/ZhihuCompliancePanel.vue'
import ZhihuProofChecklist from './components/ZhihuProofChecklist.vue'
import ZhihuImagesPanel from './components/ZhihuImagesPanel.vue'
import ZhihuPublishPanel from './components/ZhihuPublishPanel.vue'
import ZhihuPaperPreview from './components/ZhihuPaperPreview.vue'
import { ZHIHU_STUDIO_STEPS } from './types'
import type { CreationHandoff } from '../../types/ai-creation'

const props = defineProps<{
  creationHandoff?: CreationHandoff | null
}>()

const emit = defineEmits<{
  'open-view': [view: 'ai-center']
  'request-login': []
}>()

const {
  engine, autosave, format, steps, tuning, toast, notify, goCreationCenter,
  answerMode, requestContentMode, resetSession,
} = provideZhihuStudioContext({
  handoff: () => props.creationHandoff,
  goCreationCenter: () => emit('open-view', 'ai-center'),
})

/** 积分：真实余额（null=未加载；错误文案由 store error 区分），挂载时幂等拉取一次。 */
const credits = useCredits()
onMounted(() => { void credits.loadBalance() })
const creditBalance = computed(() => credits.balance.value === null ? null : credits.currentBalance.value)

/** 左栏主按钮：pick 步=生成候选（回答按问题、文章按选题）；generate 步=重新生成。 */
const generating = computed(() => engine.titlesLoading.value || engine.outlineLoading.value || engine.contentLoading.value)
const canGenerate = computed(() => {
  if (steps.current.value !== 'pick') return true
  return answerMode.value ? engine.question.value.trim().length > 0 : engine.topic.value.trim().length > 0
})
const generateLabel = computed(() => steps.current.value === 'pick'
  ? (answerMode.value ? '✦ AI 生成回答' : '✦ AI 生成文章')
  : '⟳ 重新生成')

const draftTitle = computed(() => (answerMode.value
  ? engine.question.value : (engine.selectedTitle.value || engine.topic.value)).trim().slice(0, 60))

/**
 * 选题输入按形态分叉写引擎：回答模式的补充说明与文章模式的选题方向共用 engine.topic，
 * 但回答模式输入时保持「问题步」语义（旧视图 setTopic 在 question 阶段会 reset 全文，
 * 这里仅写值不重置——恢复/切换场景由 context 统一处理）。
 */
function onTopicInput(value: string): void {
  engine.topic.value = value
}

async function onGenerate(): Promise<void> {
  await engine.fetchTitles()
  if (engine.titles.value.length > 0) steps.go('generate')
  else if (engine.error.value) notify(engine.error.value)
}

/** 工具栏「换一批标题」：与 ZhihuTitleCandidates 内部「换一批」同链（engine.fetchTitles），
 *  失败如实提示；两入口共用 titlesLoading 防重入（并发重复请求由 fetch 内 abort 兜底）。 */
async function onRefreshTitles(): Promise<void> {
  await engine.fetchTitles()
  if (engine.error.value) notify(engine.error.value)
}

async function onSaveDraft(): Promise<void> {
  const saved = await autosave.flush()
  notify(saved ? '草稿已保存' : '保存失败，请稍后重试')
}

/** 复制全文按形态分叉：回答=问题+正文；文章=标题+正文+话题（deliveryValue 同源，
 *  与 ZhihuPublishPanel.copyText 同口径）。 */
const copyAllText = computed(() => {
  const delivery = autosave.deliveryValue.value
  const topics = (delivery.topics ?? [])
    .filter((topic) => topic.trim() !== '')
    .map((topic) => `#${topic}`)
    .join(' ')
  return [
    answerMode.value ? engine.question.value.trim() : (delivery.titleOrOpening ?? '').trim(),
    (delivery.bodyOrDescription ?? engine.content.value).trim(),
    answerMode.value ? '' : topics,
  ].filter(Boolean).join('\n\n')
})

/** 正文空时禁用复制（硬性规则 5：空内容不得给出成功提示）。 */
const copyDisabled = computed(() => engine.content.value.trim() === '')

/** 双路径剪贴板（C3 抽取自发布面板）：工具栏与右栏卡脚两入口共用同一 copying/防重入。 */
const clipboard = useZhihuClipboard(notify)

function onCopyAll(): void {
  void clipboard.copy(copyAllText.value)
}

/** 摘要条按步真实数据（C6，xhs 同款四态）：pick=平台规范句、generate=领域/语气回显+
 *  安全四态（检测中/未生成=中性、通过=success、有发现=warning 计数，与合规面板同一
 *  枚举，任一侧不得漏态）、proof=formatIssues 计数、publish=就绪提示。 */
const strip = computed(() => {
  switch (steps.current.value) {
    case 'pick':
      return { tone: 'neutral' as const, text: format.formatRuleSummary.value || '先定目标问题与创作方向，再生成内容' }
    case 'generate': {
      const genreName = tuning.genreOptions.value.find((o) => o.code === engine.genre.value)?.name
      const styleName = tuning.styleOptions.value.find((o) => o.code === engine.style.value)?.name
      const echo = [genreName, styleName].filter(Boolean).join(' · ') || '默认领域与语气'
      const report = engine.safetyReport.value
      const safety = engine.contentLoading.value
        ? { tone: 'neutral' as const, text: '合规检测中' }
        : report == null
          ? { tone: 'neutral' as const, text: '生成后展示合规状态' }
          : report.findings.length === 0
            ? { tone: 'success' as const, text: '合规检测通过' }
            : { tone: 'warning' as const, text: `合规提醒 ${report.findings.length} 项` }
      return { tone: safety.tone, text: `${echo}｜${safety.text}` }
    }
    case 'proof': {
      const count = format.formatIssues.value.length
      return count === 0
        ? { tone: 'success' as const, text: '格式校对通过，未发现问题' }
        : { tone: 'warning' as const, text: `待修正格式问题 ${count} 项` }
    }
    default:
      return { tone: 'success' as const, text: '内容已就绪：复制全文或导出交付' }
  }
})
const stripText = computed(() => strip.value.text)
const stripTone = computed(() => strip.value.tone)

/** 步切换回顶：瞬时 scrollTo（不带 inline smooth，滚动行为交全局规则，
 *  prefers-reduced-motion 下无动画负担）。 */
watch(() => steps.current.value, () => { window.scrollTo({ top: 0 }) })

/** 配图/预览点击放大（组件经 emit 上抛）。 */
const lightboxSrc = ref('')
/** 我的文面板引用：换表达身份前经 confirmDiscard 确认丢弃文风（对齐旧视图接线）。 */
const voicePanel = ref<InstanceType<typeof VoiceProfilePanel> | null>(null)
function openLightbox(src: string): void {
  lightboxSrc.value = src
}
function closeLightbox(): void {
  lightboxSrc.value = ''
}
</script>

<style scoped>
/* C6 proof 双栏右列：合规检查与校对清单堆叠（间距与 .zhihu-view 同值）。
   卡脚动作组 .zhihu-preview-actions 为 C1 全局类（右栏 aside 一处使用），不在此重复。 */
.zhihu-proof-side {
  display: grid;
  gap: var(--space-md);
}
</style>
