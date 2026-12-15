import { defineConfig } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import pkg from './package.json'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // 'prompt' en vez de 'autoUpdate': la recarga silenciosa tiraba lo que
      // el usuario estuviera capturando. Ahora el SW nuevo espera y la app
      // ofrece un aviso para actualizar cuando le convenga.
      registerType: 'prompt',
      // richeto.png se renderiza en todo el layout (PetCompanion); sin esto
      // la mascota aparecía rota sin conexión.
      includeAssets: ['favicon.png', 'icons/*.png', 'richeto.png'],
      workbox: {
        clientsClaim: true,
        // Sin esto Workbox conserva las revisiones viejas de cada precaché.
        // Se acumulan versión tras versión y en iOS, que tiene cuota dura, un
        // `cache.put` puede fallar al instalar el worker nuevo — que con
        // clientsClaim toma el control igualmente y sirve un bundle a medias.
        // Eso es una pantalla en blanco justo al actualizar, sin traza alguna.
        cleanupOutdatedCaches: true,
        // El SW no debe responder por las rutas de autenticación: el enlace de
        // recuperación llega con el token en el fragmento y tiene que llegar
        // entero a la app, no a una copia cacheada del index.
        navigateFallbackDenylist: [/^\/auth\//],
        globPatterns: ['**/*.{js,css,html,svg,woff,woff2}'],
        // Notificaciones push (public/push-sw.js): se suman al SW generado.
        importScripts: ['push-sw.js'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gstatic-fonts-cache',
              // Three families x several weights: 10 entries evicted glyphs the
              // app was still using, so text fell back mid-session.
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Logos de bancos y marcas (favicons). Sin esto cada visita los
            // volvía a pedir y la lista se pintaba dos veces. Las respuestas
            // son opacas (img sin CORS): por eso status 0 y purga si falta cuota.
            urlPattern: /^https:\/\/(www\.google\.com\/s2\/favicons|[a-z0-9-]+\.gstatic\.com\/favicon)/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'logos-cache',
              expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Fotos de perfil y de grupo: cada subida lleva su propia ruta con
            // marca de tiempo, así que una URL nunca cambia de contenido y se
            // puede servir del disco sin volver a preguntar.
            urlPattern: /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/avatars\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'avatars-cache',
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Lectura offline: sólo las tablas (rest/v1), nunca auth ni storage
            // privado (las fotos públicas tienen su regla arriba).
            // NetworkFirst para que con red siempre gane el dato fresco y la
            // caché sólo entre cuando la petición falla. Ventana corta: son
            // datos financieros, no queremos historial viejo en el disco.
            urlPattern: /^https:\/\/[a-z0-9-]+\.supabase\.co\/rest\/v1\/.*/i,
            method: 'GET',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-data-cache',
              networkTimeoutSeconds: 6,
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
      manifest: {
        id: '/',
        name: 'Fortnight — Finanzas personales',
        short_name: 'Fortnight',
        description: 'Controla tus gastos, deudas y préstamos cada catorcena.',
        lang: 'es-MX',
        dir: 'ltr',
        display: 'standalone',
        // El diseño es mobile-first a 380px y no soporta horizontal.
        orientation: 'portrait',
        theme_color: '#F7F4ED',
        background_color: '#F7F4ED',
        start_url: '/',
        scope: '/',
        categories: ['finance', 'productivity'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        screenshots: [
          {
            src: '/screenshots/narrow.png',
            sizes: '1080x1920',
            type: 'image/png',
            form_factor: 'narrow',
            label: 'Fortnight en el teléfono',
          },
          {
            src: '/screenshots/wide.png',
            sizes: '1920x1080',
            type: 'image/png',
            form_factor: 'wide',
            label: 'Fortnight en el escritorio',
          },
        ],
        shortcuts: [
          { name: 'Movimientos', short_name: 'Movimientos', url: '/cuentas/movimientos' },
          { name: 'Préstamos', short_name: 'Préstamos', url: '/prestamos' },
          { name: 'Plan', short_name: 'Plan', url: '/plan' },
        ],
      },
    }),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
