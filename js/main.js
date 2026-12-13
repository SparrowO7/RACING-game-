// A failed static dependency would prevent even the error handler from running.
const loading = document.getElementById('loading');
const status = loading.querySelector('small');

async function startGame() {
  try {
    const { Game } = await import('./game.js');
    status.textContent = 'Starting renderer…';
    const game = new Game(document.getElementById('game-canvas'));
    game.start();
    window.__game = game;
    loading.classList.add('hidden');
  } catch (error) {
    console.error('NEON STREET RUN failed to start', error);
    loading.classList.add('failed');
    const message = error?.message || String(error);
    status.textContent = /webgl/i.test(message)
      ? '3D graphics unavailable. Try opening this link in Edge or Chrome.'
      : 'Could not start the game. ' + message;
  }
}

startGame();
