import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.ico',
          'favicon-16x16.png',
          'favicon-32x32.png',
          'favicon-48x48.png',
          'apple-touch-icon.png',
          'logo-horizontal.png',
          'og-image.png',
          'robots.txt',
          'sitemap.xml',
          'llms.txt',
          'llms-full.txt',
          'llms.md',
          'index.md',
          'openapi.json',
        ],
        manifest: {
          id: '/',
          name: 'NexaDay — All-in-One Daily Work Planner, Task Manager & Idea Vault',
          short_name: 'NexaDay',
          description:
            'NexaDay (Nexa) by NexaFlow Technologies is an offline-first daily work planner, smart task manager with exact AM/PM perform times and local alarms, hourly time-blocking calendar, habit streak tracker, Pomodoro Focus Lock, and 3-second Idea Vault with AI blueprint elaboration for Web, Android, and iOS.',
          theme_color: '#101828',
          background_color: '#0B1220',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
          categories: ['productivity', 'business', 'education'],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          shortcuts: [
            {
              name: "Today's Focus & Dashboard",
              short_name: 'Home',
              description: 'Open your daily focus, streak tracker, and workspace summary',
              url: '/app',
              icons: [{src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Capture Idea',
              short_name: 'Idea',
              description: 'Instantly capture a spontaneous idea into Idea Vault',
              url: '/app/ideas?capture=1',
              icons: [{src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Add Task',
              short_name: 'Task',
              description: 'Quickly add a new task for today',
              url: '/app/tasks?new=1',
              icons: [{src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Daily Planner & Calendar',
              short_name: 'Planner',
              description: 'Plan time blocks and review calendar schedule',
              url: '/app/planner',
              icons: [{src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Focus Timer',
              short_name: 'Focus',
              description: 'Start a focused Pomodoro session',
              url: '/app/focus',
              icons: [{src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Habits & Goals',
              short_name: 'Habits',
              description: 'Track daily habits and milestone goals',
              url: '/app/habits',
              icons: [{src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'Notes & Journal',
              short_name: 'Notes',
              description: 'Write notes and daily reflections',
              url: '/app/notes',
              icons: [{src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
            {
              name: 'NexaDay AI Assistant',
              short_name: 'NexaDay AI',
              description: 'Brainstorm ideas and prioritize your day with AI',
              url: '/app/ai',
              icons: [{src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png'}],
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/\.well-known\//,
            /^\/mcp(\/|$)/,
            /^\/robots\.txt$/,
            /^\/sitemap\.xml$/,
            /^\/llms(-full)?\.txt$/,
            /\.md$/,
            /^\/openapi\.json$/,
          ],
          clientsClaim: true,
          skipWaiting: true,
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: /^\/api\/public\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'nexaday-public-api',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 12,
                },
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {statuses: [0, 200]},
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
