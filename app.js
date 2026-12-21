// Учёба — задания с dl.nure.ua (Moodle), Gmail и заметки. Все данные живут в localStorage телефона.
(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('u.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('u.' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('u.' + k); } catch {} },
};
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => ymd(new Date());
const fmtD = s => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }); };
const fmtT = t => { const d = new Date(t); if (!t || isNaN(d)) return ''; const n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }); };
const htmlToText = h => { try { return (new DOMParser().parseFromString(h || '', 'text/html').body.textContent || '').replace(/\n{3,}/g, '\n\n').trim(); } catch { return ''; } };
const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };

let toastT;
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 3500); }

/* ================= state ================= */
const S = {
  manual: store.get('tasks', []),        // свои задания и задания из писем
  notes: store.get('notes', []),
  over: store.get('over', {}),           // ручные отметки для заданий Moodle {key: {done}}
  md: store.get('md', null),             // {url, token, name, userid}
  mdData: store.get('mdData', null),     // {courses, tasks, at}
  g: store.get('g', null),               // {token, exp, email}
  course: null, filter: 'open',
  mails: [], mailQ: 'in:inbox', mailPage: null,
};
const MD_DEFAULT = 'https://dl.nure.ua';
const saveManual = () => store.set('tasks', S.manual);
const saveNotes = () => store.set('notes', S.notes);

/* ================= navigation ================= */
const titles = { tasks: 'Задания', sched: 'Расписание', mail: 'Почта', notes: 'Заметки', acc: 'Аккаунты' };
function go(v) {
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  $('title').textContent = titles[v];
  $('sync').hidden = v !== 'tasks' && v !== 'mail';
  store.set('tab', v);
  if (v === 'mail' && !S.mails.length) loadMail(true);
  if (v === 'sched') loadSched();
  scrollTo(0, 0);
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => go(b.dataset.v));
$('sync').onclick = () => (store.get('tab', 'tasks') === 'mail' ? loadMail(true) : syncMoodle());

/* ================= bottom sheet ================= */
function openSheet(html) { $('panel').innerHTML = html; $('sheet').classList.add('on'); $('panel').scrollTop = 0; }
function closeSheet() { $('sheet').classList.remove('on'); $('panel').innerHTML = ''; }
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) closeSheet(); });
addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

