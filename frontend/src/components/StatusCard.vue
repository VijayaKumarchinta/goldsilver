<script setup>
import { computed } from 'vue'
import { formatISTTime } from '../utils/time.js'

const props = defineProps({
  status: { type: String, required: true },
  tone: { type: String, default: 'unknown' },
  capturedAt: { type: String, default: null },
})

const dotColor = computed(() => {
  if (props.tone === 'live') return 'var(--up)'
  if (props.tone === 'delayed') return 'var(--gold)'
  if (props.tone === 'closed') return 'var(--silver)'
  return 'var(--mute)'
})

const timeLabel = computed(() => {
  if (!props.capturedAt) return null
  return formatISTTime(props.capturedAt)
})
</script>

<template>
  <div class="status-card" :class="[tone]">
    <span class="status-dot" :style="{ background: dotColor }" aria-hidden="true" />
    <div class="status-body">
      <span class="status-word">{{ status }}</span>
      <span v-if="timeLabel" class="status-time">{{ timeLabel }} IST</span>
    </div>
    <span v-if="!capturedAt && tone !== 'unknown'" class="status-fallback">
      USD/oz converted at the current rate
    </span>
  </div>
</template>

<style scoped>
.status-card {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 200px;
  padding: 9px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
  flex: 1;
}

.status-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.status-word {
  color: var(--ink);
  font-size: 12px;
  font-weight: 700;
}

.status-time {
  color: var(--mute);
  font-size: 11px;
}

.status-fallback {
  color: var(--mute);
  font-size: 11px;
}

.status-dot {
  width: 9px;
  height: 9px;
  flex: 0 0 9px;
  border-radius: 50%;
}
</style>
