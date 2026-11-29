// The reminder card (window "remind", opened by "prism-llearn.exe --remind" from the daily scheduled task when the
// app is not running). Numbers come in the address: d due cards, f new cards for today, s streak (days up to
// yesterday), t studied today (1/0), m minutes today, g goal minutes.
import { api, T, $, setTheme, savedTheme, setLook, savedLook } from './core.js';
import { icon, hydrateIcons } from './icons.js';
import { translateDom } from './i18n.js';

setTheme(savedTheme()); setLook(savedLook());
translateDom(document.body);
hydrateIcons();
const q = new URLSearchParams(location.search);
const n = (k) => +q.get(k) || 0;
const due = n('d') + n('f'), streak = n('s'), today = n('t') === 1, min = n('m'), goal = n('g') || 15;
let title, sub, ico = 'cards';
if (due) { title = T`มีบัตรคำรอทวน ${due} ใบ`; sub = T`ใช้เวลาประมาณ ${Math.max(1, Math.round(due * 0.15))} นาที — ทวนตอนนี้แล้วจะจำได้นานขึ้น`; }
else if (!today && streak) { title = T`รักษาสถิติ ${streak} วันติดไว้นะ`; sub = T`วันนี้ยังไม่ได้เรียนเลย — ดูคลิปหรืออ่านบทความสั้นๆ สัก 5 นาทีก็นับแล้ว`; ico = 'flame'; }
else { title = T`วันนี้เรียนไป ${min} / ${goal} นาที`; sub = T`อีกนิดเดียวก็ครบเป้าหมายของวันนี้`; ico = 'target'; }
if (due && !today && streak) sub += ' · ' + T`และรักษาสถิติ ${streak} วันติด`;
$('rm-title').textContent = title;
$('rm-sub').textContent = sub;
$('rm-ico').innerHTML = icon(ico);
if (!due) $('rm-go').lastElementChild.textContent = T`เปิดโปรแกรม`;
$('rm-go').onclick = () => api.invoke('remind:act', 'go');
$('rm-later').onclick = () => api.invoke('remind:act', 'later');
$('rm-x').onclick = () => api.invoke('remind:act', 'close');
addEventListener('keydown', (e) => { if (e.key === 'Escape') api.invoke('remind:act', 'close'); });
setTimeout(() => api.invoke('remind:act', 'close'), 10 * 60e3); // gone by itself after 10 minutes
