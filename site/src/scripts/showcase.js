const hero = document.querySelector('.showcase');
const arena = hero.querySelector('.arena');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const mouse = matchMedia('(hover: hover) and (pointer: fine)');

new IntersectionObserver(([entry]) => {
  hero.classList.toggle('resting', !entry.isIntersecting);
}).observe(hero);

hero.addEventListener('pointermove', event => {
  if (!mouse.matches || reduced.matches) return;
  const sky = hero.querySelector('.sky');
  sky.style.setProperty('--x', event.clientX + 'px');
  sky.style.setProperty('--y', event.clientY - hero.getBoundingClientRect().top + 'px');
});

if (arena) {
  const examples = JSON.parse(arena.dataset.examples);
  const deck = arena.querySelector('#deck');
  const choices = [...deck.querySelectorAll('.choice')];
  const status = arena.querySelector('[role="status"]');
  const next = arena.querySelector('.next-hero');
  const replay = document.querySelector('#hero-replay');
  let index = 0;
  let reveal;
  next.hidden = examples.length < 2;

  function deal() {
    reveal?.cancel();
    deck.classList.add('concealed');
    choices.forEach((choice, i) => {
      choice.setAttribute('aria-pressed', 'false');
      choice.setAttribute('aria-label', `翻开第 ${i+1} 张牌`);
    });
    status.textContent = '任选一张翻开，看看哪张胜率最高';
  }

  function select(selected) {
    const cards = examples[index].cards;
    const best = cards.find(c => c.best);
    const opening = deck.classList.contains('concealed');
    choices.forEach((choice, i) => {
      const card = cards[i];
      const label = card.best ? '首选' : '可选';
      choice.dataset.best = String(card.best);
      choice.setAttribute('aria-pressed', String(i === selected));
      choice.setAttribute('aria-label', `${card.name}，${label}，胜率 ${card.win}`);
      choice.querySelector('.crest').textContent = label;
      choice.querySelector('.score').textContent = card.win;
      choice.style.setProperty('--delay', ((i - selected + 3) % 3) * 105 + 'ms');
    });
    deck.classList.remove('concealed');
    reveal?.cancel();
    const card = cards[selected];
    status.textContent = card.detail + (card.best ? '，三项中最高' : `，低于${best.name}`);
    if (!reduced.matches) {
      reveal = status.animate([{ opacity: 0, transform: 'translateY(6px)' }, {opacity: 1, transform: 'none'}],
        {duration: 270, delay: opening ? 540 : 0, fill: 'backwards'});
    }
  }

  select(examples[0].cards.findIndex(card => card.best));
  replay.addEventListener('click', () => {
    deal();
    choices[0].focus({preventScroll: true});
    if (arena.getBoundingClientRect().bottom > innerHeight) arena.scrollIntoView({block: 'center'});
  });
  next.addEventListener('click', () => {
    index = (index + 1) % examples.length;
    arena.querySelector('.scenario b').textContent = examples[index].name;
    deal();
    choices[0].focus({preventScroll: true});
  });
  choices.forEach((choice, i) => {
    choice.addEventListener('click', () => select(i));
    choice.addEventListener('pointermove', event => {
      if (reduced.matches || !mouse.matches) return;
      const box = choice.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width;
      const y = (event.clientY - box.top) / box.height;
      choice.style.setProperty('--rx', (0.5 - y) * 16 + 'deg');
      choice.style.setProperty('--ry', (x - 0.5) * 18 + 'deg');
      choice.style.setProperty('--gx', x * 100 + '%');
      choice.style.setProperty('--gy', y * 100 + '%');
    });
    choice.addEventListener('pointerleave', () => {
      for (const key of ['--rx','--ry','--gx','--gy']) choice.style.removeProperty(key);
    });
  });
}