/* ================= Moodle (dl.nure.ua) ================= */
function mdBase() { return (S.md?.url || store.get('mdUrl', MD_DEFAULT)).replace(/\/+$/, ''); }
function flat(obj, pre, out) {
  for (const [k, v] of Object.entries(obj)) {
    const key = pre ? `${pre}[${k}]` : k;
    if (v && typeof v === 'object') flat(v, key, out); else out.append(key, v);
  }
  return out;
}
async function ws(fn, params = {}, token = S.md?.token, base = mdBase()) {
  const body = flat(params, '', new URLSearchParams({ wstoken: token, wsfunction: fn, moodlewsrestformat: 'json' }));
  let r;
  try { r = await fetch(base + '/webservice/rest/server.php', { method: 'POST', body }); }
  catch { throw new Error('Нет связи с сайтом. Проверьте интернет.'); }
  if (r.headers.get('x-amzn-waf-action')) throw new Error('Сайт попросил проверку «я не робот». Откройте dl.nure.ua в Safari, пройдите её и попробуйте снова.');
  const txt = await r.text();
  let j; try { j = JSON.parse(txt); } catch { throw new Error('Сайт ответил не так, как ожидалось (код ' + r.status + ').'); }
  if (j && j.exception) {
    const e = new Error(j.errorcode === 'invalidtoken' ? 'Ключ не подходит или устарел. Подключите dl.nure.ua заново во вкладке «Аккаунты».' : (j.message || j.errorcode));
    e.code = j.errorcode; throw e;
  }
  return j;
}
async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k]); } catch { out[k] = null; } } }));
  return out;
}
const tsDay = ts => ts ? ymd(new Date(ts * 1000)) : '';
const fileLink = f => f.fileurl ? f.fileurl + (f.fileurl.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(S.md.token) : '';

async function syncMoodle() {
  if (!S.md) { $('tStatus').textContent = 'Подключите dl.nure.ua во вкладке «Аккаунты».'; return; }
  const btn = $('sync'); btn.disabled = true; btn.textContent = 'Загрузка…';
  try {
    const uidM = S.md.userid;
    $('tStatus').textContent = 'Получаю список предметов…';
    let courses;
    try {
      const r = await ws('core_course_get_enrolled_courses_by_timeline_classification', { classification: 'inprogress' });
      courses = r.courses || [];
    } catch (e) {
      if (e.code === 'invalidtoken') throw e;
      courses = await ws('core_enrol_get_users_courses', { userid: uidM });
    }
    courses = courses.map(c => ({ id: c.id, name: htmlToText(c.fullname || c.displayname || c.shortname), progress: (c.hasprogress || c.progress != null) && c.progress != null ? Math.round(c.progress) : null, url: c.viewurl || mdBase() + '/course/view.php?id=' + c.id }));
    const ids = courses.map(c => c.id);
    const cname = Object.fromEntries(courses.map(c => [c.id, c.name]));

    $('tStatus').textContent = 'Загружаю задания…';
    const [asg, quiz, comp] = await Promise.all([
      ids.length ? ws('mod_assign_get_assignments', { courseids: ids }).catch(() => ({ courses: [] })) : { courses: [] },
      ids.length ? ws('mod_quiz_get_quizzes_by_courses', { courseids: ids }).catch(() => ({ quizzes: [] })) : { quizzes: [] },
      pool(ids, 4, id => ws('core_completion_get_activities_completion_status', { courseid: id, userid: uidM })),
    ]);
    const doneCm = new Set();
    comp.forEach(c => (c?.statuses || []).forEach(s => { if (s.state === 1 || s.state === 2) doneCm.add(s.cmid); }));

    const tasks = [];
    for (const c of asg.courses || []) for (const a of c.assignments || []) {
      tasks.push({
        key: 'md-a-' + a.id, assignId: a.id, cmid: a.cmid, kind: 'Задание', title: htmlToText(a.name), course: cname[c.id] || htmlToText(c.fullname), courseId: c.id,
        due: tsDay(a.duedate), dueTs: a.duedate || 0, text: htmlToText(a.intro).slice(0, 4000),
        att: (a.introattachments || []).concat(a.introfiles || []).filter(f => f.filename && f.filename !== '.').map(f => ({ filename: f.filename, size: f.filesize, url: f.fileurl })),
        url: mdBase() + '/mod/assign/view.php?id=' + a.cmid, done: doneCm.has(a.cmid),
      });
    }
    for (const q of quiz.quizzes || []) {
      tasks.push({ key: 'md-q-' + q.id, cmid: q.coursemodule, kind: 'Тест', title: htmlToText(q.name), course: cname[q.course] || '', courseId: q.course, due: tsDay(q.timeclose), dueTs: q.timeclose || 0, text: htmlToText(q.intro).slice(0, 4000), att: [], url: mdBase() + '/mod/quiz/view.php?id=' + q.coursemodule, done: doneCm.has(q.coursemodule) });
    }

    // Статус сдачи для заданий, которые ещё не отмечены выполненными
    const pending = tasks.filter(t => t.assignId && !t.done);
    let n = 0;
    await pool(pending, 4, async t => {
      const r = await ws('mod_assign_get_submission_status', { assignid: t.assignId });
      $('tStatus').textContent = `Проверяю сдачу: ${++n} из ${pending.length}`;
      const sub = r?.lastattempt?.submission || r?.lastattempt?.teamsubmission;
      if (sub?.status === 'submitted') { t.done = true; t.status = 'Сдано'; }
      else if (sub?.status === 'draft') t.status = 'Черновик';
      if (r?.feedback?.gradefordisplay) { t.grade = htmlToText(r.feedback.gradefordisplay); t.done = true; }
    });

    S.mdData = { courses, tasks, at: Date.now() };
    store.set('mdData', S.mdData);
    $('tStatus').textContent = `Обновлено: ${courses.length} ${plural(courses.length, 'предмет', 'предмета', 'предметов')}, ${tasks.length} ${plural(tasks.length, 'задание', 'задания', 'заданий')}.`;
    render();
  } catch (e) {
    $('tStatus').textContent = e.message || String(e);
  }
  btn.disabled = false; btn.textContent = 'Обновить';
}

// Принимает обычный ключ или ссылку moodlemobile://token=BASE64 (подпись:::ключ:::доп.ключ)
function parseKey(raw) {
  let v = raw.trim().replace(/\s+/g, '');
  if (/^[a-f0-9]{20,64}$/i.test(v)) return v;
  const m = /token=([A-Za-z0-9+/=_%-]+)/.exec(v);
  if (m) v = decodeURIComponent(m[1]);
  try {
    const parts = atob(v.replace(/-/g, '+').replace(/_/g, '/')).split(':::');
    if (parts[1] && /^[a-f0-9]{20,64}$/i.test(parts[1])) return parts[1];
  } catch {}
  return '';
}
const LAUNCH = () => mdBase() + '/admin/tool/mobile/launch.php?service=moodle_mobile_app&passport=' + Math.floor(Math.random() * 1e9) + '&urlscheme=moodlemobile';
async function mdConnect() {
  const token = parseKey($('mdKey').value);
  const url = ($('mdUrl').value.trim() || MD_DEFAULT).replace(/\/+$/, '');
  if (!token) { toast('Не похоже на ключ. Вставьте ключ целиком или всю ссылку moodlemobile://token=…'); return; }
  const b = $('mdConnect'); b.disabled = true; b.textContent = 'Проверяю…';
  try {
    const info = await ws('core_webservice_get_site_info', {}, token, url);
    S.md = { url, token, userid: info.userid, name: info.fullname, site: info.sitename };
    store.set('md', S.md); store.set('mdUrl', url);
    $('mdKey').value = '';
    renderAcc(); toast('dl.nure.ua подключён');
    go('tasks'); syncMoodle();
  } catch (e) { toast(e.message); }
  b.disabled = false; b.textContent = 'Подключить';
}
$('mdConnect').onclick = mdConnect;
$('mdLogout').onclick = () => {
  if (!confirm('Выйти из dl.nure.ua? Задания с сайта пропадут из приложения (свои задания и заметки останутся).')) return;
  S.md = null; S.mdData = null; store.del('md'); store.del('mdData'); renderAcc(); render(); toast('Вы вышли из dl.nure.ua');
};
$('mdUrl').value = store.get('mdUrl', MD_DEFAULT);
$('mdUrl').addEventListener('change', () => {
  const u = $('mdUrl').value.trim() || MD_DEFAULT; store.set('mdUrl', u);
  $('mdOpen').href = u.replace(/\/+$/, '') + '/user/managetoken.php';
});
$('mdOpen').href = mdBase() + '/user/managetoken.php';
$('mdLaunch').textContent = LAUNCH();
$('copyLaunch').onclick = async () => { try { await navigator.clipboard.writeText($('mdLaunch').textContent); toast('Ссылка скопирована'); } catch { toast('Не удалось скопировать — выделите ссылку вручную'); } };

/* ================= Gmail (Google OAuth в браузере) ================= */
const G_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const redirectUri = () => location.origin + location.pathname;
$('redir').textContent = redirectUri();
$('copyRedir').onclick = async () => { try { await navigator.clipboard.writeText(redirectUri()); toast('Скопировано'); } catch { toast('Не удалось скопировать'); } };
$('gCid').value = store.get('gcid', '');
$('gCid').addEventListener('change', () => store.set('gcid', $('gCid').value.trim()));

function gLogin(prompt, hint) {
  const cid = store.get('gcid', '').trim();
  if (!cid) { go('acc'); $('gSetup').open = true; toast('Сначала вставьте Client ID (один раз).'); return; }
  const state = uid(); sessionStorage.setItem('gstate', state);
  const p = new URLSearchParams({ client_id: cid, redirect_uri: redirectUri(), response_type: 'token', scope: G_SCOPE, include_granted_scopes: 'true', state, prompt });
  if (hint) p.set('login_hint', hint);
  location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + p;
}
function handleRedirect() {
  if (!location.hash.includes('state=')) return;
  const h = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  if (h.get('state') !== sessionStorage.getItem('gstate')) return;
  sessionStorage.removeItem('gstate');
  if (h.get('error')) {
    if (h.get('error') !== 'interaction_required' && h.get('error') !== 'login_required') toast('Google: ' + h.get('error'));
    return;
  }
  const tok = h.get('access_token');
  if (tok) {
    S.g = { token: tok, exp: Date.now() + (+h.get('expires_in') || 3600) * 1000 - 60000, email: S.g?.email };
    store.set('g', S.g);
    gfetch('profile').then(p => { S.g.email = p.emailAddress; store.set('g', S.g); renderAcc(); }).catch(() => {});
  }
}
const gValid = () => S.g?.token && S.g.exp > Date.now();
async function gfetch(path, opt) {
  if (!gValid()) { const e = new Error('auth'); e.code = 'auth'; throw e; }
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/' + path, { headers: { Authorization: 'Bearer ' + S.g.token }, ...opt });
  if (r.status === 401) { S.g.exp = 0; store.set('g', S.g); const e = new Error('auth'); e.code = 'auth'; throw e; }
  if (!r.ok) throw new Error('Gmail: ошибка ' + r.status);
  return r.json();
}
$('gLogin').onclick = () => gLogin('select_account consent');
$('gSwitch').onclick = () => gLogin('select_account consent');
$('gLogout').onclick = async () => {
  const t = S.g?.token;
  S.g = null; store.del('g'); S.mails = []; renderMail(); renderAcc();
  if (t) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t), { method: 'POST' }).catch(() => {});
  toast('Вы вышли из Gmail');
};

