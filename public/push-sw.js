/*
 * Notificaciones push de Fortnight. Lo carga el service worker de la app
 * (vite.config.ts → workbox.importScripts), así que no toca el caché ni el modo
 * sin conexión.
 *
 * iOS (16.4+, app instalada) revoca el permiso si un push no muestra nada: por
 * eso siempre se muestra una notificación, aunque el contenido venga mal.
 */
self.addEventListener('push', (event) => {
  let datos = {}
  try {
    datos = event.data ? event.data.json() : {}
  } catch {
    datos = { body: event.data ? event.data.text() : '' }
  }
  const titulo = datos.title || 'Fortnight'
  const opciones = {
    body: datos.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    lang: 'es-MX',
    data: { url: datos.url || '/' },
  }
  if (datos.tag) {
    opciones.tag = datos.tag
    opciones.renotify = true
  }
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(titulo, opciones)
      // El número del ícono: los avisos sin leer.
      if (typeof datos.badge === 'number' && self.navigator && 'setAppBadge' in self.navigator) {
        try {
          if (datos.badge > 0) await self.navigator.setAppBadge(datos.badge)
          else await self.navigator.clearAppBadge()
        } catch {
          /* sin soporte de insignia */
        }
      }
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const ruta = (event.notification.data && event.notification.data.url) || '/'
  const destino = new URL(ruta, self.location.origin).href
  event.waitUntil(
    (async () => {
      const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const app = ventanas.find((v) => new URL(v.url).origin === self.location.origin)
      if (app) {
        await app.focus()
        // La app abierta navega sin recargar (escucha este mensaje en Layout).
        app.postMessage({ tipo: 'fortnight:navegar', url: ruta })
        return
      }
      await self.clients.openWindow(destino)
    })(),
  )
})
