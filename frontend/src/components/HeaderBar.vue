<script setup>
import { computed } from 'vue';
import { useTheme } from '../composables/useTheme';

const props = defineProps({
  marketStatus: { type: String, required: true },
});

const { theme, toggle: toggleTheme } = useTheme();
const isDark = computed(() => theme.value === 'dark');
const statusWord = computed(() => {
  if (!props.marketStatus) return '';
  if (props.marketStatus.startsWith('Live')) return 'Live';
  if (props.marketStatus.startsWith('Delayed')) return 'Delayed';
  if (props.marketStatus.startsWith('Market closed')) return 'Closed';
  if (props.marketStatus.startsWith('Connecting')) return 'Connecting…';
  if (props.marketStatus.startsWith('Prices unavailable')) return 'Unavailable';
  return props.marketStatus.split('·')[0].trim().split(' ')[0];
});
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
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 3v18M3 12h18" />
          </svg>
        </span>
        <span class="brand-text">
          Bullion Desk
          <small>India</small>
        </span>
      </div>

      <div class="header-right">
        <span class="header-status" aria-live="polite">
          <span class="header-status-dot" aria-hidden="true"></span>
          <span class="header-status-word">{{ statusWord }}</span>
        </span>
        <button
          class="icon-btn"
          type="button"
          :aria-pressed="isDark"
          :aria-label="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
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
          {{ isDark ? 'Light' : 'Dark' }}
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.header {
  position: sticky;
  top: 0;
  z-index: 20;
  height: 68px;
  border-bottom: 1px solid var(--line);
  background: color-mix(in srgb, var(--panel) 92%, transparent);
  backdrop-filter: blur(14px);
}

.header-inner {
  max-width: 1180px;
  height: 100%;
  margin: 0 auto;
  padding: 0 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 11px;
  color: var(--ink);
  text-decoration: none;
}

.brand-mark {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--gold) 28%, var(--line));
  border-radius: 10px;
  background: var(--gold-soft);
  color: var(--gold);
}

.brand-mark svg {
  width: 20px;
  height: 20px;
}

.brand-text {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 20px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.01em;
}

.brand-text small {
  display: block;
  margin-top: 4px;
  color: var(--mute);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.header-status {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  padding: 5px 10px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--panel);
}

.header-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--up);
  flex: 0 0 8px;
}

.header-status-word {
  color: var(--ink);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.header-status[data-tone='delayed'] .header-status-dot {
  background: var(--gold);
}
.header-status[data-tone='closed'] .header-status-dot {
  background: var(--silver);
}
.header-status[data-tone='unknown'] .header-status-dot {
  background: var(--mute);
}

.icon-btn {
  min-height: 44px;
  min-width: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 7px 11px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--panel);
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 650;
  transition:
    border-color 0.16s ease,
    background 0.16s ease,
    color 0.16s ease;
}

.icon-btn:hover {
  border-color: var(--ink-2);
  color: var(--ink);
}

.icon-btn[aria-pressed='true'] {
  background: var(--bg);
  border-color: var(--line-strong);
  color: var(--ink);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 760px) {
  .header-inner {
    padding: 0 16px;
  }
  .brand-text {
    font-size: 17px;
  }
  .brand-text small {
    font-size: 8px;
  }
}

@media (max-width: 640px) {
  .header-inner {
    padding: 0 16px;
  }
  .brand-text {
    font-size: 16px;
  }
  .brand-text small {
    display: none;
  }
  .header-status {
    padding: 4px 8px;
  }
  .header-status-word {
    font-size: 10px;
  }
}

@media (max-width: 400px) {
  .header-inner {
    gap: 8px;
    padding: 0 12px;
  }
  .brand {
    min-width: 0;
  }
  .brand-mark {
    width: 30px;
    height: 30px;
  }
  .brand-mark svg {
    width: 18px;
    height: 18px;
  }
  .brand-text {
    font-size: 14px;
  }
  .header-right {
    flex: none;
  }
  .icon-btn {
    min-width: 0;
    padding: 6px 8px;
  }
}
</style>
