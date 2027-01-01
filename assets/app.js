(() => {
  const FRAMES = 28;
  const SIZE = { w: [1600, 728], t: [720, 1280] };
  const root = document.documentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const tallView = matchMedia('(max-aspect-ratio: 1/1)');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // Пока идёт закат, тяжёлую работу не начинаем, иначе он дёргается
  let sunset = false;
  const afterSunset = async () => {
    for (let calmFor = 0; calmFor < 3; calmFor = sunset ? 0 : calmFor + 1) await new Promise((ok) => setTimeout(ok, 80));
  };

  /* Первый экран: от заката до вечера, кадры листаются прокруткой */
  function film(signal) {
    const hero = document.querySelector('.hero');
    const stage = hero.querySelector('.stage');
    const canvas = hero.querySelector('.film');
    const poster = hero.querySelector('.poster');
    const pen = canvas.getContext('2d');
    if (calm.matches || !pen) return root.classList.remove('film-on', 'resume');
    root.classList.add('film-on');

    const sets = { w: [], t: [] };
    let set, shown = -1, now = 0, last = 0, seenY = scrollY, running = false;

    const src = (kind, i) =>
      window.FILM ? window.FILM[kind][i] : `${canvas.dataset.frames}/${kind}/${String(i).padStart(2, '0')}.webp`;

    const progress = () => clamp(scrollY / (hero.offsetHeight - stage.offsetHeight), 0, 1);
    // Последние 8% прокрутки держат готовый дом на экране
    const frameAt = (part) => clamp(part / 0.92, 0, 1) * (FRAMES - 1);

    // Первыми грузим кадры от того, что на экране, до того, куда листают
    function nextFrame(frames) {
      const a = frameAt(now), b = frameAt(progress());
      let best = -1, least = Infinity;
      for (let i = 0; i < FRAMES; i++) {
        if (frames.asked.has(i)) continue;
        const onWay = i > Math.min(a, b) - 1 && i < Math.max(a, b) + 1;
        const cost = Math.abs(i - a) + (onWay ? 0 : FRAMES);
        if (cost < least) { least = cost; best = i; }
      }
      return best;
    }

    async function load(kind) {
      const frames = sets[kind];
      if (frames.asked) return;
      frames.asked = new Set();
      const worker = async () => {
        for (let i; !signal.aborted && (i = nextFrame(frames)) >= 0;) {
          frames.asked.add(i);
          const img = new Image();
          img.src = src(kind, i);
          try {
            await img.decode();
            // Готовые растры не распаковываются заново во время прокрутки
            frames[i] = self.createImageBitmap && !(navigator.deviceMemory <= 3) ? await createImageBitmap(img) : img;
          } catch { frames[i] = null; } // без этого кадра закат просто идёт дальше
          wake();
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
    }

    // Закат не обгоняет загрузку: если смешать далёкие кадры, дом двоится и расплывается
    function reach(frames, from, to) {
      const step = Math.sign(to - from);
      let i = step > 0 ? Math.ceil(from) : Math.floor(from);
      if (!step || !(i in frames)) return from;
      while (i + step in frames && (to - i) * step > 0) i += step;
      return step > 0 ? Math.min(to, i) : Math.max(to, i);
    }

    // Два соседних кадра вокруг нужного места и доля второго
    function around(frames, pos) {
      let a = Math.floor(pos), b = Math.ceil(pos);
      if (!(a in frames && b in frames)) return null;
      while (a > 0 && !frames[a]) a--;
      while (b < FRAMES - 1 && !frames[b]) b++;
      a = frames[a] ? a : b; b = frames[b] ? b : a;
      return frames[a] ? { a: frames[a], b: frames[b], mix: a === b ? 0 : (pos - a) / (b - a) } : null;
    }

    // На широком экране дом стоит слева, справа остаётся небо для заголовка
    function place(w, h, fw, fh) {
      const s = Math.max(w / fw, h / fh);
      const slack = w - fw * s;
      return { x: slack * (tallView.matches ? 0.5 : 0.06), y: (h - fh * s) * (tallView.matches ? 0.3 : 0.7), w: fw * s, h: fh * s };
    }

    function resize() {
      const kind = tallView.matches ? 't' : 'w';
      const w = stage.clientWidth, h = stage.clientHeight;
      if (poster.naturalWidth) {
        const p = place(w, h, poster.naturalWidth, poster.naturalHeight);
        poster.style.objectPosition = `${p.x}px ${p.y}px`;
      }
      // Холст не крупнее самих кадров: чётче не станет, а рисовать дольше
      const [fw, fh] = SIZE[kind];
      const ratio = Math.min(devicePixelRatio || 1, Math.max(1, 1 / Math.max(w / fw, h / fh)));
      const cw = Math.round(w * ratio), ch = Math.round(h * ratio);
      // Адресная строка телефона тоже вызывает resize, холст при этом не сбрасываем
      if (kind === set && cw === canvas.width && ch === canvas.height) return;
      canvas.width = cw;
      canvas.height = ch;
      // Экран повернули посреди заката: дневной постер не показываем, ждём кадр
      if (set && kind !== set && shown >= 1) root.classList.add('resume');
      set = kind;
      const pos = shown;
      shown = -1;
      if (pos >= 0) draw(pos);
      load(set);
      wake();
    }

    function draw(pos) {
      const pair = around(sets[set], pos);
      if (!pair) return;
      const paint = (img, alpha) => {
        const p = place(canvas.width, canvas.height, img.width, img.height);
        pen.globalAlpha = alpha;
        pen.drawImage(img, p.x, p.y, p.w, p.h);
      };
      paint(pair.a, 1);
      if (pair.mix > 0) paint(pair.b, pair.mix);
      shown = pos;
    }

    function tick(time) {
      if (signal.aborted) { running = sunset = false; return; }
      const goal = progress();
      // Страницу обновили или перешли сразу далеко: закат встаёт на место без перемотки
      if (shown < 0 || Math.abs(scrollY - seenY) > innerHeight) now = goal;
      seenY = scrollY;
      const dt = clamp(time - last, 0, 64);
      last = time;
      const from = now;
      now += (goal - now) * (1 - Math.exp(-dt / 150));
      if (Math.abs(goal - now) < 0.0003) now = goal;
      const wanted = frameAt(now);
      const pos = reach(sets[set], frameAt(from), wanted);
      const held = pos !== wanted;
      if (held) now = (pos / (FRAMES - 1)) * 0.92;

      const t = clamp(now / 0.92, 0, 1);
      const first = shown < 0;
      if (pos !== shown) draw(pos);
      // Чёткий постер перетекает в первый кадр, затемнение уходит вместе с прокруткой
      canvas.style.opacity = shown < 0 ? 0 : clamp(pos, 0, 1);
      const s = clamp(t / 0.3, 0, 1);
      stage.style.setProperty('--shade', (1 - 0.65 * s * s * (3 - 2 * s)).toFixed(3));
      stage.classList.toggle('moving', t > 0.1);
      stage.classList.toggle('dusk', t > 0.8);
      if (root.classList.contains('resume')) {
        if (first && shown >= 1) canvas.animate([{ opacity: 0 }, { opacity: 1 }], 350).onfinish = () => root.classList.remove('resume');
        else if (t <= 0.1 && document.readyState === 'complete') root.classList.remove('resume');
      }

      // Не хватает кадра: ждём, загрузка сама разбудит
      running = now !== goal && !held;
      sunset = running && t < 1;
      if (running) requestAnimationFrame(tick);
    }
    function wake() {
      if (running) return;
      running = true;
      last = performance.now();
      requestAnimationFrame(tick);
    }

    addEventListener('scroll', wake, { passive: true, signal });
    addEventListener('resize', resize, { signal });
    addEventListener('load', wake, { signal });
    // После обновления страницы шапка сразу знает, что закат уже шёл
    addEventListener('pagehide', () => {
      try { sessionStorage.resume = stage.classList.contains('moving') ? location.pathname : ''; } catch { /* хранилище закрыто */ }
    }, { signal });
    poster.addEventListener('load', resize, { signal });
    resize();
  }

  /* Плавное появление при прокрутке: текст поднимается, фото проступает, кашида в слове «صُدار» вытягивается */
  function reveal(signal) {
    const items = document.querySelectorAll('[data-in]');
    if (calm.matches || !root.animate) return root.classList.remove('reveal');
    if ('revealGuard' in window) clearTimeout(window.revealGuard);
    else root.classList.add('reveal');

    const soft = 'cubic-bezier(.25,.46,.45,.94)', stretch = 'cubic-bezier(.2,.7,.1,1)';
    const SCALE = 1.07, CUT = `inset(${(50 - 50 / SCALE).toFixed(3)}%)`; // фото растёт внутри своей рамки
    function show(el, delay) {
      el.classList.add('in');
      const play = (node, from, to, duration, easing = soft) => node.animate([from, to], { duration, delay, easing, fill: 'backwards' });
      const kind = el.dataset.in;
      if (kind === 'photo') return play(el, { opacity: 0, transform: `scale(${SCALE})`, clipPath: CUT }, { opacity: 1, transform: 'none', clipPath: 'inset(0%)' }, 1900);
      if (kind !== 'word') return play(el, { opacity: 0, transform: 'translateY(30px)' }, { opacity: 1, transform: 'none' }, el.closest('.intro') ? 1600 : 1400);
      const line = el.querySelector('i');
      play(el, { opacity: 0 }, { opacity: 1 }, 1000);
      play(line, { transform: 'scaleX(0)' }, { transform: 'none' }, 2100, stretch);
      play(line.parentElement.lastElementChild, { transform: `translateX(${line.offsetWidth}px)` }, { transform: 'none' }, 2100, stretch);
    }
    // Появившиеся вместе выходят друг за другом
    const watch = (options) => new IntersectionObserver((entries, self) => {
      entries.filter((e) => e.isIntersecting).forEach((e, i) => {
        self.unobserve(e.target);
        show(e.target, Math.min(i * (e.target.closest('.intro') ? 300 : 180), 1080));
      });
    }, options);
    const inside = watch({ rootMargin: '0px 0px -4% 0px', threshold: 0.1 });
    const bottom = watch({ threshold: 0 }); // подвал не поднимается выше нижнего края
    items.forEach((el) => (el.closest('footer') ? bottom : inside).observe(el));
    signal.addEventListener('abort', () => { inside.disconnect(); bottom.disconnect(); });
  }

  /* Выбор квартиры: панель рядом с 3D-домом. Сама сцена лежит в picker.js и грузится только на подходе к разделу */
  function units(signal) {
    const root = document.getElementById('units');
    const stage = root.querySelector('.house');
    const card = root.querySelector('.card');
    const t = JSON.parse(root.dataset.words);
    const plain = card.innerHTML;
    const comma = document.documentElement.dir === 'rtl' ? '،' : ',';
    const side = (id) => t.sides[id.endsWith('m') ? 1 : 0];
    const flat = (floor, id, extra = '') => {
      const u = t.kinds[id[0]];
      return `<li><button type="button" data-floor="${floor}" data-flat="${id}"><span>${u.name}${extra}</span><b>${u.area} ${t.unit}</b></button></li>`;
    };

    // Вид изнутри: миниатюра в углу сцены, по нажатию раскрывается на всю сцену
    const inside = root.querySelector('.inside');
    const picture = inside.querySelector('img');
    const caption = inside.querySelector('span');
    const expand = (open) => {
      inside.classList.toggle('open', open);
      caption.textContent = open ? t.close : t.inside;
    };
    inside.addEventListener('click', () => expand(!inside.classList.contains('open')), { signal });

    function draw({ floor, flat: id, failed }) {
      const typing = card.contains(document.activeElement);
      expand(false);
      inside.hidden = !id;
      if (id) picture.src = window.IMAGES?.[`inside-${id[0]}`] ?? `${inside.dataset.images}/inside-${id[0]}.webp`;
      root.querySelectorAll('.lift [data-floor]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.floor === floor)));
      if (floor === null) {
        card.innerHTML = `<p>${failed ? t.retry : t.text}</p><ul class="flats">${flat(1, 'C')}${flat(1, 'A')}${flat(4, 'E')}</ul>`;
      } else if (!id) {
        const ids = floor === 4 ? ['E', 'Em'] : ['A', 'Am', 'C', 'Cm'];
        card.innerHTML = `<h3>${t.floors[floor]}</h3><p>${t.pick}</p><ul class="flats">${ids.map((x) => flat(floor, x, `<small>${t.kinds[x[0]].where}${comma} ${side(x)}</small>`)).join('')}</ul>
          <button type="button" class="back" data-whole>${t.whole}</button>`;
      } else {
        const u = t.kinds[id[0]];

        card.innerHTML = `<h3>${u.name}</h3><p class="area"><b>${u.area}</b> ${t.unit}</p><p>${t.floors[floor]}${comma} ${u.where}${comma} ${side(id)}</p>
          <ul class="has">${u.has.map((x) => `<li>${x}</li>`).join('')}</ul>
          <a class="button" href="#visit" data-unit="${u.id}" data-place="${t.floors[floor]}${comma} ${u.where}${comma} ${side(id)}">${t.ask}</a>
          <button type="button" class="back" data-floor="${floor}">${t.back}</button>`;
      }
      // Содержимое карточки заменено: фокус клавиатуры переносим на её заголовок
      const title = card.querySelector('h3, p');
      title.tabIndex = -1;
      if (typing) title.focus({ preventScroll: true });
    }

    async function load() {
      const { model, v } = stage.querySelector('canvas').dataset;
      const tail = v ? `?v=${v}` : '';
      const code = model.replace(/model$/, 'picker.js') + tail;
      // Файлы скачиваем заранее, а сцену собираем, когда закат уже позади
      if (!window.startPicker) for (const url of [code, `${model}/ext.json${tail}`, `${model}/ext.bin${tail}`]) fetch(url).then((r) => r.blob()).catch(() => {});
      await afterSunset();
      if (signal.aborted) return;
      if (!window.startPicker) {
        await new Promise((ok, fail) => {
          const script = document.createElement('script');
          script.src = code;
          script.onload = ok;
          script.onerror = fail;
          document.head.append(script);
        });
      }
      const house = await window.startPicker(root, signal);
      if (!house) return;
      house.onChange(draw);
      draw(house.state);
      root.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-floor], [data-whole]');
        if (!b || b.closest('.tags')) return;
        const floor = 'whole' in b.dataset ? null : +b.dataset.floor;
        const again = b.closest('.lift') && floor === house.state.floor && !house.state.flat;
        house.go({ floor: again ? null : floor, flat: b.dataset.flat });
        if (innerWidth <= 800 && b.closest('.card')) stage.scrollIntoView({ block: 'start' });
      }, { signal });
    }

    const watch = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      watch.disconnect();
      load().catch((error) => {
        console.error(error);
        card.innerHTML = plain;
        root.classList.add('flat-only');
        root.querySelector('.wait').textContent = t.failed;
      });
    }, { rootMargin: '900px' });
    watch.observe(root);
    signal.addEventListener('abort', () => watch.disconnect());
  }

  /* Форма собирает сообщение для WhatsApp, ничего не сохраняя и не отправляя сама */
  function visit(signal) {
    const form = document.getElementById('visit-form');
    const text = JSON.parse(form.dataset.message);
    const out = document.getElementById('visit-message');
    const send = document.getElementById('visit-send');
    let place = ''; // этаж и сторона, если квартиру выбрали в 3D-доме

    function compose() {
      const name = form.elements.name.value.trim();
      const unit = form.querySelector('[name=unit]:checked');
      const time = form.querySelector('[name=time]:checked');
      const message = [
        text.hello,
        name && text.name.replace('{name}', () => name),
        text.ask,
        unit.dataset.id !== 'any' && text.unit.replace('{unit}', [unit.value, place].filter(Boolean).join(document.documentElement.dir === 'rtl' ? '، ' : ', ')),
        text.time.replace('{time}', time.value),
      ].filter(Boolean).join(' ');
      out.textContent = message;
      send.href = `https://wa.me/${form.dataset.whatsapp}?text=${encodeURIComponent(message)}`;
    }

    form.addEventListener('input', compose, { signal });
    form.addEventListener('submit', (e) => { e.preventDefault(); send.click(); }, { signal });
    form.querySelectorAll('[name=unit]').forEach((el) => el.addEventListener('change', () => { place = ''; compose(); }, { signal }));
    document.addEventListener('click', (e) => {
      const link = e.target.closest?.('[data-unit]');
      if (!link) return;
      document.getElementById(`unit-${link.dataset.unit}`).checked = true;
      place = link.dataset.place ?? '';
      compose();
    }, { signal });
    compose();
  }

  /* Кнопка записи не мешает первому экрану и самой форме */
  function float(signal) {
    const button = document.querySelector('.float');
    const seen = new Set();
    const watch = new IntersectionObserver((entries) => {
      entries.forEach((e) => (e.isIntersecting ? seen.add(e.target) : seen.delete(e.target)));
      button.classList.toggle('off', seen.size > 0);
    });
    document.querySelectorAll('.hero, .units, .visit, footer').forEach((el) => watch.observe(el));
    signal.addEventListener('abort', () => watch.disconnect());
  }

  let stop;
  window.startSite = () => {
    stop?.abort();
    stop = new AbortController();
    [film, units, reveal, visit, float].forEach((part) => part(stop.signal));
  };
  window.startSite();
})();
