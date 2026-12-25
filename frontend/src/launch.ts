const launch = document.getElementById('app-launch')!;

document.getElementById('launch-reload')!.addEventListener('click', (event) => {
  event.preventDefault();
  location.reload();
});

function ready() {
  launch.remove();
  delete document.documentElement.dataset.launching;
}

function fail(error: unknown) {
  if (!launch.isConnected) throw error;
  console.error('App startup failed', error);
  launch.dataset.failed = '';
  document.getElementById('launch-message')!.textContent = launch.dataset.failure!;
}

void import('./main').then(({ mount }) => mount(ready, fail)).catch(fail);