/* ---------- mail list ---------- */
const hdr = (m, n) => (m.payload?.headers || []).find(h => h.name.toLowerCase() === n)?.value || '';
const cleanFrom = f => (f || '').replace(/<[^>]*>/g, '').replace(/"/g, '').trim() || f || '';
async function loadMail(reset) {
  if (!S.g) { $('mStatus').innerHTML = 'Войдите в Gmail, чтобы видеть письма. <button class="btn sm" type="button" id="mLogin">Войти через Google</button>'; $('mLogin').onclick = () => gLogin('select_account consent'); return; }
  if (!gValid()) {
    // Тихо продлеваем вход: Google вернёт новый ключ без вопросов, если вы уже вошли
    if (!sessionStorage.getItem('gsilent')) { sessionStorage.setItem('gsilent', 1); gLogin('none', S.g.email); return; }
    $('mStatus').innerHTML = 'Вход в Google истёк. <button class="btn sm" type="button" id="mLogin">Войти снова</button>'; $('mLogin').onclick = () => gLogin('select_account', S.g.email); return;
  }
  sessionStorage.removeItem('gsilent');
  if (reset) { S.mails = []; S.mailPage = null; }
  $('mStatus').textContent = 'Загружаю письма…';
  try {
    const p = new URLSearchParams({ q: S.mailQ, maxResults: 20 });
    if (!reset && S.mailPage) p.set('pageToken', S.mailPage);
    const r = await gfetch('messages?' + p);
    const items = await pool(r.messages || [], 6, m => gfetch(`messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`));
    S.mails = S.mails.concat(items.filter(Boolean).map(m => ({ id: m.id, threadId: m.threadId, from: cleanFrom(hdr(m, 'from')), subject: hdr(m, 'subject') || '(без темы)', date: +m.internalDate, snippet: htmlToText(m.snippet), unread: (m.labelIds || []).includes('UNREAD') })));
    S.mailPage = r.nextPageToken || null;
    $('mMore').hidden = !S.mailPage;
    $('mStatus').textContent = S.mails.length ? (S.g.email || '') : 'Писем не найдено.';
    renderMail();
  } catch (e) {
    if (e.code === 'auth') return loadMail(reset);
    $('mStatus').textContent = e.message;
  }
}
function renderMail() {
  $('mails').innerHTML = S.mails.map((m, i) => `<button type="button" class="mail" data-m="${i}"><div class="from"><span>${m.unread ? '● ' : ''}${esc(m.from)}</span><span>${esc(fmtT(m.date))}</span></div><div class="subj">${esc(m.subject)}</div><div class="snip">${esc(m.snippet)}</div></button>`).join('');
}
$('mails').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) mailSheet(S.mails[+b.dataset.m].id); });
$('mfilt').addEventListener('click', e => { const b = e.target.closest('[data-q]'); if (!b) return; S.mailQ = b.dataset.q; $('mq').value = ''; [...$('mfilt').children].forEach(x => x.classList.toggle('on', x === b)); loadMail(true); });
$('mGo').onclick = () => { const v = $('mq').value.trim(); if (v) { S.mailQ = v; [...$('mfilt').children].forEach(x => x.classList.remove('on')); } loadMail(true); };
$('mq').addEventListener('keydown', e => { if (e.key === 'Enter') $('mGo').click(); });
$('mMore').onclick = () => loadMail(false);

