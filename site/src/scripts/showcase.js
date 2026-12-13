const hero = document.querySelector('.showcase');
const arena = hero.querySelector('.arena');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

new IntersectionObserver(([entry]) => {
  hero.classList.toggle('resting', !entry.isIntersecting);
}).observe(hero);

if (arena) {
  const examples = JSON.parse(arena.dataset.examples);
  const deck = arena.querySelector('#deck');
  const choices = [...deck.querySelectorAll('.choice')];
  const tiers = [...arena.querySelectorAll('.tiers button')];
  const status = arena.querySelector('[role="status"]');
  const next = arena.querySelector('.next-hero');
  let index = 0;
  let active = -1;
  next.hidden = examples.length < 2;

  function turn(selected) {
    active = selected;
    const {name, groups} = examples[index];
    const cards = groups[deck.dataset.tier];
    choices.forEach((button, i) => {
      const card = cards[i];
      const flipped = selected === i;
      const action = flipped ? '返回统计' : '查看效果';
      const content = flipped ? card.desc : `胜率 ${card.win}，${card.games} 局`;
      button.setAttribute('aria-pressed', String(flipped));
      button.setAttribute('aria-label', `${card.name}，${i === 1 ? '首选' : '可选'}，${content}，${action}`);
      button.querySelector('.action').textContent = action;
    });
    const label = tiers.find(btn => btn.dataset.tier === deck.dataset.tier).textContent;
    status.textContent = selected < 0
      ? `${name} · ${label}三选一示例，点击卡牌查看效果`
      : `${cards[selected].name} · ${cards[selected].desc}`;
  }

  function render(tier) {
    const example = examples[index];
    arena.querySelector('.scenario b').textContent = example.name;
    arena.querySelector('.scenario img').src = example.portrait;
    tiers.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.tier === tier)));
    deck.dataset.tier = tier;
    choices.forEach((button, i) => {
      const card = example.groups[tier][i];
      button.querySelector('img').src = card.src;
      button.querySelector('strong').textContent = card.name;
      button.querySelector('.score').textContent = card.win;
      button.querySelector('.metric span:last-child').textContent = `${card.games} 局`;
      button.querySelector('.reverse span').textContent = card.desc;
    });
    turn(-1);
    // Changing the data must never expose the previous card's half-turn.
    deck.querySelectorAll('.turn').forEach(panel => panel.getAnimations().forEach(a => a.finish()));
  }

  document.querySelector('#hero-replay').addEventListener('click', () => {
    turn(active === 1 ? -1 : 1);
    choices[1].focus({preventScroll: true});
    if (arena.getBoundingClientRect().bottom > innerHeight) {
      arena.scrollIntoView({block: 'center', behavior: reduced.matches ? 'instant' : 'smooth'});
    }
  });
  next.addEventListener('click', () => {
    index = (index + 1) % examples.length;
    render(deck.dataset.tier);
  });
  tiers.forEach(btn => btn.addEventListener('click', () => render(btn.dataset.tier)));
  choices.forEach((button, i) => {
    button.addEventListener('click', () => turn(active === i ? -1 : i));
  });
  arena.addEventListener('keydown', event => {
    if (event.key === 'Escape') turn(-1);
  });
}
