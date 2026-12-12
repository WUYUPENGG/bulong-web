const { gsap, ScrollTrigger } = window;
if (gsap && ScrollTrigger) {
  gsap.registerPlugin(ScrollTrigger);
  gsap.matchMedia().add('(prefers-reduced-motion: no-preference)', () => {
    document.querySelectorAll('.chapter-head, .feature-row, .caption-strip, .sub-head, .player').forEach(el => {
      gsap.from(el, {
        y: 32, opacity: 0, duration: .75, ease: 'power3.out', clearProps: 'opacity,transform',
        scrollTrigger: {trigger: el, start: 'top 97%', once: true}
      });
    });
    gsap.to('.sky', {
      yPercent: 14, ease: 'none',
      scrollTrigger: {trigger: '.showcase', start: 'top top', end: 'bottom top', scrub: true}
    });
  });
}
