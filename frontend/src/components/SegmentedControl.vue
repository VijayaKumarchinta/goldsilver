<script setup>
import { computed } from 'vue'

const props = defineProps({
  modelValue: { type: [String, Number], required: true },
  options: {
    type: Array,
    required: true,
    validator: (arr) => arr.every((o) => o && typeof o.value !== 'undefined' && typeof o.label !== 'undefined'),
  },
  label: { type: String, default: '' },
  name: { type: String, default: '' },
  // 'sm' keeps dense chart/series pickers compact without losing the 44 px
  // target, which stays on the control wrapper.
  size: { type: String, default: 'md' },
})

const emit = defineEmits(['update:modelValue'])

const selected = computed(() => props.modelValue)

// Arrow keys change the value, so the focus ring has to follow the selection;
// leaving focus on the old option reads as if nothing happened.
const optionEls = []

function select(option) {
  if (option.value !== selected.value) {
    emit('update:modelValue', option.value)
  }
}

function keydown(e, option) {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    const i = props.options.findIndex((o) => o.value === selected.value)
    const step = e.key === 'ArrowRight' ? 1 : -1
    const next = (i + step + props.options.length) % props.options.length
    select(props.options[next])
    optionEls[next]?.focus()
    return
  }
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault()
    select(option)
  }
}

const groupLabel = computed(() => props.label || props.name)
</script>

<template>
  <div
    class="segmented"
    :class="{ 'segmented-sm': size === 'sm' }"
    role="group"
    :aria-label="groupLabel"
  >
    <button
      v-for="(option, index) in options"
      :key="option.value"
      :ref="(el) => (optionEls[index] = el)"
      type="button"
      class="segmented-option"
      :class="{ 'segmented-option-selected': option.value === selected }"
      :aria-pressed="option.value === selected"
      :aria-label="option.ariaLabel || option.label"
      @click="select(option)"
      @keydown="(e) => keydown(e, option)"
    >
      <span
        v-if="option.swatch"
        class="segmented-swatch"
        :class="{
          'segmented-swatch-dashed': option.swatch.dashed,
          'segmented-swatch-dotted': option.swatch.dotted,
        }"
        :style="{ color: option.swatch.color }"
        aria-hidden="true"
      ></span>
      {{ option.label }}
    </button>
  </div>
</template>

<style scoped>
.segmented {
  display: inline-flex;
  gap: 3px;
  padding: 3px;
  /* The group outline is the only boundary around the options, so it needs
     3:1 against the page rather than the decorative hairline. */
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  background: var(--bg);
}

.segmented-sm .segmented-option {
  padding: 6px 9px;
  font-size: 10px;
  letter-spacing: 0.02em;
}

.segmented-option {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 6px 12px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--mute);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  cursor: pointer;
  line-height: 1.2;
  transition: background-color .16s ease, color .16s ease;
}

.segmented-option:hover {
  color: var(--ink-2);
}

.segmented-option-selected {
  background: var(--gold-soft);
  color: var(--gold);
  box-shadow: 0 1px 3px rgba(0, 0, 0, .1);
}

.segmented-option:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.segmented-swatch {
  width: 14px;
  height: 0;
  flex: none;
  border-top: 2px solid currentColor;
  border-radius: 2px;
}

.segmented-swatch-dashed {
  border-top-style: dashed;
}

.segmented-swatch-dotted {
  border-top-style: dotted;
}
</style>
