import './styles.css';
import { t, lang, setLang } from './i18n.js';
import { S, go, render, setRender } from './state.js';
import * as api from './api.js';
import { DB, getCourse, prog } from './api.js';
import { toast, $ } from './ui.js';
import * as V from './views.js';
import { learnView, mountPlayer, stopPlayer, downloadCert } from './player.js';

/* ---------- render ---------- */
function paint() {
  stopPlayer();
  setLang(lang);
  const u = S.user;
  let main = '';
  if (S.fatal) main = `<div class="wrap"><div class="login"><div class="err">${S.fatal}</div></div></div>`;
  else if (S.loading) main = `<div class="wrap page"><div class="empty">${t('loading')}</div></div>`;
  else if (S.view === 'approve') main = V.approvalView();
  else if (S.view === 'signup') main = V.signupView();
  else if (S.view === 'signup-done') main = V.signupDoneView();
  else if (S.view === 'login' && !u) main = V.loginView();
  else if (!u) { S.view = 'home'; main = V.landing(); }
  else if (S.view === 'home') main = V.landing();
  else if (S.view === 'course') main = V.courseView();
  else if (S.view === 'learn' && u.role === 'student') main = learnView();
  else main = u.role === 'student' ? V.studentDash() : u.role === 'parent' ? V.parentDash() : V.staffDash();
  $('app').innerHTML = V.topbar() + main + (u && S.view !== 'approve' ? V.chatWidget() : '');
  if (S.view === 'learn' && u && !S.loading) mountPlayer();
}
setRender(paint);