/* ---------- one message ---------- */
function b64urlBytes(s) { const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
function parseMsg(m) {
  let html = '', text = ''; const att = [];
  const walk = p => {
    if (!p) return;
    if (p.filename && p.body?.attachmentId) att.push({ filename: p.filename, mimeType: p.mimeType, size: p.body.size, attId: p.body.attachmentId });
    else if (p.body?.data) { const s = new TextDecoder().decode(b64urlBytes(p.body.data)); if (p.mimeType === 'text/html' && !html) html = s; else if (p.mimeType === 'text/plain' && !text) text = s; }
    (p.parts || []).forEach(walk);
  };
  walk(m.payload);
  return { id: m.id, threadId: m.threadId, subject: hdr(m, 'subject') || '(без темы)', from: cleanFrom(hdr(m, 'from')), date: +m.internalDate, html, text, att };
}
async function mailSheet(id) {
  openSheet(`<div class="ph"><h3>Письмо</h3><button class="btn sm" type="button" id="x">Закрыть</button></div><div class="status">Открываю…</div>`);
  $('x').onclick = closeSheet;
  let m;
  try { m = parseMsg(await gfetch(`messages/${id}?format=full`)); }
  catch (e) { const st = $('panel').querySelector('.status'); if (st) st.textContent = e.code === 'auth' ? 'Вход в Google истёк — откройте вкладку «Почта» ещё раз.' : e.message; return; }
  if (!$('sheet').classList.contains('on')) return;
  openSheet(`<div class="ph"><h3>${esc(m.subject)}</h3><button class="btn sm" type="button" id="x">Закрыть</button></div>
    <div class="meta">${esc(m.from)} · ${esc(fmtT(m.date))}</div>
    <div id="mbody"></div>
    ${m.att.length ? `<label>Вложения</label><div id="atts">${m.att.map((a, i) => attRow(a.filename, a.size, `data-g="${i}"`)).join('')}</div>` : ''}
    <div class="row pad"><button class="btn pri" type="button" id="mk">Сделать заданием</button><a class="btn" href="https://mail.google.com/mail/u/0/#all/${encodeURIComponent(m.threadId)}" target="_blank" rel="noopener">Открыть в Gmail</a></div>`);
  $('x').onclick = closeSheet;
  showBody($('mbody'), m);
  if ($('atts')) $('atts').onclick = e => { const b = e.target.closest('[data-g]'); if (b) openGmailAtt(m.id, m.att[+b.dataset.g], b); };
  $('mk').onclick = () => {
    const ex = S.manual.find(t => t.msgId === m.id);
    if (ex) { taskSheet(ex.key); return; }
    const t = { key: 'my-' + uid(), src: 'mail', title: m.subject, course: '', due: '', done: false, text: (m.text || htmlToText(m.html)).slice(0, 4000), att: m.att.map(a => ({ ...a, msgId: m.id })), msgId: m.id, from: m.from, created: Date.now() };
    S.manual.push(t); saveManual(); render(); go('tasks'); taskSheet(t.key);
  };
}
function showBody(box, m) {
  if (m.html && window.DOMPurify) {
    const wrap = document.createElement('div'); wrap.className = 'mailwrap';
    const host = document.createElement('div'); host.className = 'mailhost'; wrap.append(host); box.append(wrap);
    const root = host.attachShadow({ mode: 'open' });
    const dom = DOMPurify.sanitize(m.html, { WHOLE_DOCUMENT: true, RETURN_DOM: true, FORBID_TAGS: ['form', 'input', 'button', 'select', 'textarea'] });
    dom.querySelectorAll('a[href]').forEach(a => { if (!/^https?:\/\//.test(a.getAttribute('href'))) a.removeAttribute('href'); else { a.target = '_blank'; a.rel = 'noopener'; } });
    const st = document.createElement('style');
    st.textContent = 'html{background:#fff;color:#000;font:15px/1.45 system-ui,sans-serif;padding:12px}img{max-width:100%;height:auto}table{max-width:100%}';
    root.append(st, dom);
  } else {
    const p = document.createElement('div'); p.className = 'plain'; p.textContent = (m.text || htmlToText(m.html)).trim() || '(пустое письмо)'; box.append(p);
  }
}
function attRow(name, size, attr) {
  return `<div class="att"><div class="grow"><span>${esc(name)}</span>${size ? `<div class="meta">${Math.max(1, Math.round(size / 1024))} КБ</div>` : ''}</div><button class="btn sm" type="button" ${attr}>Открыть</button></div>`;
}
async function openGmailAtt(msgId, a, btn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Загрузка…';
  try {
    const r = await gfetch(`messages/${msgId}/attachments/${a.attId}`);
    const file = new File([b64urlBytes(r.data)], a.filename, { type: a.mimeType || 'application/octet-stream' });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }).catch(() => {}); }
    else { const u = URL.createObjectURL(file); const l = document.createElement('a'); l.href = u; l.download = a.filename; l.target = '_blank'; l.click(); }
  } catch (e) { toast(e.code === 'auth' ? 'Войдите в Gmail заново' : 'Не удалось открыть файл'); }
  btn.disabled = false; btn.textContent = old;
}


/* ================= расписание (cist.nure.ua через schedule/*.json) ================= */
const KIND = { 'Лк': 'Лекция', 'Пз': 'Практика', 'Лб': 'Лабораторная', 'Конс': 'Консультация', 'Зал': 'Зачёт', 'ЕкзУ': 'Экзамен', 'ЕкзП': 'Экзамен', 'Екз': 'Экзамен', 'ІспКомб': 'Экзамен', 'Зач': 'Зачёт' };
const kindName = t => { const u = t.startsWith('У.'); const k = KIND[u ? t.slice(2) : t] || t; return u ? 'Установочная: ' + k.toLowerCase() : k; };
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const SC = { index: null, data: null, day: today(), groups: null };
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const monday = s => { const d = parseYmd(s); return addDays(s, -((d.getDay() + 6) % 7)); };

async function getJSON(path) { const r = await fetch(path, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); }
const normG = s => (s || '').toLowerCase().replace(/[\s\u2010-\u2015]/g, '').replace(/i/g, 'і');

// Ищет название группы (например «ІТУз-26-1») в профиле и группах dl.nure.ua
async function detectGroup() {
  if (!S.md) return null;
  const names = new Map((SC.groups || []).map(g => [normG(g.name), g.name]));
  const found = text => { for (const m of String(text || '').matchAll(/[A-Za-zА-ЯІЇЄҐа-яіїєґ']{1,10}-\d{2}-\d{1,2}/g)) { const n = names.get(normG(m[0])); if (n) return n; } return null; };
  try {
    const u = (await ws('core_user_get_users_by_field', { field: 'id', values: [S.md.userid] }))[0] || {};
    const hit = found([u.department, u.institution, u.description, ...(u.customfields || []).map(f => f.value)].join(' '));
    if (hit) return hit;
  } catch {}
  for (const c of (S.mdData?.courses || []).slice(0, 15)) {
    try { const r = await ws('core_group_get_course_user_groups', { courseid: c.id, userid: S.md.userid }); const hit = found((r.groups || []).map(g => g.name).join(' ')); if (hit) return hit; } catch {}
  }
  return found((S.mdData?.courses || []).map(c => c.name).join(' '));
}

async function loadSched() {
  try {
    if (!SC.index) {
      SC.index = await getJSON('schedule/index.json');
      SC.groups = await getJSON('schedule/groups.json').catch(() => []);
    }
  } catch { $('sStatus').textContent = 'Не удалось загрузить расписание. Проверьте интернет.'; return; }
  let pick = store.get('group', null);
  if (!pick && !SC.detecting && S.md) {
    SC.detecting = true;
    $('sStatus').textContent = 'Определяю вашу группу по dl.nure.ua…';
    const g = await detectGroup();
    if (g) { pick = g; store.set('group', g); store.set('groupAuto', true); }
  }
  const opts = SC.index.map(g => g.name);
  if (pick && !opts.includes(pick)) opts.unshift(pick);
  pick = pick || SC.index[0]?.name;
  $('grp').innerHTML = opts.map(n => `<option${n === pick ? ' selected' : ''}>${esc(n)}</option>`).join('');
  const entry = SC.index.find(g => g.name === pick);
  if (!entry) { SC.data = null; drawSched(); $('sStatus').textContent = `Расписание группы ${pick} ещё не скачивается: добавьте её строкой в файл schedule/groups.txt в репозитории — через несколько минут оно появится.`; return; }
  if (SC.data?.group !== pick) {
    $('sStatus').textContent = 'Загружаю расписание…';
    try { SC.data = await getJSON('schedule/' + entry.file); }
    catch { $('sStatus').textContent = 'Не удалось загрузить расписание. Проверьте интернет.'; return; }
  }
  $('sStatus').textContent = (store.get('groupAuto', false) && store.get('group') === pick ? 'Группа определена по dl.nure.ua · ' : '') + 'обновлено ' + fmtT(Date.parse(SC.data.updated));
  drawSched();
}
function drawSched() {
  const ev = SC.data?.events || [];
  const has = new Set(ev.map(e => e.d));
  const mon = monday(SC.day); const td = today();
  $('days').innerHTML = WD.map((w, i) => { const d = addDays(mon, i); return `<button type="button" class="day${d === SC.day ? ' sel' : ''}${d === td ? ' now' : ''}${has.has(d) ? ' has' : ''}" data-d="${d}">${w}<b>${parseYmd(d).getDate()}</b></button>`; }).join('');
  const dt = parseYmd(SC.day);
  $('dayHead').textContent = dt.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, c => c.toUpperCase());
  const list = ev.filter(e => e.d === SC.day);
  if (!SC.data) { $('pairs').innerHTML = ''; return; }
  if (!list.length) {
    const next = ev.find(e => e.d > SC.day);
    $('pairs').innerHTML = `<div class="empty">Занятий нет.${next ? `<div class="row pad" style="justify-content:center"><button class="btn" type="button" data-d="${next.d}">Ближайшие: ${esc(fmtD(next.d))}</button></div>` : ''}</div>`;
    return;
  }
  const now = new Date(); const hm = pad(now.getHours()) + ':' + pad(now.getMinutes());
  $('pairs').innerHTML = list.map(e => {
    const s = SC.data.subjects[e.subj] || {}; const t = (s.teachers || {})[e.type] || '';
    const live = SC.day === td && e.s <= hm && hm < e.e; const past = SC.day < td || (SC.day === td && e.e <= hm);
    const exam = /Екз|Зал|Зач|Isp|Ісп/.test(e.type);
    return `<div class="pair${live ? ' live' : ''}${past ? ' past' : ''}"><div class="tm">${esc(e.s)}<span>${esc(e.e)}</span></div><div><div class="t">${esc(s.name || e.subj)}</div><div class="meta"><span class="kind${exam ? ' exam' : ''}">${esc(kindName(e.type))}</span>${e.room === 'DL' ? 'дистанционно' : 'ауд. ' + esc(e.room)}${t ? ' · <span class="nw">' + esc(t) + '</span>' : ''}</div>${live ? '<div class="meta late">Идёт сейчас</div>' : ''}</div></div>`;
  }).join('');
}
$('days').addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (b) { SC.day = b.dataset.d; drawSched(); } });
$('pairs').addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (b) { SC.day = b.dataset.d; drawSched(); } });
$('wPrev').onclick = () => { SC.day = addDays(SC.day, -7); drawSched(); };
$('wNext').onclick = () => { SC.day = addDays(SC.day, 7); drawSched(); };
$('today').onclick = () => { SC.day = today(); drawSched(); };
$('grp').onchange = () => { store.set('group', $('grp').value); store.set('groupAuto', false); loadSched(); };

