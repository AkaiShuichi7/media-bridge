import path from 'node:path'
import { build, defineConfig, type Plugin } from 'vite'

const CONTENT_SCRIPTS = [
  { entry: 'src/content/page-hook.js', name: 'MediaBridgePageHook', fileName: 'page-hook.js' },
  { entry: 'src/content/capture.js', name: 'MediaBridgeCapture', fileName: 'capture.js' },
] as const

/**
 * Chrome MV3 content_scripts 按经典脚本加载，不能含顶层 import 语句。
 * 主构建结束后将 page-hook / capture 各自打包为独立 IIFE，同时保持 magnet.js / captured-state.js 单一真源。
 */
function bundleContentScripts(): Plugin {
  return {
    name: 'bundle-extension-content-scripts',
    apply: 'build',
    async closeBundle() {
      for (const script of CONTENT_SCRIPTS) {
        await build({
          configFile: false,
          publicDir: false,
          logLevel: 'silent',
          build: {
            outDir: path.resolve(import.meta.dirname, 'dist'),
            emptyOutDir: false,
            lib: {
              entry: path.resolve(import.meta.dirname, script.entry),
              name: script.name,
              formats: ['iife'],
              fileName: () => script.fileName,
            },
          },
        })
      }
    },
  }
}

export default defineConfig({
  plugins: [bundleContentScripts()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
