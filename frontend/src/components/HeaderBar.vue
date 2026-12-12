<script setup>
import { computed } from 'vue'

import StatusPill from './StatusPill.vue'
import { useTheme } from '../composables/useTheme.js'

defineProps({
  state: { type: String, default: 'loading' },
  age: { type: Number, default: null },
  capturedAt: { type: String, default: null },
  retry: { type: Function, default: null },
})

const { theme, toggle: toggleTheme } = useTheme()
const isDark = computed(() => theme.value === 'dark')
</script>

<template>
  <header class="header">
    <div class="header-inner">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="4.2" />
            <path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21" />
          </svg>
        </span>
        <span class="brand-text">
          Bullion Desk
          <small>INDIA · PRECIOUS METALS</small>
        </span>
      </div>

      <div class="header-right">
        <StatusPill :state="state" :age="age" :captured-at="capturedAt" :retry="retry" />
        <button
          type="button"
          class="theme-switch"
          role="switch"
          :aria-checked="isDark"
          aria-label="Dark theme"
          @click="toggleTheme"
        >
          <svg
            v-if="isDark"
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="4" />
            <path
              d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"
            />
          </svg>
          <svg
            v-else
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path d="M20.5 15.6A8.8 8.8 0 0 1 8.4 3.5 8.8 8.8 0 1 0 20.5 15.6Z" />
          </svg>
          <!-- The setting's name, not the action: it stays identical to the
               accessible name and to what the screen reader announces. -->
          <span>Dark theme</span>
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.theme-switch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-width: 44px;
  min-height: 44px;
  padding: 7px 11px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--panel);
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 650;
  transition: border-color 0.16s ease, background 0.16s ease, color 0.16s ease;
}

.theme-switch:hover {
  border-color: var(--ink-2);
  color: var(--ink);
}

.theme-switch[aria-checked='true'] {
  border-color: var(--line-strong);
  background: var(--bg);
  color: var(--ink);
}

@media (max-width: 520px) {
  .theme-switch span {
    display: none;
  }
}
</style>
