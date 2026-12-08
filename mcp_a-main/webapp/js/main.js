import { sb, configMissing } from './supabase.js';
import { h, toast, ROLE_LABEL } from './ui.js';
import { NAV, TABLES, homeRoute, routeAllowed } from './schema.js';
import { renderCrud } from './crud.js';
import { renderDashboard } from './dashboard.js';
import { renderChat } from './chat.js';
import { renderBook, renderMy } from './booking.js';
import { renderTickets } from './tickets.js';
import { renderUsers, renderAudit } from './admin.js';
import { mountAssistant } from './assistant.js';

const app = document.getElementById('app');
const state = { session: null, profile: null };
// บทบาทของผู้ใช้ปัจจุบัน (ถ้ายังไม่มีแถวใน app_users ให้ถือเป็นลูกค้า สิทธิ์จริงฝั่งฐานข้อมูลเป็นตัวตัดสิน)
const roleOf = () => state.profile?.role ?? 'customer';
const ctx = () => ({ role: roleOf(), profile: state.profile });

// ---------- หน้าเข้าสู่ระบบ / สมัครสมาชิก ----------
function authError(msg = '') {
  if (/Invalid login credentials/i.test(msg)) return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
  if (/already registered/i.test(msg)) return 'อีเมลนี้สมัครไว้แล้ว ลองเข้าสู่ระบบแทน';
  if (/Password should be/i.test(msg)) return 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร';
  if (/Email not confirmed/i.test(msg)) return 'ยังไม่ได้ยืนยันอีเมล กรุณาตรวจกล่องจดหมายแล้วกดลิงก์ยืนยัน';
  return msg;
}

function renderAuth() {
  let mode = 'login';
  const msg = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const name = h('input', { id: 'a_name', name: 'full_name', autocomplete: 'name' });
  const email = h('input', { id: 'a_email', name: 'email', type: 'email', required: true, autocomplete: 'email' });
  const pass = h('input', { id: 'a_pass', name: 'password', type: 'password', required: true, minlength: 6, autocomplete: 'current-password' });
  const nameField = h('label', { class: 'field', for: 'a_name', hidden: true }, h('span', {}, 'ชื่อ-นามสกุล'), name);
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'เข้าสู่ระบบ');
  const tabLogin = h('button', { type: 'button', class: 'tab on', onclick: () => setMode('login') }, 'เข้าสู่ระบบ');
  const tabReg = h('button', { type: 'button', class: 'tab', onclick: () => setMode('register') }, 'สมัครสมาชิก');
  function setMode(m) {
    mode = m; msg.hidden = true;
    tabLogin.classList.toggle('on', m === 'login'); tabReg.classList.toggle('on', m === 'register');
    nameField.hidden = m === 'login'; name.required = m === 'register';
    pass.autocomplete = m === 'login' ? 'current-password' : 'new-password';
    submit.textContent = m === 'login' ? 'เข้าสู่ระบบ' : 'สมัครสมาชิก';
  }
  const form = h('form', { class: 'auth-form', onsubmit: async (e) => {
    e.preventDefault(); submit.disabled = true; msg.hidden = true;
    const creds = { email: email.value.trim(), password: pass.value };
    const res = mode === 'login'
      ? await sb.auth.signInWithPassword(creds)
      : await sb.auth.signUp({ ...creds, options: { data: { full_name: name.value.trim() } } });
    submit.disabled = false;
    if (res.error) { msg.textContent = authError(res.error.message); msg.hidden = false; return; }
    if (mode === 'register' && !res.data.session) {
      msg.className = 'form-ok'; msg.textContent = 'สมัครสมาชิกสำเร็จ เราส่งอีเมลยืนยันไปให้แล้ว กรุณากดลิงก์ในอีเมลก่อนเข้าสู่ระบบ'; msg.hidden = false;
    }
  } }, h('div', { class: 'tabs' }, tabLogin, tabReg), nameField,
    h('label', { class: 'field', for: 'a_email' }, h('span', {}, 'อีเมล'), email),
    h('label', { class: 'field', for: 'a_pass' }, h('span', {}, 'รหัสผ่าน'), pass), msg, submit);

  app.replaceChildren(h('main', { class: 'auth' },
    h('aside', { class: 'auth-art', 'aria-hidden': 'true' },
      h('div', { class: 'band band-spa' }, h('span', {}, 'สปา')),
      h('div', { class: 'band band-car' }, h('span', {}, 'รถหรู')),
      h('div', { class: 'band band-gym' }, h('span', {}, 'ยิม'))),
    h('section', { class: 'auth-panel' },
      h('h1', {}, 'MCP Groups'),
      h('p', { class: 'muted' }, 'จองคิวสปา ทดลองขับรถหรู และทดลองเข้ายิมได้ในที่เดียว ใช้บัญชีเดียวกับทุกบริการ'),
      form)));
}

// ---------- โครงหน้าหลัก ----------
function currentRoute() { return location.hash || homeRoute(roleOf()); }

