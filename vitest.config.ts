import { defineConfig } from 'vitest/config'

export default defineConfig({
  define: { __PLANDA_VERSION__: '"test"' },
  test: {
    exclude: ['node_modules', 'dist', 'build'],
  },
})
