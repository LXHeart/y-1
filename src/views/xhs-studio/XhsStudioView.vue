<template>
  <div class="xhs-studio gl-field">
    <XhsStudioTopBar
      :save-state="autosave.saveState.value"
      :conflict="autosave.conflictNotice.value"
      :readonly="autosave.readonly.value"
      :draft-title="draftTitle"
      @back="goCreationCenter"
      @save-draft="onSaveDraft"
      @retry="autosave.retry"
      @reload="autosave.reloadRemote"
    >
      <template #steps>
        <XhsStudioStepsBar
          :steps="XHS_STUDIO_STEPS"
          :current="steps.current.value"
          :reached="steps.reached.value"
          @select="steps.go"
        />
      </template>
    </XhsStudioTopBar>

    <div v-if="toast" class="xhs-toast" role="status" aria-live="polite">{{ toast }}</div>

    <div class="xhs-layout">
      <aside class="xhs-side">
        <XhsSideConfigPanel
          :genre-options="tuning.genreOptions.value"
          :style-options="tuning.styleOptions.value"
          :formula-options="tuning.formulaOptions.value"
          v-model:genre="engine.genre.value"
          v-model:style="engine.style.value"
          v-model:title-formula="engine.titleFormula.value"
          v-model:audience="tuning.audience.value"
          :loading="engine.styleSkillsLoading.value"
          :error="engine.styleSkillsError.value"
          :balance="creditBalance"
          :balance-error="credits.error.value"
          :format-summary="format.formatRuleSummary.value"
          :emoji-hint="emojiHint"
          :can-generate="canGenerate"
          :generating="generating"
          :generate-label="generateLabel"
          @retry="tuning.retry"
          @generate="onGenerate"
          @request-login="emit('request-login')"
        />
      </aside>

      <section class="xhs-stage glass-card">
        <!-- 常驻工具栏（C2）：动作由视图统一接线——onGenerate 含「titles 空时 notify 引擎
             error」分支且不在 provide 的 context 内，故工具栏只 emit 不自算。 -->
        <XhsStageToolbar
          :step="steps.current.value"
          :titles-count="engine.titles.value.length"
          :titles-loading="engine.titlesLoading.value"
          :generating="generating"
          :can-generate="canGenerate"
          :generate-label="generateLabel"
          :copying="clipboard.copying.value"
          :save-state="autosave.saveState.value"
          :strip-text="stripText"
          :strip-tone="stripTone"
          @refresh-titles="onRefreshTitles"
          @regenerate="onGenerate"
          @copy="onCopyAll"
          @save-draft="onSaveDraft"
        />
        <!-- 四步切换（C2）：Transition 单根要求每分支单根容器；mode=out-in 防新旧步并存。
             stage 的 gap 管「工具栏↔步容器」，步内间距由 .xhs-view 自身 gap 承担（同值）。 -->
        <Transition name="xhs-view" mode="out-in">
          <div v-if="steps.current.value === 'pick'" key="pick" class="xhs-view">
            <XhsTopicPickerPanel @request-login="emit('request-login')" />
            <!-- F-01：找回旧视图两项既有能力——创作简报（表达身份/已确认经历/商业关系）与
                 我的文风（VOICE_PLATFORMS 含 xiaohongshu）。extraInstructions 已由选题表单
                 （切入角度+内容概要）承担且提交时会覆写，经 hideFields 收敛避免双入口互踩。 -->
            <CreationBriefEditor
              v-model="engine.brief.value"
              :disabled="autosave.readonly.value"
              :hide-fields="['extraInstructions']"
              :before-role-change="voicePanel?.confirmDiscard"
            />
            <VoiceProfilePanel
              ref="voicePanel"
              v-model="engine.brief.value"
              platform="xiaohongshu"
              genre="note"
              :draft-id="autosave.draftId.value"
              :disabled="autosave.readonly.value"
              :edited="engine.content.value"
            />
          </div>
          <div v-else-if="steps.current.value === 'generate'" key="generate" class="xhs-view">
            <XhsTitleCandidates />
            <XhsBodyEditor @enter-proof="steps.go('proof')" />
            <XhsTopicTagsEditor />
            <XhsImageSeriesPanel @open-lightbox="openLightbox" />
            <XhsCompliancePanel mode="inline" />
          </div>
          <div v-else-if="steps.current.value === 'proof'" key="proof" class="xhs-view">
            <!-- C6 proof 双栏（.xhs-proof-grid 全局类，≤1023px 单栏回落时预览在前，
                 长清单不把预览推出首屏）：左=手机 hero 大预览，右=合规检查+发布前清单。 -->
            <div class="xhs-proof-grid">
              <XhsPhonePreview size="hero" @open="openLightbox" />
              <div class="xhs-proof-side">
                <XhsCompliancePanel mode="check" />
                <XhsProofChecklist @go-edit="() => steps.go('generate')" />
              </div>
            </div>
          </div>
          <XhsPublishPanel
            v-else-if="steps.current.value === 'publish'"
            key="publish"
            @open-lightbox="openLightbox"
          />
        </Transition>
      </section>

      <aside class="xhs-preview">
        <XhsPhonePreview @open="openLightbox" />
        <!-- 预览卡脚两枚真实动作（C2）：与工具栏同源接线（复制同 useXhsClipboard）。 -->
        <div class="xhs-preview-actions">
          <button
            type="button"
            class="gl-btn-secondary"
            data-test="xhs-preview-copy"
            :disabled="clipboard.copying.value"
            @click="onCopyAll"
          >{{ clipboard.copying.value ? '复制中…' : '复制文案' }}</button>
          <button
            type="button"
            class="gl-btn-secondary"
            data-test="xhs-preview-save"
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
 * 小红书专属创作台视图骨架（阶段 0）：三栏布局 + 四步显隐 + 步骤条 + 左栏最终态。
 * 纯装配（方案 §4.0/§4.1）：引擎/持久化/步骤机在 provideXhsStudioContext 内组合并
 * provide；中栏四步与右栏在阶段 0 放 EmptyState 占位，并行阶段各自替换组件标签。
 * 路由注册由集成工程师最后切换（方案 §2.2），本视图未接入前不可达。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useCredits } from '../../composables/useCredits'
