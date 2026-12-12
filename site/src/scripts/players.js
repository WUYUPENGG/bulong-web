const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const format = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');

document.querySelectorAll('.player').forEach(player => {
  const video = player.querySelector('video');
  const play = player.querySelector('.play');
  const range = player.querySelector('input');
  const timer = player.querySelector('.timer');
  const full = player.querySelector('.full');
  const feedback = player.querySelector('.feedback');
  const replay = player.querySelector('.replay');
  let visible = false;
  let pausedByUser = false;
  let requested = false;
  video.controls = false;
  player.querySelector('.controls').hidden = false;
  video.muted = true;

  function syncTime() {
    if (!Number.isFinite(video.duration)) return;
    range.max = video.duration;
    range.value = video.currentTime;
    timer.textContent = format(video.currentTime) + ' / ' + format(video.duration);
    player.classList.toggle('focused', !reduced.matches && video.currentTime >= Number(player.dataset.focus));
  }

  function syncPlay() {
    play.setAttribute('aria-label', video.paused ? '播放' : '暂停');
    play.querySelector('path').setAttribute('d', video.paused ? 'M6 3 21 12 6 21Z' : 'M5 3H10V21H5Z M14 3H19V21H14Z');
  }

  function update() {
    if (!visible || document.hidden || pausedByUser || (reduced.matches && !requested)) {
      video.pause();
    } else {
      video.play().catch(syncPlay);
    }
  }

  function toggle(restart = false) {
    pausedByUser = !restart && !video.paused;
    requested = !pausedByUser;
    if (restart) video.currentTime = 0;
    update();
    feedback.textContent = restart ? '↻' : pausedByUser ? 'Ⅱ' : '▶';
    if (!reduced.matches) {
      feedback.animate([{opacity: 1, scale: '.8'}, {opacity: 0, scale: '1.2'}], {duration: 560});
      if (restart) replay.querySelector('svg').animate([{rotate:'-360deg'}, {rotate:'0deg'}], 420);
    }
  }

  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= .32;
    if (!visible) requested = false;
    update();
  }, { threshold: [.32] }).observe(player);
  document.addEventListener('visibilitychange', update);
  reduced.addEventListener('change', () => {
    requested = false;
    syncTime();
    update();
  });
  video.addEventListener('play', syncPlay);
  video.addEventListener('pause', syncPlay);
  video.addEventListener('loadedmetadata', syncTime);
  video.addEventListener('timeupdate', syncTime);
  video.addEventListener('click', () => toggle());
  play.addEventListener('click', () => toggle());
  replay.addEventListener('click', () => toggle(true));
  range.addEventListener('input', () => { video.currentTime = Number(range.value); syncTime(); });
  syncTime();

  function syncFullscreen() {
    const expanded = document.fullscreenElement === player || player.classList.contains('expanded');
    full.setAttribute('aria-label', expanded ? '退出全屏' : '全屏');
    full.querySelector('path').setAttribute('d', expanded
      ? 'M3 9H9V3 M15 3V9H21 M21 15H15V21 M9 21V15H3'
      : 'M3 9V3H9 M15 3h6v6 M21 15v6h-6 M9 21H3v-6');
  }

  // Use the viewport when native fullscreen is unavailable in an embedded browser.
  function setExpanded(expanded) {
    player.classList.toggle('expanded', expanded);
    document.documentElement.classList.toggle('watching', expanded);
    syncFullscreen();
    full.focus({preventScroll: true});
  }

  full.addEventListener('click', async () => {
    if (player.classList.contains('expanded')) return setExpanded(false);
    try {
      if (document.fullscreenElement === player) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await player.requestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      else setExpanded(true);
    } catch {
      if (!document.fullscreenElement) setExpanded(true);
    }
  });
  document.addEventListener('fullscreenchange', syncFullscreen);
  player.addEventListener('keydown', event => {
    if (!player.classList.contains('expanded')) return;
    if (event.key === 'Escape') setExpanded(false);
    if (event.key === 'Tab' && (event.shiftKey ? event.target === play : event.target === full)) {
      event.preventDefault();
      (event.shiftKey ? full : play).focus();
    }
  });
});
