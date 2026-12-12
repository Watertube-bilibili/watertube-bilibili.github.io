const root = document.documentElement;
const hero = document.querySelector('.hero');
const theme = document.querySelector('meta[name="theme-color"]');
const toggle = document.querySelector('#scene-toggle');
const cat = document.querySelector('.cat');
const options = document.querySelector('.editions');
const sceneKey = 'watertube.shore.scene';

function showScene(name) {
  const night = name === 'night';
  root.dataset.scene = night ? 'night' : 'day';
  theme.content = night ? '#040c39' : '#064cc9';
  toggle.title = night ? '切换到白天' : '切换到夜晚';
  toggle.setAttribute('aria-label', toggle.title);
  toggle.querySelector('use').setAttribute('href', night ? '#sun' : '#moon');
  if (!hero.classList.contains('custom')) {
    hero.dispatchEvent(new CustomEvent('wallpaperchange', {detail: {source: null}}));
  }
}

showScene(root.dataset.scene);
toggle.hidden = false;
toggle.addEventListener('click', () => {
  showScene(root.dataset.scene === 'night' ? 'day' : 'night');
  try { localStorage.setItem(sceneKey, root.dataset.scene); } catch (error) {}
});
window.addEventListener('storage', event => {
  if (event.key === sceneKey) showScene(event.newValue);
});
hero.addEventListener('wallpaperchange', event => {
  hero.classList.toggle('custom', Boolean(event.detail.source));
});

cat.hidden = false;
let heartTimer;
cat.addEventListener('click', () => {
  cat.classList.add('loved');
  clearTimeout(heartTimer);
  heartTimer = setTimeout(() => cat.classList.remove('loved'), 1100);
});

document.addEventListener('click', event => {
  if (!event.target.closest('.editions summary')) options.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && options.open) {
    options.open = false;
    options.querySelector('summary').focus();
  }
});