const home = () => go({ view: S.user ? 'dash' : 'home' });
const firstTab = r => (r === 'student' ? 'my' : r === 'parent' ? 'child' : 'overview');
function scrollAll() { setTimeout(() => { const a = $('all'); a && a.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 30); }
const fail = e => { console.error(e); toast(t('errGeneric')); };
function refreshChatWidget(focusInput = false) {
  const widget = document.querySelector('.chat-widget');
  if (!widget) return;
  widget.outerHTML = V.chatWidget();
  const content = document.querySelector('.chat-content');
  if (content) content.scrollTop = content.scrollHeight;
  if (focusInput) $('chatInput')?.focus();
}
function trimChatHistory() {
  const tooLong = () => S.chatMessages.reduce((size, message) => size + message.text.length, 0) > 6000;
  while (S.chatMessages.length > 10 || tooLong() || S.chatMessages[0]?.role === 'assistant') {
    S.chatMessages.shift();
  }
}

/* ---------- auth ---------- */
async function enter(profile, child) {
  S.user = profile; S.child = child || null; S.loading = true; S.view = 'dash'; S.tab = firstTab(profile.role); paint();
  try { await api.loadAll(profile.role); } catch (e) { fail(e); }
  S.loading = false; paint();
}
async function doLogin(f) {
  const username = f.u.value.trim(), password = f.p.value, child = f.c ? f.c.value.trim().toLowerCase() : '';
  const bad = msg => { S.err = msg; paint(); };
  let authUser;
  try { authUser = await api.signIn(username, password); } catch (e) {
    const message = String(e.message).toLowerCase().includes('email not confirmed') ? t('awaitingApproval') : t('badLogin');
    return bad(message);
  }
  const profile = await api.myProfile(authUser.id);
  if (!profile) { await api.signOut(); return bad(t('badLogin') + ' [no profile row for this user]'); }
  if (profile.role !== S.role) { await api.signOut(); return bad(t('badLogin') + ' [this account is: ' + profile.role + ']'); }
  if (profile.role === 'parent') {
    if (!child) { await api.signOut(); return bad(t('needChild')); }
    if (!(await api.verifyChild(child))) { await api.signOut(); return bad(t('badChild')); }
  }
  S.err = '';
  await enter(profile, child);
}

/* ---------- clicks ---------- */
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, id = el.dataset.id;
  if (a === 'm-bg') { if (e.target === el) V.closeModal(); return; }
  try {
    switch (a) {
      case 'home': case 'about': home(); break;
      case 'courses':
        if (S.user) go({ view: 'dash', tab: S.user.role === 'student' ? 'avail' : S.tab });
        else if (S.view !== 'home') { go({ view: 'home' }); scrollAll(); } else scrollAll();
        break;
      case 'cat': S.catF = id; go({ view: 'home' }); scrollAll(); break;
      case 'login': go({ view: 'login', err: '' }); break;
      case 'signup': S.signupError = ''; go({ view: 'signup' }); break;
      case 'lang': setLang(lang === 'en' ? 'ar' : 'en'); render(); break;
      case 'theme': {
        const r = document.documentElement;
        const dark = r.dataset.theme === 'dark' || (!r.dataset.theme && matchMedia('(prefers-color-scheme:dark)').matches);
        r.dataset.theme = dark ? 'light' : 'dark'; break;
      }
      case 'logout':
        await api.signOut();
        await api.loadCatalog();
        go({ user: null, child: null, view: 'home', chatOpen: false, chatMessages: [], chatError: '' });
        break;
      case 'toggle-chat':
        S.chatOpen = !S.chatOpen;
        S.chatError = '';
        refreshChatWidget(S.chatOpen);
        break;
      case 'role': S.role = id; S.err = ''; render(); break;
      case 'tab': S.tab = id; S.pendDel = null; render(); break;
      case 'dash': go({ view: 'dash' }); break;
      case 'open-course': S.user ? go({ view: 'course', cid: id }) : go({ view: 'login' }); break;
      case 'learn': go({ view: 'learn', cid: el.dataset.cid, lid: el.dataset.lid }); break;
      case 'enroll':
        await api.enroll(S.user.id, id); await api.refreshProgress(S.user.id); toast(t('enrolledOk'));
        if (S.view === 'course') render(); else go({ tab: 'my' });
        break;
      case 'cert': downloadCert(el.dataset.sid, id); break;
      case 'approve-signup': case 'reject-signup': {
        S.approvalBusy = true; render();
        try {
          await api.signupRequest({ action: a === 'approve-signup' ? 'approve' : 'reject', token: S.approvalToken });
          S.approvalResult = a === 'approve-signup' ? 'approved' : 'rejected';
          S.approvalInfo = null;
          history.replaceState(null, '', location.pathname);
        } catch (error) {
          S.approvalError = error.message === 'children-not-found' ? t('approvalChildrenInvalid') : t('approvalFailed');
          if (error.message === 'children-not-found' && S.approvalInfo) S.approvalInfo.childrenValid = false;
        } finally { S.approvalBusy = false; render(); }
        break;
      }
      case 'm-course': V.mCourse(id || ''); break;
      case 'm-lesson': V.mLesson(el.dataset.cid, el.dataset.lid || ''); break;
      case 'm-close': V.closeModal(); break;
      case 'add-q': $('qList').insertAdjacentHTML('beforeend', V.qRow(null)); break;
      case 'rm-q': el.closest('.qrow').remove(); break;
      case 'del-course': case 'del-lesson': case 'del-user': {
        const key = a === 'del-course' ? 'c' + id : a === 'del-user' ? 'u' + id : el.dataset.cid + el.dataset.lid;
        if (S.pendDel !== key) { S.pendDel = key; render(); break; }
        S.pendDel = null;
        if (a === 'del-course') await api.deleteCourse(id);
        else if (a === 'del-lesson') await api.deleteLesson(el.dataset.cid, el.dataset.lid);
        else await api.adminUsers({ action: 'delete', id });
        await api.loadAll(S.user.role); render(); break;
      }
    }
  } catch (err) { fail(err); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'catF') { S.catF = e.target.value; render(); scrollAll(); }
  if (e.target.id === 'ageF') { S.ageF = e.target.value; render(); scrollAll(); }
  if (e.target.id === 'suRole') { S.signupRole = e.target.value; render(); }
});
document.addEventListener('input', e => {
  if (e.target.matches('#qList [data-f="opts"]')) {
    const row = e.target.closest('.qrow'), select = row.querySelector('[data-f="correct"]');
    const selected = select.selectedOptions[0]?.textContent;
    const options = e.target.value.split('\n').map(s => s.trim()).filter(Boolean);
    const selectedIndex = Math.max(0, options.indexOf(selected));
    select.replaceChildren(...options.map((text, i) => new Option(text, String(i), false, i === selectedIndex)));
    select.disabled = options.length === 0;
  }
});

