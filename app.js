/* DQLS Orders & Deliveries — frontend (plain JavaScript, no build step) */
(function () {
  'use strict';

  var API_URL = (window.DQLS_CONFIG || {}).API_URL;
  var LS = { session: 'dqls_session', queue: 'dqls_queue', driverCache: 'dqls_driver_cache' };
  var REFRESH_MS = 60000;
  var PAYMENT_METHODS = ['Cash', 'Bank transfer', 'Cheque', 'Not paid'];
  var FAIL_REASONS = ['Customer not available', 'Shop closed', 'Wrong or unclear address',
                      'Customer refused the order', 'Vehicle problem', 'Other'];

  var app = document.getElementById('app');
  var state = {
    user: load(LS.session),          // { name, role, pin }
    admin: null,                     // admin data from server
    driver: load(LS.driverCache),    // driver data (cached for offline)
    filter: 'active', search: '', driverFilter: '',
    modalOpen: false, syncing: false, view: 'orders'
  };

  // ---------- Small helpers ----------
  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch (e) { return false; }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function todayISO() {
    var d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  }
  function nowText() {
    var d = new Date();
    function p(n) { return ('0' + n).slice(-2); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function badge(status) {
    var cls = status === 'Picked up' ? 'Picked' : status;
    return '<span class="badge b-' + esc(cls) + '">' + esc(status) + '</span>';
  }
  function toast(msg, ms) {
    var t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, ms || 2600);
  }
  function itemsHtml(o) {
    var items = o.items && o.items.length ? o.items : null;
    if (!items) return o.itemsText ? '<div class="items">' + esc(o.itemsText) + '</div>' : '';
    return '<div class="items">' + items.map(function (it) {
      return '<div><span>' + esc(it.product) + '</span><b>× ' + esc(it.qty) + '</b></div>';
    }).join('') + '</div>';
  }
  function money(n) {
    var v = Number(n) || 0;
    return 'LKR ' + v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  function paymentText(o) {
    if (!o.paymentMethod) return '';
    if (o.paymentMethod === 'Not paid') return 'Not paid';
    return o.paymentMethod + ' ' + money(o.paymentAmount);
  }
  function cashByDriver(orders, day) {
    var totals = {}, all = 0;
    orders.forEach(function (o) {
      if (o.status !== 'Delivered' || o.paymentMethod !== 'Cash') return;
      if ((o.completedAt || '').slice(0, 10) !== day) return;
      var a = Number(o.paymentAmount) || 0;
      totals[o.driver || '—'] = (totals[o.driver || '—'] || 0) + a;
      all += a;
    });
    return { all: all, byDriver: totals };
  }
  function mapsLink(address) {
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address + ', Sri Lanka');
  }

  // ---------- API ----------
  function api(action, payload) {
    if (!API_URL || API_URL.indexOf('http') !== 0) {
      return Promise.reject(new Error('App not configured: set API_URL in config.js'));
    }
    var body = Object.assign({ action: action, pin: state.user && state.user.pin }, payload || {});
    return fetch(API_URL, {
      method: 'POST',
      // text/plain avoids a CORS preflight, which Apps Script does not support
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow'
    }).then(function (r) {
      return r.json();
    }, function () {
      var e = new Error('No internet connection'); e.offline = true; throw e;
    }).then(function (res) {
      if (!res.ok) throw new Error(res.error || 'Server error');
      return res;
    });
  }

  // ---------- Modal ----------
  function openModal(html, onReady) {
    closeModal();
    var ov = document.createElement('div');
    ov.className = 'overlay'; ov.id = 'overlay';
    ov.innerHTML = '<div class="sheet">' + html + '</div>';
    ov.addEventListener('click', function (e) { if (e.target === ov) closeModal(); });
    document.body.appendChild(ov);
    document.body.style.overflow = 'hidden';
    state.modalOpen = true;
    if (onReady) onReady(ov);
    return ov;
  }
  function closeModal() {
    var ov = $('#overlay');
    if (ov) ov.remove();
    document.body.style.overflow = '';
    state.modalOpen = false;
  }

  // ---------- Photo compression ----------
  function compressImage(file, maxSide, quality) {
    maxSide = maxSide || 1280; quality = quality || 0.7;
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        var scale = Math.min(1, maxSide / Math.max(w, h));
        var c = document.createElement('canvas');
        c.width = Math.round(w * scale); c.height = Math.round(h * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Could not read photo')); };
      img.src = url;
    });
  }

  // ---------- Login ----------
  function renderLogin(msg) {
    app.innerHTML =
      '<div class="login">' +
        '<img class="logo" src="icon.svg" alt="">' +
        '<h2>DQLS Orders</h2><div class="muted">Dickwells Coffee</div>' +
        '<input id="pin" type="password" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="PIN">' +
        '<div class="err" id="err">' + esc(msg || '') + '</div>' +
        '<button class="btn" id="go" style="width:100%">Log in</button>' +
      '</div>';
    var pin = $('#pin'), go = $('#go');
    function submit() {
      var v = pin.value.trim();
      if (!v) return;
      go.disabled = true; go.textContent = 'Checking…';
      state.user = { pin: v };
      api('login').then(function (res) {
        state.user = { name: res.user.name, role: res.user.role, pin: v };
        save(LS.session, state.user);
        start();
      }).catch(function (e) {
        state.user = null;
        go.disabled = false; go.textContent = 'Log in';
        $('#err').textContent = e.message;
      });
    }
    go.onclick = submit;
    pin.onkeydown = function (e) { if (e.key === 'Enter') submit(); };
    pin.focus();
  }

  function logout() {
    if (queue().length && !confirm('Some updates have not been sent yet. Log out anyway? They will be lost.')) return;
    localStorage.removeItem(LS.session);
    localStorage.removeItem(LS.driverCache);
    localStorage.removeItem(LS.queue);
    state.user = null; state.admin = null; state.driver = null;
    renderLogin();
  }

  function headerHtml(title) {
    return '<header><div style="flex:1"><h1>' + esc(title) + '</h1><div class="who">' +
      esc(state.user.name) + ' · ' + esc(state.user.role === 'manager' ? 'Operations Manager' : state.user.role) + '</div></div>' +
      (state.user.role === 'manager' ? '<button id="switch">' + (state.view === 'deliveries' ? 'Orders' : 'My deliveries') + '</button>' : '') + '<button id="refresh">Refresh</button><button id="logout">Log out</button></header>';
  }
  function bindHeader(refreshFn) {
    $('#refresh').onclick = refreshFn;
    $('#logout').onclick = logout; var sw = $('#switch'); if (sw) sw.onclick = function () { state.view = state.view === 'deliveries' ? 'orders' : 'deliveries'; start(); };
  }

  // ======================================================
  // DRIVER
  // ======================================================
  function inDriverView() { return state.user.role === 'driver' || state.view === 'deliveries'; } function queue() { return load(LS.queue) || []; }
  function setQueue(q) { return save(LS.queue, q); }

  function pendingFor(orderNo) {
    var q = queue().filter(function (a) { return a.orderNo === orderNo; });
    return q.length ? q[q.length - 1] : null;
  }

  function loadDriver() {
    return api('myOrders').then(function (res) {
      state.driver = { active: res.active, doneToday: res.doneToday, at: nowText() };
      save(LS.driverCache, state.driver);
      renderDriver();
    }).catch(function (e) {
      if (e.offline) { renderDriver(true); }
      else if (/PIN/.test(e.message)) { logout(); }
      else { toast(e.message); renderDriver(); }
    });
  }

  function renderDriver(offline) {
    var d = state.driver || { active: [], doneToday: [] };
    var q = queue();
    var html = headerHtml('My deliveries') + '<main>';
    if (offline || !navigator.onLine) {
      html += '<div class="banner offline">No internet. You can still mark deliveries — they will be sent automatically when you are back online.' +
        (d.at ? ' Last updated ' + esc(d.at) + '.' : '') + '</div>';
    }
    if (q.length) {
      html += '<div class="banner">' + q.length + ' update(s) waiting to be sent. <a class="link" href="#" id="sync">Send now</a></div>';
    }

    html += '<div class="section-title">To deliver (' + d.active.length + ')</div>';
    if (!d.active.length) html += '<div class="empty">No deliveries assigned to you right now.</div>';
    d.active.forEach(function (o) {
      var p = pendingFor(o.orderNo);
      var status = p ? p.status : o.status;
      html += '<div class="card">' +
        '<div class="row"><span class="ono">' + esc(o.orderNo) + '</span><span class="space"></span>' +
          (p ? '<span class="badge b-Pending">Waiting to sync</span> ' : '') + badge(status) + '</div>' +
        '<div class="cust">' + esc(o.customer) + '</div>' +
        (o.address ? '<div><a class="link" target="_blank" rel="noopener" href="' + mapsLink(o.address) + '">📍 ' + esc(o.address) + '</a></div>' : '') +
        (o.phone ? '<div><a class="link" href="tel:' + esc(o.phone.replace(/\s+/g, '')) + '">📞 ' + esc(o.phone) + '</a></div>' : '') +
        (o.deliveryDate ? '<div class="muted">Deliver on ' + esc(o.deliveryDate) + '</div>' : '') +
        itemsHtml(o) +
        (o.notes ? '<div class="muted">Note: ' + esc(o.notes) + '</div>' : '') +
        driverButtons(o, status) + (state.user.role === 'manager' ? '<div class="btns"><button class="btn ghost" data-act="open" data-no="' + esc(o.orderNo) + '">Details · History · Edit</button></div>' : '') +
      '</div>';
    });

    if (d.doneToday && d.doneToday.length) {
      var myCash = cashByDriver(d.doneToday, (d.doneToday[0].completedAt || '').slice(0, 10)).all;
      html += '<div class="section-title">Done today (' + d.doneToday.length + ')' +
        (myCash ? ' · Cash collected ' + money(myCash) : '') + '</div>';
      d.doneToday.forEach(function (o) {
        html += '<div class="card"><div class="row"><span class="ono">' + esc(o.orderNo) + '</span><span class="space"></span>' + badge(o.status) + '</div>' +
          '<div class="cust">' + esc(o.customer) + '</div>' +
          '<div class="muted">' + (o.status === 'Delivered' ? 'Received by ' + esc(o.receiverName) : esc(o.failReason)) +
          ' · ' + esc(o.completedAt) + '</div>' +
          (o.status === 'Delivered' && o.paymentMethod ? '<div class="muted">💵 ' + esc(paymentText(o)) + '</div>' : '') +
          '</div>';
      });
    }
    html += '</main>';
    app.innerHTML = html;
    bindHeader(function () { flushQueue().then(loadDriver); });
    var sync = $('#sync');
    if (sync) sync.onclick = function (e) { e.preventDefault(); flushQueue().then(loadDriver); };

    $all('[data-act]').forEach(function (b) {
      b.onclick = function () {
        var o = d.active.filter(function (x) { return x.orderNo === b.dataset.no; })[0];
        if (b.dataset.act === 'pick') markPicked(o);
        if (b.dataset.act === 'deliver') deliverForm(o);
        if (b.dataset.act === 'fail') failForm(o); if (b.dataset.act === 'open') { state.openNo = o.orderNo; state.view = 'orders'; start(); }
      };
    });
  }

  function driverButtons(o, status) {
    var no = esc(o.orderNo);
    if (status === 'Assigned') {
      return '<div class="btns"><button class="btn amber" data-act="pick" data-no="' + no + '">Picked up</button>' +
        '<button class="btn ghost" data-act="fail" data-no="' + no + '">Failed</button></div>';
    }
    if (status === 'Picked up') {
      return '<div class="btns"><button class="btn green" data-act="deliver" data-no="' + no + '">Delivered</button>' +
        '<button class="btn red" data-act="fail" data-no="' + no + '">Failed</button></div>';
    }
    return '';
  }

  function markPicked(o) {
    if (!confirm('Mark ' + o.orderNo + ' (' + o.customer + ') as picked up?')) return;
    submitStatus({ orderNo: o.orderNo, status: 'Picked up' });
  }

  function photoField(required) {
    return '<label>Photo' + (required ? ' (required)' : ' (optional)') + '</label>' +
      '<input id="photo" type="file" accept="image/*" capture="environment">' +
      '<img id="prev" class="photo-prev" style="display:none" alt="">';
  }
  function bindPhoto(ov, holder) {
    var input = $('#photo', ov);
    input.onchange = function () {
      var f = input.files && input.files[0];
      if (!f) return;
      holder.busy = true;
      compressImage(f).then(function (dataUrl) {
        holder.photo = dataUrl; holder.busy = false;
        var prev = $('#prev', ov); prev.src = dataUrl; prev.style.display = 'block';
      }).catch(function (e) { holder.busy = false; toast(e.message); });
    };
  }

  function deliverForm(o, boss) {
    var h = {};
    openModal(
      '<h3>Delivered · ' + esc(o.orderNo) + '</h3><div class="muted">' + esc(o.customer) + '</div>' +
      itemsHtml(o) +
      '<label>Name of person receiving the order</label><input id="recv" autocomplete="off">' +
      '<label>Payment</label><select id="pay">' +
        PAYMENT_METHODS.map(function (m) { return '<option>' + esc(m) + '</option>'; }).join('') + '</select>' +
      '<div id="amtBox"><label>Amount paid (LKR)</label><input id="amt" type="number" inputmode="decimal" min="0" step="any" placeholder="e.g. 12500"></div>' +
      photoField(!boss) +
      '<div class="err" id="ferr"></div>' +
      '<div class="btns"><button class="btn ghost" id="cancel">Back</button><button class="btn green" id="ok">Confirm delivery</button></div>',
      function (ov) {
        bindPhoto(ov, h);
        var pay = $('#pay', ov), amtBox = $('#amtBox', ov);
        pay.onchange = function () { amtBox.style.display = pay.value === 'Not paid' ? 'none' : ''; };
        $('#cancel', ov).onclick = closeModal;
        $('#ok', ov).onclick = function () {
          var recv = $('#recv', ov).value.trim();
          if (!recv) return ($('#ferr', ov).textContent = 'Enter the receiver’s name.');
          var method = pay.value, amount = $('#amt', ov).value.trim();
          if (method !== 'Not paid' && !(Number(amount) > 0)) return ($('#ferr', ov).textContent = 'Enter the amount paid.');
          if (h.busy) return ($('#ferr', ov).textContent = 'Photo is still processing…');
          if (!h.photo && !boss) return ($('#ferr', ov).textContent = 'Take a delivery photo.');
          closeModal();
          (boss ? adminDeliver : submitStatus)({ orderNo: o.orderNo, status: 'Delivered', receiverName: recv, photo: h.photo,
            paymentMethod: method, paymentAmount: method === 'Not paid' ? '' : amount });
        };
      });
  }

  function adminDeliver(a) { toast('Saving…'); api('updateStatus', a).then(function () { toast('Delivered ✓'); loadAdmin(); }).catch(function (e) { toast(e.message, 4000); }); } function failForm(o) {
    var h = {};
    openModal(
      '<h3>Failed · ' + esc(o.orderNo) + '</h3><div class="muted">' + esc(o.customer) + '</div>' +
      '<label>Reason</label><select id="reason">' +
        FAIL_REASONS.map(function (r) { return '<option>' + esc(r) + '</option>'; }).join('') + '</select>' +
      '<label>Details</label><textarea id="details" placeholder="What happened?"></textarea>' +
      photoField(false) +
      '<div class="err" id="ferr"></div>' +
      '<div class="btns"><button class="btn ghost" id="cancel">Back</button><button class="btn red" id="ok">Mark as failed</button></div>',
      function (ov) {
        bindPhoto(ov, h);
        $('#cancel', ov).onclick = closeModal;
        $('#ok', ov).onclick = function () {
          var reason = $('#reason', ov).value;
          var details = $('#details', ov).value.trim();
          if (reason === 'Other' && !details) return ($('#ferr', ov).textContent = 'Please describe what happened.');
          if (h.busy) return ($('#ferr', ov).textContent = 'Photo is still processing…');
          closeModal();
          submitStatus({ orderNo: o.orderNo, status: 'Failed',
            reason: details ? reason + ': ' + details : reason, photo: h.photo || null });
        };
      });
  }

  // Every driver action goes through the queue, so nothing is lost if the signal drops.
  function submitStatus(action) {
    action.offlineAt = nowText();
    var q = queue(); q.push(action);
    if (!setQueue(q)) {
      toast('Phone storage is full. Connect to the internet and try again.', 4000);
      return;
    }
    renderDriver();
    flushQueue().then(function (r) {
      if (r.sent) toast('Saved ✓');
      else if (r.offline) toast('No signal — saved on phone, will send later', 3500);
      loadDriver();
    });
  }

  function flushQueue() {
    if (state.syncing) return Promise.resolve({ sent: 0 });
    var q = queue();
    if (!q.length) return Promise.resolve({ sent: 0 });
    state.syncing = true;
    var sent = 0;
    function next() {
      var q2 = queue();
      if (!q2.length) return Promise.resolve({ sent: sent });
      var a = q2[0];
      var isLive = (Date.now() - new Date(a.offlineAt.replace(' ', 'T')).getTime()) < 120000;
      var payload = Object.assign({}, a);
      if (isLive) delete payload.offlineAt; // only note the offline time if it was actually delayed
      return api('updateStatus', payload).then(function () {
        sent++; setQueue(queue().slice(1)); return next();
      }, function (e) {
        if (e.offline) return { sent: sent, offline: true };
        // Rejected by server (e.g. order was reassigned): drop it and tell the driver.
        setQueue(queue().slice(1));
        alert(a.orderNo + ': could not save "' + a.status + '" — ' + e.message);
        return next();
      });
    }
    return next().then(function (r) { state.syncing = false; return r; },
                        function (e) { state.syncing = false; return { sent: sent, error: e }; });
  }

  // ======================================================
  // ADMIN
  // ======================================================
  var FILTERS = [
    { key: 'active', label: 'Active', test: function (o) { return ['New', 'Assigned', 'Picked up'].indexOf(o.status) >= 0; } },
    { key: 'failed', label: 'Failed', test: function (o) { return o.status === 'Failed'; } },
    { key: 'delivered', label: 'Delivered', test: function (o) { return o.status === 'Delivered'; } },
    { key: 'cancelled', label: 'Cancelled', test: function (o) { return o.status === 'Cancelled'; } },
    { key: 'all', label: 'All', test: function () { return true; } }
  ];

  function loadAdmin() {
    return api('adminData').then(function (res) {
      state.admin = res; renderAdmin(); if (state.openNo) { var n = state.openNo; state.openNo = null; if (findAdminOrder(n)) orderDetail(n); }
    }).catch(function (e) {
      if (/PIN/.test(e.message)) return logout();
      toast(e.message, 3500);
      if (!state.admin) {
        app.innerHTML = headerHtml('DQLS Admin') + '<main><div class="empty">' + esc(e.message) + '</div></main>';
        bindHeader(loadAdmin);
      }
    });
  }

  function renderAdmin() {
    var A = state.admin;
    var orders = A.orders;
    var today = todayISO();
    var count = function (fn) { return orders.filter(fn).length; };
    var f = FILTERS.filter(function (x) { return x.key === state.filter; })[0];
    var s = state.search.toLowerCase();
    var list = orders.filter(f.test).filter(function (o) {
      if (state.driverFilter && o.driver !== state.driverFilter) return false;
      if (!s) return true;
      return [o.orderNo, o.customer, o.address, o.phone, o.driver, o.itemsText].join(' ').toLowerCase().indexOf(s) >= 0;
    });

    var html = headerHtml('DQLS Admin') + '<main>' +
      '<div class="stats">' +
        '<div class="stat"><b>' + count(function (o) { return o.status === 'New'; }) + '</b><span>Not assigned</span></div>' +
        '<div class="stat"><b>' + count(function (o) { return o.status === 'Assigned' || o.status === 'Picked up'; }) + '</b><span>On the way</span></div>' +
        '<div class="stat"><b>' + count(function (o) { return o.status === 'Delivered' && (o.completedAt || '').slice(0, 10) === today; }) + '</b><span>Delivered today</span></div>' +
        '<div class="stat"><b style="color:var(--red)">' + count(function (o) { return o.status === 'Failed'; }) + '</b><span>Failed</span></div>' +
      '</div>' +
      (function () {
        var c = cashByDriver(orders, today);
        if (!c.all) return '';
        return '<div class="banner" style="margin:10px 0 0">💵 Cash collected today: <b>' + money(c.all) + '</b>' +
          Object.keys(c.byDriver).map(function (d) { return ' · ' + esc(d) + ': ' + money(c.byDriver[d]); }).join('') + '</div>';
      })() +
      '<div class="btns"><button class="btn" id="new">+ New order</button></div>' +
      '<div class="toolbar"><input id="search" type="search" placeholder="Search order, customer, address…" value="' + esc(state.search) + '">' +
        '<select id="drv"><option value="">All drivers</option>' + A.drivers.map(function (d) {
          return '<option' + (d === state.driverFilter ? ' selected' : '') + '>' + esc(d) + '</option>';
        }).join('') + '</select></div>' +
      '<div class="chips">' + FILTERS.map(function (x) {
        return '<button class="chip' + (x.key === state.filter ? ' on' : '') + '" data-f="' + x.key + '">' + x.label + ' (' + count(x.test) + ')</button>';
      }).join('') + '</div>' +
      '<div style="height:8px"></div>';

    if (!list.length) html += '<div class="empty">No orders here.</div>';
    list.forEach(function (o) {
      html += '<div class="card tap" data-no="' + esc(o.orderNo) + '">' +
        '<div class="row"><span class="ono">' + esc(o.orderNo) + '</span><span class="space"></span>' + badge(o.status) + '</div>' +
        '<div class="cust">' + esc(o.customer) + '</div>' +
        '<div class="muted">' + esc(o.itemsText) + '</div>' +
        '<div class="muted small" style="margin-top:4px">' +
          (o.deliveryDate ? '📅 ' + esc(o.deliveryDate) + ' · ' : '') +
          (o.driver ? '🚚 ' + esc(o.driver) : '<b>No driver</b>') +
          (o.completedAt ? ' · ' + esc(o.status === 'Failed' ? 'failed' : 'done') + ' ' + esc(o.completedAt) : '') +
          (o.hasPhoto ? ' · 📷' : '') +
          (o.status === 'Delivered' && o.paymentMethod ? ' · 💵 ' + esc(paymentText(o)) : '') +
        '</div></div>';
    });
    html += '<div class="muted small" style="text-align:center;margin:16px 0">Updated ' + esc(A.serverTime) +
      ' · Older delivered orders are in the Google Sheet</div></main>';

    app.innerHTML = html;
    bindHeader(loadAdmin);
    $('#new').onclick = function () { orderForm(null); };
    var search = $('#search');
    search.oninput = function () {
      state.search = search.value;
      var pos = search.selectionStart;
      renderAdmin();
      var s2 = $('#search'); s2.focus(); try { s2.setSelectionRange(pos, pos); } catch (e) {}
    };
    $('#drv').onchange = function () { state.driverFilter = this.value; renderAdmin(); };
    $all('[data-f]').forEach(function (b) { b.onclick = function () { state.filter = b.dataset.f; renderAdmin(); }; });
    $all('.card[data-no]').forEach(function (c) {
      c.onclick = function () { orderDetail(c.dataset.no); };
    });
  }

  function findAdminOrder(no) { return state.admin.orders.filter(function (o) { return o.orderNo === no; })[0]; }

  function orderDetail(no) {
    var o = findAdminOrder(no);
    if (!o) return;
    var editable = o.status !== 'Delivered' && o.status !== 'Cancelled';
    function kv(k, v) { return v ? '<dt>' + k + '</dt><dd>' + v + '</dd>' : ''; }
    openModal(
      '<div class="row"><h3>' + esc(o.orderNo) + '</h3><span class="space"></span>' + badge(o.status) + '</div>' +
      '<div class="cust">' + esc(o.customer) + '</div>' +
      itemsHtml(o) +
      '<dl class="kv">' +
        kv('Phone', o.phone ? '<a class="link" href="tel:' + esc(o.phone) + '">' + esc(o.phone) + '</a>' : '') +
        kv('Address', esc(o.address)) +
        kv('Delivery date', esc(o.deliveryDate)) +
        kv('Driver', esc(o.driver) || '—') +
        kv('Notes', esc(o.notes)) +
        kv('Created', esc(o.createdAt) + (o.createdBy ? ' by ' + esc(o.createdBy) : '')) +
        kv('Assigned', esc(o.assignedAt)) +
        kv('Picked up', esc(o.pickedUpAt)) +
        kv(o.status === 'Failed' ? 'Failed at' : 'Delivered', esc(o.completedAt)) +
        kv('Received by', esc(o.receiverName)) +
        kv('Payment', esc(paymentText(o))) +
        kv('Fail reason', esc(o.failReason)) +
      '</dl>' +
      (o.hasPhoto ? '<div class="btns"><button class="btn ghost" id="ph">📷 Show proof photo</button></div><div id="phbox"></div>' : '') +
      '<div class="btns"><button class="btn ghost" id="hist">History</button></div><div id="histbox"></div>' +
      ((o.status === 'Assigned' || o.status === 'Picked up') ? '<div class="btns"><button class="btn green" id="markDone">✓ Mark as delivered</button></div>' : '') + (editable ? '<div class="btns"><button class="btn" id="edit">' + (o.status === 'Failed' ? 'Edit / re-assign' : 'Edit order') + '</button></div>' +
                  '<div class="btns"><button class="btn ghost" id="cancelOrder" style="color:var(--red)">Cancel order</button></div>' : '') +
      (o.status === 'Cancelled' && state.user.role === 'admin' ? '<div class="btns"><button class="btn red" id="deleteOrder">Delete permanently</button></div>' : '') +
      '<div class="btns"><button class="btn ghost" id="close">Close</button></div>',
      function (ov) {
        $('#close', ov).onclick = closeModal;
        var ph = $('#ph', ov);
        if (ph) ph.onclick = function () {
          ph.disabled = true; ph.textContent = 'Loading photo…';
          api('getPhoto', { orderNo: o.orderNo }).then(function (r) {
            ph.parentNode.remove();
            $('#phbox', ov).innerHTML = '<img class="photo-prev" src="' + r.dataUrl + '" alt="Proof of delivery">' +
              (o.photoUrl ? '<div class="small" style="margin-top:6px"><a class="link" target="_blank" rel="noopener" href="' + esc(o.photoUrl) + '">Open in Google Drive</a></div>' : '');
          }).catch(function (e) { ph.disabled = false; ph.textContent = '📷 Show proof photo'; toast(e.message); });
        };
        var hist = $('#hist', ov);
        hist.onclick = function () {
          hist.disabled = true;
          api('orderLog', { orderNo: o.orderNo }).then(function (r) {
            hist.parentNode.remove();
            $('#histbox', ov).innerHTML = '<div class="log">' + r.log.map(function (l) {
              return '<div><b>' + esc(l.time) + '</b> — ' + esc(l.from ? l.from + ' → ' : '') + esc(l.to) +
                ' <span class="muted">by ' + esc(l.by) + (l.note ? ' · ' + esc(l.note) : '') + '</span></div>';
            }).join('') + '</div>';
          }).catch(function (e) { hist.disabled = false; toast(e.message); });
        };
        var md = $('#markDone', ov); if (md) md.onclick = function () { deliverForm(o, true); }; var edit = $('#edit', ov);
        if (edit) edit.onclick = function () { orderForm(o); };
        var del = $('#deleteOrder', ov);
        if (del) del.onclick = function () {
          if (!confirm('Delete order ' + o.orderNo + ' permanently?\n\nIt will be removed from the sheet together with its history and photo. This cannot be undone.')) return;
          del.disabled = true; del.textContent = 'Deleting…';
          api('deleteOrder', { orderNo: o.orderNo }).then(function () {
            closeModal(); toast('Deleted ' + o.orderNo); loadAdmin();
          }).catch(function (e) { del.disabled = false; del.textContent = 'Delete permanently'; toast(e.message); });
        };
        var cancel = $('#cancelOrder', ov);
        if (cancel) cancel.onclick = function () {
          if (!confirm('Cancel order ' + o.orderNo + '? This cannot be undone.')) return;
          cancel.disabled = true;
          api('cancelOrder', { orderNo: o.orderNo }).then(function () {
            closeModal(); toast('Order cancelled'); loadAdmin();
          }).catch(function (e) { cancel.disabled = false; toast(e.message); });
        };
      });
  }

  function itemRow(it) {
    it = it || { product: '', qty: '' };
    return '<div class="item-row"><input class="p" list="plist" placeholder="Product" value="' + esc(it.product) + '">' +
      '<input class="q" type="number" inputmode="decimal" min="0" step="any" placeholder="Qty" value="' + esc(it.qty) + '">' +
      '<button type="button" class="rm" aria-label="Remove">✕</button></div>';
  }

  function orderForm(o) {
    var A = state.admin;
    var isNew = !o;
    o = o || { customer: '', phone: '', address: '', deliveryDate: todayISO(), driver: '', notes: '', items: [] };
    var items = o.items && o.items.length ? o.items : [{ product: '', qty: '' }];
    var pickedLock = o.status === 'Picked up';

    openModal(
      '<h3>' + (isNew ? 'New order' : 'Edit ' + esc(o.orderNo)) + '</h3>' +
      '<datalist id="clist">' + A.customers.map(function (c) { return '<option value="' + esc(c.name) + '">'; }).join('') + '</datalist>' +
      '<datalist id="plist">' + A.products.map(function (p) { return '<option value="' + esc(p) + '">'; }).join('') + '</datalist>' +
      '<label>Customer</label><input id="f-cust" list="clist" autocomplete="off" value="' + esc(o.customer) + '">' +
      '<label>Phone</label><input id="f-phone" type="tel" value="' + esc(o.phone) + '">' +
      '<label>Address</label><textarea id="f-addr">' + esc(o.address) + '</textarea>' +
      '<label>Products and quantities</label><div id="items">' + items.map(itemRow).join('') + '</div>' +
      '<button type="button" class="chip" id="addItem">+ Add product</button>' +
      '<label>Delivery date</label><input id="f-date" type="date" value="' + esc(o.deliveryDate) + '">' +
      '<label>Driver</label><select id="f-driver"' + (pickedLock ? ' disabled' : '') + '><option value="">— Not assigned yet —</option>' +
        A.drivers.map(function (d) { return '<option' + (d === o.driver ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('') +
      '</select>' +
      (pickedLock ? '<div class="muted small">Already picked up — driver can’t be changed.</div>' : '') +
      (o.status === 'Failed' ? '<div class="muted small">Saving with a driver will send this order out again.</div>' : '') +
      '<label>Notes for driver</label><textarea id="f-notes">' + esc(o.notes) + '</textarea>' +
      '<div class="err" id="ferr"></div>' +
      '<div class="btns"><button class="btn ghost" id="cancel">Cancel</button><button class="btn" id="save">Save order</button></div>',
      function (ov) {
        var box = $('#items', ov);
        function bindRemove() {
          $all('.rm', box).forEach(function (b) {
            b.onclick = function () {
              if ($all('.item-row', box).length > 1) b.parentNode.remove();
              else { $('.p', b.parentNode).value = ''; $('.q', b.parentNode).value = ''; }
            };
          });
        }
        bindRemove();
        $('#addItem', ov).onclick = function () {
          box.insertAdjacentHTML('beforeend', itemRow()); bindRemove();
          var rows = $all('.item-row .p', box); rows[rows.length - 1].focus();
        };
        // Fill phone/address when an existing customer is picked
        $('#f-cust', ov).onchange = function () {
          var name = this.value.trim().toLowerCase();
          var c = A.customers.filter(function (x) { return x.name.toLowerCase() === name; })[0];
          if (!c) return;
          if (!$('#f-phone', ov).value) $('#f-phone', ov).value = c.phone || '';
          if (!$('#f-addr', ov).value) $('#f-addr', ov).value = c.address || '';
        };
        $('#cancel', ov).onclick = function () { closeModal(); if (!isNew) orderDetail(o.orderNo); };
        $('#save', ov).onclick = function () {
          var btn = this;
          var data = {
            orderNo: isNew ? '' : o.orderNo,
            customer: $('#f-cust', ov).value.trim(),
            phone: $('#f-phone', ov).value.trim(),
            address: $('#f-addr', ov).value.trim(),
            deliveryDate: $('#f-date', ov).value,
            driver: pickedLock ? o.driver : $('#f-driver', ov).value,
            notes: $('#f-notes', ov).value.trim(),
            items: $all('.item-row', box).map(function (r) {
              return { product: $('.p', r).value.trim(), qty: $('.q', r).value.trim() };
            }).filter(function (it) { return it.product || it.qty; })
          };
          var err = $('#ferr', ov);
          if (!data.customer) return (err.textContent = 'Enter the customer name.');
          if (!data.items.length) return (err.textContent = 'Add at least one product.');
          for (var i = 0; i < data.items.length; i++) {
            if (!data.items[i].product) return (err.textContent = 'Every line needs a product name.');
            if (!(Number(data.items[i].qty) > 0)) return (err.textContent = 'Enter a quantity for ' + data.items[i].product + '.');
          }
          btn.disabled = true; btn.textContent = 'Saving…'; err.textContent = '';
          api('saveOrder', { order: data }).then(function (r) {
            closeModal();
            toast((isNew ? 'Created ' : 'Saved ') + r.order.orderNo);
            loadAdmin();
          }).catch(function (e) {
            btn.disabled = false; btn.textContent = 'Save order';
            err.textContent = e.offline ? 'No internet — the order was not saved. Try again when online.' : e.message;
          });
        };
      });
  }

  // ======================================================
  // Start-up and auto-refresh
  // ======================================================
  function start() {
    if (!state.user || !state.user.role) return renderLogin();
    if (!inDriverView()) {
      app.innerHTML = headerHtml('DQLS Admin') + '<main><div class="spinner">Loading orders…</div></main>';
      bindHeader(loadAdmin);
      loadAdmin();
    } else {
      renderDriver();
      flushQueue().then(loadDriver);
    }
  }

  function autoRefresh() {
    if (!state.user || !state.user.role || state.modalOpen || document.hidden) return;
    var active = document.activeElement;
    if (active && /INPUT|TEXTAREA|SELECT/.test(active.tagName)) return; // don't interrupt typing
    if (!inDriverView()) loadAdmin();
    else flushQueue().then(loadDriver);
  }

  setInterval(autoRefresh, REFRESH_MS);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) autoRefresh(); });
  window.addEventListener('online', function () {
    if (state.user && state.user.role && inDriverView()) flushQueue().then(loadDriver);
  });
  window.addEventListener('offline', function () {
    if (state.user && state.user.role && inDriverView() && !state.modalOpen) renderDriver(true);
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }

  start();
})();
