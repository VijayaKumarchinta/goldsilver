<script setup>
import { ref } from 'vue'

const props = defineProps({
  // The server's current pause state; null when /api/config is unreachable.
  paused: { type: Boolean, default: false },
  // Injected rather than imported so the panel owns no transport: App passes
  // the same client the rest of the page uses.
  save: { type: Function, required: true },
})

// The token is never bundled and never persisted: it lives in this component
// instance for the lifetime of the tab.
const adminToken = ref('')
const adminNote = ref('')
const adminBusy = ref(false)

async function togglePause(next) {
  if (!adminToken.value) {
    adminNote.value = 'Enter the admin token first.'
    return
  }
  adminBusy.value = true
  adminNote.value = ''
  try {
    const updated = await props.save(adminToken.value, next)
    adminNote.value = updated?.paused ? 'Deliveries paused.' : 'Deliveries resumed.'
  } catch (e) {
    adminNote.value = e?.message ?? 'Save failed'
  } finally {
    adminBusy.value = false
  }
}
</script>

<template>
  <section class="calc-section" aria-labelledby="operator-title">
    <h2 id="operator-title">Operator</h2>
    <p class="calc-note">
      Pausing holds the message queue; prices keep updating. The token is the
      server's ADMIN_TOKEN and is not stored by this page.
    </p>
    <p>
      <label for="admin-token">Admin token</label>
      <input id="admin-token" v-model="adminToken" type="password" autocomplete="off" />
    </p>
    <p>
      <button type="button" :disabled="adminBusy" @click="togglePause(!paused)">
        {{ paused ? 'Resume deliveries' : 'Pause deliveries' }}
      </button>
      <span role="status">{{ adminNote }}</span>
    </p>
    <p class="calc-note">{{ paused ? 'Deliveries are currently paused.' : 'Deliveries are running.' }}</p>
  </section>
</template>

<style scoped>
.calc-section {
  max-width: 96ch;
  padding: 16px 18px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.7;
}

.calc-section h2 { margin: 0 0 8px; color: var(--ink); font-size: 14px; font-weight: 750; }
.calc-section p { margin: 0 0 8px; }
</style>