import { getPlatformFormatRule } from '../../config/platform-format-rules'
import ArticleLightbox from '../article/components/ArticleLightbox.vue'
import CreationBriefEditor from '../../components/CreationBriefEditor.vue'
import VoiceProfilePanel from '../../components/creation/VoiceProfilePanel.vue'
import { provideXhsStudioContext } from './composables/useXhsStudioContext'
import { useXhsClipboard } from './composables/useXhsClipboard'
import XhsStudioTopBar from './components/XhsStudioTopBar.vue'
import XhsStudioStepsBar from './components/XhsStudioStepsBar.vue'
import XhsStageToolbar from './components/XhsStageToolbar.vue'
import XhsSideConfigPanel from './components/XhsSideConfigPanel.vue'
import XhsTopicPickerPanel from './components/XhsTopicPickerPanel.vue'
import XhsTitleCandidates from './components/XhsTitleCandidates.vue'
import XhsBodyEditor from './components/XhsBodyEditor.vue'
import XhsTopicTagsEditor from './components/XhsTopicTagsEditor.vue'
import XhsPhonePreview from './components/XhsPhonePreview.vue'
import XhsImageSeriesPanel from './components/XhsImageSeriesPanel.vue'
import XhsCompliancePanel from './components/XhsCompliancePanel.vue'
import XhsProofChecklist from './components/XhsProofChecklist.vue'
import XhsPublishPanel from './components/XhsPublishPanel.vue'
import { XHS_STUDIO_STEPS } from './types'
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
} = provideXhsStudioContext({
  handoff: () => props.creationHandoff,
  goCreationCenter: () => emit('open-view', 'ai-center'),
})

/** 积分：真实余额（null=未加载；错误文案由 store error 区分），挂载时幂等拉取一次。 */
const credits = useCredits()
onMounted(() => { void credits.loadBalance() })
const creditBalance = computed(() => credits.balance.value === null ? null : credits.currentBalance.value)

