// Builds / serves tests/smoke/*.html (engine smoke pages) with the app's own config; test media from tests/media.
import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config'

export default mergeConfig(base, defineConfig({
  root: 'tests/smoke',
  publicDir: '../media',
  build: { outDir: '../../dist-smoke', emptyOutDir: true, rollupOptions: { input: { gram: 'tests/smoke/gram.html', mse: 'tests/smoke/mse.html' } } },
}))
