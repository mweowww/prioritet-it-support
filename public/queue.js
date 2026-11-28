const notice = document.getElementById('queue-update');
const state = document.currentScript.dataset.state;
async function checkUpdates() {
  if (document.hidden) return;
  try {
    const response = await fetch(notice ? '/queue/revision' : '/profile/state');
    if (response.status === 403) { location.replace('/'); return; }
    if (!response.ok) return;
    const value = await response.text();
    const currentState = notice ? response.headers.get('X-Profile-State') : value;
    if (currentState !== state) { location.reload(); return; }
    if (notice && value !== notice.dataset.revision) notice.hidden = false;
  } catch {
    // При восстановлении соединения повторяем проверку.
  }
}
setInterval(checkUpdates, 15000);
document.addEventListener('visibilitychange', checkUpdates);
