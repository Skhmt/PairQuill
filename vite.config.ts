import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { VitePWA } from 'vite-plugin-pwa'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    svelte(),
    viteSingleFile(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        // vite-plugin-singlefile sets build.assetsDir to "", which causes
        // vite-plugin-pwa's default dontCacheBustURLsMatching regex to become /^/
        // and strip revision hashes from index.html and registerSW.js.
        dontCacheBustURLsMatching: /^assets\//,
      },
    }),
  ],
})
