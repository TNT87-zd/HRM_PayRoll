(() => {
  const body = document.body;
  // Kiosk là thiết bị dùng chung tại cửa hàng: không gắn điều hướng sang module khác
  if (body.classList.contains('cafe-kiosk')) return;

  const sections = ['people', 'schedule', 'attendance', 'approvals', 'leave', 'salary', 'notifications', 'audit'];
  const topbar = document.querySelector('.cafe-enroll .studio-top, .cafe-portal .cafe-workspace > header');
  const toggleBtn = document.querySelector('.sidebar-toggle');
  const backdrop = document.querySelector('.sidebar-backdrop');

  function isDrawerMode() {
    return getComputedStyle(document.documentElement).getPropertyValue('--nav-mode').trim() === 'drawer';
  }

  try {
    if (localStorage.getItem('rb_sidebar_collapsed') === '1') {
      body.classList.add('sidebar-collapsed');
    }
  } catch (_) {}

  function syncNavState() {
    if (!toggleBtn) return;
    if (isDrawerMode()) {
      toggleBtn.setAttribute('aria-expanded', String(body.classList.contains('sidebar-drawer-open')));
    } else {
      body.classList.remove('sidebar-drawer-open');
      toggleBtn.setAttribute('aria-expanded', String(!body.classList.contains('sidebar-collapsed')));
    }
  }

  function closeDrawer() {
    body.classList.remove('sidebar-drawer-open');
    syncNavState();
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      if (isDrawerMode()) {
        body.classList.toggle('sidebar-drawer-open');
      } else {
        const collapsed = body.classList.toggle('sidebar-collapsed');
        try {
          localStorage.setItem('rb_sidebar_collapsed', collapsed ? '1' : '0');
        } catch (_) {}
      }
      syncNavState();
    });
  }

  if (backdrop) backdrop.addEventListener('click', closeDrawer);
  window.addEventListener('resize', syncNavState, { passive: true });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeDrawer();
  });
  syncNavState();

  if (topbar) {
    const onScroll = () => topbar.classList.toggle('is-scrolled', window.scrollY > 0);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  function syncNavigation() {
    const portal = location.pathname.endsWith('/portal.html');
    const hash = sections.includes(location.hash.slice(1)) ? location.hash : '#people';
    for (const link of document.querySelectorAll('[data-cafe-link], #app > nav a')) {
      const url = new URL(link.href, location.href);
      const active = url.pathname === location.pathname && (!portal || url.hash === hash);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (portal) {
      for (const id of sections) {
        const section = document.getElementById(id);
        if (section) section.classList.toggle('cafe-offscreen', '#' + id !== hash);
      }
      for (const section of document.querySelectorAll('[data-cafe-section]')) {
        section.classList.toggle('cafe-offscreen', '#' + section.dataset.cafeSection !== hash);
      }
    }
    closeDrawer();
  }

  syncNavigation();
  window.addEventListener('hashchange', syncNavigation);
})();