/* ================= tasks ================= */
function allTasks() {
  const md = (S.mdData?.tasks || []).map(t => { const o = S.over[t.key]; return o && 'done' in o ? { ...t, done: o.done, manualMark: true } : t; });
  return md.concat(S.manual.map(t => ({ ...t, src: t.src || 'my' })));
}
const stats = l => { const d = l.filter(t => t.done).length; return { d, n: l.length, p: l.length ? Math.round(d * 100 / l.length) : 0 }; };
function render() { renderTasks(); renderNotes(); }
function renderTasks() {
  const tasks = allTasks();
  const prog = Object.fromEntries((S.mdData?.courses || []).filter(c => c.progress != null).map(c => [c.name, c.progress]));
  const by = {};
  (S.mdData?.courses || []).forEach(c => by[c.name] = []);
  tasks.forEach(t => (by[t.course || 'Без предмета'] ??= []).push(t));
  const pct = n => prog[n] ?? stats(by[n]).p;
  const names = Object.keys(by).filter(n => by[n].length || prog[n] != null).sort((a, b) => pct(a) - pct(b) || a.localeCompare(b, 'ru'));
  if (S.course && !by[S.course]) S.course = null;
  const scope = S.course ? by[S.course] : tasks;
  const st = stats(scope);
  const heroP = S.course ? pct(S.course) : st.p;
  $('heroLbl').textContent = S.course ? S.course : 'Выполнено по всем предметам';
  $('heroPct').textContent = heroP + '%';
  $('heroBar').style.width = heroP + '%';
  $('heroCount').textContent = st.n ? `Сделано ${st.d} из ${st.n}` + (S.course && prog[S.course] != null ? ' · процент — по данным dl.nure.ua' : '') : (S.md ? 'Нажмите «Обновить»' : 'Подключите dl.nure.ua во вкладке «Аккаунты»');
  $('courses').innerHTML = names.map(n => {
    const s = stats(by[n]); const p = pct(n); const left = s.n - s.d;
    return `<button type="button" class="course${S.course === n ? ' sel' : ''}" data-c="${esc(n)}"><div class="top"><span>${esc(n)}</span><span class="pct">${p}%</span></div><div class="bar"><i style="width:${p}%"></i></div><small>${s.n ? (left ? `Осталось ${left} из ${s.n}` : `Всё сдано · ${s.n}`) : 'Заданий с дедлайном нет'}</small></button>`;
  }).join('');
  $('listHead').textContent = S.course || 'Все задания';
  const td = today();
  const list = scope.filter(t => S.filter === 'all' || (S.filter === 'done') === !!t.done)
    .sort((a, b) => (a.done - b.done) || ((a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : 0) || (b.created || 0) - (a.created || 0));
  $('tasks').innerHTML = list.length ? list.map(t => {
    const late = !t.done && t.due && t.due < td; const n = (t.att || []).length;
    return `<div class="item${t.done ? ' done' : ''}"><button type="button" class="chk${t.done ? ' on' : ''}" data-done="${esc(t.key)}" aria-label="${t.done ? 'Отметить несделанным' : 'Отметить сделанным'}"></button>
      <div class="body" data-open="${esc(t.key)}" role="button" tabindex="0"><div class="t">${esc(t.title)}${t.kind === 'Тест' ? '<span class="src">тест</span>' : ''}${t.src === 'my' ? '<span class="src">своё</span>' : t.src === 'mail' ? '<span class="src">из почты</span>' : ''}</div>
      <div class="meta">${S.course ? '' : esc(t.course || 'Без предмета') + ' · '}${t.due ? `<span class="${late ? 'late' : ''}">${late ? 'Просрочено · ' : 'До '}${esc(fmtD(t.due))}</span>` : 'Без срока'}${t.status ? ' · ' + esc(t.status) : ''}${t.grade ? ' · оценка ' + esc(t.grade) : ''}</div>
      ${n ? `<div class="meta">📎 ${n} ${plural(n, 'файл', 'файла', 'файлов')}</div>` : ''}</div></div>`;
  }).join('') : `<div class="empty">${S.filter === 'open' && scope.length ? 'Всё сделано — можно отдохнуть.' : 'Здесь пока пусто.'}</div>`;
  if (S.mdData?.at && !$('tStatus').textContent) $('tStatus').textContent = 'Обновлено ' + fmtT(S.mdData.at);
}
function toggleDone(key) {
  const m = S.manual.find(t => t.key === key);
  if (m) { m.done = !m.done; saveManual(); }
  else { const t = allTasks().find(x => x.key === key); if (!t) return; S.over[key] = { done: !t.done }; store.set('over', S.over); }
  render();
}
$('courses').addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (!b) return; S.course = S.course === b.dataset.c ? null : b.dataset.c; renderTasks(); });
$('filt').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (!b) return; S.filter = b.dataset.f; [...$('filt').children].forEach(x => x.classList.toggle('on', x === b)); renderTasks(); });
$('tasks').addEventListener('click', e => {
  const c = e.target.closest('[data-done]'); if (c) { toggleDone(c.dataset.done); return; }
  const o = e.target.closest('[data-open]'); if (o) taskSheet(o.dataset.open);
});
$('tasks').addEventListener('keydown', e => { if (e.key === 'Enter') { const o = e.target.closest('[data-open]'); if (o) taskSheet(o.dataset.open); } });
$('addTask').onclick = () => taskSheet(null);

