import { defineConfig } from 'vite'
export default defineConfig({
  build: {
    assetsInlineLimit: 0,
    rolldownOptions: {
      onLog(level, log, defaultHandler) {
        // Lucide marks its React exports for server-component frameworks. The
        // whole app runs in the browser, with no server component boundary.
        if (
          log.code === 'MODULE_LEVEL_DIRECTIVE' &&
          log.message.includes('lucide-react') &&
          log.message.includes('use client')
        )
          return
        defaultHandler(level, log)
      },
    },
  },
})
