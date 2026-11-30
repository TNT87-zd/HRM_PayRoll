/* Shift registration and in-app notifications for the existing Portal. */
(() => {
  const requestForm = document.getElementById('shiftRequestForm');
  const requestsRoot = document.getElementById('shiftRequestList');
  const notificationsRoot = document.getElementById('notificationList');
  const count = document.getElementById('notificationCount');
  const sidebarCount = document.getElementById('sidebarNotificationCount');
  const listCount = document.getElementById('notificationListCount');
  const requestCount = document.getElementById('shiftRequestCount');
  const requestSummary = document.getElementById('shiftRequestSummary');
  const formatDate = value => new Date(value).toLocaleString('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'});
  const statusLabels = {pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Từ chối'};
  const make = (tag, value, className) => {
    const node = document.createElement(tag);
    if (value != null) node.textContent = value;
    if (className) node.className = className;
    return node;
  };
  async function call(path, method = 'GET', body) {
    const response = await fetch('/api/hrm/' + path, {
      method,
      credentials: 'same-origin',
      headers: body ? {'Content-Type': 'application/json'} : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Không thể tải dữ liệu');
    return data;
  }
  function report(error) {
    const banner = document.getElementById('notice');
    banner.textContent = error.message;
    banner.className = 'error';
  }
  async function refreshRequests() {
    if (document.getElementById('app').hidden) return;
    try {
      const account = await call('auth/me');
      const rows = await call('shift-requests');
      requestsRoot.replaceChildren();
      if (account.employee_id) {
        requestForm.elements.employee_id.value = account.employee_id;
        requestForm.elements.employee_id.readOnly = true;
      }
      requestCount.textContent = rows.length + ' đăng ký';
      requestSummary.textContent = rows.filter(item => item.status === 'pending').length + ' đang chờ duyệt';
      if (!rows.length) requestsRoot.append(make('div', 'Chưa có đăng ký ca. Mở “Đề xuất ca làm mới” để gửi nguyện vọng.', 'portal-empty'));
      for (const item of rows) {
        const card = make('div', null, 'messaging-card');
        const top = make('div', null, 'portal-card-top');
        top.append(make('strong', item.employee_id));
        top.append(make('span', statusLabels[item.status] || item.status, 'portal-status ' + item.status));
        card.append(top);
        card.append(make('p', formatDate(item.start) + ' → ' + formatDate(item.end)));
        card.append(make('div', item.note, 'portal-card-note'));
        if (account.role === 'hr' && item.status === 'pending') {
          const actions = make('div', null, 'portal-card-actions');
          for (const [status, label] of [['approved', 'Duyệt'], ['rejected', 'Từ chối']]) {
            const button = make('button', label);
            button.type = 'button';
            if (status === 'rejected') button.className = 'secondary';
            button.addEventListener('click', async () => {
              try {
                await call('shift-requests/' + encodeURIComponent(item.request_id) + '/decision', 'POST', {status});
                await refreshRequests();
                await refreshNotifications();
                document.getElementById('refresh').click();
              } catch (error) { report(error); }
            });
            actions.append(button);
          }
          card.append(actions);
        }
        requestsRoot.append(card);
      }
    } catch (error) { if (!/401|đăng nhập/i.test(error.message)) report(error); }
  }
  async function refreshNotifications() {
    if (document.getElementById('app').hidden) return;
    try {
      const rows = await call('notifications');
      notificationsRoot.replaceChildren();
      const unread = rows.filter(row => !row.read).length;
      count.textContent = unread ? '(' + unread + ')' : '';
      sidebarCount.textContent = unread ? String(unread) : '';
      sidebarCount.hidden = !unread;
      listCount.textContent = unread ? unread + ' chưa đọc' : 'Đã đọc tất cả';
      if (!rows.length) notificationsRoot.append(make('div', 'Chưa có thông báo. Các thay đổi về lịch ca sẽ xuất hiện ở đây.', 'portal-empty'));
      for (const item of rows) {
        const card = make('div', null, 'messaging-card' + (item.read ? '' : ' is-unread'));
        const top = make('div', null, 'portal-card-top');
        top.append(make('strong', item.title));
        top.append(make('span', formatDate(item.created_at), 'portal-card-time'));
        card.append(top);
        card.append(make('p', item.message));
        if (!item.read) {
          const actions = make('div', null, 'portal-card-actions');
          const button = make('button', 'Đánh dấu đã đọc', 'secondary');
          button.type = 'button';
          button.addEventListener('click', async () => {
            try { await call('notifications/' + encodeURIComponent(item.notification_id) + '/read', 'POST', {read: true}); await refreshNotifications(); }
            catch (error) { report(error); }
          });
          actions.append(button);
          card.append(actions);
        }
        notificationsRoot.append(card);
      }
    } catch (error) { if (!/401|đăng nhập/i.test(error.message)) report(error); }
  }
  async function refreshZalo() {
    if (document.getElementById('app').hidden) return;
    try {
      const account = await call('auth/me');
      const contactBox = document.getElementById('zaloContactBox');
      const adminBox = document.getElementById('zaloAdminBox');
      contactBox.hidden = !account.employee_id;
      adminBox.hidden = account.role !== 'hr';
      if (account.employee_id) {
        const contact = await call('notifications/zalo/contact');
        const form = document.getElementById('zaloContactForm');
        form.elements.phone.value = contact.phone || '';
        form.elements.opt_in.checked = !!contact.opt_in;
      }
      if (account.role === 'hr') {
        const status = await call('notifications/zalo/status');
        document.getElementById('zaloStatus').textContent = status.configured
          ? `Đã cấu hình · ${status.awaiting_configuration} tin đang chờ · ${status.sent} tin đã gửi.`
          : `Chưa cấu hình OA/ZBS · ${status.awaiting_configuration} tin đang chờ. Không có tin Zalo nào được gửi.`;
        document.getElementById('dispatchZalo').disabled = !status.configured;
      }
    } catch (error) { report(error); }
  }
  requestForm.addEventListener('submit', async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(requestForm));
    try {
      await call('shift-requests', 'POST', data);
      requestForm.reset();
      document.getElementById('shiftRequestComposer').open = false;
      await refreshRequests();
      await refreshNotifications();
      const banner = document.getElementById('notice');
      banner.textContent = 'Đã gửi đăng ký ca. Quản lý sẽ xét duyệt trước khi ca vào lịch chính.';
      banner.className = '';
    } catch (error) { report(error); }
  });
  document.getElementById('refreshNotifications').addEventListener('click', refreshNotifications);
  document.getElementById('zaloContactForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      await call('notifications/zalo/contact', 'PUT', {
        phone: form.elements.phone.value.trim(), opt_in: form.elements.opt_in.checked,
      });
      document.getElementById('notice').textContent = 'Đã lưu lựa chọn nhận thông báo Zalo.';
      await refreshZalo();
    } catch (error) { report(error); }
  });
  document.getElementById('dispatchZalo').addEventListener('click', async () => {
    if (!confirm('Gửi các thông báo đang chờ qua Zalo ZBS tới nhân viên đã đồng ý?')) return;
    try {
      const result = await call('notifications/zalo/dispatch', 'POST');
      document.getElementById('notice').textContent = `Zalo: gửi ${result.sent}, bỏ qua ${result.skipped_no_consent_or_contact}, lỗi ${result.failed}.`;
      await refreshZalo();
    } catch (error) { report(error); }
  });
  document.getElementById('refresh').addEventListener('click', () => { refreshRequests(); refreshNotifications(); });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#schedule') refreshRequests();
    if (location.hash === '#notifications') refreshNotifications();
  });
  new MutationObserver(() => {
    if (!document.getElementById('app').hidden) { refreshRequests(); refreshNotifications(); refreshZalo(); }
  }).observe(document.getElementById('app'), {attributes: true, attributeFilter: ['hidden']});
  refreshRequests();
  refreshNotifications();
  refreshZalo();
  setInterval(refreshNotifications, 30000);
})();
