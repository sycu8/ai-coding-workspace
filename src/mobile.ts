export const icon =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="116" fill="#ef651e"/><path d="M120 140l112 116-112 116m143-4h130" stroke="white" stroke-width="44" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>'
export const manifest = {
  name: 'Orange Code',
  short_name: 'Orange Code',
  display: 'standalone',
  start_url: '/',
  scope: '/',
  theme_color: '#ef651e',
  background_color: '#fafaf8',
  icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
}
export const sw = `self.addEventListener('install',()=>self.skipWaiting())
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()))
self.addEventListener('push',e=>e.waitUntil(self.registration.showNotification('Orange Code',{body:'Có cập nhật mới. Mở Trung tâm để xem.',icon:'/icon.svg',tag:'orange'})))
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(self.clients.openWindow('/?center=alerts'))})`
