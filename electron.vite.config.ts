import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // The MCP server (src/mcp) is built beside the app's main process and
        // shares its services; Claude Code runs it as `out/main/mcp.js`.
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          mcp: resolve(__dirname, 'src/mcp/index.ts')
        }
      }
    }
  },
  preload: {},
  renderer: {
    plugins: [svelte()]
  }
})