/* ---------- forms ---------- */
document.addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target;
  const busy = on => f.querySelectorAll('button[type=submit]').forEach(b => (b.disabled = on));
  if (f.id === 'chatForm') {
    const message = $('chatInput').value.trim();
    if (!message || S.chatBusy) return;
    S.chatMessages.push({ role: 'user', text: message });
    trimChatHistory();
    S.chatBusy = true;
    S.chatError = '';
    refreshChatWidget();
    try {
      const reply = await api.chatAssistant(S.chatMessages);
      S.chatMessages.push({ role: 'assistant', text: reply });
      trimChatHistory();
    } catch (error) {
      console.error('AI chat request failed', error);
      S.chatError = error.message === 'rate-limit-exceeded' ? 'chatRateLimit'
        : error.message === 'ai-chat-unavailable' ? 'chatUnavailable' : 'chatFailure';
    } finally {
      S.chatBusy = false;
      refreshChatWidget(true);
    }
    return;
  }
  try {
    if (f.id === 'loginForm') { busy(true); await doLogin(f); return; }
    if (f.id === 'fSignup') {
      busy(true);
      S.signupError = '';
      try {
        await api.signupRequest({
          action: 'register',
          role: $('suRole').value,
          name: $('suName').value.trim(),
          email: $('suEmail').value.trim(),
          username: $('suUsername').value.trim().toLowerCase(),
          password: $('suPassword').value,
          age: $('suAge') ? Number($('suAge').value) : null,
          children: $('suChildren') ? $('suChildren').value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean) : [],
        });
        S.view = 'signup-done'; render(); return;
      } catch (error) {
        S.signupError = error.message === 'username-taken' ? t('usernameTaken')
          : error.message === 'approval-email-failed' ? t('signupEmailFailed') : t('signupFailed');
        const errorBox = $('signupError');
        errorBox.textContent = S.signupError;
        errorBox.classList.add('err');
        busy(false);
        return;
      }
    }
    if (f.id === 'fCourse') {
      busy(true);
      await api.saveCourse(f.dataset.id, { en: $('ce').value.trim(), ar: $('ca').value.trim() || $('ce').value.trim(), descEn: $('cde').value.trim(), descAr: $('cda').value.trim() || $('cde').value.trim(), cat: $('cc').value, age: +$('cg').value, level: $('cl').value });
      await api.loadAll(S.user.role); V.closeModal(); toast(t('saved')); render(); return;
    }
    if (f.id === 'fLesson') {
      busy(true);
      const quizzes = [];
      for (const r of document.querySelectorAll('#qList .qrow')) {
        const g = k => r.querySelector('[data-f="' + k + '"]').value;
        const opts = g('opts').split('\n').map(s => s.trim()).filter(Boolean);
        const q = g('q').trim();
        if (!q && !opts.length) continue;
        const correct = Number(g('correct'));
        const at = Number(g('at'));
        if (!Number.isInteger(at) || at < 0) {
          busy(false); toast(t('quizNeedsValidTime')); return;
        }
        if (!q || opts.length < 2 || !Number.isInteger(correct) || correct < 0 || correct >= opts.length) {
          busy(false); toast(t('quizNeedsQuestionAndAnswers')); return;
        }
        quizzes.push({ at, q, opts, correct });
      }
      quizzes.sort((a, b) => a.at - b.at);
      const file = $('lv').files[0];
      if (file) toast(t('uploading'));
      await api.saveLesson({ courseId: f.dataset.cid, lessonId: f.dataset.lid, en: $('le').value.trim(), ar: $('la').value.trim() || $('le').value.trim(), dur: +$('ld').value || 30, quizzes, file });
      await api.loadAll(S.user.role); V.closeModal(); toast(t('saved')); render(); return;
    }
  } catch (err) { fail(err); busy(false); }
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (S.chatOpen) { S.chatOpen = false; refreshChatWidget(); }
  else V.closeModal();
});

/* ---------- start ---------- */
(async function init() {
  if (!api.configured) { S.fatal = t('needConfig'); return paint(); }
  const approvalToken = new URLSearchParams(location.search).get('approve');
  if (approvalToken) {
    S.view = 'approve';
    S.approvalToken = approvalToken;
    paint();
    try { S.approvalInfo = await api.signupRequest({ action: 'preview', token: approvalToken }); }
    catch (error) { S.approvalError = error.message === 'invalid-or-expired-token' ? t('approvalInvalid') : t('approvalFailed'); }
    return paint();
  }
  paint();
  try {
    const au = await api.sessionUser();
    if (au) { const p = await api.myProfile(au.id); if (p) { S.role = p.role; await enter(p, null); return; } }
  } catch (e) { console.error(e); }
  await api.loadCatalog();
  paint();
})();
