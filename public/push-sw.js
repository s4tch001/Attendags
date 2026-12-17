self.addEventListener("push", event => {
  let data = {};
  try { data = event.data?.json() ?? {}; } catch { /* Use defaults */ }
  event.waitUntil(self.registration.showNotification(data.title || "Attendags", {
    body: data.body || "Your attendance notifications have been updated.",
    icon: "/attendags-192.png",
    tag: "attendags-attendance"
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const app = clients.find(client => new URL(client.url).origin === self.location.origin);
    if (app) return app.focus();
    return self.clients.openWindow("/workspace");
  })());
});
