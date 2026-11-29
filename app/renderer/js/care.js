// Page side of backups and reminders (Rust: care.rs).
// Backups: one automatic zip per day (14 kept) + "back up now", export to a file, restore (reloads the page).
// Reminders: a daily time → Windows scheduled task; when it fires while the app is open, the inbox brings a note here.
import { api, native, T, esc, $, toast, htmlBox, confirmBox, bus, lang } from './core.js';
import { icon } from './icons.js';
import { S, save, saveNow, lockSaves } from './store.js';

export function initBackup() {
  if (!native) return;
  setTimeout(() => api.invoke('backup:auto').catch(() => {}), 20000); // after start-up work, once a day
}
export function initRemind() {
  if (!native) return;
  const r = S.set.remind;
  if (r && r.on) api.invoke('remind:set', { on: true, time: r.time || '20:00' }); // keeps the task pointing at this exe
}
export async function setRemind(on, time) {
  S.set.remind = { on, time: time || (S.set.remind && S.set.remind.time) || '20:00' };
  save();
  const r = native ? await api.invoke('remind:set', S.set.remind) : { ok: true };
  if (!r || !r.ok) toast(T`ตั้งเวลาเตือนไม่สำเร็จ`, { kind: 'err' });
  else if (on) toast(T`จะเตือนทุกวันเวลา ${S.set.remind.time} น. เมื่อมีบัตรคำรอทวนหรือวันนี้ยังไม่ได้เรียน (แม้ปิดโปรแกรมอยู่)`, { kind: 'ok' });
}
/** a reminder while the app is open (from the scheduled task, through the inbox) */
export function remindNow(it, go) {
  const due = (it.due || 0) + (it.fresh || 0);
  const msg = due ? T`มีบัตรคำรอทวน ${due} ใบ — ทวนตอนนี้เลยไหม?` : it.streak && !it.today ? T`รักษาสถิติ ${it.streak} วันติดไว้นะ — วันนี้ยังไม่ได้เรียน` : T`วันนี้เรียนไป ${it.min || 0} / ${it.goal || 15} นาที`;
  toast(msg, { action: () => go(due ? 'review' : 'home'), label: due ? T`ทวนเลย` : T`เรียนต่อ`, ms: 30000 });
  api.invoke('win:attention');
}

/* ------------------------------------------------------------ backups */
const size = (b) => (b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB');
export async function backupDialog() {
  await htmlBox(`<div class="bk-dlg"><h3>${T`สำรองและกู้คืนข้อมูล`}</h3>
    <p class="muted">${T`บัตรคำ คำที่รู้ สถิติ บทเรียน คำแปล ไฮไลต์และโน้ต — สำรองให้อัตโนมัติวันละครั้ง เก็บย้อนหลัง 14 วัน`}</p>
    <div class="bk-acts"><button class="pill-btn primary" data-a="now">${icon('download')}<span>${T`สำรองตอนนี้`}</span></button>
      <button class="pill-btn" data-a="export">${icon('open')}<span>${T`ส่งออกเป็นไฟล์…`}</span></button>
      <button class="pill-btn" data-a="import">${icon('file')}<span>${T`กู้คืนจากไฟล์…`}</span></button>
      <button class="pill-btn" data-a="folder">${icon('folder')}<span>${T`เปิดโฟลเดอร์`}</span></button></div>
    <div class="bk-list" id="bk-list"><div class="progress indet"><i></i></div></div>
    <div class="modal-btns"><button class="pill-btn" data-x>${T`ปิด`}</button></div></div>`, (m, close) => {
    let dir = '';
    const paint = async () => {
      const r = await api.invoke('backup:list');
      dir = (r && r.dir) || '';
      const list = (r && r.list) || [];
      m.querySelector('#bk-list').innerHTML = list.length ? list.map((b) => `<div class="bk-row"><span class="bk-kind">${icon(b.name.startsWith('before') ? 'shield' : b.name.startsWith('manual') ? 'download' : 'clock')}</span>
        <div class="bk-main"><b>${esc(new Date(b.t).toLocaleString(lang === 'en' ? 'en-GB' : 'th-TH', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</b><small class="muted">${b.name.startsWith('before') ? T`ก่อนกู้คืนครั้งล่าสุด` : b.name.startsWith('manual') ? T`สำรองเอง` : T`อัตโนมัติ`} · ${size(b.size)}</small></div>
        <button class="pill-btn small" data-restore="${esc(b.name)}">${icon('undo')}<span>${T`กู้คืน`}</span></button></div>`).join('')
        : `<p class="muted">${T`ยังไม่มีไฟล์สำรอง`}</p>`;
      m.querySelectorAll('[data-restore]').forEach((b) => { b.onclick = () => restore({ name: b.dataset.restore }, close); });
    };
    paint();
    m.querySelector('[data-x]').onclick = () => close(null);
    m.querySelectorAll('[data-a]').forEach((b) => {
      b.onclick = async () => {
        const a = b.dataset.a;
        if (a === 'now') { await saveNow(); b.disabled = true; const r = await api.invoke('backup:now'); b.disabled = false; toast(r && r.ok ? T`สำรองข้อมูลแล้ว` : T`สำรองไม่สำเร็จ`, { kind: r && r.ok ? 'ok' : 'err' }); paint(); }
        else if (a === 'export') {
          await saveNow();
          const d = new Date();
          const p = await api.invoke('pick:save', { kind: 'zip', name: `Prism LLearn backup ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.zip` });
          if (!p) return;
          const r = await api.invoke('backup:export', p);
          if (r && r.ok) toast(T`ส่งออกไฟล์สำรองแล้ว — ย้ายไปเครื่องอื่นแล้วกด "กู้คืนจากไฟล์" ได้`, { action: () => api.invoke('reveal', p), label: T`เปิดโฟลเดอร์` }); else toast(T`ส่งออกไม่สำเร็จ`, { kind: 'err' });
        } else if (a === 'import') { const p = await api.invoke('pick:open', 'zip'); if (p) restore({ path: p }, close); }
        else if (a === 'folder' && dir) api.invoke('reveal', dir);
      };
    });
  });
}
async function restore(arg, close) {
  if (!(await confirmBox(T`กู้คืนข้อมูลจากไฟล์สำรองนี้?`, T`ข้อมูลตอนนี้จะถูกแทนที่ (โปรแกรมเก็บสำเนาของตอนนี้ไว้ให้ก่อน กู้กลับได้จากรายการ "ก่อนกู้คืน")`, T`กู้คืน`, true))) return;
  await saveNow();
  lockSaves(true); // the page must not write its old data over the restored file
  const r = await api.invoke('backup:restore', arg);
  if (!r || !r.ok) { lockSaves(false); return toast(r && r.reason === 'bad' ? T`ไฟล์นี้ไม่ใช่ไฟล์สำรองของ Prism LLearn` : T`กู้คืนไม่สำเร็จ`, { kind: 'err' }); }
  close(null);
  toast(T`กู้คืนแล้ว — กำลังโหลดใหม่…`, { kind: 'ok' });
  setTimeout(() => location.reload(), 900);
}
bus.on('backup-dialog', backupDialog);
