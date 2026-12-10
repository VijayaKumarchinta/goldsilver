<script setup>
import { computed } from 'vue';

// The bot's public handle is deployment-specific and must not be guessed.
// Set VITE_TELEGRAM_BOT (without the @) at build time; without it the panel
// still explains the bot but points at Telegram rather than a wrong account.
const username = String(import.meta.env.VITE_TELEGRAM_BOT || '').replace(/^@/, '');
const href = computed(() => (username ? `https://t.me/${username}?start=web` : 'https://t.me'));
</script>

<template>
  <section class="telegram-cta" aria-labelledby="telegram-title">
    <div>
      <p class="cta-eyebrow">TELEGRAM</p>
      <h2 id="telegram-title">Get prices on Telegram</h2>
      <p class="cta-schedule">
        <span>Daily 09:00 &amp; 23:00</span>
        <span>Hourly 08:00–20:00</span>
        <span>1% move alerts</span>
      </p>
      <p>Pick the schedule with <code>/settings</code>.</p>
    </div>
    <a class="cta-button" :href="href" target="_blank" rel="noopener noreferrer">
      {{ username ? `Open @${username}` : 'Open the bot' }}
      <span aria-hidden="true">→</span>
      <span class="sr-only"> (opens Telegram in a new tab)</span>
    </a>
  </section>
</template>

<style scoped>
.telegram-cta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 20px 22px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--panel-glass);
  backdrop-filter: blur(8px);
}

.cta-eyebrow {
  margin: 0 0 6px;
  color: var(--gold);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.12em;
}

.telegram-cta h2 {
  margin: 0 0 6px;
  color: var(--ink);
  font-size: 19px;
  font-weight: 750;
  letter-spacing: -0.02em;
}

.telegram-cta p {
  margin: 0;
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.6;
}

.cta-schedule {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink);
}

.cta-schedule span {
  display: inline-flex;
  align-items: center;
}

.cta-schedule span:not(:last-child)::after {
  content: '·';
  margin-left: 12px;
  color: var(--mute);
}

.telegram-cta code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--chip);
  font-size: 11px;
}

.cta-button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
  min-height: 44px;
  padding: 10px 18px;
  border-radius: 9px;
  background: var(--ink);
  color: var(--panel);
  font-size: 13px;
  font-weight: 700;
  text-decoration: none;
}

.cta-button:hover {
  opacity: 0.9;
}

@media (max-width: 760px) {
  .telegram-cta {
    align-items: flex-start;
    flex-direction: column;
    gap: 14px;
  }
}
</style>
