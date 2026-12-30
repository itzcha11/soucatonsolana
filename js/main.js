(() => {
  const { posts, timeline, news, contract, handle, snapshotDate } = window.SOU;
  const $ = s => document.querySelector(s);
  const compact = n => new Intl.NumberFormat('en', { notation: 'compact', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n);
  const day = iso => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));
  const postUrl = id => `https://x.com/${handle}/status/${id}`;

  /* Posts: four to a row on a dated line */
  const shortDay = iso => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(iso));
  $('[data-posts]').innerHTML = posts.map(p => `
    <li>
      <time datetime="${p.date}">${shortDay(p.date)}</time>
      <span class="count" data-views="${p.id}">${compact(p.views)}</span><small>views</small>
      <blockquote><p>${p.en}</p><small>Translated from Japanese</small></blockquote>
      <a class="shot" data-play="${p.id}" href="${postUrl(p.id)}" target="_blank" rel="noopener" aria-label="Play: ${p.title}"><span aria-hidden="true"></span></a>
    </li>`).join('');

  const ticker = () => {
    const items = posts.map(p => `<span>${p.title} <b data-views="${p.id}">${compact(p.views)}</b> views</span>`).join('');
    $('[data-ticker]').innerHTML = items.repeat(4);
  };
  ticker();

  /* Cover pictures: every card gets the same square, cropped from the post's video or photo */
  posts.forEach(async p => {
    try {
      const res = await fetch(`https://api.fxtwitter.com/status/${p.id}`, { signal: AbortSignal.timeout(8000) });
      const data = await res.json();
      const media = (data.tweet || data.status)?.media;
      const src = media?.videos?.[0]?.thumbnail_url || media?.photos?.[0]?.url;
      if (!src) return;
      const img = new Image();
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => $(`[data-play="${p.id}"]`).prepend(img);
      img.src = src;
    } catch { /* the plain card still opens the post */ }
  });

  /* Clicking a card plays the official X post in a pop-up */
  const player = document.createElement('dialog');
  player.className = 'player';
  player.innerHTML = '<button type="button" class="copy">Close</button><div></div>';
  document.body.append(player);
  const stage = player.querySelector('div');
  player.querySelector('button').addEventListener('click', () => player.close());
  player.addEventListener('click', e => { if (e.target === player) player.close(); });
  player.addEventListener('close', () => stage.replaceChildren());

  let widgets;
  function loadWidgets() {
    widgets ||= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://platform.twitter.com/widgets.js';
      s.onload = () => window.twttr.ready(t => resolve(t.widgets));
      s.onerror = () => { widgets = null; reject(new Error('X unavailable')); };
      document.head.append(s);
    });
    return widgets;
  }
  document.querySelectorAll('[data-play]').forEach(card => card.addEventListener('click', async e => {
    e.preventDefault();
    const box = document.createElement('p');
    box.innerHTML = `Loading from X. <a href="${card.href}" target="_blank" rel="noopener">Open the post instead</a>`;
    stage.replaceChildren(box);
    player.showModal();
    try {
      const holder = document.createElement('div');
      stage.append(holder);
      const el = await (await loadWidgets()).createTweet(card.dataset.play, holder, { theme: 'dark', dnt: true, conversation: 'none' });
      if (el) box.remove(); else holder.remove();
    } catch { /* the link stays */ }
  }));

  /* Live counts, with a short count-up when a number changes */
  const current = Object.fromEntries(posts.map(p => [p.id, p.views]));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function tween(el, from, to) {
    if (reduced || from === to) { el.textContent = compact(to); return; }
    const t0 = performance.now();
    const step = t => {
      const k = Math.min(1, (t - t0) / 900);
      el.textContent = compact(from + (to - from) * (1 - (1 - k) ** 3));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  const total = () => Object.values(current).reduce((a, b) => a + b, 0);
  window.SouStats.start(posts.map(p => p.id), views => {
    const before = total();
    Object.entries(views).forEach(([id, v]) => {
      if (!(id in current)) return;
      document.querySelectorAll(`[data-views="${id}"]`).forEach(el => tween(el, current[id], v));
      current[id] = v;
    });
    document.querySelectorAll('[data-total-views]').forEach(el => tween(el, before, total()));
    const live = posts.every(p => p.id in views);
    const status = $('[data-status]');
    status.classList.toggle('live', live);
    status.textContent = live ? '(always refreshing)' : `(saved ${snapshotDate.replace(/ \d{4}$/, '')})`;
    document.querySelector('#videos .intro small').textContent = status.textContent;
  });

  /* Timeline */
  const paw = '<svg class="dot" viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="16" rx="6.5" ry="5.5"/><circle cx="4.5" cy="10" r="2.6"/><circle cx="9" cy="5.5" r="2.7"/><circle cx="15" cy="5.5" r="2.7"/><circle cx="19.5" cy="10" r="2.6"/></svg>';
  const trail = $('[data-timeline]');
  trail.innerHTML = timeline.map(e => `<li data-type="${e.type}">${paw}<time datetime="${e.date}">${day(e.date)}</time><h3>${e.title}</h3><p>${e.text}</p></li>`).join('');

  let queued = false;
  function progress() {
    queued = false;
    const r = trail.getBoundingClientRect();
    const line = innerHeight * .65;
    trail.style.setProperty('--progress', Math.max(0, Math.min(1, (line - r.top) / r.height)));
    trail.querySelectorAll('li').forEach(li => li.classList.toggle('reached', li.getBoundingClientRect().top < line));
  }
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(progress); } }, { passive: true });
  progress();

  const buttons = document.querySelectorAll('[data-filter]');
  buttons.forEach(b => b.addEventListener('click', () => {
    buttons.forEach(x => x.setAttribute('aria-pressed', x === b));
    trail.querySelectorAll('li').forEach(li => { li.hidden = b.dataset.filter !== 'all' && li.dataset.type !== b.dataset.filter; });
    progress();
  }));

  /* News */
  $('[data-news]').innerHTML = news.map(a => `<li><a href="${a.url}" target="_blank" rel="noopener"><span>${a.source}<br>${a.date}</span><b>${a.title}</b><span>${a.lang}</span></a></li>`).join('');

  /* Contract address and copy toast */
  $('[data-ca]').textContent = contract;
  $('[data-jup]').href = `https://jup.ag/swap/SOL-${contract}`;
  $('[data-pump]').href = `https://pump.fun/coin/${contract}`;
  const toast = $('[data-toast]');
  let hideToast;
  function notify(title, detail) {
    toast.innerHTML = `<i aria-hidden="true">✓</i><div><b>${title}</b><span>${detail}</span></div>`;
    toast.classList.add('show');
    clearTimeout(hideToast);
    hideToast = setTimeout(() => toast.classList.remove('show'), 2600);
  }
  document.querySelectorAll('[data-copy]').forEach(btn => btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(contract);
      notify('Address copied', `${contract.slice(0, 6)}...${contract.slice(-6)}`);
    } catch {
      getSelection().selectAllChildren($('[data-ca]'));
      $('[data-ca]').scrollIntoView({ block: 'center' });
      notify('Address selected', 'Press copy on your keyboard or menu');
      toast.querySelector('i').textContent = '!';
    }
  }));

  /* Highlight the section you are reading */
  const links = document.querySelectorAll('nav a');
  const spy = new IntersectionObserver(entries => entries.forEach(e => {
    if (e.isIntersecting) links.forEach(a => a.setAttribute('aria-current', a.hash === `#${e.target.id}`));
  }), { rootMargin: '-40% 0px -55% 0px' });
  document.querySelectorAll('main section').forEach(s => spy.observe(s));
})();
