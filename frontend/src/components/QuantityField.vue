<script setup>
import { ref, computed, watch } from 'vue'
import { validateWeight, MIN_WEIGHT } from '../utils/weight.js'

const props = defineProps({
  modelValue: { type: Number, default: 10 },
  min: { type: Number, default: MIN_WEIGHT },
  max: { type: Number, default: Infinity },
  step: { type: Number, default: 0.1 },
  suffix: { type: String, default: 'g' },
  presets: {
    type: Array,
    default: () => [1, 10, 100],
    validator: (arr) => arr.every((v) => typeof v === 'number' && v > 0),
  },
  label: { type: String, default: 'Weight' },
})

const emit = defineEmits(['update:modelValue', 'commit'])

const draft = ref(String(props.modelValue))
const error = ref('')

watch(
  () => props.modelValue,
  (val) => {
    // Keep the draft in sync when the parent resets the value.
    if (!error.value) draft.value = String(val)
  },
)

function input(e) {
  draft.value = e.target.value
  const { value, error: msg } = validateWeight(draft.value, props.min)
  error.value = msg
}

function commit() {
  const { value, error: msg } = validateWeight(draft.value, props.min)
  if (value === null) {
    draft.value = String(props.modelValue)
    error.value = ''
    return
  }
  const clamped = Math.min(Math.max(value, props.min), props.max)
  // Snap to step.
  const stepped = Math.round(clamped / props.step) * props.step
  draft.value = String(stepped)
  error.value = ''
  emit('update:modelValue', stepped)
  emit('commit', stepped)
}

function applyPreset(value) {
  draft.value = String(value)
  error.value = ''
}

const hasError = computed(() => error.value !== '')
</script>

<template>
  <div class="quantity-field">
    <label class="quantity-label" :for="id">{{ label }}</label>
    <div class="quantity-input-row">
      <input
        :id="id"
        ref="inputRef"
        type="number"
        class="quantity-input"
        :class="{ 'quantity-input-invalid': hasError }"
        :value="draft"
        :min="min"
        :max="max"
        :step="step"
        :aria-invalid="hasError"
        :aria-describedby="hasError ? `${id}-error` : `${id}-hint`"
        @input="input"
        @blur="commit"
      />
      <span class="quantity-suffix" :id="`${id}-hint`">{{ suffix }}</span>
    </div>
    <div v-if="presets.length" class="quantity-presets" role="group" :aria-label="`${label} presets`">
      <button
        v-for="p in presets"
        :key="p"
        type="button"
        class="quantity-preset"
        @click="applyPreset(p)"
      >
        {{ p }}
      </button>
    </div>
    <p v-if="hasError" class="quantity-error" :id="`${id}-error`" role="alert">{{ error }}</p>
  </div>
</template>

<script>
// Generate a stable id for the input so label/aria-describedby work.
export default {
  data() {
    return { id: `quantity-${Math.random().toString(36).slice(2, 10)}` }
  },
}
</script>

<style scoped>
.quantity-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.quantity-label {
  color: var(--ink);
  font-size: 11px;
  font-weight: 650;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.quantity-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.quantity-input {
  flex: 0 0 90px;
  min-height: 44px;
  padding: 7px 8px;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
  font: inherit;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  transition: border-color .16s ease;
}

.quantity-input-invalid {
  border-color: var(--down);
}

.quantity-input-invalid:focus {
  border-color: var(--down);
  box-shadow: 0 0 0 2px var(--down-bg);
}

.quantity-suffix {
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
}

.quantity-presets {
  display: flex;
  gap: 6px;
}

.quantity-preset {
  min-height: 44px;
  min-width: 44px;
  padding: 0 10px;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  text-align: center;
  cursor: pointer;
  transition: background-color .16s ease, color .16s ease;
}

.quantity-preset:hover {
  background: var(--panel);
  color: var(--ink-2);
}

.quantity-preset:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.quantity-error {
  margin: 0;
  color: var(--down);
  font-size: 11px;
  font-weight: 600;
}
</style>
