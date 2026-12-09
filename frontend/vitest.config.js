import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'url'

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['test/components/**/*.test.js', 'test/composables/**/*.test.js'],
    setupFiles: [fileURLToPath(new URL('./test/vitest-setup.js', import.meta.url))],
    server: {
      deps: { interopDefault: true },
    },
  },
})