function taskSheet(key) {
  const isNew = !key;
  const t = isNew ? { key: 'my-' + uid(), src: 'my', title: '', course: S.course || '', due: '', done: false, text: '', att: [], created: Date.now() } : allTasks().find(x => x.key === key);
  if (!t) return;
  const own = t.src === 'my' || t.src === 'mail';
  const courses = [...new Set(allTasks().map(x => x.course).filter(Boolean))];
  const attHtml = (t.att || []).map((a, i) => a.url
    ? `<div class="att"><div class="grow"><span>${esc(a.filename)}</span>${a.size ? `<div class="meta">${Math.max(1, Math.round(a.size / 1024))} КБ</div>` : ''}</div><a class="btn sm" href="${esc(fileLink(a))}" target="_blank" rel="noopener">Открыть</a></div>`
    : attRow(a.filename, a.size, `data-g="${i}"`)).join('');
  if (own) {
    openSheet(`<div class="ph"><h3>${isNew ? 'Новое задание' : 'Задание'}</h3><button class="btn sm" type="button" id="x">Закрыть</button></div>
      <label for="f-title">Название</label><input type="text" id="f-title" value="${esc(t.title)}">
      <label for="f-course">Предмет</label><input type="text" id="f-course" list="cl" value="${esc(t.course)}"><datalist id="cl">${courses.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
      <label for="f-due">Срок сдачи</label><input type="date" id="f-due" value="${esc(t.due)}">
      <label for="f-text">Описание</label><textarea id="f-text">${esc(t.text)}</textarea>
      ${attHtml ? `<label>Файлы</label><div id="atts">${attHtml}</div>` : ''}
      ${t.msgId ? `<div class="row pad"><button class="btn sm" type="button" id="openMail">Открыть письмо</button></div>` : ''}
      <div class="row pad"><button class="btn pri" type="button" id="ok">Сохранить</button>${isNew ? '' : `<button class="btn" type="button" id="tg">${t.done ? 'Не сделано' : 'Сделано'}</button><button class="btn" type="button" id="rm">Удалить</button>`}</div>`);
    const val = () => ({ ...t, title: $('f-title').value.trim() || 'Без названия', course: $('f-course').value.trim(), due: $('f-due').value, text: $('f-text').value });
    const put = v => { const i = S.manual.findIndex(x => x.key === v.key); const clean = { ...v }; delete clean.manualMark; if (i < 0) S.manual.push(clean); else S.manual[i] = clean; saveManual(); render(); closeSheet(); };
    $('ok').onclick = () => put(val());
    if ($('tg')) $('tg').onclick = () => put({ ...val(), done: !t.done });
    if ($('rm')) $('rm').onclick = () => { if (confirm('Удалить задание?')) { S.manual = S.manual.filter(x => x.key !== t.key); saveManual(); render(); closeSheet(); } };
    if ($('openMail')) $('openMail').onclick = () => mailSheet(t.msgId);
  } else {
    openSheet(`<div class="ph"><h3>${esc(t.title)}</h3><button class="btn sm" type="button" id="x">Закрыть</button></div>
      <div class="meta">${esc(t.kind)} · ${esc(t.course)}${t.due ? ' · до ' + esc(fmtD(t.due)) + (t.dueTs ? ', ' + new Date(t.dueTs * 1000).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '') : ''}</div>
      <p class="meta">${t.done ? (t.manualMark ? 'Отмечено вами как сделанное' : 'Сдано') : 'Не сдано'}${t.status ? ' · ' + esc(t.status) : ''}${t.grade ? ' · оценка: ' + esc(t.grade) : ''}</p>
      ${t.text ? `<div class="plain">${esc(t.text)}</div>` : ''}
      ${attHtml ? `<label>Файлы к заданию</label><div id="atts">${attHtml}</div>` : ''}
      <div class="row pad"><a class="btn pri" href="${esc(t.url)}" target="_blank" rel="noopener">Открыть на dl.nure.ua</a><button class="btn" type="button" id="tg">${t.done ? 'Отметить несделанным' : 'Отметить сделанным'}</button></div>
      ${t.manualMark ? '<div class="row"><button class="btn sm" type="button" id="reset">Вернуть статус с сайта</button></div>' : ''}`);
    $('tg').onclick = () => { toggleDone(t.key); closeSheet(); };
    if ($('reset')) $('reset').onclick = () => { delete S.over[t.key]; store.set('over', S.over); render(); closeSheet(); };
  }
  $('x').onclick = closeSheet;
  if ($('atts')) $('atts').onclick = e => { const b = e.target.closest('[data-g]'); if (b) { const a = t.att[+b.dataset.g]; openGmailAtt(a.msgId || t.msgId, a, b); } };
}