/** 左栏主按钮：pick 步=以当前选题生成标题；generate 步=重新生成（换一批真实候选）。 */
const generating = computed(() => engine.titlesLoading.value || engine.contentLoading.value)
const canGenerate = computed(() => steps.current.value !== 'pick' || engine.topic.value.trim().length > 0)
const generateLabel = computed(() => steps.current.value === 'pick' ? '✦ AI 生成内容' : '⟳ 重新生成')

const draftTitle = computed(() => (engine.selectedTitle.value || engine.topic.value).trim().slice(0, 60))
const emojiHint = computed(() => getPlatformFormatRule('xiaohongshu')?.emojiHint ?? '')

async function onGenerate(): Promise<void> {
  await engine.fetchTitles()
  if (engine.titles.value.length > 0) steps.go('generate')
  else if (engine.error.value) notify(engine.error.value)
}

/** 工具栏「换一批标题」：与 XhsTitleCandidates 内部「换一批」同链（engine.fetchTitles），
 *  失败如实提示；两入口共用 titlesLoading 防重入（并发重复请求由 fetch 内 abort 兜底）。 */
async function onRefreshTitles(): Promise<void> {
  await engine.fetchTitles()
  if (engine.error.value) notify(engine.error.value)
}

async function onSaveDraft(): Promise<void> {
  const saved = await autosave.flush()
  notify(saved ? '草稿已保存' : '保存失败，请稍后重试')
}

/** 复制全文 = 标题 + 正文 + 话题（deliveryValue 同源，与 XhsPublishPanel.copyText 同口径）。 */
const copyAllText = computed(() => {
  const delivery = autosave.deliveryValue.value
  const topics = (delivery.topics ?? [])
    .filter((topic) => topic.trim() !== '')
    .map((topic) => `#${topic}`)
    .join(' ')
  return [
    (delivery.titleOrOpening ?? '').trim(),
    (delivery.bodyOrDescription ?? '').trim(),
    topics,
  ].filter(Boolean).join('\n\n')
})

/** 双路径剪贴板（C2 抽取自发布面板）：工具栏与右栏两入口共用同一 copying/防重入。 */
const clipboard = useXhsClipboard(notify)

function onCopyAll(): void {
  void clipboard.copy(copyAllText.value)
}

/** 摘要条按步真实数据（C2）：pick=平台规范句、generate=赛道/语气回显+安全四态
 *  （检测中/未生成=中性、通过=success、有发现=warning 计数，与 C5 安全 pill 同一
 *  枚举，任一侧不得漏态）、proof=formatIssues 计数、publish=就绪提示。 */
const strip = computed(() => {
  switch (steps.current.value) {
    case 'pick':
      return { tone: 'neutral' as const, text: format.formatRuleSummary.value || '先定选题与创作方向，再生成标题' }
    case 'generate': {
      const genreName = tuning.genreOptions.value.find((o) => o.code === engine.genre.value)?.name
      const styleName = tuning.styleOptions.value.find((o) => o.code === engine.style.value)?.name
      const echo = [genreName, styleName].filter(Boolean).join(' · ') || '默认赛道与语气'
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
      return { tone: 'success' as const, text: '内容已就绪：复制文案或导出交付' }
  }
})
const stripText = computed(() => strip.value.text)
const stripTone = computed(() => strip.value.tone)

/** 步切换回顶：瞬时 scrollTo（不带 inline smooth，滚动行为交全局规则，
 *  prefers-reduced-motion 下无动画负担）。 */
watch(() => steps.current.value, () => { window.scrollTo({ top: 0 }) })

/** 图卡/预览点击放大（并行组件经 emit 上抛；骨架阶段先备好接入口）。 */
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
/* 预览卡脚动作组（C2）：两枚 ghost 钮等宽并排，复用全局 gl-btn-secondary。 */
.xhs-preview-actions {
  display: flex;
  gap: var(--space-xs);
}

.xhs-preview-actions .gl-btn-secondary {
  flex: 1;
}

/* C6 proof 双栏右列：合规检查与发布前清单堆叠（间距与 .xhs-view 同值）。 */
.xhs-proof-side {
  display: grid;
  gap: var(--space-md);
}
</style>
