const viewer = document.querySelector('#viewer');
const picture = document.querySelector('#product-image');
const choices = [...document.querySelectorAll('[data-shot]')];
for (const button of choices) {
  button.addEventListener('click', () => {
    for (const choice of choices) choice.setAttribute('aria-pressed', String(choice === button));
    picture.src = button.dataset.shot;
    picture.alt = button.dataset.alt;
  });
}
document.querySelector('.expand').addEventListener('click', () => {
  const large = document.querySelector('#large-img');
  large.src = picture.src;
  large.alt = picture.alt;
  viewer.showModal();
});
document.querySelector('#close-view').addEventListener('click', () => viewer.close());
viewer.addEventListener('click', event => {
  if (event.target === viewer) {
    const {left, right, top, bottom} = viewer.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) viewer.close();
  }
});
for (const list of document.querySelectorAll('[data-chapters]')) {
  const player = document.getElementById(list.dataset.chapters);
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-time]');
    if (!button) return;
    player.currentTime = Number(button.dataset.time);
    player.play().catch(() => player.focus());
    player.scrollIntoView({block:'nearest'});
  });
  player.addEventListener('play', () => {
    for (const other of document.querySelectorAll('video')) if (other !== player) other.pause();
  });
}


for (const choice of choices) {
  choice.addEventListener('click', () => {
    const kind = choice.dataset.shot.includes('poster') ? 'poster' : 'figure';
    for (const copy of document.querySelectorAll('[data-copy]')) copy.hidden = copy.dataset.copy !== kind;
  });
}

const bench = document.getElementById('bench');
const paper = bench.querySelector('.paper');
const panel = bench.querySelector('.moving');
const controls = document.querySelector('.demo-controls');
const prompt = controls.querySelector('p');
const align = controls.querySelector('button');
const target = 10;
const start = 24;
let position = start;
let drag = null;

function placePanel(top) {
  const snapped = Math.abs(top - target) < 2;
  position = snapped ? target : Math.min(27, Math.max(2, top));
  panel.style.top = position + '%';
  bench.dataset.aligned = String(snapped);
  const message = snapped ? prompt.dataset.done : prompt.dataset.prompt;
  if (prompt.textContent !== message) prompt.textContent = message;
  align.textContent = snapped ? align.dataset.reset : align.dataset.go;
}
align.addEventListener('click', () => placePanel(position === target ? start : target));
panel.addEventListener('pointerdown', event => {
  if (drag || event.button !== 0) return;
  panel.setPointerCapture(event.pointerId);
  drag = {id: event.pointerId, top: position, y: event.clientY};
  bench.dataset.dragging = 'true';
});
panel.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  placePanel(drag.top + (event.clientY - drag.y) * 100 / paper.clientHeight);
});
panel.addEventListener('lostpointercapture', () => {
  drag = null;
  bench.dataset.dragging = 'false';
});

// Bloom once per page visit. Native button clicks cover keyboard and touch.
const orchard = document.querySelector('.orchard');
for (const fruit of orchard.querySelectorAll('button')) {
  const bloom = () => fruit.setAttribute('aria-pressed', 'true');
  fruit.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') bloom();
  });
  fruit.addEventListener('click', bloom);
}

// A cover with one quiet play button; the browser's own controls appear once a lesson starts.
// Only with a mouse or trackpad: phones and tablets keep their own player, which starts on a tap.
const playWord = document.documentElement.lang === 'uk' ? 'Відтворити' : 'Play';
const coverPlay = matchMedia('(hover: hover) and (pointer: fine)').matches;
for (const video of coverPlay ? document.querySelectorAll('.lesson-grid video') : []) {
  const frame = document.createElement('div');
  frame.className = 'player';
  video.before(frame);
  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'play';
  start.setAttribute('aria-label', `${playWord}: ${video.getAttribute('aria-label')}`);
  const length = video.closest('article').querySelector('summary span');
  const badge = document.createElement('span');
  badge.textContent = length ? length.textContent : playWord;
  start.append(badge);
  frame.append(video, start);
  video.controls = false;
  const reveal = () => {
    video.controls = true;
    start.remove();
  };
  start.addEventListener('click', () => {
    reveal();
    video.play().catch(() => video.focus());
  });
  video.addEventListener('play', reveal, {once: true});
}
