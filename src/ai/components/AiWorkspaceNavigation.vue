<template>
  <nav class="app-nav" aria-label="主导航">
    <RouterLink v-for="item in WORKSPACE_LINKS" :key="item.name" :to="{ name: item.name }"
      class="app-nav-link" :class="{ 'is-current': active === item.name }"
      :aria-current="active === item.name ? 'page' : undefined" :data-testid="`nav-${item.name}`">
      {{ item.label }}
    </RouterLink>
  </nav>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { WORKSPACE_LINKS, activeWorkspace } from '../workspace/navigation'
const route = useRoute()
const active = computed(() => activeWorkspace(route.name))
</script>

<style scoped>
/* 原型 2026-10-12：主导航内嵌顶栏一行（创作/项目/素材/助手/工具/设置），窄屏换行横滑 */
.app-nav { display: flex; gap: var(--space-xxs); margin-right: auto; min-width: 0; }
.app-nav-link { display: inline-flex; align-items: center; min-height: var(--control-height); padding: 0 var(--space-sm); border-radius: var(--radius-sm); color: var(--color-text-secondary); text-decoration: none; font-size: var(--type-label); font-weight: var(--weight-label); white-space: nowrap; transition: background var(--duration-fast) var(--ease-out), color var(--duration-fast) var(--ease-out); }
.app-nav-link:hover { background: var(--color-surface-hover); color: var(--color-text); }
.app-nav-link.is-current { background: var(--color-surface-highlight); color: var(--color-accent-2); font-weight: var(--weight-heading); }
.app-nav-link:focus-visible { outline: var(--focus-width) solid var(--focus-color); outline-offset: var(--focus-offset); }
@media (max-width: 1023px) {
  .app-nav { order: 3; width: 100%; margin-right: 0; overflow-x: auto; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
  .app-nav::-webkit-scrollbar { display: none; }
}
</style>