function renderShell() {
  const role = roleOf();
  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => i.roles.includes(role)) })).filter((g) => g.items.length);
  const nav = h('nav', { class: 'nav', 'aria-label': 'เมนูหลัก' }, groups.map((g) =>
    h('div', { class: `nav-group${g.module ? ` mod-${g.module}` : ''}` },
      h('p', { class: 'nav-title' }, g.label),
      g.items.map((i) => h('a', { href: i.route, class: 'nav-link' }, i.text)))));
  nav.querySelectorAll('a').forEach((a) => { a.dataset.route = a.getAttribute('href'); });

  const who = state.profile?.full_name || state.session.user.email;
  app.replaceChildren(h('div', { class: 'shell' },
    h('aside', { class: 'side' }, h('div', { class: 'brand' }, 'MCP Groups'), nav,
      h('div', { class: 'me' },
        h('p', { class: 'me-name' }, who),
        h('p', { class: 'muted' }, h('span', { class: `role-badge role-${role}` }, ROLE_LABEL[role]), state.profile ? null : ' (ไม่พบข้อมูลบัญชี)'),
        h('button', { class: 'btn btn-quiet btn-sm', onclick: () => sb.auth.signOut() }, 'ออกจากระบบ'))),
    h('main', { class: 'main', id: 'page', tabindex: '-1' }),
    mountAssistant(ctx())));
  route();
}

async function route() {
  const page = document.getElementById('page');
  if (!page) return;
  const r = currentRoute();
  const role = roleOf();
  document.querySelectorAll('.nav-link').forEach((a) => a.classList.toggle('on', a.dataset.route === r));
  // หน้าที่บทบาทนี้ไม่มีสิทธิ์: ไม่โหลดข้อมูล (และฐานข้อมูลก็ปฏิเสธซ้ำด้วย RLS)
  const tableKey = r.startsWith('#/t/') ? r.slice(4) : null;
  const known = tableKey ? !!TABLES[tableKey] : NAV.some((g) => g.items.some((i) => i.route === r));
  if (!known) { page.replaceChildren(h('p', { class: 'form-error' }, 'ไม่พบหน้านี้'), h('p', {}, h('a', { href: homeRoute(role) }, 'กลับหน้าหลัก'))); return; }
  const allowed = tableKey ? TABLES[tableKey].acl.view.includes(role) : routeAllowed(r, role);
  if (!allowed) {
    document.title = 'ไม่มีสิทธิ์เข้าถึง – MCP Groups';
    page.replaceChildren(h('div', { class: 'forbidden' }, h('h1', {}, 'ไม่มีสิทธิ์เข้าถึงหน้านี้'),
      h('p', { class: 'muted' }, `หน้านี้สำหรับบทบาทที่สูงกว่า คุณเข้าสู่ระบบในฐานะ “${ROLE_LABEL[role]}” หากต้องใช้งานโปรดติดต่อผู้ดูแลระบบ`),
      h('p', {}, h('a', { class: 'btn', href: homeRoute(role) }, 'กลับหน้าหลัก'))));
    return;
  }
  try {
    const c = ctx();
    if (tableKey) {
      document.title = `${TABLES[tableKey].title} – NCP Groups`;
      await renderCrud(page, tableKey, c);
    } else {
      const pages = {
        '#/dashboard': ['ภาพรวมธุรกิจ', renderDashboard], '#/chat': ['ถามข้อมูล', renderChat],
        '#/book': ['จองบริการ', renderBook], '#/my': ['ตั๋วของฉัน', renderMy],
        '#/tickets': ['จัดการตั๋วจอง', renderTickets], '#/users': ['ผู้ใช้และสิทธิ์', renderUsers], '#/audit': ['บันทึกกิจกรรม', renderAudit],
      };
      const [title, fn] = pages[r];
      document.title = `${title} – MCP Groups`;
      await fn(page, c);
    }
  } catch (e) {
    page.replaceChildren(h('p', { class: 'form-error' }, `เกิดข้อผิดพลาด: ${e.message}`));
  }
}

async function loadProfile() {
  if (!state.session) { state.profile = null; return; }
  const { data } = await sb.from('app_users').select('user_id,full_name,role,email')
    .eq('auth_user_id', state.session.user.id).maybeSingle();
  // ลูกค้า 1 คน = 1 สมาชิก (members) ใช้ได้ทั้ง 3 ธุรกิจ  เจ้าหน้าที่/แอดมินอาจไม่มีแถวนี้
  if (data) {
    const { data: m } = await sb.from('members').select('member_id,member_no').eq('user_id', data.user_id).maybeSingle();
    data.member_id = m?.member_id ?? null;
    data.member_no = m?.member_no ?? null;
  }
  state.profile = data;
}

async function render() {
  if (!state.session) { renderAuth(); return; }
  await loadProfile();
  renderShell();
}

async function start() {
  if (configMissing) {
    app.replaceChildren(h('main', { class: 'auth-panel setup' },
      h('h1', {}, 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ'),
      h('p', {}, 'ไม่พบ js/config.js กรุณาคัดลอก js/config.example.js เป็น js/config.js แล้วใส่ SUPABASE_URL และ SUPABASE_ANON_KEY (หรือตั้งค่า environment variables ตอน deploy บน Vercel)')));
    return;
  }
  const { data } = await sb.auth.getSession();
  state.session = data.session;
  await render();
  sb.auth.onAuthStateChange((_event, session) => {
    const changed = !!session !== !!state.session;
    state.session = session;
    if (changed) render();
  });
  window.addEventListener('hashchange', route);
}

start().catch((e) => toast(e.message, 'err'));
