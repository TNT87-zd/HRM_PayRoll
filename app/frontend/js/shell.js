/* Khung điều hướng chung (Red Broadcast Navigation).
   Chỉ kích hoạt khi <body data-shell="on"> và không đụng vào cây React (#root).
   Đọc chế độ hiển thị (--nav-mode: rail | drawer) trực tiếp từ CSS token trong theme.css. */
(function () {
  var b = document.body;
  var mode = b.getAttribute('data-shell');
  if (!document.querySelector('link[href*="fonts.googleapis.com/css2?family=Roboto"]')) {
    var f = document.createElement('link');
    f.rel = 'stylesheet';
    f.href = 'https://fonts.googleapis.com/css2?family=Roboto+Mono:wght@400;500;700&family=Roboto:wght@400;500;700&display=swap';
    document.head.appendChild(f);
  }
  if (mode !== 'on' || document.getElementById('root')) return;

  function isDrawerMode() {
    return getComputedStyle(document.documentElement).getPropertyValue('--nav-mode').trim() === 'drawer';
  }

  var side = document.getElementById('appSidebar');
  var top = document.querySelector('.top');
  var backdrop = document.querySelector('.sidebar-backdrop');

  if (!side) {
    var NAV = [
      [
        'Vận hành',
        [
          ['Tổng quan', '/admin.html', '▦'],
          ['Thống kê chuyên cần', '/admin.html#chuyen-can', '🗓'],
          ['Điểm danh Kiosk', '/kiosk.html', '◎'],
          ['Đăng ký khuôn mặt', '/enroll.html', '♙'],
        ],
      ],
      [
        'Ca làm và chấm công',
        [
          ['Lịch làm việc và ca', '/portal.html#schedule', '▤'],
          ['Bảng chấm công', '/portal.html#attendance', '◷'],
          ['Phê duyệt nghỉ phép', '/portal.html#leave', '✓'],
          ['Tính lương', '/portal.html#salary', '₫'],
        ],
      ],
      [
        'Hệ thống',
        [
          ['Nhân sự', '/portal.html#people', '♧'],
          ['Nhật ký thao tác', '/portal.html#audit', '≡'],
        ],
      ],
    ];

    side = document.createElement('nav');
    side.className = 'side';
    side.id = 'appSidebar';
    side.setAttribute('aria-label', 'Điều hướng chính');

    var h = '<div class="logo"><b>☕</b><span>Cafe 5TN<small>Nhân sự và tiền lương</small></span></div>';
    NAV.forEach(function (g) {
      h += '<h4>' + g[0] + '</h4>';
      g[1].forEach(function (i) {
        h +=
          '<a href="' +
          i[1] +
          '" title="' +
          i[0] +
          '"><span class="nav-icon" aria-hidden="true">' +
          i[2] +
          '</span><span class="nav-text">' +
          i[0] +
          '</span></a>';
      });
    });
    side.innerHTML = h + '<div class="foot"><a href="/">Trang chủ</a></div>';

    var main = document.createElement('div');
    main.className = 'app-main';

    top = document.createElement('header');
    top.className = 'top';
    var title = (document.title || '').split(/[·\-–]/)[0].trim() || 'HRM';
    top.innerHTML =
      '<div class="top-left">' +
      '<button type="button" class="sidebar-toggle" id="shellSidebarToggle" aria-label="Đóng hoặc mở thanh điều hướng" aria-controls="appSidebar" aria-expanded="true">☰</button>' +
      '<h1></h1>' +
      '</div>' +
      '<div class="top-right">' +
      '<span class="who" id="shellWho"></span>' +
      '<span class="pill warn" id="shellPill"><i aria-hidden="true">▲</i><span>Đang kiểm tra…</span></span>' +
      '</div>';
    top.querySelector('h1').textContent = title;

    var box = document.createElement('div');
    box.className = 'app-content';
    Array.prototype.slice.call(b.childNodes).forEach(function (n) {
      if (!(n.nodeType === 1 && n.tagName === 'SCRIPT')) box.appendChild(n);
    });

    main.appendChild(top);
    main.appendChild(box);

    var wrap = document.createElement('div');
    wrap.className = 'app-shell';
    wrap.appendChild(side);
    wrap.appendChild(main);

    backdrop = document.createElement('div');
    backdrop.className = 'sidebar-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');

    b.insertBefore(wrap, b.firstChild);
    b.appendChild(backdrop);
  }

  var toggleBtn = document.getElementById('shellSidebarToggle') || document.querySelector('.sidebar-toggle');

  try {
    if (localStorage.getItem('rb_sidebar_collapsed') === '1') {
      b.classList.add('sidebar-collapsed');
    }
  } catch (_) {}

  function syncNavState() {
    if (!toggleBtn) return;
    if (isDrawerMode()) {
      toggleBtn.setAttribute('aria-expanded', String(b.classList.contains('sidebar-drawer-open')));
    } else {
      b.classList.remove('sidebar-drawer-open');
      toggleBtn.setAttribute('aria-expanded', String(!b.classList.contains('sidebar-collapsed')));
    }
  }

  function closeDrawer() {
    b.classList.remove('sidebar-drawer-open');
    syncNavState();
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', function () {
      if (isDrawerMode()) {
        b.classList.toggle('sidebar-drawer-open');
      } else {
        var collapsed = b.classList.toggle('sidebar-collapsed');
        try {
          localStorage.setItem('rb_sidebar_collapsed', collapsed ? '1' : '0');
        } catch (_) {}
      }
      syncNavState();
    });
  }

  if (backdrop) backdrop.addEventListener('click', closeDrawer);
  window.addEventListener('resize', syncNavState, { passive: true });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
  });
  syncNavState();

  function active() {
    var p = location.pathname;
    var hh = location.hash || '';
    var best = null;
    side.querySelectorAll('a[href]').forEach(function (a) {
      a.classList.remove('on');
      a.removeAttribute('aria-current');
      var u = new URL(a.href, location.href);
      if (
        u.pathname === p &&
        (u.hash === hh || (!hh && (u.hash === '' || u.hash === '#overview' || u.hash === '#schedule')))
      ) {
        best = a;
      }
    });
    if (!best) {
      side.querySelectorAll('a[href]').forEach(function (a) {
        if (!best && new URL(a.href, location.href).pathname === p) best = a;
      });
    }
    if (best) {
      best.classList.add('on');
      best.setAttribute('aria-current', 'page');
    }
    closeDrawer();
  }
  addEventListener('hashchange', active);
  active();

  if (top) {
    var onScroll = function () {
      top.classList.toggle('is-scrolled', window.scrollY > 0);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  function ping() {
    fetch('/api/health')
      .then(function (r) {
        if (!r.ok) throw 0;
        return r.json();
      })
      .then(function () {
        var p = document.getElementById('shellPill');
        if (!p) return;
        p.className = 'pill';
        p.firstChild.textContent = '✓';
        p.lastChild.textContent = 'Máy chủ hoạt động';
      })
      .catch(function () {
        var p = document.getElementById('shellPill');
        if (!p) return;
        p.className = 'pill off';
        p.firstChild.textContent = '✕';
        p.lastChild.textContent = 'Mất kết nối máy chủ';
      });
  }
  ping();
  setInterval(ping, 15000);

  var who = document.getElementById('who');
  var sw = document.getElementById('shellWho');
  if (who && sw) {
    var sync = function () {
      sw.textContent = who.textContent;
    };
    new MutationObserver(sync).observe(who, { childList: true, characterData: true, subtree: true });
    sync();
  }
})();
