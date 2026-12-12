<script setup>
import { computed, ref, watch } from 'vue'
import { formatAge, formatISTTime } from '../utils/time.js'

// The single home for feed state and last update (§4.4, §5.2). Text is always
// present; colour and glyph only reinforce it.
const props = defineProps({
  state: { type: String, default: 'loading' }, // live | delayed | closed | unavailable | loading
  age: { type: Number, default: null }, // seconds since the last received reading
  capturedAt: { type: String, default: null },
  retry: { type: Function, default: null },
})

const text = computed(() => {
  if (props.state === 'live') return `Live · ${formatAge(props.age)}`
  if (props.state === 'delayed') return `Delayed · ${formatAge(props.age)}`
  if (props.state === 'closed') {
    const time = props.capturedAt ? formatISTTime(props.capturedAt) : null
    return time && time !== '–' ? `Closed · updated ${time} IST` : 'Closed'
  }
  if (props.state === 'unavailable') return 'Unavailable'
  return 'Connecting…'
})

const icon = computed(() => {
  if (props.state === 'unavailable') return '!'
  if (props.state === 'closed') return '○'
  return null
})

// The visible text ages every second, so it cannot be a live region. This
// sentence is written only when the state itself changes, which is the one
// moment a screen reader user needs to hear.
const STATE_SENTENCE = {
  live: 'Market live',
  closed: 'Market closed',
  delayed: 'Feed delayed',
  unavailable: 'Feed unavailable',
  loading: 'Connecting',
}
const stateAnnouncement = ref('')
watch(
  () => props.state,
  (next) => {
    stateAnnouncement.value = `${STATE_SENTENCE[next] ?? 'Status changed'}.`
  },
  { immediate: true },
)
</script>

<template>
  <!-- The visible text is the accessible name; aria-label would be ignored on
       a span with no role. The live region beside it carries the state only. -->
  <span class="status-pill" :class="state">
    <span v-if="icon" class="status-glyph" aria-hidden="true">{{ icon }}</span>
    <span v-else class="status-dot" aria-hidden="true"></span>
    <span class="status-text">{{ text }}</span>
    <template v-if="state === 'unavailable'">
      <span class="status-sep" aria-hidden="true">·</span>
      <button v-if="retry" type="button" class="status-retry" @click="retry">Retry</button>
    </template>
  </span>
  <span class="sr-only" role="status" aria-atomic="true">{{ stateAnnouncement }}</span>
</template>

<style scoped>
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  padding: 4px 11px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--panel);
  color: var(--ink-2);
  font-size: 11px;
  font-weight: 650;
  white-space: nowrap;
}

.status-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--up);
  animation: pulse 2.4s ease-out infinite;
}

@keyframes pulse {
  0% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--up) 45%, transparent);
  }
  70% {
    box-shadow: 0 0 0 6px transparent;
  }
  100% {
    box-shadow: 0 0 0 0 transparent;
  }
}

.status-glyph {
  display: grid;
  place-items: center;
  width: 13px;
  height: 13px;
  flex: none;
  border: 1px solid currentColor;
  border-radius: 50%;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
}

.status-text {
  font-variant-numeric: tabular-nums;
}

.status-pill.live {
  color: var(--up);
  border-color: color-mix(in srgb, var(--up) 28%, var(--line));
}

.status-pill.delayed {
  color: var(--gold);
  border-color: color-mix(in srgb, var(--gold) 30%, var(--line));
}

.status-pill.delayed .status-dot {
  background: var(--gold);
  animation: none;
}

.status-pill.closed {
  color: var(--mute);
}

.status-pill.unavailable {
  color: var(--down);
  border-color: color-mix(in srgb, var(--down) 32%, var(--line));
}

.status-sep {
  color: var(--mute);
}

.status-retry {
  min-height: 24px;
  padding: 0;
  border: 0;
  border-bottom: 1px solid currentColor;
  background: none;
  color: inherit;
  font: inherit;
  font-weight: 700;
}

.status-retry:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
  border-radius: 3px;
}

@media (prefers-reduced-motion: reduce) {
  .status-dot {
    animation: none;
    box-shadow: none;
  }
}

@media (max-width: 520px) {
  .status-pill {
    max-width: 44vw;
    gap: 5px;
    padding: 4px 8px;
    font-size: 10px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}
</style>
