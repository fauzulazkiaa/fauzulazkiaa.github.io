/* Animasi dan interaksi ringan. Tanpa library. Gerakan mati otomatis jika pengunjung memilih "kurangi gerakan". */
(function () {
  var root = document.documentElement;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  var lang = root.lang || 'en';
  root.classList.add('ui');
  if (!reduce) root.classList.add('js');

  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function ready(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }

  ready(function () {
    var head = document.querySelector('.site-head');
    function setHead() { if (head) root.style.setProperty('--headh', head.offsetHeight + 'px'); }
    setHead(); window.addEventListener('resize', setHead);

    /* Pilihan bahasa: diingat untuk kunjungan berikutnya. */
    document.querySelectorAll('[data-lang]').forEach(function (a) {
      a.addEventListener('click', function () { store('lang', a.getAttribute('data-lang')); });
    });
    if (!store('lang')) {
      var pill = document.querySelector('.site-head .lang');
      if (pill && !reduce) setTimeout(function () { pill.classList.add('hint'); }, 900);
      var nav = (navigator.languages || [navigator.language || '']).join(',').toLowerCase();
      if (lang === 'en' && /(^|,)(id|in)\b/.test(nav) && !store('langHint')) {
        var idLink = document.querySelector('.site-head [data-lang="id"]');
        if (idLink) setTimeout(function () {
          var t = document.createElement('div');
          t.className = 'lang-toast'; t.setAttribute('role', 'dialog'); t.setAttribute('aria-label', 'Bahasa');
          t.setAttribute('lang', 'id');
          t.innerHTML = '<p>Halaman ini juga tersedia dalam Bahasa Indonesia.</p><div class="row"><a href="' + idLink.getAttribute('href') + '" data-lang="id">Ganti ke Bahasa Indonesia</a><button type="button">Tetap English</button></div>';
          document.body.appendChild(t);
          t.querySelector('a').addEventListener('click', function () { store('lang', 'id'); });
          t.querySelector('button').addEventListener('click', function () { store('langHint', '1'); store('lang', 'en'); t.remove(); });
        }, 1500);
      }
    }

    /* Menu layar penuh untuk ponsel. */
    var btn = document.querySelector('.menu-btn'), menu = document.getElementById('menu');
    if (btn && menu) {
      var lbl = btn.querySelector('.menu-lbl');
      function setMenu(open) {
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (lbl) lbl.textContent = lbl.getAttribute(open ? 'data-close' : 'data-open');
        if (open) { setHead(); menu.hidden = false; requestAnimationFrame(function () { menu.classList.add('open'); }); }
        else { menu.classList.remove('open'); menu.hidden = true; }
        root.classList.toggle('menu-open', open);
        if (open) { var f = menu.querySelector('a'); if (f) f.focus({ preventScroll: true }); }
      }
      btn.addEventListener('click', function () { setMenu(btn.getAttribute('aria-expanded') !== 'true'); });
      menu.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !menu.hidden) { setMenu(false); btn.focus(); } });
      window.addEventListener('resize', function () { if (window.innerWidth > 1040 && !menu.hidden) setMenu(false); });
    }

    /* Header mengecil + garis kemajuan + tombol WhatsApp melayang. */
    var bar = document.querySelector('.progress'), fl = document.querySelector('.float-cta');
    var hero = document.querySelector('.hero, .page-hero, .art-head'), contact = document.getElementById('contact');
    var ticking = false;
    function onScroll() {
      ticking = false;
      var y = window.scrollY || window.pageYOffset, h = document.documentElement.scrollHeight - window.innerHeight;
      root.classList.toggle('scrolled', y > 8);
      if (bar) bar.style.setProperty('--p', h > 0 ? Math.min(y / h, 1) : 0);
      if (fl) {
        var past = hero ? y > hero.offsetTop + hero.offsetHeight * 0.6 : y > 400;
        var nearEnd = contact ? contact.getBoundingClientRect().top < window.innerHeight * 0.9 : false;
        fl.classList.toggle('show', past && !nearEnd);
      }
    }
    window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
    onScroll();

    /* Pilihan "Start here": tetap jalan walau gerakan dimatikan. */
    var picks = document.querySelectorAll('.pick');
    picks.forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-pick');
        picks.forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        document.querySelectorAll('.pp').forEach(function (p) {
          if (p.getAttribute('data-panel') === k) p.setAttribute('data-active', ''); else p.removeAttribute('data-active');
        });
      });
    });

    /* FAQ: satu terbuka pada satu waktu. */
    var faqs = document.querySelectorAll('.faq-item');
    faqs.forEach(function (d) {
      d.addEventListener('toggle', function () { if (d.open) faqs.forEach(function (o) { if (o !== d) o.open = false; }); });
    });

    if (reduce) return;

    /* Judul besar muncul huruf demi huruf. */
    var big = document.querySelector('.page-hero h1');
    if (big && !big.children.length) {
      var txt = big.textContent, i = 0;
      big.setAttribute('aria-label', txt);
      big.innerHTML = txt.split(' ').map(function (w) {
        return '<span class="wd" aria-hidden="true">' + w.split('').map(function (c) { return '<span class="ch" style="--i:' + (i++) + '">' + c + '</span>'; }).join('') + '</span>';
      }).join(' ');
      big.classList.add('split');
      big.removeAttribute('data-reveal');
      requestAnimationFrame(function () { requestAnimationFrame(function () { big.classList.add('go'); }); });
    }

    /* Muncul saat discroll + hitung angka. */
    var els = document.querySelectorAll('[data-reveal]');
    function countUp(el) {
      var end = parseFloat(el.getAttribute('data-count')), suf = el.getAttribute('data-suffix') || '', t0 = null;
      function step(t) {
        if (!t0) t0 = t;
        var p = Math.min((t - t0) / 1400, 1), e = 1 - Math.pow(1 - p, 3);
        el.textContent = Math.round(end * e) + suf;
        if (p < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          e.target.classList.add('in');
          var c = e.target.querySelector('[data-count]');
          if (c) countUp(c);
          io.unobserve(e.target);
        });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
      els.forEach(function (el) {
        var sibs = el.parentElement ? el.parentElement.querySelectorAll(':scope > [data-reveal]') : [];
        var i = Array.prototype.indexOf.call(sibs, el);
        if (i > 0) el.style.setProperty('--d', Math.min(i, 6) * 0.08 + 's');
        io.observe(el);
      });
    } else {
      els.forEach(function (el) { el.classList.add('in'); });
    }

    /* Kata yang berganti di judul utama. */
    var rot = document.querySelector('.rotator');
    if (rot) {
      var words = rot.getAttribute('data-words').split('|'), wi = 0;
      setInterval(function () {
        rot.classList.add('out');
        setTimeout(function () { wi = (wi + 1) % words.length; rot.textContent = words[wi]; rot.classList.remove('out'); }, 350);
      }, 2600);
    }

    if (!fine) return;

    /* Tombol utama sedikit "tertarik" ke kursor. */
    document.querySelectorAll('.btn.solid, .nav-cta').forEach(function (b) {
      b.addEventListener('pointermove', function (e) {
        var r = b.getBoundingClientRect();
        b.style.transform = 'translate(' + ((e.clientX - r.left - r.width / 2) * 0.12) + 'px,' + ((e.clientY - r.top - r.height / 2) * 0.2) + 'px)';
      });
      b.addEventListener('pointerleave', function () { b.style.transform = ''; });
    });

    /* Sorotan cahaya mengikuti kursor di bagian atas. */
    var spot = document.querySelector('[data-spot]');
    if (spot) {
      spot.addEventListener('pointermove', function (e) {
        var r = spot.getBoundingClientRect();
        spot.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        spot.style.setProperty('--my', (e.clientY - r.top) + 'px');
        spot.classList.add('lit');
      });
      spot.addEventListener('pointerleave', function () { spot.classList.remove('lit'); });
    }

    /* Gambar pratinjau mengikuti kursor di daftar area. */
    var list = document.querySelector('.peek-list');
    if (list) {
      list.classList.add('peek-on');
      list.addEventListener('pointermove', function (e) {
        list.querySelectorAll('.peek').forEach(function (img) {
          img.style.setProperty('--px', (e.clientX + 24) + 'px');
          img.style.setProperty('--py', (e.clientY - 120) + 'px');
        });
      });
    }
  });

  /* Jaring pengaman: kalau ada yang belum muncul setelah 4 detik, tampilkan semua. */
  setTimeout(function () {
    document.querySelectorAll('[data-reveal]:not(.in)').forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.top < window.innerHeight) el.classList.add('in');
    });
  }, 4000);
})();

/* v5: garis judul bagian, parallax wordmark footer */
(function () {
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function ready(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }
  ready(function () {
    var heads = document.querySelectorAll('.sec-head');
    if (reduce || !('IntersectionObserver' in window)) { heads.forEach(function (h) { h.classList.add('seen'); }); return; }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('seen'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -12% 0px' });
    heads.forEach(function (h) { io.observe(h); });

    var par = document.querySelectorAll('[data-parallax]');
    if (!par.length) return;
    var ticking = false;
    function upd() {
      ticking = false;
      var vh = window.innerHeight;
      par.forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > vh) return;
        var p = (r.top + r.height / 2 - vh / 2) / vh;
        el.style.setProperty('--py', (p * 40).toFixed(1) + 'px');
      });
    }
    window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(upd); } }, { passive: true });
    upd();
  });
})();