/* ================= notes ================= */
function renderNotes() {
  const q = $('nq').value.trim().toLowerCase();
  const list = S.notes.filter(n => !q || (n.title + ' ' + n.text + ' ' + (n.course || '')).toLowerCase().includes(q))
    .sort((a, b) => (b.pin | 0) - (a.pin | 0) || (b.updated || 0) - (a.updated || 0));
  $('notes').innerHTML = list.length ? list.map(n => `<button type="button" class="note" data-n="${esc(n.id)}"><div class="nt">${n.pin ? '📌 ' : ''}${esc(n.title || 'Без названия')}</div><div class="meta">${n.course ? `<span class="tag">${esc(n.course)}</span>` : ''}${esc(fmtT(n.updated))}</div><div class="nb">${esc(n.text)}</div></button>`).join('')
    : `<div class="empty">${q ? 'Ничего не найдено.' : 'Здесь будут ваши заметки: формулы, идеи, что спросить у преподавателя.'}</div>`;
}
$('nq').addEventListener('input', renderNotes);
$('addNote').onclick = () => noteSheet(null);
$('notes').addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (b) noteSheet(b.dataset.n); });
function noteSheet(id) {
  const n = id ? S.notes.find(x => x.id === id) : { id: uid(), title: '', text: '', course: '', pin: false };
  if (!n) return;
  const courses = [...new Set(allTasks().map(x => x.course).concat(S.notes.map(x => x.course)).filter(Boolean))];
  const dk = 'draft.' + n.id; const dr = store.get(dk, null);
  openSheet(`<div class="ph"><h3>${id ? 'Заметка' : 'Новая заметка'}</h3><button class="btn sm" type="button" id="x">Закрыть</button></div>
    <label for="n-title">Заголовок</label><input type="text" id="n-title" value="${esc(dr?.title ?? n.title)}">
    <label for="n-course">Предмет (необязательно)</label><input type="text" id="n-course" list="ncl" value="${esc(dr?.course ?? n.course)}"><datalist id="ncl">${courses.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
    <label for="n-text">Текст</label><textarea id="n-text" style="min-height:240px">${esc(dr?.text ?? n.text)}</textarea>
    <div class="row pad"><button class="btn pri" type="button" id="ok">Сохранить</button><button class="btn" type="button" id="pin">${n.pin ? 'Открепить' : 'Закрепить'}</button>${id ? '<button class="btn" type="button" id="rm">Удалить</button>' : ''}</div>`);
  const val = () => ({ ...n, title: $('n-title').value.trim(), course: $('n-course').value.trim(), text: $('n-text').value, updated: Date.now() });
  $('panel').addEventListener('input', () => store.set(dk, { title: $('n-title').value, course: $('n-course').value, text: $('n-text').value }));
  const put = v => { if (v.title || v.text.trim()) { const i = S.notes.findIndex(x => x.id === v.id); if (i < 0) S.notes.push(v); else S.notes[i] = v; saveNotes(); } store.del(dk); renderNotes(); closeSheet(); };
  $('x').onclick = closeSheet;
  $('ok').onclick = () => put(val());
  $('pin').onclick = () => put({ ...val(), pin: !n.pin });
  if ($('rm')) $('rm').onclick = () => { if (confirm('Удалить заметку?')) { S.notes = S.notes.filter(x => x.id !== n.id); saveNotes(); store.del(dk); renderNotes(); closeSheet(); } };
}

