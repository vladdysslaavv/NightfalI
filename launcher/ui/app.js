const $ = s => document.querySelector(s), $$ = s => document.querySelectorAll(s);
let api, config, last, shown = '', left = 0;       // left: когда игрок пошёл в портал

const SCREENS = {
  install: { primary: 'Установить', portal: 0 },
  ready: { primary: 'Запустить', portal: 1 },
  loading: { secondary: 'Отмена' },
  running: { secondary: 'Остановить', portal: 1 },
  error: { primary: 'Повторить', portal: 1 },
};

function render(s) {
  const v = SCREENS[s.screen];
  last = s;
  $('#message').textContent = s.message;
  if (s.screen === 'loading') {
    $('.flight').style.setProperty('--p', s.progress);
    $('.flight').setAttribute('aria-valuenow', Math.round(s.progress * 100));
    $('#percent').textContent = Math.round(s.progress * 100) + '%';
  }
  scene.portal(v.portal === undefined ? s.portal : s.screen === 'error' && !s.installed ? 0 : v.portal);
  if (!s.inside) left = 0; else left = left || performance.now();
  scene.player(!!s.inside);
  if (s.screen === shown) return;
  shown = document.body.dataset.screen = s.screen;
  const second = v.secondary || (s.can_skip ? 'Играть без него' : s.log ? 'Открыть лог' : '');
  $('#primary').hidden = !v.primary; $('#primary').textContent = v.primary || '';
  $('#secondary').hidden = !second; $('#secondary').textContent = second;
  // если майн открылся раньше, даём игроку долететь в портал; игра живёт отдельно и не закроется
  if (s.screen === 'running') setTimeout(() => shown === 'running' && config.close && api.close(), Math.max(1500, left + 7200 - performance.now()));
  popover(null);
}

function settings(c) {
  config = c;
  $$('.root').forEach(e => { e.textContent = c.root; e.title = e.scrollWidth > e.clientWidth ? c.root : ''; });
  const ram = $('#ram'); ram.max = c.ram_max; ram.value = c.ram; drawRam();
  $$('[data-java]').forEach(b => b.setAttribute('aria-checked', b.dataset.java === c.java));
  $('.seg').dataset.on = c.java;
  $('#close-after').setAttribute('aria-checked', c.close);
  fold('#own-java', c.java === 'own');
  fold('#java-fail', !!c.java_error);
  $('#pick-java span').textContent = c.java_path || 'Выбрать папку';
  if (c.java_error) $('#java-error').textContent = c.java_error;
  $('[data-link=discord]').setAttribute('aria-disabled', !c.discord);
}

function fold(id, open) {
  $(id).classList.toggle('open', open);
  $(id).inert = !open;
}

function drawRam() {
  const r = $('#ram'), p = (r.value - r.min) / (r.max - r.min);
  $('.slider').style.setProperty('--v', p);
  $('#ram-out').textContent = r.value + ' ГБ';
}

function popover(id) {
  $$('.pop').forEach(p => { p.classList.toggle('open', p.id === id); p.inert = p.id !== id; });
  $$('[data-pop]').forEach(b => b.setAttribute('aria-expanded', b.dataset.pop === id));
}

async function poll() {
  try { render(await api.state()); } catch (e) { console.error(e); }
  setTimeout(poll, shown === 'loading' ? 100 : 400);
}

async function start(bridge) {
  api = bridge;
  await scene.ready;
  settings(await api.config());
  poll();
}

$('#ram').oninput = drawRam;
$('#ram').onchange = async e => settings(await api.set_ram(+e.target.value));
$$('.pick-root').forEach(b => b.onclick = async () => { settings(await api.pick_root()); });
$$('[data-java]').forEach(b => b.onclick = async () => settings(await api.set_java(b.dataset.java)));
$('#close-after').onclick = async () => settings(await api.set_close(!config.close));
$('#pick-java').onclick = async () => settings(await api.pick_java());
$('#primary').onclick = () => api.play();
$('#secondary').onclick = () => shown !== 'error' ? api.stop() : last.can_skip ? api.play(true) : api.open_log();
$('#minimize').onclick = () => api.minimize();
$('#close').onclick = () => api.close();
$$('[data-link]').forEach(a => a.onclick = e => { e.preventDefault(); if (a.getAttribute('aria-disabled') !== 'true') api.open_link(a.dataset.link); });
$$('[data-pop]').forEach(b => b.onclick = () => popover(b.getAttribute('aria-expanded') === 'true' ? null : b.dataset.pop));
addEventListener('mousedown', e => { if (!e.target.closest('.pop, [data-pop]')) popover(null); });
addEventListener('keydown', e => { if (e.key === 'Escape') popover(null); });
addEventListener('contextmenu', e => e.preventDefault());

if (window.pywebview?.api?.state) start(window.pywebview.api);
else addEventListener('pywebviewready', () => start(window.pywebview.api));
