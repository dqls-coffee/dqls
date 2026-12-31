/* DQLS Orders & Deliveries — frontend (plain JavaScript, no build step) */
(function () {
  'use strict';

  var API_URL = (window.DQLS_CONFIG || {}).API_URL;
  var LS = { session: 'dqls_session', queue: 'dqls_queue', driverCache: 'dqls_driver_cache', outbox: 'dqls_outbox', money: 'dqls_money' };
  var REFRESH_MS = 60000;
  var PAYMENT_METHODS = ['Cash', 'Bank transfer', 'Cheque', 'Deposit', 'Not paid'];
  var FAIL_REASONS = ['Customer not available', 'Shop closed', 'Wrong or unclear address',
                      'Customer refused the order', 'Vehicle problem', 'Other'];

  var app = document.getElementById('app');
  var state = {
    user: load(LS.session),          // { name, role, pin }
    admin: null,                     // admin data from server
    driver: load(LS.driverCache), money: load(LS.money),    // driver data (cached for offline)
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
  (function () { var st = document.createElement('style'); st.textContent = '.b-Sent{background:#dbeafe;color:#1d4ed8}.b-Paid{background:#d1fae5;color:#065f46}'; document.head.appendChild(st); })(); function canon(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); } function isBoss() { return !!(state.user && state.user.role === 'admin'); } function stage(o) { var i = o && o.invoice; if (!o || o.status !== 'Delivered' || !i) return o ? o.status : ''; return i.paid ? 'Paid' : i.sent ? 'Invoice sent' : 'Delivered'; } function owedText(o) { var L = ((state.admin && state.admin.overdue) || {})[canon(o.customer)] || []; if (!L.length) return ''; var d = Math.max.apply(null, L.map(function (x) { return x.days; })); return '⚠ ' + L.length + ' unpaid invoice' + (L.length > 1 ? 's' : '') + ' · oldest sent ' + d + ' day' + (d === 1 ? '' : 's') + ' ago'; } function owedLine(o) { var t = ['New', 'Assigned', 'Picked up'].indexOf(o.status) >= 0 ? owedText(o) : ''; return t ? '<br><b style="color:var(--red)">' + esc(t) + '</b>' : ''; } function canSend(o) { var i = o.invoice; return isBoss() && !!i && !!i.pdf && !!i.no && !!i.deliv && !/marsh\s*mell?ow/i.test(o.customer); } function invText(o) { var i = o.invoice; if (!i || !i.no) return ''; return esc('#' + i.no + ' · ' + money(i.total) + (i.sent ? ' · sent ' + i.sent : ' · not sent yet') + (i.paid ? ' · paid' : '')) + (i.pdf ? ' · <a class="link" href="' + esc(i.pdf) + '" target="_blank" rel="noopener">PDF</a>' : ''); } function sendBtnHtml(o) { var t = owedText(o); return (t ? '<div class="err" style="margin:8px 0">' + esc(t) + '</div>' : '') + (canSend(o) ? '<div class="btns"><button class="btn green" id="sendInv">📤 ' + (o.invoice.sent ? 'Send invoice again' : 'Send invoice') + '</button></div>' : ''); } function waPhone(o) { var p = o.phone; if (!p && state.admin) (state.admin.customers || []).forEach(function (c) { if (!p && canon(c.name) === canon(o.customer)) p = c.phone; }); p = String(p || '').replace(/\D/g, ''); if (/^0\d{9}$/.test(p)) p = '94' + p.slice(1); return p; } function bindSend(o, ov) { var b = $('#sendInv', ov); if (!b) return; b.onclick = function () { var i = o.invoice; var msg = 'Hello ' + o.customer + '! Here is Dickwells Coffee invoice ' + i.no + ' for ' + money(i.total) + '.' + String.fromCharCode(10) + 'Payment is due on receipt of goods.' + String.fromCharCode(10) + 'Invoice PDF: ' + i.pdf + String.fromCharCode(10) + 'Thank you!'; save('dqls_invAsk', { orderNo: o.orderNo, customer: o.customer, no: i.no, at: Date.now() }); var url = 'https://wa.me/' + waPhone(o) + '?text=' + encodeURIComponent(msg); closeModal(); var w = window.open(url, '_blank'); if (!w) location.href = url; }; } function askInvoice() { var p = load('dqls_invAsk'); if (!p || !isBoss()) return; if (Date.now() - p.at > 2 * 86400000) { localStorage.removeItem('dqls_invAsk'); return; } setTimeout(function () { if (!load('dqls_invAsk') || document.hidden) return; openModal('<h3>Invoice sent?</h3><div class="muted">Invoice ' + esc(p.no) + ' to ' + esc(p.customer) + '</div><div class="err" id="ferr"></div><div class="btns"><button class="btn ghost" id="invNo">Not yet</button><button class="btn green" id="invYes">Yes, sent</button></div>', function (ov) { $('#invNo', ov).onclick = function () { localStorage.removeItem('dqls_invAsk'); closeModal(); }; $('#invYes', ov).onclick = function () { var b = this; b.disabled = true; b.textContent = 'Saving…'; api('invoiceSent', { orderNo: p.orderNo }).then(function () { localStorage.removeItem('dqls_invAsk'); closeModal(); toast('Invoice marked as sent ✓'); loadAdmin(); }).catch(function (e) { b.disabled = false; b.textContent = 'Yes, sent'; $('#ferr', ov).textContent = e.message; }); }; }); }, 800); } function badge(status) { if (status === 'Invoice sent') return '<span class="badge b-Sent">Invoice sent</span>'; if (status === 'Paid') return '<span class="badge b-Paid">Paid</span>';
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
      return '<div><span>' + esc(it.product) + (it.batch ? ' <span class="muted small">· batch ' + esc(it.batch) + '</span>' : '') + '</span><b>× ' + esc(it.qty) + '</b></div>';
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

  /* New order sound */ var audioCtx = null; function unlockAudio() { try { if (!audioCtx) { var C = window.AudioContext || window.webkitAudioContext; if (C) audioCtx = new C(); } if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) {} } document.addEventListener('touchstart', unlockAudio, true); document.addEventListener('click', unlockAudio, true); function ding() { try { unlockAudio(); if (!audioCtx) return; var t = audioCtx.currentTime; [880, 1320].forEach(function (f, i) { var o = audioCtx.createOscillator(), g = audioCtx.createGain(), s = t + i * 0.13; o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(0.35, s + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.12); o.connect(g); g.connect(audioCtx.destination); o.start(s); o.stop(s + 0.13); }); if (navigator.vibrate) navigator.vibrate(80); } catch (e) {} } function noticeNew(res) { var list = res.orders || res.allActive || res.active, one = res.order && res.order.orderNo; if (!list && !one) return; var seen = load('dqls_seen2'), first = !seen, fresh = false; seen = seen || []; if (one && seen.indexOf(one) < 0) seen.push(one); (list || []).forEach(function (o) { if (!o || !o.orderNo || seen.indexOf(o.orderNo) >= 0) return; seen.push(o.orderNo); if (!first && ['New', 'Assigned', 'Picked up'].indexOf(o.status) >= 0) fresh = true; }); save('dqls_seen2', seen.slice(-800)); if (fresh) { ding(); toast('🔔 New order'); } } // ---------- API ----------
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
      if (!res.ok) throw new Error(res.error || 'Server error'); try { noticeNew(res); } catch (e) {}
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
    if ((queue().length || outbox().length) && !confirm('Some updates or expenses have not been sent yet. Log out anyway? They will be lost.')) return;
    localStorage.removeItem(LS.session);
    localStorage.removeItem(LS.driverCache);
    localStorage.removeItem(LS.queue); localStorage.removeItem(LS.outbox); localStorage.removeItem(LS.money); state.money = null;
    state.user = null; state.admin = null; state.driver = null;
    renderLogin();
  }

  function headerHtml(title) {
    return '<header><div style="flex:1"><h1>' + esc(title) + '</h1><div class="who">' +
      esc(state.user.name) + ' · ' + esc(state.user.role === 'manager' ? 'Operations Manager' : state.user.role) + '</div></div>' +
      (state.user.role === 'manager' ? '<button id="switch">' + (state.view === 'deliveries' ? 'Orders' : 'My deliveries') + '</button>' : '') + '<button id="refresh">Refresh</button><button id="logout">Log out</button></header>';
  }
  function bindHeader(refreshFn) {
    $('#refresh').onclick = function () { refreshFn(); flushOutbox(); loadMoney(); };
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

    html += moneyHtml(); html += '<div class="section-title">To deliver (' + d.active.length + ')</div>';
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
        html += '<div class="card"><div class="row"><span class="ono">' + esc(o.orderNo) + '</span><span class="space"></span>' + badge(stage(o)) + '</div>' +
          '<div class="cust">' + esc(o.customer) + '</div>' +
          '<div class="muted">' + (o.status === 'Delivered' ? 'Received by ' + esc(o.receiverName) : esc(o.failReason)) +
          ' · ' + esc(o.completedAt) + '</div>' +
          (o.status === 'Delivered' && o.paymentMethod ? '<div class="muted">💵 ' + esc(paymentText(o)) + '</div>' : '') +
          '</div>';
      });
    }
    html += '</main>';
    app.innerHTML = html;
    bindMoney(); bindHeader(function () { flushQueue().then(loadDriver); });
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
      (o.items && o.items.length ? '<label>Delivered now (change it if only part was delivered)</label>' + o.items.map(function (it, i) { return '<div class="item-row"><span style="flex:1">' + esc(it.product) + '</span><input class="dq" data-i="' + i + '" type="number" inputmode="decimal" min="0" step="any" value="' + esc(it.qty) + '" style="width:80px"><span class="muted small">of ' + esc(it.qty) + '</span></div>'; }).join('') : '') + '<label>Name of person receiving the order</label><input id="recv" autocomplete="off">' +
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
          if (!h.photo && !boss) return ($('#ferr', ov).textContent = 'Take a delivery photo.'); var dl = [], part = false, bad = false; $all('.dq', ov).forEach(function (inp) { var it = o.items[Number(inp.dataset.i)], v = Number(inp.value), q = Number(it.qty); if (inp.value === '' || !(v >= 0) || v > q) bad = true; if (v < q) part = true; dl.push({ product: it.product, qty: v }); }); if (bad) return ($('#ferr', ov).textContent = 'Delivered amount must be between 0 and the ordered quantity.'); if (part && !dl.some(function (x) { return x.qty > 0; })) return ($('#ferr', ov).textContent = 'Nothing delivered? Use Failed instead.');
          closeModal();
          (boss ? adminDeliver : submitStatus)({ orderNo: o.orderNo, status: 'Delivered', receiverName: recv, photo: h.photo,
            paymentMethod: method, paymentAmount: method === 'Not paid' ? '' : amount, delivered: part ? dl : null, pid: part ? newId('p') : '' });
        };
      });
  }

  function loadPacker() { if (!state.packer) { app.innerHTML = headerHtml('Packing') + '<main><div class="spinner">Loading orders…</div></main>'; bindHeader(loadPacker); } return api('packingList').then(function (r) { state.packer = r; renderPacker(); }).catch(function (e) { if (/PIN/.test(e.message)) return logout(); toast(e.message, 3500); if (state.packer) renderPacker(); }); } function addDays(iso, n) { var d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); function p(x) { return ('0' + x).slice(-2); } return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); } function dayLabel(k, today) { if (k === 'late') return 'Late (should already be delivered)'; if (k === 'none') return 'No delivery date'; var w = new Date(k + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' }); return k === today ? 'Today · ' + w : k === addDays(today, 1) ? 'Tomorrow · ' + w : w; } function packBatchHtml(o, list) { return '<div class="pack-batches" style="margin:6px 0">' + (o.items || []).map(function (it) { var cur = it.batch || '', has = false; var opts = list.map(function (b) { if (b.batchNo === cur) has = true; return '<option value="' + esc(b.batchNo) + '"' + (b.batchNo === cur ? ' selected' : '') + '>' + esc(b.batchNo + ' · ' + b.coffee + ' · ' + b.roastDate) + '</option>'; }).join(''); if (cur && !has) opts = '<option value="' + esc(cur) + '" selected>' + esc(cur) + '</option>' + opts; return '<label class="small" style="display:block;margin-top:4px">Batch for ' + esc(it.product) + '<select data-o="' + esc(o.orderNo) + '" data-p="' + esc(it.product) + '" style="width:100%;margin-top:2px' + (cur ? '' : ';border-color:var(--red)') + '"><option value="">Choose batch…</option>' + opts + '</select></label><button type="button" class="chip sb-split" data-o="' + esc(o.orderNo) + '" data-p="' + esc(it.product) + '" style="margin-top:4px">Split between batches</button>'; }).join('') + '</div>'; } function batchNos(s) { return String(s || '').split(' + ').map(function (x) { return x.replace(/ *× *[0-9.,]+ *$/, '').trim(); }).filter(Boolean); } function splitBatchForm(o, it) { var list = (state.packer && state.packer.batches) || []; var opts = '<option value="">Choose batch…</option>' + list.map(function (b) { return '<option value="' + esc(b.batchNo) + '">' + esc(b.batchNo + ' · ' + b.coffee + ' · ' + b.roastDate) + '</option>'; }).join(''); function row() { return '<div class="item-row sb-row"><select class="sb-b" style="flex:1;min-width:0">' + opts + '</select><input class="sb-q" type="number" inputmode="decimal" min="0" step="any" placeholder="Qty" style="width:80px"></div>'; } openModal('<h3>Split between batches</h3><div class="muted">' + esc(o.customer) + ' · ' + esc(it.product) + ' × ' + esc(it.qty) + '</div><label>Batch and how much from it</label><div id="sb-rows">' + row() + row() + '</div><button type="button" class="btn ghost" id="sb-add">+ Another batch</button><div class="err" id="ferr"></div><div class="btns"><button class="btn ghost" id="cancel">Back</button><button class="btn" id="ok">Save</button></div>', function (ov) { $('#cancel', ov).onclick = closeModal; $('#sb-add', ov).onclick = function () { $('#sb-rows', ov).insertAdjacentHTML('beforeend', row()); }; $('#ok', ov).onclick = function () { var parts = [], tot = 0, bad = false, err = $('#ferr', ov), btn = this; $all('.sb-row', ov).forEach(function (r) { var b = $('.sb-b', r).value, q = $('.sb-q', r).value.trim(); if (!b && !q) return; if (!b || !(Number(q) > 0)) bad = true; tot += Number(q) || 0; parts.push(b + ' ×' + q); }); if (bad) return (err.textContent = 'Choose a batch and a quantity on every line.'); if (parts.length < 2) return (err.textContent = 'Choose at least two batches. For one batch, use the normal list.'); if (Math.abs(tot - Number(it.qty)) > 0.001) return (err.textContent = 'Quantities add up to ' + tot + ', but the order has ' + it.qty + '.'); var v = parts.join(' + '); btn.disabled = true; btn.textContent = 'Saving…'; api('setBatches', { orderNo: o.orderNo, items: [{ product: it.product, batch: v }] }).then(function () { it.batch = v; closeModal(); toast('Batches saved ✓'); renderPacker(); }).catch(function (e) { btn.disabled = false; btn.textContent = 'Save'; err.textContent = e.message; }); }; }); } function bindPackBatches() { $all('.sb-split').forEach(function (b) { b.onclick = function () { var no = b.getAttribute('data-o'), prod = b.getAttribute('data-p'), o = (state.packer.orders || []).filter(function (x) { return x.orderNo === no; })[0], it = o && (o.items || []).filter(function (x) { return x.product === prod; })[0]; if (it) splitBatchForm(o, it); }; }); Array.prototype.forEach.call(document.querySelectorAll('.pack-batches select'), function (s) { s.addEventListener('change', function () { var no = s.getAttribute('data-o'), prod = s.getAttribute('data-p'), v = s.value; s.disabled = true; toast('Saving…'); api('setBatches', { orderNo: no, items: [{ product: prod, batch: v }] }).then(function () { (state.packer.orders || []).forEach(function (o) { if (o.orderNo === no) (o.items || []).forEach(function (it) { if (it.product === prod) it.batch = v; }); }); toast('Batch saved ✓'); renderPacker(); }).catch(function (e) { s.disabled = false; toast(e.message, 4000); }); }); }); } function renderPacker() { var P = state.packer, today = P.today || todayISO(), groups = {}, keys = [today, addDays(today, 1)]; P.orders.forEach(function (o) { var k = !o.deliveryDate ? 'none' : o.deliveryDate < today ? 'late' : o.deliveryDate; (groups[k] = groups[k] || []).push(o); if (keys.indexOf(k) < 0) keys.push(k); }); function rank(k) { return k === 'late' ? '0' : k === 'none' ? '9' : k; } keys.sort(function (a, b) { return rank(a) < rank(b) ? -1 : 1; }); var html = headerHtml('Packing') + '<main>'; keys.forEach(function (k) { var list = groups[k] || []; var tot = {}; list.forEach(function (o) { (o.items || []).forEach(function (it) { tot[it.product] = (tot[it.product] || 0) + (Number(it.qty) || 0); }); }); html += '<div class="section-title"' + (k === 'late' ? ' style="color:var(--red)"' : '') + '>' + esc(dayLabel(k, today)) + ' (' + list.length + ')</div>'; if (!list.length) { html += '<div class="empty">No orders.</div>'; return; } html += '<div class="card"><b>To pack in total</b><div class="items">' + Object.keys(tot).map(function (n) { return '<div><span>' + esc(n) + '</span><b>× ' + esc(tot[n]) + '</b></div>'; }).join('') + '</div></div>'; list.forEach(function (o) { html += '<div class="card"><div class="row"><span class="ono">' + esc(o.orderNo) + '</span><span class="space"></span>' + badge(stage(o)) + '</div><div class="cust">' + esc(o.customer) + '</div>' + itemsHtml(o) + packBatchHtml(o, P.batches || []) + (o.notes ? '<div class="muted">Note: ' + esc(o.notes) + '</div>' : '') + '<div class="muted small">' + (k === 'late' ? '📅 ' + esc(o.deliveryDate) + ' · ' : '') + (o.driver ? '🚚 ' + esc(o.driver) : 'No driver yet') + '</div></div>'; }); }); html += '<div class="muted small" style="text-align:center;margin:16px 0">Updated ' + esc(P.serverTime) + '</div></main>'; app.innerHTML = html; bindHeader(loadPacker); bindPackBatches(); } function adminDeliver(a) { toast('Saving…'); api('updateStatus', a).then(function () { toast('Delivered ✓'); loadAdmin(); }).catch(function (e) { toast(e.message, 4000); }); } function failForm(o) {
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
    { key: 'today', label: 'Today', test: function (o) { return ['New', 'Assigned', 'Picked up'].indexOf(o.status) >= 0 && o.deliveryDate === todayISO(); } }, { key: 'active', label: 'Active', test: function (o) { return ['New', 'Assigned', 'Picked up'].indexOf(o.status) >= 0; } },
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
      return [o.orderNo, o.customer, o.address, o.phone, o.driver, o.itemsText, (o.items || []).map(function (it) { return it.batch || ''; }).join(' ')].join(' ').toLowerCase().indexOf(s) >= 0;
    });

    var html = headerHtml('DQLS Admin') + '<main>' + moneyHtml() +
      '<div class="stats">' +
        '<div class="stat"><b>' + count(function (o) { return o.status === 'New'; }) + '</b><span>Not assigned</span></div>' +
        '<div class="stat"><b>' + count(function (o) { return o.status === 'Assigned' || o.status === 'Picked up'; }) + '</b><span>On the way</span></div>' +
        '<div class="stat"><b>' + count(function (o) { return o.status === 'Delivered' && (o.completedAt || '').slice(0, 10) === today; }) + '</b><span>Delivered today</span></div>' +
        '<div class="stat"><b style="color:var(--red)">' + count(function (o) { return o.status === 'Failed'; }) + '</b><span>Failed</span></div>' +
      '</div>' +
      (function () {
        if (state.user.role !== 'admin') return ''; var c = cashByDriver(orders, today);
        if (!c.all) return '';
        return '<div class="banner" style="margin:10px 0 0">💵 Cash collected today: <b>' + money(c.all) + '</b>' +
          Object.keys(c.byDriver).map(function (d) { return ' · ' + esc(d) + ': ' + money(c.byDriver[d]); }).join('') + '</div>';
      })() +
      '<div class="btns"><button class="btn" id="new">+ New order</button><button class="btn ghost" id="batches">Batches</button>' + (state.user.role === 'admin' ? '<button class="btn ghost" id="moneyAll">💰 Money</button>' : '') + '</div>' +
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
        '<div class="row"><span class="ono">' + esc(o.orderNo) + '</span><span class="space"></span>' + badge(stage(o)) + '</div>' +
        '<div class="cust">' + esc(o.customer) + '</div>' +
        '<div class="muted">' + esc(o.itemsText) + '</div>' + (partsOf(o).length ? '<div class="small" style="color:#b7791f">📦 Part delivered ' + esc(partsOf(o).map(function (x) { return x.date; }).join(', ')) + '</div>' : '') +
        '<div class="muted small" style="margin-top:4px">' +
          (o.deliveryDate ? '📅 ' + esc(o.deliveryDate) + (['New', 'Assigned', 'Picked up'].indexOf(o.status) >= 0 && o.deliveryDate < today ? ' <b style="color:var(--red)">late</b>' : '') + ' · ' : '') +
          (o.driver ? '🚚 ' + esc(o.driver) : '<b>No driver</b>') +
          (o.completedAt ? ' · ' + esc(o.status === 'Failed' ? 'failed' : 'done') + ' ' + esc(o.completedAt) : '') +
          (o.hasPhoto ? ' · 📷' : '') +
          (o.status === 'Delivered' && o.paymentMethod ? ' · 💵 ' + esc(paymentText(o)) : '') + owedLine(o) +
        '</div></div>';
    });
    html += '<div class="muted small" style="text-align:center;margin:16px 0">Updated ' + esc(A.serverTime) +
      ' · Older delivered orders are in the Google Sheet</div></main>';

    app.innerHTML = html;
    bindHeader(loadAdmin);
    bindMoney(); $('#new').onclick = function () { orderForm(null); }; $('#batches').onclick = batchesView; var ma = $('#moneyAll'); if (ma) ma.onclick = function () { moneyView(0); };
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

  function moneyView(idx) { openModal('<h3>Money</h3><div class="spinner">Loading…</div>'); api('moneyOverview', { month: idx || 0 }).then(function (r) { state.moneyAll = r; moneyAllHtml(); }).catch(function (e) { closeModal(); toast(e.message, 4000); }); } function moneyRow(a, b, cls) { return '<div><span>' + a + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + b + '</b></div>'; } function moneyAllHtml() { var R = state.moneyAll, T = R.totals, h = '<div class="row"><h3>Money · ' + esc(R.month) + '</h3><span class="space"></span>' + (R.hasPrev || R.idx ? '<button class="chip" id="mm-sw">' + (R.idx ? 'This month' : 'Last month') + '</button>' : '') + '</div>'; h += '<div class="card"><b>Income</b><div class="items">' + moneyRow('Cash received', money(T.cashIn)) + Object.keys(T.other).map(function (m) { return moneyRow(esc(m), money(T.other[m])); }).join('') + moneyRow('<b>Total in</b>', money(T.income)) + '</div></div>'; h += '<div class="card"><b>Expenses · ' + money(T.spent) + '</b><div class="items">' + (T.cats.length ? T.cats.map(function (c) { return moneyRow(esc(c.name), money(c.amount)); }).join('') : '<div class="muted">No expenses yet</div>') + '</div></div>'; h += '<div class="section-title">By person (tap to see everything)</div>'; R.people.forEach(function (x, i) { if (/^driver [0-9]/i.test(x.name) && !x.opening && !x.spent && !x.cashIn && !x.got && !x.gave) return; h += '<div class="card tap" data-pi="' + i + '"><div class="row"><b>' + esc(/^[—-]$/.test(x.name) ? 'No name in the sheet' : x.name) + '</b><span class="space"></span><span class="muted small">Cash on hand </span>&nbsp;<b' + (x.onHand < 0 ? ' class="neg"' : '') + '>' + money(x.onHand) + '</b></div><div class="muted small">Spent ' + money(x.spent) + ' (' + x.expenses.length + ') · Cash received ' + money(x.cashIn) + (x.got ? ' · Got ' + money(x.got) : '') + (x.gave ? ' · Handed over ' + money(x.gave) : '') + '</div></div>'; }); if (R.unpaid.length) { h += '<div class="section-title" style="color:var(--red)">Delivered, not paid (' + R.unpaid.length + ')</div><div class="card"><div class="items">' + R.unpaid.map(function (u) { return moneyRow(esc(u.date + ' · ' + u.customer), esc(u.items || '')); }).join('') + '</div></div>'; } h += '<div class="muted small" style="text-align:center;margin:10px 0">From the ' + esc(R.month) + ' Order Log · ' + esc(R.serverTime) + '</div><div class="btns"><button class="btn ghost" id="close">Close</button></div>'; openModal(h, function (ov) { $('#close', ov).onclick = closeModal; var sw = $('#mm-sw', ov); if (sw) sw.onclick = function () { moneyView(R.idx ? 0 : 1); }; $all('[data-pi]', ov).forEach(function (c) { c.onclick = function () { personMoney(R.people[Number(c.dataset.pi)]); }; }); }); } function personMoney(x, solo) { var h = '<h3>' + esc(/^[—-]$/.test(x.name) ? 'No name in the sheet' : x.name) + ' · ' + esc(state.moneyAll.month) + '</h3><div class="card"><div class="items">' + moneyRow('At the start of the month', money(x.opening)) + moneyRow('+ Cash received from customers', money(x.cashIn)) + moneyRow('+ Got from others', money(x.got)) + moneyRow('− Spent', money(x.spent)) + moneyRow('− Handed over', money(x.gave)) + moneyRow('<b>Cash on hand now</b>', money(x.onHand), x.onHand < 0 ? 'neg' : '') + '</div></div>' + moneyTimeline(x); h += '<div class="section-title">Expenses (' + x.expenses.length + ')</div>' + (x.expenses.length ? x.expenses.map(function (e) { return '<div class="card"><div class="row"><b>' + esc(e.desc) + '</b><span class="space"></span><b>' + money(e.amount) + '</b></div><div class="muted small">' + esc(e.date) + ' · ' + esc(e.category) + (e.pending ? ' · <b>not in the sheet yet</b>' : '') + ' · ' + (e.link ? '<a class="link" target="_blank" rel="noopener" href="' + esc(e.link) + '">receipt</a>' : (e.receipt === 'No' || e.reason ? 'no receipt' + (e.reason ? ' (' + esc(e.reason) + ')' : '') : esc(e.receipt))) + '</div></div>'; }).join('') : '<div class="empty">No expenses.</div>'); h += '<div class="section-title">Cash received (' + x.cash.length + ')</div>' + (x.cash.length ? '<div class="card"><div class="items">' + x.cash.map(function (c) { return moneyRow(esc(c.date + ' · ' + c.customer), money(c.amount)); }).join('') + '</div></div>' : '<div class="empty">None.</div>'); h += '<div class="section-title">Cash handovers (' + x.moves.length + ')</div>' + (x.moves.length ? '<div class="card"><div class="items">' + x.moves.map(function (m) { var out = m.from.toLowerCase() === x.name.toLowerCase(); return moneyRow(esc(m.date + ' · ' + (out ? 'to ' + m.to : 'from ' + m.from)), (out ? '− ' : '+ ') + money(m.amount)); }).join('') + '</div></div>' : '<div class="empty">None.</div>'); h += '<div class="btns"><button class="btn ghost" id="back">Back</button></div>'; openModal(h, function (ov) { $('#back', ov).onclick = solo ? closeModal : moneyAllHtml; if (solo) $('#back', ov).textContent = 'Close'; }); } function myMoneyHistory() { openModal('<h3>Money history</h3><div class="spinner">Loading…</div>'); api('moneyOverview', { month: 0 }).then(function (r) { state.moneyAll = r; var me = String(state.user.name).toLowerCase(); var x = (r.people || []).filter(function (p) { return String(p.name).toLowerCase() === me; })[0]; if (!x) { closeModal(); toast('No money records for you this month', 4000); return; } personMoney(x, true); }).catch(function (e) { closeModal(); toast(e.message, 4000); }); } function moneyTimeline(x) { var ev = [], me = String(x.name).toLowerCase(); (x.cash || []).forEach(function (c) { ev.push({ d: c.date, t: '💵 Cash from ' + (c.customer || 'customer') + (c.order ? ' · ' + c.order : ''), n: c.note || '', a: Number(c.amount) || 0 }); }); (x.moves || []).forEach(function (m) { var out = String(m.from).toLowerCase() === me, a = Number(m.amount) || 0; ev.push({ d: m.date, t: out ? '➡️ Gave to ' + m.to : '⬅️ Got from ' + m.from, n: m.comment || '', a: out ? -a : a, p: m.pending }); }); (x.expenses || []).forEach(function (e) { ev.push({ d: e.date, t: '🧾 ' + (e.desc || 'Expense'), n: e.category || '', a: -(Number(e.amount) || 0), p: e.pending }); }); ev.forEach(function (e, i) { e.i = i; }); ev.sort(function (a, b) { return String(a.d).localeCompare(String(b.d)) || a.i - b.i; }); var bal = Number(x.opening) || 0; ev.forEach(function (e) { bal += e.a; e.b = bal; }); var h = '<div class="section-title">Money history · newest first (' + ev.length + ')</div><div class="card">'; ev.slice().reverse().forEach(function (e) { h += '<div style="padding:7px 0;border-bottom:1px solid #eee"><div class="row"><span><b>' + esc(e.d) + '</b> ' + esc(e.t) + '</span><span class="space"></span><b style="color:' + (e.a < 0 ? '#c0392b' : '#1a7f37') + '">' + (e.a < 0 ? '− ' : '+ ') + money(Math.abs(e.a)) + '</b></div><div class="muted small">' + (e.n ? esc(e.n) + ' · ' : '') + (e.p ? '<b>waiting for OK</b> · ' : '') + 'on hand after: <b>' + money(e.b) + '</b></div></div>'; }); h += '<div style="padding:7px 0"><div class="row"><b>Start of month</b><span class="space"></span><b>' + money(x.opening) + '</b></div></div></div>'; return h; } function partsOf(o) { var out = []; String(o.notes || '').split(' · ').forEach(function (s) { var m = /^Partly delivered ([0-9-]+): (.*)$/.exec(s.trim()); if (m) out.push({ date: m[1], text: m[2] }); }); return out; } function deliveriesHtml(o) { var p = partsOf(o); if (!p.length) return ''; var rows = p.map(function (x, i) { return '<div><span>' + (i + 1) + '. ' + esc(x.date) + '</span><b>' + esc(x.text) + '</b></div>'; }); rows.push(o.status === 'Delivered' ? '<div><span>' + (p.length + 1) + '. ' + esc(String(o.completedAt || '').slice(0, 10)) + '</span><b>' + esc(o.itemsText) + ' (the rest)</b></div>' : '<div><span>Still to deliver</span><b>' + esc(o.itemsText) + '</b></div>'); return '<div class="card" style="margin:8px 0"><b>Deliveries (' + (o.status === 'Delivered' ? p.length + 1 : p.length) + ')</b><div class="items">' + rows.join('') + '</div></div>'; } function findAdminOrder(no) { return state.admin.orders.filter(function (o) { return o.orderNo === no; })[0]; }

  function orderDetail(no) {
    var o = findAdminOrder(no);
    if (!o) return;
    var editable = o.status !== 'Delivered' && o.status !== 'Cancelled';
    function kv(k, v) { return v ? '<dt>' + k + '</dt><dd>' + v + '</dd>' : ''; }
    openModal(
      '<div class="row"><h3>' + esc(o.orderNo) + '</h3><span class="space"></span>' + badge(stage(o)) + '</div>' +
      '<div class="cust">' + esc(o.customer) + '</div>' +
      itemsHtml(o) +
      deliveriesHtml(o) + '<dl class="kv">' +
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
        kv('Payment', esc(paymentText(o))) + kv('Invoice', invText(o)) +
        kv('Fail reason', esc(o.failReason)) +
      '</dl>' +
      (o.hasPhoto ? '<div class="btns"><button class="btn ghost" id="ph">📷 Show proof photo</button></div><div id="phbox"></div>' : '') +
      sendBtnHtml(o) + (o.items && o.items.length ? '<div class="btns"><button class="btn ghost" id="setBatch">Batch numbers</button></div>' : '') + (o.status === 'Delivered' && isBoss() ? '<div class="btns"><button class="btn ghost" id="fixPay">💵 Fix payment</button></div>' : '') + '<div class="btns"><button class="btn ghost" id="hist">History</button></div><div id="histbox"></div>' +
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
        bindSend(o, ov); var sb = $('#setBatch', ov); if (sb) sb.onclick = function () { batchForm(o); }; var fp = $('#fixPay', ov); if (fp) fp.onclick = function () { payForm(o); }; var md = $('#markDone', ov); if (md) md.onclick = function () { deliverForm(o, true); }; var edit = $('#edit', ov);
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

  function payForm(o) { openModal('<h3>Fix payment · ' + esc(o.orderNo) + '</h3><div class="muted">' + esc(o.customer) + ' · now: ' + esc(paymentText(o) || 'none') + '</div><label>Payment</label><select id="fp-m">' + PAYMENT_METHODS.map(function (m) { return '<option' + (m === (o.paymentMethod || 'Not paid') ? ' selected' : '') + '>' + esc(m) + '</option>'; }).join('') + '</select><div id="fp-box"><label>Amount paid (LKR)</label><input id="fp-a" type="number" inputmode="decimal" min="0" step="any" value="' + esc(o.paymentAmount || '') + '"></div><div class="muted small">The order log and Cash In are fixed too.</div><div class="err" id="ferr"></div><div class="btns"><button class="btn ghost" id="cancel">Back</button><button class="btn" id="ok">Save</button></div>', function (ov) { var sel = $('#fp-m', ov), box = $('#fp-box', ov); function sh() { box.style.display = sel.value === 'Not paid' ? 'none' : ''; } sel.onchange = sh; sh(); $('#cancel', ov).onclick = function () { closeModal(); orderDetail(o.orderNo); }; $('#ok', ov).onclick = function () { var btn = this, m = sel.value, a = $('#fp-a', ov).value.trim(); if (m !== 'Not paid' && !(Number(a) > 0)) return ($('#ferr', ov).textContent = 'Enter the amount paid.'); btn.disabled = true; btn.textContent = 'Saving…'; api('editPayment', { orderNo: o.orderNo, paymentMethod: m, paymentAmount: m === 'Not paid' ? '' : a }).then(function () { closeModal(); toast('Payment fixed ✓'); loadAdmin(); }).catch(function (e) { btn.disabled = false; btn.textContent = 'Save'; $('#ferr', ov).textContent = e.message; }); }; }); } function batchList() { return '<datalist id="blist">' + ((state.admin && state.admin.batches) || []).map(function (b) { return '<option value="' + esc(b.batchNo) + '">' + esc(b.coffee + ' · roasted ' + b.roastDate) + '</option>'; }).join('') + '</datalist>'; } function batchForm(o) { openModal('<h3>Batch numbers · ' + esc(o.orderNo) + '</h3><div class="muted">' + esc(o.customer) + '</div>' + batchList() + o.items.map(function (it, i) { return '<label>' + esc(it.product) + ' × ' + esc(it.qty) + '</label><input class="bi" data-i="' + i + '" list="blist" autocomplete="off" placeholder="Batch number" value="' + esc(it.batch || '') + '"><button type="button" class="chip bsplit" data-i="' + i + '" style="margin-top:4px">Split between batches</button>'; }).join('') + '<div class="err" id="ferr"></div><div class="btns"><button class="btn ghost" id="cancel">Back</button><button class="btn" id="ok">Save</button></div>', function (ov) { $('#cancel', ov).onclick = function () { closeModal(); orderDetail(o.orderNo); }; $all('.bsplit', ov).forEach(function (b) { b.onclick = function () { adminSplit(o, Number(b.dataset.i)); }; }); $('#ok', ov).onclick = function () { var btn = this; var items = $all('.bi', ov).map(function (inp) { return { product: o.items[Number(inp.dataset.i)].product, batch: inp.value.trim() }; }); btn.disabled = true; btn.textContent = 'Saving…'; api('setBatches', { orderNo: o.orderNo, items: items }).then(function () { closeModal(); toast('Batch numbers saved'); loadAdmin(); }).catch(function (e) { btn.disabled = false; btn.textContent = 'Save'; $('#ferr', ov).textContent = e.message; }); }; }); } function adminSplit(o, i) { var it = o.items[i]; var cur = String(it.batch || '').split(' + ').map(function (s) { var m = /^(.*?) *× *([0-9.,]+) *$/.exec(s.trim()); return m ? { b: m[1], q: m[2] } : { b: s.trim(), q: '' }; }).filter(function (x) { return x.b; }); if (cur.length === 1 && !cur[0].q) cur[0].q = it.qty; while (cur.length < 2) cur.push({ b: '', q: '' }); function row(x) { return '<div class="item-row sb-row"><input class="sb-b" list="blist" autocomplete="off" placeholder="Batch number" style="flex:1;min-width:0" value="' + esc(x.b) + '"><input class="sb-q" type="number" inputmode="decimal" min="0" step="any" placeholder="Qty" style="width:80px" value="' + esc(x.q) + '"></div>'; } openModal('<h3>Split between batches</h3><div class="muted">' + esc(o.customer) + ' · ' + esc(it.product) + ' × ' + esc(it.qty) + '</div>' + batchList() + '<label>Batch and how much from it</label><div id="sb-rows">' + cur.map(row).join('') + '</div><button type="button" class="btn ghost" id="sb-add">+ Another batch</button><div class="err" id="ferr"></div><div class="btns"><button class="btn ghost" id="cancel">Back</button><button class="btn" id="ok">Save</button></div>', function (ov) { $('#cancel', ov).onclick = function () { batchForm(o); }; $('#sb-add', ov).onclick = function () { $('#sb-rows', ov).insertAdjacentHTML('beforeend', row({ b: '', q: '' })); }; $('#ok', ov).onclick = function () { var parts = [], tot = 0, bad = false, err = $('#ferr', ov), btn = this; $all('.sb-row', ov).forEach(function (r) { var b = $('.sb-b', r).value.trim(), q = $('.sb-q', r).value.trim(); if (!b && !q) return; if (!b || !(Number(q) > 0)) bad = true; tot += Number(q) || 0; parts.push(b + ' ×' + q); }); if (bad) return (err.textContent = 'Write a batch and a quantity on every line.'); if (!parts.length) return (err.textContent = 'Add at least one batch.'); if (Math.abs(tot - Number(it.qty)) > 0.001) return (err.textContent = 'Quantities add up to ' + tot + ', but the order has ' + it.qty + '.'); var v = parts.length === 1 ? parts[0].replace(/ ×[0-9.,]+$/, '') : parts.join(' + '); btn.disabled = true; btn.textContent = 'Saving…'; api('setBatches', { orderNo: o.orderNo, items: [{ product: it.product, batch: v }] }).then(function () { it.batch = v; closeModal(); toast('Batches saved ✓'); loadAdmin(); }).catch(function (e) { btn.disabled = false; btn.textContent = 'Save'; err.textContent = e.message; }); }; }); } function batchesView() { var list = (state.admin && state.admin.batches) || []; openModal('<h3>Batches</h3><div class="muted small">Add a batch after each roast. Its number goes on the bag label and into the order.</div><label>Roast date</label><input id="b-date" type="date" value="' + todayISO() + '"><label>Coffee</label><input id="b-coffee" placeholder="Which coffee"><label>Green kg / Roasted kg</label><div class="item-row"><input id="b-green" type="number" inputmode="decimal" step="any" placeholder="Green kg"><input id="b-roasted" type="number" inputmode="decimal" step="any" placeholder="Roasted kg"></div><label>Batch number (leave empty and the app makes one)</label><input id="b-no" autocomplete="off" placeholder="auto, e.g. 261224-A"><label>Notes</label><input id="b-notes"><div class="err" id="ferr"></div><div class="btns"><button class="btn" id="add">+ Add batch</button></div><div class="section-title">Recent batches (' + list.length + ')</div>' + (list.length ? list.map(function (b) { var used = state.admin.orders.filter(function (o) { return (o.items || []).some(function (it) { return batchNos(it.batch).indexOf(b.batchNo) >= 0; }); }).map(function (o) { return o.customer; }); return '<div class="card"><div class="row"><b>' + esc(b.batchNo) + '</b><span class="space"></span><span class="muted small">' + esc(b.roastDate) + '</span></div><div>' + esc(b.coffee) + '</div><div class="muted small">' + [b.greenKg ? 'green ' + b.greenKg + ' kg' : '', b.roastedKg ? 'roasted ' + b.roastedKg + ' kg' : '', '', b.notes || ''].filter(Boolean).map(esc).join(' · ') + '</div>' + (used.length ? '<div class="muted small">Went to: ' + esc(used.join(', ')) + '</div>' : '') + '</div>'; }).join('') : '<div class="empty">No batches yet.</div>') + '<div class="btns"><button class="btn ghost" id="close">Close</button></div>', function (ov) { $('#close', ov).onclick = closeModal; $('#add', ov).onclick = function () { var btn = this, err = $('#ferr', ov); var b = { roastDate: $('#b-date', ov).value, coffee: $('#b-coffee', ov).value.trim(), greenKg: $('#b-green', ov).value, roastedKg: $('#b-roasted', ov).value, roastedBy: '', batchNo: $('#b-no', ov).value.trim(), notes: $('#b-notes', ov).value.trim() }; if (!b.coffee) return (err.textContent = 'Write which coffee was roasted.'); btn.disabled = true; btn.textContent = 'Saving…'; api('addBatch', { batch: b }).then(function (r) { state.admin.batches = r.batches; toast('Batch ' + r.batchNo + ' added'); batchesView(); }).catch(function (e) { btn.disabled = false; btn.textContent = '+ Add batch'; err.textContent = e.message; }); }; }); } var PRODUCTS = ['Coffee Beans 1kg', 'Coffee Beans 500g', 'Coffee Beans 200g', 'Coffee Ground 1kg', 'Coffee Ground 500g', 'Coffee Ground 200g', 'Drip Coffee Sachets']; function itemRow2(it) { it = it || { product: '', qty: '' }; var p = it.product || '', list = PRODUCTS.slice(); if (p && list.indexOf(p) < 0) list.push(p); return '<div class="item-row" style="flex-wrap:wrap"><select class="ps" style="flex:1;min-width:150px" onchange="var r=this.parentNode,i=r.querySelector(\'.p\');if(this.value===\'__other\'){i.type=\'text\';i.value=\'\';i.focus();}else{i.type=\'hidden\';i.value=this.value;}"><option value="">Choose product…</option>' + list.map(function (x) { return '<option' + (x === p ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '<option value="__other">Other…</option></select><input class="q" type="number" inputmode="decimal" min="0" step="any" placeholder="Qty" value="' + esc(it.qty) + '"><input class="b" list="blist" placeholder="Batch" style="max-width:100px" value="' + esc(it.batch || '') + '"><button type="button" class="rm" aria-label="Remove">✕</button><input class="p" type="hidden" placeholder="Product name" style="width:100%;flex:none" value="' + esc(p) + '"></div>'; } function itemRow(it) { return itemRow2(it); } function itemRowOld(it) {
    it = it || { product: '', qty: '' };
    return '<div class="item-row"><input class="p" list="plist" placeholder="Product" value="' + esc(it.product) + '">' +
      '<input class="q" type="number" inputmode="decimal" min="0" step="any" placeholder="Qty" value="' + esc(it.qty) + '">' + '<input class="b" list="blist" placeholder="Batch" style="max-width:100px" value="' + esc(it.batch || '') + '">' +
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
      batchList() + '<datalist id="plist">' + A.products.map(function (p) { return '<option value="' + esc(p) + '">'; }).join('') + '</datalist>' +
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
              else { $('.p', b.parentNode).value = ''; var s0 = $('.ps', b.parentNode); if (s0) s0.value = ''; $('.q', b.parentNode).value = ''; }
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
              return { product: $('.p', r).value.trim(), qty: $('.q', r).value.trim(), batch: $('.b', r).value.trim() };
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
  // MONEY: expenses, cash handovers, "My money" card
  // ======================================================
  (function addMoneyStyles() {
    var st = document.createElement('style');
    st.textContent =
      '.mgrid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}' +
      '.mgrid div{background:var(--cream);border-radius:10px;padding:8px 10px}' +
      '.mgrid span{display:block;font-size:12px;color:var(--muted)}' +
      '.mgrid b{font-size:17px}.mgrid b.neg{color:var(--red)}' +
      '.mgrid i{display:block;font-size:11px;color:var(--muted);font-style:normal}' +
      '.ro{background:#efe7dc;border-radius:10px;padding:8px 12px;font-size:14px;color:var(--muted);margin-top:8px}';
    document.head.appendChild(st);
  })();

  var MONEY_REFRESH_MS = 5 * 60000;
  var VALIDATION_ERR = /Enter the amount|Write |Choose |Add a receipt|From and To|Missing id|Only Sabina/;

  function outbox() { return load(LS.outbox) || []; }
  function setOutbox(q) { return save(LS.outbox, q); }
  function newId(prefix) {
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  function opt(v, sel) { return '<option' + (v === sel ? ' selected' : '') + '>' + esc(v) + '</option>'; }

  function loadMoney() {
    return api('moneyInfo').then(function (r) {
      state.money = r.money; state.money.loadedAt = Date.now();
      save(LS.money, state.money);
      paintMoney();
    }).catch(function (e) {
      if (!e.offline && state.money) state.money.error = e.message;
      paintMoney();
    });
  }

  function moneyHtml() {
    var m = state.money, ob = outbox();
    var h = '<div class="card" id="money">';
    if (!m) {
      h += '<div class="muted">💰 My money — loading…</div>';
    } else {
      h += '<div class="row"><b>💰 My money</b><span class="space"></span><span class="muted small">' + esc(m.month || '') + '</span></div>' +
        '<div class="mgrid">' +
          '<div><span>Spent this month</span><b>' + money(m.spent) + '</b>' +
            (m.pending ? '<i>incl. ' + money(m.pending) + ' waiting for OK</i>' : '') + '</div>' +
          '<div><span>Monthly limit</span><b>' + (m.limit ? money(m.limit) : 'Not set') + '</b></div>' +
          '<div><span>Left</span><b' + (m.left != null && m.left < 0 ? ' class="neg"' : '') + '>' +
            (m.left == null ? '—' : money(m.left)) + '</b></div>' +
          '<div><span>Cash on hand</span><b' + (m.cash < 0 ? ' class="neg"' : '') + '>' + money(m.cash) + '</b>' +
            (m.pendingCash ? '<i>incl. handovers waiting for OK</i>' : '') + '</div>' +
        '</div>';
    }
    if (ob.length) {
      h += '<div class="banner" style="margin:10px 0 0">' + ob.length + (ob.length > 1 ? ' entries' : ' entry') +
        ' saved on this phone, waiting to be sent. <a class="link" href="#" id="obsend">Send now</a></div>';
    }
    h += '<div class="btns"><button class="btn" id="addExp">+ Expense</button>' +
      '<button class="btn ghost" id="addCash">Cash handover</button></div><div class="btns"><button class="btn ghost" id="moneyHist">📜 Money history</button></div>';
    if (state.user.role === 'admin') {
      h += '<div class="btns"><button class="btn amber" id="approveMoney" style="display:none">To approve' +
        (m && m.toApprove ? ' (' + m.toApprove + ')' : '') + '</button>' +
        '<button class="btn ghost" id="limits">Limits</button></div>';
    }
    return h + '</div>';
  }

  function bindMoney() {
    var a = $('#addExp'); if (a) a.onclick = expenseForm;
    var c = $('#addCash'); if (c) c.onclick = handoverForm; var mh = $('#moneyHist'); if (mh) mh.onclick = myMoneyHistory;
    var s = $('#obsend'); if (s) s.onclick = function (e) { e.preventDefault(); flushOutbox(); };
    var ap = $('#approveMoney'); if (ap) ap.onclick = approveList;
    var li = $('#limits'); if (li) li.onclick = limitsForm;
  }

  function paintMoney() {
    var el = $('#money');
    if (!el) return;
    el.outerHTML = moneyHtml();
    bindMoney();
  }

  function refreshMoneyIfOld() {
    if (!state.money || !state.money.loadedAt || Date.now() - state.money.loadedAt > MONEY_REFRESH_MS) loadMoney();
  }

  // Every expense / handover goes into the phone's outbox first, so nothing is lost without signal.
  function queueMoney(item, errBox) {
    var q = outbox(); q.push(item);
    if (!setOutbox(q)) {
      errBox.textContent = 'Phone storage is full. Connect to the internet, send the waiting entries, then try again.';
      return;
    }
    closeModal();
    paintMoney();
    flushOutbox().then(function (r) {
      if (r.sent) toast((item.kind === 'expense' ? 'Expense' : 'Cash handover') + ' saved ✓', 3000);
      else if (r.offline) toast('No signal — saved on the phone, will be sent automatically', 3500);
    });
  }

  function flushOutbox() {
    if (state.moneySyncing || !outbox().length) return Promise.resolve({ sent: 0 });
    state.moneySyncing = true;
    var sent = 0;
    function drop(id) { setOutbox(outbox().filter(function (x) { return x.id !== id; })); }
    function next() {
      var q = outbox();
      if (!q.length) return Promise.resolve({ sent: sent });
      var a = q[0];
      var payload = Object.assign({}, a);
      delete payload.kind;
      var live = (Date.now() - new Date(String(a.offlineAt).replace(' ', 'T')).getTime()) < 120000;
      if (live) delete payload.offlineAt;
      var isExp = a.kind === 'expense';
      return api(isExp ? 'submitExpense' : 'submitHandover', isExp ? { expense: payload } : { handover: payload }).then(function () {
        sent++; drop(a.id); return next();
      }, function (e) {
        if (e.offline) return { sent: sent, offline: true };
        if (VALIDATION_ERR.test(e.message)) {
          drop(a.id);
          alert('Could not save ' + (isExp ? 'expense "' + a.description + '"' : 'cash handover') + ' (' + money(a.amount) + '): ' +
            e.message + '. Please enter it again.');
          return next();
        }
        // Server busy or another temporary problem: keep it on the phone and try again later.
        toast('Not sent yet: ' + e.message + '. Will try again.', 4000);
        return { sent: sent, error: e };
      });
    }
    return next().then(function (r) {
      state.moneySyncing = false;
      if (sent) loadMoney(); else paintMoney();
      return r;
    }, function (e) {
      state.moneySyncing = false; paintMoney();
      return { sent: sent, error: e };
    });
  }

  function receiptPicker() {
    return '<label>Receipt photo</label>' +
      '<div class="btns" style="margin-top:0"><button type="button" class="btn ghost" id="x-cam">📷 Take photo</button>' +
      '<button type="button" class="btn ghost" id="x-gal">🖼 From gallery</button></div>' +
      '<input id="x-file-cam" type="file" accept="image/*" capture="environment" style="display:none">' +
      '<input id="x-file-gal" type="file" accept="image/*" style="display:none">' +
      '<img id="x-prev" class="photo-prev" style="display:none" alt="Receipt">' +
      '<div id="x-rm" class="small" style="display:none;margin-top:6px"><a class="link" href="#">Remove photo</a></div>';
  }

  function expenseForm() {
    var m = state.money || {};
    var cats = m.categories || [];
    var reasons = m.reasons || ['Tuk-tuk', 'Market', 'Lost', 'Other'];
    var h = {};
    openModal(
      '<h3>New expense</h3>' +
      '<div class="ro">Date: <b>' + esc(todayISO()) + '</b> · Paid by: <b>' + esc(state.user.name) + '</b></div>' +
      '<label>Amount (LKR)</label><input id="x-amt" type="number" inputmode="decimal" min="0" step="any" placeholder="e.g. 1500">' +
      '<label>Category</label>' + (cats.length
        ? '<select id="x-cat"><option value="">— Choose —</option>' + cats.map(function (c) { return opt(c); }).join('') + '</select>'
        : '<input id="x-cat" placeholder="Category">') +
      '<label>What was bought</label><input id="x-desc" maxlength="120" autocomplete="off" placeholder="e.g. Petrol for delivery to Galle">' +
      receiptPicker() +
      '<div id="x-norec"><label>No receipt? Choose why</label><select id="x-reason"><option value="">— I have a receipt —</option>' +
        reasons.map(function (r) { return opt(r); }).join('') + '</select>' +
        '<input id="x-rtext" placeholder="Explain why there is no receipt" style="display:none;margin-top:6px"></div>' +
      '<div class="err" id="ferr"></div>' +
      '<div class="btns"><button class="btn ghost" id="cancel">Cancel</button><button class="btn green" id="ok">Save expense</button></div>',
      function (ov) {
        var prev = $('#x-prev', ov), rm = $('#x-rm', ov), norec = $('#x-norec', ov);
        var reason = $('#x-reason', ov), rtext = $('#x-rtext', ov), err = $('#ferr', ov);
        function showPhoto() {
          prev.style.display = h.photo ? 'block' : 'none';
          rm.style.display = h.photo ? 'block' : 'none';
          norec.style.display = h.photo ? 'none' : '';
          if (h.photo) prev.src = h.photo;
        }
        function onFile(input) {
          var f = input.files && input.files[0];
          if (!f) return;
          h.busy = true; err.textContent = 'Preparing photo…';
          compressImage(f, 1600, 0.7).then(function (dataUrl) {
            h.photo = dataUrl; h.busy = false; err.textContent = ''; showPhoto();
          }).catch(function (e) { h.busy = false; err.textContent = e.message; });
          input.value = '';
        }
        $('#x-cam', ov).onclick = function () { $('#x-file-cam', ov).click(); };
        $('#x-gal', ov).onclick = function () { $('#x-file-gal', ov).click(); };
        $('#x-file-cam', ov).onchange = function () { onFile(this); };
        $('#x-file-gal', ov).onchange = function () { onFile(this); };
        $('a', rm).onclick = function (e) { e.preventDefault(); h.photo = null; showPhoto(); };
        reason.onchange = function () { rtext.style.display = reason.value === 'Other' ? '' : 'none'; };
        $('#cancel', ov).onclick = closeModal;
        $('#ok', ov).onclick = function () {
          var amt = Number($('#x-amt', ov).value);
          var cat = $('#x-cat', ov).value.trim();
          var desc = $('#x-desc', ov).value.trim();
          if (!(amt > 0)) return (err.textContent = 'Enter the amount.');
          if (!cat) return (err.textContent = 'Choose a category.');
          if (!desc) return (err.textContent = 'Write what was bought.');
          if (h.busy) return (err.textContent = 'Photo is still being prepared…');
          if (!h.photo && !reason.value) return (err.textContent = 'Add a receipt photo, or choose why there is no receipt.');
          if (!h.photo && reason.value === 'Other' && !rtext.value.trim()) return (err.textContent = 'Write why there is no receipt.');
          queueMoney({
            kind: 'expense', id: newId('e'), amount: amt, category: cat, description: desc,
            photo: h.photo || null,
            noReceiptReason: h.photo ? '' : reason.value,
            noReceiptText: h.photo ? '' : rtext.value.trim(),
            date: todayISO(), offlineAt: nowText()
          }, err);
        };
      });
  }

  function peopleList(extra) {
    var m = state.money || {};
    var list = (m.people || []).slice();
    [state.user.name].concat(extra || []).forEach(function (n) { if (n && list.indexOf(n) < 0) list.unshift(n); });
    return list;
  }

  function handoverForm() {
    var me = state.user.name, people = peopleList();
    openModal(
      '<h3>Cash handover</h3>' +
      '<div class="ro">Date: <b>' + esc(todayISO()) + '</b> · Entered by: <b>' + esc(me) + '</b></div>' +
      '<label>From (gives the cash)</label><select id="c-from">' + people.map(function (p) { return opt(p, me); }).join('') + '</select>' +
      '<label>To (receives the cash)</label><select id="c-to"><option value="">— Choose —</option>' +
        people.map(function (p) { return opt(p); }).join('') + '</select>' +
      '<label>Amount (LKR)</label><input id="c-amt" type="number" inputmode="decimal" min="0" step="any" placeholder="e.g. 25000">' +
      '<label>Comment</label><input id="c-com" maxlength="200" placeholder="e.g. Customer cash from today’s deliveries">' +
      '<div class="err" id="ferr"></div>' +
      '<div class="btns"><button class="btn ghost" id="cancel">Cancel</button><button class="btn green" id="ok">Save handover</button></div>',
      function (ov) {
        var err = $('#ferr', ov);
        $('#cancel', ov).onclick = closeModal;
        $('#ok', ov).onclick = function () {
          var from = $('#c-from', ov).value, to = $('#c-to', ov).value, amt = Number($('#c-amt', ov).value);
          if (!to) return (err.textContent = 'Choose who receives the cash.');
          if (from === to) return (err.textContent = 'From and To must be different people.');
          if (!(amt > 0)) return (err.textContent = 'Enter the amount.');
          queueMoney({
            kind: 'handover', id: newId('h'), from: from, to: to, amount: amt,
            comment: $('#c-com', ov).value.trim(), date: todayISO(), offlineAt: nowText()
          }, err);
        };
      });
  }

  // ---------- Sabina and Dave: approve, edit, delete, limits ----------
  function approveList() {
    openModal(
      '<h3>To approve</h3><div class="muted small">Approve moves the entry into the monthly sheet (Expenses tab or Cash Summary).</div>' +
      '<div id="plist"><div class="spinner">Loading…</div></div>' +
      '<div class="btns"><button class="btn ghost" id="close">Close</button></div>',
      function (ov) {
        $('#close', ov).onclick = function () { closeModal(); loadMoney(); };
        var box = $('#plist', ov);
        function reload() {
          api('pendingMoney').then(function (r) { state.pendingMoney = r; draw(r); })
            .catch(function (e) { box.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; });
        }
        function btns(kind, id) {
          return '<div class="btns"><button class="btn green" data-a="ok" data-k="' + kind + '" data-id="' + esc(id) + '">Approve</button>' +
            '<button class="btn ghost" data-a="edit" data-k="' + kind + '" data-id="' + esc(id) + '">Edit</button>' +
            '<button class="btn ghost" data-a="del" data-k="' + kind + '" data-id="' + esc(id) + '" style="color:var(--red)">Delete</button></div>';
        }
        function draw(r) {
          var h = '';
          if (!r.expenses.length && !r.handovers.length) h = '<div class="empty">Nothing is waiting for approval.</div>';
          if (r.expenses.length) h += '<div class="section-title">Expenses (' + r.expenses.length + ')</div>';
          r.expenses.forEach(function (x) {
            h += '<div class="card"><div class="row"><b>' + money(x.amount) + '</b><span class="space"></span><span class="muted small">' + esc(x.date) + '</span></div>' +
              '<div>' + esc(x.description) + '</div>' +
              '<div class="muted small">' + esc(x.category || 'No category') + ' · paid by ' + esc(x.paidBy) + '</div>' +
              (x.link ? '<div class="small" style="margin-top:4px"><a class="link" target="_blank" rel="noopener" href="' + esc(x.link) + '">🧾 Open receipt photo</a></div>'
                      : '<div class="small" style="margin-top:4px;color:var(--amber)">No receipt' + (x.reason ? ': ' + esc(x.reason) : '') + '</div>') +
              '<div class="muted small">Sent ' + esc(x.submitted) + '</div>' +
              btns('exp', x.id) + '</div>';
          });
          if (r.handovers.length) h += '<div class="section-title">Cash handovers (' + r.handovers.length + ')</div>';
          r.handovers.forEach(function (x) {
            h += '<div class="card"><div class="row"><b>' + money(x.amount) + '</b><span class="space"></span><span class="muted small">' + esc(x.date) + '</span></div>' +
              '<div>' + esc(x.from) + ' → ' + esc(x.to) + '</div>' +
              (x.comment ? '<div class="muted small">' + esc(x.comment) + '</div>' : '') +
              '<div class="muted small">Entered by ' + esc(x.by) + ' · ' + esc(x.submitted) + '</div>' +
              btns('cash', x.id) + '</div>';
          });
          box.innerHTML = h;
          $all('[data-a]', box).forEach(function (b) {
            b.onclick = function () {
              var kind = b.dataset.k, id = b.dataset.id;
              var list = kind === 'cash' ? r.handovers : r.expenses;
              var x = list.filter(function (y) { return y.id === id; })[0];
              if (b.dataset.a === 'edit') return editMoneyForm(kind, x);
              if (b.dataset.a === 'del') {
                var what = kind === 'cash' ? 'cash handover ' + x.from + ' → ' + x.to : 'expense "' + x.description + '"';
                if (!confirm('Delete ' + what + ' (' + money(x.amount) + ') permanently?' +
                  (kind === 'exp' && x.link ? ' Its receipt photo goes to the Google Drive trash.' : ''))) return;
              }
              b.disabled = true;
              api(b.dataset.a === 'ok' ? 'approveMoney' : 'deleteMoney', { kind: kind, id: id }).then(function () {
                toast(b.dataset.a === 'ok' ? (kind === 'cash' ? 'Approved ✓ added to Cash Summary' : 'Approved ✓ added to Expenses') : 'Deleted');
                reload();
              }).catch(function (e) { b.disabled = false; toast(e.message, 4000); });
            };
          });
        }
        reload();
      });
  }

  function editMoneyForm(kind, x) {
    var m = state.money || {};
    var body;
    if (kind === 'cash') {
      var people = peopleList([x.from, x.to]);
      body = '<h3>Edit cash handover</h3>' +
        '<label>Date</label><input id="m-date" type="date" value="' + esc(x.date) + '">' +
        '<label>From</label><select id="m-from">' + people.map(function (p) { return opt(p, x.from); }).join('') + '</select>' +
        '<label>To</label><select id="m-to">' + people.map(function (p) { return opt(p, x.to); }).join('') + '</select>' +
        '<label>Amount (LKR)</label><input id="m-amt" type="number" inputmode="decimal" min="0" step="any" value="' + esc(x.amount) + '">' +
        '<label>Comment</label><input id="m-com" value="' + esc(x.comment) + '">';
    } else {
      var cats = (m.categories || []).slice();
      if (x.category && cats.indexOf(x.category) < 0) cats.unshift(x.category);
      body = '<h3>Edit expense</h3><div class="ro">Paid by <b>' + esc(x.paidBy) + '</b>' + (x.link ? ' · receipt photo attached' : '') + '</div>' +
        '<label>Date</label><input id="m-date" type="date" value="' + esc(x.date) + '">' +
        '<label>Amount (LKR)</label><input id="m-amt" type="number" inputmode="decimal" min="0" step="any" value="' + esc(x.amount) + '">' +
        '<label>Category</label><select id="m-cat">' + cats.map(function (c) { return opt(c, x.category); }).join('') + '</select>' +
        '<label>What was bought</label><input id="m-desc" value="' + esc(x.description) + '">' +
        (x.link ? '' : '<label>No-receipt reason</label><input id="m-reason" value="' + esc(x.reason) + '">');
    }
    openModal(body + '<div class="err" id="ferr"></div>' +
      '<div class="btns"><button class="btn ghost" id="cancel">Back</button><button class="btn" id="save">Save</button></div>',
      function (ov) {
        $('#cancel', ov).onclick = approveList;
        $('#save', ov).onclick = function () {
          var btn = this, err = $('#ferr', ov), data;
          if (kind === 'cash') {
            data = { date: $('#m-date', ov).value, from: $('#m-from', ov).value, to: $('#m-to', ov).value,
              amount: $('#m-amt', ov).value, comment: $('#m-com', ov).value.trim() };
            if (data.from === data.to) return (err.textContent = 'From and To must be different people.');
          } else {
            data = { date: $('#m-date', ov).value, amount: $('#m-amt', ov).value, category: $('#m-cat', ov).value,
              description: $('#m-desc', ov).value.trim() };
            var rs = $('#m-reason', ov); if (rs) data.reason = rs.value.trim();
            if (!data.description) return (err.textContent = 'Write what was bought.');
          }
          if (!(Number(data.amount) > 0)) return (err.textContent = 'Enter the amount.');
          btn.disabled = true; btn.textContent = 'Saving…';
          api('editMoney', { kind: kind, id: x.id, data: data }).then(function () {
            toast('Saved'); approveList();
          }).catch(function (e) { btn.disabled = false; btn.textContent = 'Save'; err.textContent = e.message; });
        };
      });
  }

  function limitsForm() {
    var team = (state.money && state.money.team) || [];
    if (!team.length) { toast('Loading…'); loadMoney().then(function () { if (state.money && state.money.team) limitsForm(); }); return; }
    openModal(
      '<h3>Monthly limits</h3><div class="muted small">How much each person may spend in one month. Leave empty for no limit.</div>' +
      team.map(function (t, i) {
        return '<label>' + esc(t.name) + ' · spent this month ' + money(t.spent) + '</label>' +
          '<input type="number" inputmode="decimal" min="0" step="any" data-i="' + i + '" value="' + (t.limit ? esc(t.limit) : '') + '" placeholder="No limit">';
      }).join('') +
      '<div class="err" id="ferr"></div>' +
      '<div class="btns"><button class="btn ghost" id="cancel">Cancel</button><button class="btn" id="save">Save limits</button></div>',
      function (ov) {
        $('#cancel', ov).onclick = closeModal;
        $('#save', ov).onclick = function () {
          var btn = this, limits = {};
          $all('input[data-i]', ov).forEach(function (inp) { limits[team[Number(inp.dataset.i)].name] = inp.value.trim(); });
          btn.disabled = true; btn.textContent = 'Saving…';
          api('setLimits', { limits: limits }).then(function () {
            closeModal(); toast('Limits saved'); loadMoney();
          }).catch(function (e) { btn.disabled = false; btn.textContent = 'Save limits'; $('#ferr', ov).textContent = e.message; });
        };
      });
  }

  // ======================================================
  // Start-up and auto-refresh
  // ======================================================
  function start() {
    if (!state.user || !state.user.role) return renderLogin(); if (state.user.role === 'packer') return loadPacker(); setTimeout(function () { flushOutbox(); loadMoney(); }, 0);
    if (!inDriverView()) {
      app.innerHTML = headerHtml('DQLS Admin') + '<main><div class="spinner">Loading orders…</div></main>'; askInvoice();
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
    if (state.user.role === 'packer') return loadPacker(); flushOutbox(); refreshMoneyIfOld(); if (!inDriverView()) loadAdmin();
    else flushQueue().then(loadDriver);
  }

  setInterval(autoRefresh, REFRESH_MS);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { autoRefresh(); askInvoice(); } });
  window.addEventListener('online', function () { if (state.user && state.user.role) flushOutbox();
    if (state.user && state.user.role && inDriverView()) flushQueue().then(loadDriver);
  });
  window.addEventListener('offline', function () {
    if (state.user && state.user.role && inDriverView() && !state.modalOpen) renderDriver(true);
  });

  var VAPID_PUB = 'BIaiZgtfnlEGMemAhmwwCLh-vedPzjLjXE7UkEFon4wvxmBTa8P5g8uboX_3bATC-AcFSj1KrGUGlGbyxII7AeI'; function pushB64(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var r = atob(s), a = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; } function pushCan() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; } function pushIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); } function pushStand() { return navigator.standalone === true || !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); } function pushKey(sub) { return sub.endpoint + '|' + (state.user && state.user.name); } function pushSave(sub, quiet) { return api('pushSubscribe', { sub: sub.toJSON() }).then(function () { try { localStorage.setItem('dqls_push', pushKey(sub)); } catch (e) {} if (!quiet) toast('Notifications are on ✓'); }); } function pushShow(on) { var b = document.getElementById('pushbtn'); if (!on) { if (b) b.parentNode.removeChild(b); return; } if (b) return; b = document.createElement('button'); b.id = 'pushbtn'; b.textContent = '🔔 Turn on notifications'; b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom));z-index:50;padding:12px 18px;border-radius:24px;border:0;background:#c0392b;color:#fff;font-weight:600;font-size:15px;box-shadow:0 4px 14px rgba(0,0,0,.3)'; b.onclick = pushOn; document.body.appendChild(b); } function pushOn() { if (pushIOS() && !pushStand()) { alert('iPhone: first add DQLS to the Home Screen. In Safari tap Share (square with arrow) → Add to Home Screen. Then open DQLS from the new icon and tap Turn on notifications there.'); return; } if (!pushCan()) { toast('This browser cannot show notifications', 4000); return; } Notification.requestPermission().then(function (p) { if (p !== 'granted') throw new Error('Notifications are blocked. Allow them for DQLS in phone Settings.'); return navigator.serviceWorker.ready; }).then(function (reg) { return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushB64(VAPID_PUB) }); }); }).then(function (sub) { return pushSave(sub); }).then(function () { pushShow(false); }).catch(function (e) { toast((e && e.message) || String(e), 5000); }); } var pushBusy = false; function pushTick() { if (pushBusy) return; if (!state.user) return pushShow(false); if (!pushCan()) return pushShow(pushIOS() && !pushStand()); if (Notification.permission === 'denied') return pushShow(false); pushBusy = true; navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (s) { if (s && Notification.permission === 'granted') { pushShow(false); var k = null; try { k = localStorage.getItem('dqls_push'); } catch (e) {} if (k !== pushKey(s)) return pushSave(s, true); } else pushShow(true); }).catch(function () {}).then(function () { pushBusy = false; }); } setInterval(pushTick, 4000); setTimeout(pushTick, 1500); if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }

  start();
})();
