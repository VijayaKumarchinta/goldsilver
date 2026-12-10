<script setup>
defineProps({
  eyebrow: { type: String, default: '' },
  title: { type: String, required: true },
  caption: { type: String, default: '' },
})
</script>

<template>
  <div class="panel-head">
    <div>
      <p v-if="eyebrow" class="panel-eyebrow">{{ eyebrow }}</p>
      <h2 class="panel-title">{{ title }}</h2>
      <p v-if="caption" class="panel-caption">{{ caption }}</p>
    </div>
    <div v-if="$slots.control" class="panel-control">
      <slot name="control" />
    </div>
  </div>
</template>

<style scoped>
.panel-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  padding: 17px 18px 13px;
  border-bottom: 1px solid var(--line);
}

.panel-eyebrow {
  margin: 0 0 6px;
  color: var(--ink-2);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.panel-title {
  margin: 0;
  color: var(--ink);
  font-size: 17px;
  font-weight: 750;
  letter-spacing: -0.02em;
}

.panel-caption {
  margin: 5px 0 0;
  color: var(--mute);
  font-size: 11px;
}

.panel-control {
  flex: none;
}

@media (max-width: 760px) {
  .panel-head {
    align-items: flex-start;
    flex-direction: column;
    gap: 10px;
  }

  .panel-control {
    width: 100%;
  }
}
</style>