/* ================= accounts & backup ================= */
function renderAcc() {
  $('mdState').textContent = S.md ? `Подключено: ${S.md.name || ''} · ${S.md.url.replace(/^https?:\/\//, '')}` : 'Не подключено';
  $('mdOut').hidden = !!S.md; $('mdIn').hidden = !S.md;
  $('gState').textContent = S.g ? 'Подключено: ' + (S.g.email || 'аккаунт Google') : 'Не подключено';
  $('gLogin').hidden = !!S.g; $('gSwitch').hidden = !S.g; $('gLogout').hidden = !S.g;
  if (!store.get('gcid', '')) $('gSetup').open = true;
}
$('exp').onclick = async () => {
  const data = JSON.stringify({ tasks: S.manual, notes: S.notes, over: S.over });
  try { await navigator.clipboard.writeText(data); toast('Резервная копия скопирована — сохраните её, например, в Заметки iPhone.'); }
  catch { openSheet(`<div class="ph"><h3>Резервная копия</h3><button class="btn sm" type="button" id="x">Закрыть</button></div><textarea readonly>${esc(data)}</textarea>`); $('x').onclick = closeSheet; }
};
$('imp').onclick = () => {
  openSheet(`<div class="ph"><h3>Восстановить</h3><button class="btn sm" type="button" id="x">Закрыть</button></div><label for="impT">Вставьте резервную копию</label><textarea id="impT"></textarea><div class="row pad"><button class="btn pri" type="button" id="impOk">Восстановить</button></div>`);
  $('x').onclick = closeSheet;
  $('impOk').onclick = () => {
    try { const d = JSON.parse($('impT').value); if (!Array.isArray(d.notes) || !Array.isArray(d.tasks)) throw 0; S.manual = d.tasks; S.notes = d.notes; S.over = d.over || {}; saveManual(); saveNotes(); store.set('over', S.over); render(); closeSheet(); toast('Восстановлено'); }
    catch { toast('Это не похоже на резервную копию'); }
  };
};

/* ================= boot ================= */
handleRedirect();
render(); renderAcc();
go(store.get('tab', 'tasks'));
if (S.md && (!S.mdData || Date.now() - S.mdData.at > 30 * 60000)) syncMoodle();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
