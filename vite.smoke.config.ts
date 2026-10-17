// Builds / serves tests/smoke/*.html (engine smoke pages) with the app's own config; test media from tests/media.
// One page per build (the single-script IIFE output allows one input):  SMOKE_PAGE=remux vite build --config vite.smoke.config.ts
import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config'

const pageName = process.env.SMOKE_PAGE || 'gram'
export default mergeConfig(base, defineConfig({
  root: 'tests/smoke',
  publicDir: '../media',
  build: { outDir: '../../dist-smoke', emptyOutDir: false, copyPublicDir: false, rollupOptions: { input: `tests/smoke/${pageName}.html` } },
}))
