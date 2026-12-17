'use strict';
/* نظام إدارة الأملاك العقارية — واجهة التطبيق */

// ---------------- أدوات عامة ----------------
const $ = (sel) => document.querySelector(sel);
const main = () => $('#main');
const token = () => sessionStorage.getItem('pm_token') || '';
const money = (n) => `${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${CUR.label}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayStr = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
// طرق الدفع/السداد المتاحة في سندات القبض والصرف (تُحفظ كنص وتُطبع كما هي في السند)
const PAY_METHODS = ['نقداً', 'تحويل بنكي', 'شبكة', 'فودافون كاش', 'إنستاباي', 'محفظة إلكترونية', 'شيك', 'منصة إيجار — لحساب المكتب', 'منصة إيجار — لحساب المالك'];
// طرق دفع لها «تاريخ عملية» اختياري قد يختلف عن تاريخ السند (تحديث 56 — بطلب عبده)
const METHODS_WITH_DATE = ['تحويل بنكي', 'فودافون كاش', 'إنستاباي', 'محفظة إلكترونية', 'شيك', 'منصة إيجار — لحساب المكتب', 'منصة إيجار — لحساب المالك'];
// إعداد البلد (من إعدادات المؤسسة): يضبط العملة والتفقيط والمنطقة الزمنية وترقيم الجوال الدولي
const COUNTRY_PRESETS = {
  sa: { label: 'ر.س', code: 'SAR', tz: 'Asia/Riyadh', words: { one: 'ريال سعودي واحد', two: 'ريالان سعوديان', few: 'ريالات سعودية', other: 'ريال سعودي', sub: 'هللة' } },
  eg: { label: 'ج.م', code: 'EGP', tz: 'Africa/Cairo', words: { one: 'جنيه مصري واحد', two: 'جنيهان مصريان', few: 'جنيهات مصرية', other: 'جنيه مصري', sub: 'قرش' } },
};
let CUR = COUNTRY_PRESETS.sa;
let CLOCK_TZ = 'Asia/Riyadh';
// بيانات مشتركة محفوظة مؤقتاً لتسريع التنقل بين الخانات (تحديث 108):
// تُجلب مرة وتُستخدم لمدة دقيقة، وأي تعديل ناجح يُبطلها فتُجلب طازجة فوراً
let CACHE = { properties: [], units: [], tenants: [], contracts: [], settings: {} };
let CACHE_AT = 0;
let PAYMENTS_AT = 0;
let DASH_CACHE = null;
let DASH_AT = 0;
function applyCountrySettings(settings) {
  CUR = COUNTRY_PRESETS[(settings && settings.country) || 'sa'] || COUNTRY_PRESETS.sa;
  CLOCK_TZ = CUR.tz;
  initClockFormatters();
}
// أغراض الدفعات (مقابل السند): الإيجار فقط يؤثر في الأقساط والمتأخرات،
// و«خدمات» مال المكتب نفسه فلا يظهر في كشف حساب المالك
const PAY_PURPOSES = ['إيجار', 'خدمات', 'مياه', 'كهرباء', 'أخرى', 'تأمين'];

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}`, ...(options.headers || {}) },
  });
  if (res.status === 401) { logout(); throw new Error('انتهت الجلسة'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'حدث خطأ');
  // أي تعديل ناجح يُبطل الذاكرة المؤقتة فتُجلب البيانات طازجة في العرض التالي
  if ((options.method || 'GET').toUpperCase() !== 'GET') { CACHE_AT = 0; PAYMENTS_AT = 0; CACHE.payments = null; DASH_AT = 0; DASH_CACHE = null; }
  return data;
}

// ---------------- التفقيط: المبلغ بالحروف العربية ----------------
function numberToArabicWords(num) {
  num = Math.floor(Math.abs(num));
  if (num === 0) return 'صفر';
  const ones = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
  const tens = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  const hundreds = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];
  function below1000(n) {
    const parts = [];
    const h = Math.floor(n / 100), r = n % 100;
    if (h) parts.push(hundreds[h]);
    if (r) {
      if (r < 20) parts.push(ones[r]);
      else { const t = Math.floor(r / 10), o = r % 10; parts.push(o ? `${ones[o]} و${tens[t]}` : tens[t]); }
    }
    return parts.join(' و');
  }
  const scales = [
    { v: 1e9, one: 'مليار', two: 'ملياران', few: 'مليارات' },
    { v: 1e6, one: 'مليون', two: 'مليونان', few: 'ملايين' },
    { v: 1e3, one: 'ألف', two: 'ألفان', few: 'آلاف' },
  ];
  const parts = [];
  let rem = num;
  for (const s of scales) {
    const c = Math.floor(rem / s.v);
    if (c) {
      rem %= s.v;
      if (c === 1) parts.push(s.one);
      else if (c === 2) parts.push(s.two);
      else if (c <= 10) parts.push(`${below1000(c)} ${s.few}`);
      else parts.push(`${below1000(c)} ${s.one}`);
    }
  }
  if (rem) parts.push(below1000(rem));
  return parts.join(' و');
}

function tafqeet(amount) {
  const total = Math.round(Number(amount || 0) * 100);
  const units = Math.floor(total / 100);
  const subs = total % 100;
  const w = CUR.words;
  let unitText;
  if (units === 0) unitText = '';
  else if (units === 1) unitText = w.one;
  else if (units === 2) unitText = w.two;
  else if (units >= 3 && units <= 10) unitText = `${numberToArabicWords(units)} ${w.few}`;
  else unitText = `${numberToArabicWords(units)} ${w.other}`;
  let text = unitText;
  if (subs > 0) text += `${text ? ' و' : ''}${numberToArabicWords(subs)} ${w.sub}`;
  return `${text} فقط لا غير`;
}

// ==== تحويل هجري/ميلادي (دوال صافية — تقويم أم القرى عبر Intl) ====
const HIJRI_MONTHS = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];
const HIJRI_MONTH_DAYS = [30, 29, 30, 29, 30, 29, 30, 29, 30, 29, 30, 29];

// أجزاء التاريخ الهجري (أم القرى) المقابلة لتاريخ ميلادي (Date محلي)
function gregToHijriParts(date) {
  const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(date);
  const o = {};
  for (const p of parts) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { y: o.year, m: o.month, d: o.day };
}

// رقم ترتيبي حسابي تقريبي لليوم الهجري — يُستخدم كخطوة بحث فقط،
// والتحقق النهائي دائماً بمطابقة صياغة Intl الفعلية (أم القرى)
function hijriOrdinalOf(y, m, d) {
  let days = (y - 1) * 354 + Math.floor((11 * (y - 1) + 14) / 30);
  for (let i = 0; i < m - 1 && i < 11; i++) days += HIJRI_MONTH_DAYS[i];
  return days + d;
}

// تحويل تاريخ هجري (أم القرى) إلى Date ميلادية: تقدير حسابي ثم تصحيح
// متكرر بصياغة Intl حتى تطابق الأجزاء الفعلية تماماً
function hijriToGregorian(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 30) return null;
  const target = hijriOrdinalOf(y, m, d);
  let cand = new Date(2000, 0, 1);
  const ap = gregToHijriParts(cand);
  cand.setDate(cand.getDate() + (target - hijriOrdinalOf(ap.y, ap.m, ap.d)));
  for (let i = 0; i < 15; i++) {
    const cp = gregToHijriParts(cand);
    if (cp.y === y && cp.m === m && cp.d === d) return cand;
    const diff = target - hijriOrdinalOf(cp.y, cp.m, cp.d);
    if (diff === 0) break;
    cand.setDate(cand.getDate() + diff);
  }
  // مسح دقيق حول التقدير بمطابقة أجزاء Intl حرفياً (يحسم فروق السنوات الكبيسة)
  for (let off = -3; off <= 3; off++) {
    const t = new Date(cand.getFullYear(), cand.getMonth(), cand.getDate() + off);
    const cp = gregToHijriParts(t);
    if (cp.y === y && cp.m === m && cp.d === d) return t;
  }
  // لا يوجد تطابق حرفي: التاريخ الهجري غير موجود في أم القرى
  // (مثل 30 من شهرٍ طوله 29 يوماً) — نرفضه بدل تخزين تاريخ مختلف بصمت
  return null;
}

function isoToLocalDate(iso) {
  const [y, m, d] = String(iso || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}
function localDateToIso(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}
// تاريخ هجري → ISO ميلادي (نص) — صيغة التخزين القياسية
function hijriToIso(y, m, d) {
  const g = hijriToGregorian(y, m, d);
  return g ? localDateToIso(g) : null;
}
// ISO ميلادي → أجزاء هجرية {y, m, d}
function isoToHijriParts(iso) {
  const dt = isoToLocalDate(iso);
  return dt ? gregToHijriParts(dt) : null;
}
// صياغة هجرية رقمية: «11/6/1448 هـ» — أرقام شهور لا أسماء (تحديث 40)
function fmtHijriFull(iso) {
  const h = isoToHijriParts(iso);
  if (!h) return '';
  return `${h.d}/${h.m}/${h.y} هـ`;
}
// صياغة ميلادية رقمية: «21/11/2026» — أرقام شهور لا أسماء (تحديث 40)
function fmtGregFull(iso) {
  const p = String(iso || '').slice(0, 10).split('-');
  if (p.length !== 3 || !Number(p[0]) || !Number(p[1]) || !Number(p[2])) return '';
  return `${Number(p[2])}/${Number(p[1])}/${p[0]}`;
}
// عرض تاريخ عقد حسب تقويمه: هجري كامل إن كان العقد هجرياً، وإلا ISO الميلادي كما هو
function contractDateDisp(c, iso) {
  if (!iso) return '';
  return c && c.calendar === 'hijri' ? fmtHijriFull(iso) : iso;
}
// إضافة أشهر هجرية إلى تاريخ ISO: يُثبَّت يوم الشهر الهجري الأصلي، وإن لم
// يوجد في الشهر الهدف يُقرَّب إلى آخر يوم فيه (مرآة منطق الخادم في calc)
function addMonthsHijriStr(iso, n) {
  const dt = isoToLocalDate(iso);
  if (!dt) return iso;
  const h = gregToHijriParts(dt);
  const total = h.y * 12 + (h.m - 1) + n;
  const ty = Math.floor(total / 12), tm = (total % 12) + 1;
  let td = h.d;
  let g = hijriToIso(ty, tm, td);
  while (!g && td > 28) { td--; g = hijriToIso(ty, tm, td); }
  return g || iso;
}
// خطوة الأشهر حسب تقويم العقد (هجرية للعقود الهجرية) — تواريخ الاستحقاق والفترات
function stepMonthsStr(contract, iso, n) {
  return contract && contract.calendar === 'hijri' ? addMonthsHijriStr(iso, n) : addMonthsStr(iso, n);
}
// عدد فترات الاستحقاق بين تاريخين لعقد هجري (بدايات الفترات من أصل البداية)
function periodCountHijriStr(startStr, endStr, cycle) {
  if (!startStr || !endStr || endStr < startStr) return 0;
  const step = CYCLE_MONTHS_F[cycle] || 1;
  let count = 0, i = 0;
  while (i < 1200) { if (addMonthsHijriStr(startStr, i * step) > endStr) break; count++; i++; }
  return count;
}
// ==== نهاية تحويل هجري/ميلادي ====

// ==== وقت الإصدار (من الطابع الزمني created_at) بتوقيت الرياض ====
let fmtRiyadhDate, fmtRiyadhTime, fmtRiyadhTimeHM, fmtClockWeekday, fmtClockHijri, fmtClockTime;
function initClockFormatters() {
  fmtRiyadhDate = new Intl.DateTimeFormat('en-GB-u-ca-gregory', { timeZone: CLOCK_TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
  fmtRiyadhTime = new Intl.DateTimeFormat('ar-u-ca-gregory', { timeZone: CLOCK_TZ, hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
  fmtRiyadhTimeHM = new Intl.DateTimeFormat('ar-u-ca-gregory', { timeZone: CLOCK_TZ, hour: 'numeric', minute: '2-digit', hour12: true });
  fmtClockWeekday = new Intl.DateTimeFormat('ar-u-ca-gregory', { timeZone: CLOCK_TZ, weekday: 'long' });
  fmtClockHijri = { format: (d) => { const o = {}; for (const p of new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { timeZone: CLOCK_TZ, day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(d)) if (p.type !== 'literal') o[p.type] = p.value; return `${o.day}/${o.month}/${o.year} هـ`; } };
  fmtClockTime = new Intl.DateTimeFormat('ar-u-ca-gregory', { timeZone: CLOCK_TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
}
initClockFormatters();
// معلومات إصدار سجل: من created_at إن وُجد (تاريخ + وقت الرياض)، وإلا من تاريخ
// السند نفسه بلا وقت — لا يُختلق وقت أبداً لسجل قديم بلا طابع زمني.
// تُرجع null إن لم يوجد أي تاريخ صالح.
function issuedAtInfo(createdAt, fallbackDateIso) {
  if (createdAt) {
    const d = new Date(createdAt);
    if (!isNaN(d)) {
      return { hasTime: true, dateStr: fmtRiyadhDate.format(d), timeStr: fmtRiyadhTime.format(d), timeHM: fmtRiyadhTimeHM.format(d) };
    }
  }
  if (fallbackDateIso && isoToLocalDate(fallbackDateIso)) {
    return { hasTime: false, dateStr: fmtGregFull(fallbackDateIso), timeStr: '', timeHM: '' };
  }
  return null;
}
// وقت الإصدار المختصر (ساعة:دقيقة) لصفوف القوائم — '' إن لا يوجد طابع زمني
function issuedTimeHM(createdAt) {
  const info = issuedAtInfo(createdAt, null);
  return info && info.hasTime ? info.timeHM : '';
}
// سطر «وقت الإصدار» في مستندات السندات
function issuedAtLine(createdAt, fallbackDateIso) {
  const info = issuedAtInfo(createdAt, fallbackDateIso);
  if (!info) return '';
  return `<div class="r-no">وقت الإصدار: ${esc(info.dateStr)}${info.hasTime ? ` — الساعة ${esc(info.timeStr)}` : ''}</div>`;
}
// ==== نهاية وقت الإصدار ====

// ---------------- ترويسة المؤسسة في المستندات المطبوعة ----------------
function companyHeader(s) {
  if (!s) return '';
  const logo = s.company_logo && String(s.company_logo).startsWith('data:image/') ? String(s.company_logo) : '';
  if (!logo && !s.company_name && !s.company_address && !s.company_phones && !s.company_extra) return '';
  return `<div class="company-header">
    ${logo ? `<img class="company-logo" src="${logo}" alt="">` : ''}
    ${s.company_name ? `<div class="company-name">${esc(s.company_name)}</div>` : ''}
    ${s.company_address ? `<div>${esc(s.company_address)}</div>` : ''}
    ${s.company_phones ? `<div>هاتف: ${esc(s.company_phones)}</div>` : ''}
    ${s.company_extra ? `<div>${esc(s.company_extra)}</div>` : ''}
  </div>`;
}

// ---------------- النافذة المنبثقة ----------------
let modalDirtyCheck = null; // دالة تُرجع true إن وُجد إدخال غير محفوظ في نافذة نموذج مفتوحة
function openModal(title, bodyHtml) {
  modalDirtyCheck = null;
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = bodyHtml;
  $('#modalBackdrop').classList.remove('hidden');
}
function closeModal() {
  if (modalDirtyCheck && modalDirtyCheck()) {
    if (!window.confirm('لديك بيانات غير محفوظة — إغلاق النافذة بدون حفظ؟')) return;
  }
  modalDirtyCheck = null;
  $('#modalBackdrop').classList.add('hidden'); $('#modalBody').innerHTML = '';
}
$('#modalClose').addEventListener('click', closeModal);
// لا إغلاق بالضغط خارج النافذة: ضغطة بالغلط لا تُضيّع ما يكتبه المستخدم أبداً — الإغلاق بزر ✕ أو إلغاء فقط

function formModal(title, fieldsHtml, onSubmit, submitLabel = 'حفظ') {
  openModal(title, `<form id="modalForm">${fieldsHtml}
    <div class="form-actions"><button type="submit" class="btn primary">${submitLabel}</button>
    <button type="button" class="btn" onclick="void(0)" id="modalCancel">إلغاء</button></div>
    <p class="error" id="formError"></p></form>`);
  $('#modalCancel').addEventListener('click', closeModal);
  const formEl = $('#modalForm');
  // لقطة الأساس بعد انتهاء تهيئة النموذج (بعض النماذج تملأ حقولاً تلقائياً فور فتحها)
  let initialData = null;
  setTimeout(() => { try { initialData = JSON.stringify(Object.fromEntries(new FormData(formEl).entries())); } catch (_) {} }, 0);
  modalDirtyCheck = () => initialData !== null && JSON.stringify(Object.fromEntries(new FormData(formEl).entries())) !== initialData;
  // قفل الحفظ أثناء التنفيذ: ضغطة ثانية على «حفظ» (أو إدخال مزدوج) لا تُنشئ نسخة مكررة
  let submitting = false;
  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submitting) return;
    submitting = true;
    const btn = formEl.querySelector('button[type="submit"]');
    const btnLabel = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'جارٍ الحفظ…'; }
    const data = Object.fromEntries(new FormData(e.target).entries());
    try { await onSubmit(data); modalDirtyCheck = null; closeModal(); }
    catch (err) {
      $('#formError').textContent = err.message;
      submitting = false;
      if (btn) { btn.disabled = false; btn.textContent = btnLabel; }
    }
  });
}

function confirmDelete(label, onYes) {
  openModal('تأكيد الحذف', `<p>هل أنت متأكد من حذف «${esc(label)}»؟ لا يمكن التراجع.</p>
    <div class="form-actions"><button class="btn danger" id="delYes">حذف نهائي</button>
    <button class="btn" id="delNo">إلغاء</button></div>`);
  $('#delNo').addEventListener('click', closeModal);
  let deleting = false;
  $('#delYes').addEventListener('click', async () => {
    if (deleting) return;
    deleting = true;
    $('#delYes').disabled = true;
    try { await onYes(); closeModal(); } catch (_) { deleting = false; $('#delYes').disabled = false; }
  });
}

// ---------------- الدخول والخروج ----------------
// المستخدم الحالي (الاسم الظاهر والدور ونوع الحساب) — يُحفظ في ذاكرة الجلسة فقط ويُحدَّث من الخادم
// بطلب صريح من صاحب البرنامج: تسجيل الدخول يُطلب عند كل فتح للتطبيق — لا يُحفظ أي دخول دائم على الجهاز
try { localStorage.removeItem('pm_token'); localStorage.removeItem('pm_user'); } catch (_) {}
let ME = null;
try { ME = JSON.parse(sessionStorage.getItem('pm_user') || 'null'); } catch (_) { ME = null; }
const IS_ADMIN = () => !!ME && ME.role === 'admin';
function setME(user) {
  ME = user || null;
  if (ME) sessionStorage.setItem('pm_user', JSON.stringify(ME));
  else sessionStorage.removeItem('pm_user');
}
// إظهار/إخفاء عناصر المدير فقط (تبويبات المستخدمين والإعدادات والتصدير) + شارة المستخدم
function applyRoleUI() {
  const chip = $('#userChip');
  if (chip) chip.textContent = ME ? `👤 ${ME.display_name || ME.username} · ${ME.role === 'admin' ? 'مدير' : 'موظف'}` : '';
  document.querySelectorAll('#tabs [data-admin-only]').forEach((b) => {
    b.classList.toggle('hidden', !IS_ADMIN());
  });
}
function logout() {
  dhikrStop();
  sessionStorage.removeItem('pm_token');
  setME(null);
  $('#app').classList.add('hidden');
  $('#loginScreen').classList.remove('hidden');
}
$('#logoutBtn').addEventListener('click', logout);
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target).entries());
  try {
    const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || 'خطأ');
    sessionStorage.setItem('pm_token', out.token);
    setME(out.user || null);
    startApp();
  } catch (err) { $('#loginError').textContent = err.message; }
});
// تغيير كلمة السر ذاتياً — المدير الرئيسي يُستثنى برسالة توضح أن كلمته من إعدادات الخادم
$('#changePwBtn').addEventListener('click', () => {
  if (ME && ME.bootstrap) {
    openModal('تغيير كلمة السر', '<p>أنت داخل بحساب <strong>المدير الرئيسي</strong>. كلمة سر هذا الحساب تُغيَّر من إعدادات الخادم (متغير <strong>ADMIN_PASSWORD</strong> في Render) وليس من داخل التطبيق.</p>');
    return;
  }
  formModal('تغيير كلمة السر', `
    <label>كلمة المرور الحالية *<input name="current_password" type="password" required autocomplete="current-password"></label>
    <label>كلمة المرور الجديدة *<input name="new_password" type="password" required autocomplete="new-password" placeholder="6 أحرف على الأقل"></label>`,
    async (data) => {
      await api('/api/me/password', { method: 'POST', body: JSON.stringify(data) });
      openModal('تم بنجاح', '<p>تم تغيير كلمة السر ✅ استخدم الكلمة الجديدة في تسجيل الدخول القادم.</p>');
    });
});

// ---------------- التنقل ----------------
let currentView = 'dashboard';
document.querySelectorAll('#tabs button').forEach((b) => {
  b.addEventListener('click', () => {
    currentView = b.dataset.view;
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
    render();
  });
});
function go(view) {
  currentView = view;
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x.dataset.view === view));
  render();
}
// بحث شامل معلّق من شريط العنوان: يُنفَّذ فور فتح لوحة المتابعة
let PENDING_SEARCH = '';
$('#globalSearchTop').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  PENDING_SEARCH = e.target.value.trim();
  if (currentView === 'dashboard') render();
  else go('dashboard');
});
async function render() {
  const views = { dashboard: viewDashboard, properties: viewProperties, units: viewUnits, tenants: viewTenants, contracts: viewContracts, payments: viewPayments, deposits: viewDeposits, expenses: viewExpenses, vouchers: viewVouchers, statement: viewStatement, owners: viewOwners, monthly: viewMonthly, reports: viewReports, listings: viewListings, letters: viewLetters, audit: viewAudit, users: viewUsers, backup: viewBackup, settings: viewSettings };
  main().innerHTML = '<p class="muted">جارٍ التحميل…</p>';
  try { await views[currentView](); } catch (e) { main().innerHTML = `<p class="error">${esc(e.message)}</p>`; }
}

// بيانات مشتركة: تُحتفظ بها دقيقة واحدة لتسريع التنقل،
// وأي تعديل ناجح يُبطلها من داخل api() فتُجلب طازجة فوراً
async function refreshCache() {
  if (Date.now() - CACHE_AT < 120000) return;
  const [properties, units, tenants, contracts, settings] = await Promise.all([
    api('/api/properties'), api('/api/units'), api('/api/tenants'), api('/api/contracts-full'),
    api('/api/settings').catch(() => ({})),
  ]);
  CACHE = { properties, units, tenants, contracts, settings, payments: CACHE.payments };
  CACHE_AT = Date.now();
  applyCountrySettings(CACHE.settings);
}
async function getPayments() {
  if (CACHE.payments && Date.now() - PAYMENTS_AT < 120000) return CACHE.payments;
  CACHE.payments = await api('/api/payments');
  PAYMENTS_AT = Date.now();
  return CACHE.payments;
}
// أرقام لوحة المتابعة محفوظة دقيقة (تحديث 109) — أي تعديل يُبطلها فوراً
async function getDashboard() {
  if (DASH_CACHE && Date.now() - DASH_AT < 120000) return DASH_CACHE;
  DASH_CACHE = await api('/api/dashboard');
  DASH_AT = Date.now();
  return DASH_CACHE;
}
const propName = (id) => (CACHE.properties.find((p) => p.id === Number(id)) || {}).name || '';
const unitName = (id) => (CACHE.units.find((u) => u.id === Number(id)) || {}).name || '';
const tenantName = (id) => (CACHE.tenants.find((t) => t.id === Number(id)) || {}).name || '';
const CYCLE_LABELS = { monthly: 'شهري', quarterly: 'ربع سنوي', semiannual: 'نصف سنوي', annual: 'سنوي' };
const CONTRACT_STATUS = { active: ['سارٍ', 'green'], renewed: ['مُجدَّد', ''], ended: ['منتهٍ', 'gray'], vacated: ['خرج وإخلاء', 'red'] };

// ---------------- لوحة المتابعة ----------------
async function viewDashboard() {
  const [, d] = await Promise.all([refreshCache(), getDashboard()]);
  // العقود المنتهية (تحديث 70 — بطلب عبده): حالتها الفعلية من الخادم تشمل
  // ما انتهى تاريخه تلقائياً (تحديث 69)
  const endedContracts = CACHE.contracts.filter((c) => c.status === 'ended');
  const endedTotal = endedContracts.reduce((s, c) => s + Number(c.rent_amount || 0), 0);
  // مواعيد سداد الباقي (تحديث 101): أقرب موعد بين العقود التي عليها باقي
  const remDueList = d.remaining_due_list || [];
  const remOverdue = remDueList.filter((r) => r.status === 'متأخر').length;
  main().innerHTML = `
    <div class="cards">
      <div class="card good" style="cursor:pointer" onclick="showCollectedTodayDetails()" title="اضغط لعرض محصّل اليوم مقسماً حسب طريقة الدفع"><div class="lbl">المحصّل اليوم <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${money(d.collected_today ?? 0)}</div></div>
      <div class="card good" style="cursor:pointer" onclick="showCollectedDetails()" title="اضغط لعرض محصّل الشهر يوم بيوم ثم حسب طريقة الدفع"><div class="lbl">المحصّل هذا الشهر <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${money(d.collected_this_month)}</div></div>
      <div class="card good" style="cursor:pointer" onclick="showCollectedYearDetails()" title="اضغط لعرض محصّل العام شهر بشهر ثم حسب طريقة الدفع"><div class="lbl">المحصّل هذا العام <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${money(d.collected_this_year ?? 0)}</div></div>
      <div class="card" style="cursor:pointer" onclick="showEjarOwnerDetails()" title="اضغط لعرض سندات منصة إيجار — لحساب المالك"><div class="lbl">منصة إيجار — لحساب المالك <span class="muted">(منفصل — اضغط للتفاصيل)</span></div><div class="num">${money(d.ejar_owner_this_month ?? 0)}</div><div class="muted">هذا الشهر · اليوم: ${money(d.ejar_owner_today ?? 0)} · هذا العام: ${money(d.ejar_owner_this_year ?? 0)} — لا يدخل في إجماليات المحصّل</div></div>
      <div class="card" style="cursor:pointer" onclick="showDuesDetails()" title="اضغط لعرض المستحق والمتأخر عند كل مستأجر"><div class="lbl">المستحق هذا الشهر <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${money(d.due_this_month)}</div></div>
      <div class="card" style="cursor:pointer" onclick="showDueDuringMonthDetails()" title="اضغط لعرض أقساط الشهر عند كل مستأجر"><div class="lbl">المستحق خلال الشهر <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${money(d.due_during_month_total ?? 0)}</div><div class="muted">المتبقي منه: ${money(d.due_during_month_remaining ?? 0)} · ${d.due_during_month_count ?? 0} عقد له قسط هذا الشهر</div></div>
      <div class="card good" style="cursor:pointer" onclick="showCollectedPreviousYearsDetails()" title="اضغط لعرض محصّل كل سنة سابقة"><div class="lbl">المحصّل خلال الأعوام السابقة <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${money(d.collected_previous_years ?? 0)}</div><div class="muted">${(d.collected_previous_years_by_year || []).length ? `يشمل ${(d.collected_previous_years_by_year || []).map((y) => y.year).join('، ')}` : 'لا توجد تحصيلات قبل هذا العام'}</div></div>
      <div class="card warn" style="cursor:pointer" onclick="showDuesDetails()" title="اضغط لعرض المتأخرات عند كل مستأجر"><div class="lbl">إجمالي المتأخرات <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${money(d.total_arrears)}</div></div>
      <div class="card" style="cursor:pointer" onclick="showDuesDetails()" title="اضغط لعرض التفاصيل عند كل مستأجر"><div class="lbl">إجمالي الباقي (من كل العقود) <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${money(d.total_remaining ?? 0)}</div></div>
      <div class="card ${remOverdue ? 'warn' : ''}" style="cursor:pointer" onclick="showRemainingDueDetails()" title="اضغط لعرض مواعيد سداد الباقي عند كل مستأجر"><div class="lbl">تواريخ سداد الباقي <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${remDueList.length} مستأجر</div><div class="muted">${remDueList.length ? `أقرب موعد: ${esc(fmtHijriFull(remDueList[0].due_date))}${remOverdue ? ` · منها ${remOverdue} متأخر` : ''}` : 'لا يوجد باقي غير مسدد'}</div></div>
      <div class="card"><div class="lbl">عقارات / وحدات</div><div class="num">${d.counts.properties} / ${d.counts.units}</div></div>
      <div class="card"><div class="lbl">مستأجرون / عقود سارية</div><div class="num">${d.counts.tenants} / ${d.counts.active_contracts}</div></div>
      <div class="card"><div class="lbl">عدد المستأجرين</div><div class="num">${d.tenants_count ?? d.counts.tenants}</div></div>
      <div class="card"><div class="lbl">عدد الملاك</div><div class="num">${d.owners_count ?? 0}</div></div>
      <div class="card good"><div class="lbl">رصيد المكتب (خدمات − مصروفات المكتب)</div><div class="num">${money(d.office_balance ?? 0)}</div></div>
      <div class="card" style="cursor:pointer" onclick="document.querySelector('#tabs button[data-view=deposits]').click()" title="اضغط لفتح خانة العربون"><div class="lbl">العربون المحتجَز <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${money(d.deposits_total ?? 0)}</div><div class="muted">${d.deposits_count ?? 0} سند عربون · هذا الشهر: ${money(d.deposits_this_month ?? 0)}</div></div>
      <div class="card" style="cursor:pointer" onclick="showInsuranceDetails()" title="اضغط لعرض تفاصيل التأمين المحتجَز"><div class="lbl">التأمين المحتجَز <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${money(d.insurance_total ?? 0)}</div><div class="muted">${d.insurance_count ?? 0} سند تأمين لم يُردّ بعد · هذا الشهر: ${money(d.insurance_this_month ?? 0)}</div></div>
      <div class="card"><div class="lbl">إجمالي قيمة العقود</div><div class="num">${money(d.contracts_total ?? 0)}</div><div class="muted">${d.contracts_count ?? 0} عقد سارٍ</div></div>
      <div class="card" style="cursor:pointer" onclick="showEndedContracts()" title="اضغط لعرض تفاصيل العقود المنتهية"><div class="lbl">العقود المنتهية <span class="muted">(اضغط للتفاصيل)</span></div><div class="num">${endedContracts.length}</div><div class="muted">إجمالي قيمتها: ${money(endedTotal)}</div></div>
    </div>

    <div class="section">
      <div class="section-head"><h3>🔍 بحث شامل</h3></div>
      <div class="search-row"><input id="dashSearch" placeholder="ابحث برقم السند أو الهوية أو الجوال أو اسم المستأجر أو الوحدة أو رقم العقد…"><button class="btn primary" id="dashSearchBtn">بحث</button></div>
      <div id="dashSearchResults"></div>
    </div>

    <div class="section">
      <div class="section-head"><h3>⚠️ قائمة المتأخرين</h3><button class="btn primary" onclick="paymentForm()">+ إضافة سند قبض</button></div>
      ${d.arrears_list.length ? `<div class="table-wrap"><table><tr><th>المستأجر</th><th>الوحدة</th><th>العقار</th><th>المتأخرات</th><th></th></tr>
        ${d.arrears_list.map((r) => `<tr><td>${esc(r.tenant_name)}</td><td>${esc(r.unit_name)}</td><td>${esc(r.property_name)}</td><td class="arrears">${money(r.arrears)}</td>
        <td><button class="btn small primary" onclick="paymentForm(${r.contract_id})">تسجيل دفعة</button> ${reminderBtn(r.tenant_id, r.arrears)} <button class="btn small" onclick="letterForm(${r.contract_id}, null, false, 'demand')">📄 إشعار مطالبة</button></td></tr>`).join('')}</table></div>`
      : '<p class="muted">لا توجد متأخرات — ممتاز 🎉</p>'}
    </div>

    <div class="section">
      <h3>⏰ أقساط قادمة خلال 10 أيام</h3>
      ${d.upcoming_installments && d.upcoming_installments.length ? `<div class="table-wrap"><table><tr><th>المستأجر</th><th>الوحدة</th><th>العقار</th><th>تاريخ الاستحقاق</th><th>قيمة القسط</th><th>المتبقي منه</th><th></th></tr>
        ${d.upcoming_installments.map((r) => `<tr><td>${esc(r.tenant_name)}</td><td>${esc(r.unit_name)}</td><td>${esc(r.property_name)}</td><td>${esc(r.due_date)}</td>
        <td class="money">${money(r.amount)}</td><td>${money(r.remaining)}</td>
        <td><button class="btn small primary" onclick="paymentForm(${r.contract_id})">تسجيل دفعة</button> ${upcomingReminderBtn(r.tenant_id, r.contract_id)} <button class="btn small" onclick="letterForm(${r.contract_id}, null, false, 'demand')">📄 إشعار مطالبة</button></td></tr>`).join('')}</table></div>`
      : '<p class="muted">لا توجد أقساط قادمة خلال 10 أيام</p>'}
    </div>

    <div class="section">
      <h3>📅 عقود تنتهي خلال 60 يوماً</h3>
      ${d.expiring_soon.length ? `<div class="table-wrap"><table><tr><th>المستأجر</th><th>الوحدة</th><th>العقار</th><th>تاريخ الانتهاء</th></tr>
        ${d.expiring_soon.map((r) => `<tr><td>${esc(r.tenant_name)}</td><td>${esc(r.unit_name)}</td><td>${esc(r.property_name)}</td><td>${esc(r.end_date)}</td></tr>`).join('')}</table></div>`
      : '<p class="muted">لا توجد عقود قريبة الانتهاء.</p>'}
    </div>

    <div class="section">
      <h3>🧾 أحدث سندات القبض</h3>
      ${d.recent_payments.length ? `<div class="table-wrap"><table><tr><th>رقم السند</th><th>التاريخ</th><th>المبلغ</th><th></th></tr>
        ${d.recent_payments.map((p) => `<tr><td>${String(p.receipt_no).padStart(4, '0')}</td><td>${esc(String(p.payment_date).slice(0, 10))}</td><td class="money">${money(p.amount)}</td>
        <td><button class="btn small" onclick="showReceipt(${p.id})">عرض السند</button></td></tr>`).join('')}</table></div>`
      : '<p class="muted">لا توجد دفعات بعد.</p>'}
    </div>`;

  const runSearch = async () => {
    const q = $('#dashSearch').value.trim();
    if (!q) { $('#dashSearchResults').innerHTML = ''; return; }
    const results = await api(`/api/search?q=${encodeURIComponent(q)}`);
    $('#dashSearchResults').innerHTML = globalSearchResults(results);
  };
  $('#dashSearchBtn').addEventListener('click', runSearch);
  $('#dashSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
  if (PENDING_SEARCH) {
    $('#dashSearch').value = PENDING_SEARCH;
    PENDING_SEARCH = '';
    runSearch();
  }
}

// تفاصيل بطاقة «المستحق»: مستحق هذا الشهر المتبقي والمتأخرات عند كل مستأجر
async function showDuesDetails() {
  const d = await getDashboard();
  const rows = d.dues_list || [];
  const totOwed = rows.reduce((s, r) => s + (Number(r.owed_now) || 0), 0);
  openModal('المستحقات والمتأخرات — عند مين؟', rows.length ? `
    <div class="table-wrap"><table>
      <tr><th>المستأجر</th><th>الوحدة</th><th>العقار</th><th>المستحق عليه الآن</th><th>القسط القادم</th><th></th></tr>
      ${rows.map((r) => `<tr><td>${esc(r.tenant_name)}</td><td>${esc(r.unit_name)}</td><td>${esc(r.property_name)}</td>
        <td class="${r.owed_now > 0 ? 'arrears' : ''}"><strong>${money(r.owed_now)}</strong></td>
        <td>${r.next_due_date ? `${money(r.next_remaining)} — يستحق ${esc(r.next_due_date)}` : 'مسدد بالكامل ✓'}</td>
        <td><button class="btn small primary" onclick="closeModal(); paymentForm(${r.contract_id})">تسجيل دفعة</button>${r.arrears > 0 ? ' ' + reminderBtn(r.tenant_id, r.arrears) : ''}</td></tr>`).join('')}
      <tr><td colspan="3"><strong>الإجمالي المستحق الآن</strong></td><td class="arrears"><strong>${money(totOwed)}</strong></td><td></td><td></td></tr>
    </table></div>
    <p class="muted">القائمة تشمل كل المستأجرين بعقود سارية. «المستحق عليه الآن» = أقساط بدأ موعدها ولم تُدفع. «القسط القادم» = أول قسط غير مسدد بالكامل وموعد استحقاقه.</p>`
    : '<p class="muted">لا توجد عقود سارية حالياً.</p>');
}

// تفصيل «المستحق خلال الشهر» (تحديث 115 — بطلب عبده): أقساط الشهر نفسه
// عند كل مستأجر، إجماليها والمتبقي منها بعد مدفوعات إيجار الشهر
async function showDueDuringMonthDetails() {
  const d = await getDashboard();
  const rows = (d.dues_list || []).filter((r) => Number(r.due_this_month) > 0)
    .sort((a, b) => (Number(b.due_remaining) || 0) - (Number(a.due_remaining) || 0));
  openModal('المستحق خلال الشهر — عند مين؟', rows.length ? `
    <div class="table-wrap"><table>
      <tr><th>المستأجر</th><th>الوحدة</th><th>العقار</th><th>مستحق الشهر</th><th>المتبقي منه</th><th></th></tr>
      ${rows.map((r) => `<tr><td>${esc(r.tenant_name)}</td><td>${esc(r.unit_name)}</td><td>${esc(r.property_name)}</td>
        <td><strong>${money(r.due_this_month)}</strong></td>
        <td class="${r.due_remaining > 0 ? 'arrears' : ''}">${r.due_remaining > 0 ? money(r.due_remaining) : 'مسدد ✓'}</td>
        <td><button class="btn small primary" onclick="closeModal(); paymentForm(${r.contract_id})">تسجيل دفعة</button></td></tr>`).join('')}
      <tr><td colspan="3"><strong>الإجمالي</strong></td><td><strong>${money(d.due_during_month_total ?? 0)}</strong></td><td class="arrears"><strong>${money(d.due_during_month_remaining ?? 0)}</strong></td><td></td></tr>
    </table></div>
    <p class="muted">«مستحق الشهر» = الأقساط التي يقع استحقاقها داخل الشهر الحالي. «المتبقي منه» = بعد مدفوعات إيجار هذا الشهر.</p>`
    : '<p class="muted">لا توجد أقساط مستحقة خلال هذا الشهر.</p>');
}

// تفصيل «المحصّل خلال الأعوام السابقة» (تحديث 115 — بطلب عبده): كل سنة لوحدها
async function showCollectedPreviousYearsDetails() {
  const d = await getDashboard();
  const years = d.collected_previous_years_by_year || [];
  openModal('المحصّل خلال الأعوام السابقة — سنة بسنة', years.length ? `
    <div class="table-wrap"><table>
      <tr><th>السنة</th><th>عدد السندات</th><th>المبلغ</th></tr>
      ${years.map((y) => `<tr><td><strong>${esc(y.year)}</strong></td><td>${y.count}</td><td class="money"><strong>${money(y.total)}</strong></td></tr>`).join('')}
      <tr><td><strong>الإجمالي</strong></td><td><strong>${years.reduce((s, y) => s + y.count, 0)}</strong></td><td class="money"><strong>${money(d.collected_previous_years ?? 0)}</strong></td></tr>
    </table></div>
    <p class="muted">بنفس منطق المحصّل: تاريخ العملية، والأموال المحتجَزة (عربون/تأمين) ومنصة إيجار لحساب المالك مستثناة.</p>`
    : '<p class="muted">لا توجد تحصيلات قبل هذا العام بعد.</p>');
}

// تفصيل «المحصّل اليوم» عند الضغط على بطاقته — نفس أقسام الشهر (تحديث 72)
async function showCollectedTodayDetails() {
  const d = await getDashboard();
  const groups = d.collected_today_by_method || [];
  const totCount = groups.reduce((s, g) => s + (Number(g.count) || 0), 0);
  openModal('المحصّل اليوم — حسب طريقة الدفع', groups.length ? `
    <div class="table-wrap"><table>
      <tr><th>القسم / طريقة الدفع</th><th>عدد السندات</th><th>المبلغ</th></tr>
      ${groups.map((g) => `<tr><td><strong>${esc(g.group)}</strong></td><td><strong>${g.count}</strong></td><td><strong>${money(g.total)}</strong></td></tr>${g.items.length > 1 ? g.items.map((x) => `<tr><td style="padding-right:22px">↳ ${esc(x.method)}</td><td>${x.count}</td><td>${money(x.total)}</td></tr>`).join('') : ''}`).join('')}
      <tr><td><strong>الإجمالي</strong></td><td><strong>${totCount}</strong></td><td><strong>${money(d.collected_today)}</strong></td></tr>
    </table></div>
    <p class="muted">أقسام محصّل اليوم: نقدي، وبنك (تحويل بنكي وشبكة/مدى)، ومحافظ إلكترونية (فودافون كاش وإنستاباي)، وشيك، ومنصة إيجار لحساب المكتب. العربون والتأمين لا يدخلان المحصّل لأنهما أموال محتجَزة، ومحصّل منصة إيجار لحساب المالك لا يدخل هنا — يظهر في كارته المستقل بلوحة المتابعة.</p>`
    : '<p class="muted">لا توجد تحصيلات اليوم بعد.</p>');
}

// تفصيل «المحصّل هذا الشهر» عند الضغط على بطاقته (تحديث 104 — بطلب عبده):
// أولاً جدول يوم بيوم — كل يوم حُصّل فيه كام — ثم تقسيم الشهر حسب طريقة
// الدفع كما كان. الأيام بلا تحصيل لا تظهر.
async function showCollectedDetails() {
  const d = await getDashboard();
  const days = d.collected_this_month_by_day || [];
  const groups = d.collected_by_method || [];
  const totCount = groups.reduce((s, g) => s + (Number(g.count) || 0), 0);
  openModal('المحصّل هذا الشهر — يوم بيوم', days.length || groups.length ? `
    ${days.length ? `<h4 style="margin:4px 0 6px">📅 كل يوم حصل كام</h4>
    <div class="table-wrap"><table>
      <tr><th>اليوم</th><th>عدد السندات</th><th>المبلغ</th></tr>
      ${days.map((x) => `<tr><td><strong>${esc(x.date)}</strong></td><td>${x.count}</td><td class="money"><strong>${money(x.total)}</strong></td></tr>`).join('')}
      <tr><td><strong>الإجمالي</strong></td><td><strong>${days.reduce((s, x) => s + x.count, 0)}</strong></td><td class="money"><strong>${money(d.collected_this_month)}</strong></td></tr>
    </table></div>` : ''}
    ${groups.length ? `<h4 style="margin:14px 0 6px">💳 حسب طريقة الدفع</h4>
    <div class="table-wrap"><table>
      <tr><th>القسم / طريقة الدفع</th><th>عدد السندات</th><th>المبلغ</th></tr>
      ${groups.map((g) => `<tr><td><strong>${esc(g.group)}</strong></td><td><strong>${g.count}</strong></td><td><strong>${money(g.total)}</strong></td></tr>${g.items.length > 1 ? g.items.map((x) => `<tr><td style="padding-right:22px">↳ ${esc(x.method)}</td><td>${x.count}</td><td>${money(x.total)}</td></tr>`).join('') : ''}`).join('')}
      <tr><td><strong>الإجمالي</strong></td><td><strong>${totCount}</strong></td><td><strong>${money(d.collected_this_month)}</strong></td></tr>
    </table></div>` : ''}
    <p class="muted">أقسام المحصّل هذا الشهر: نقدي، وبنك (تحويل بنكي وشبكة/مدى)، ومحافظ إلكترونية (فودافون كاش وإنستاباي)، وشيك، ومنصة إيجار لحساب المكتب. محصّل منصة إيجار لحساب المالك لا يدخل هنا — يظهر في كارته المستقل بلوحة المتابعة.</p>`
    : '<p class="muted">لا توجد تحصيلات هذا الشهر بعد.</p>');
}

// أسماء الشهور الميلادية بالعربية لجدول «المحصّل هذا العام»
const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const monthLabelAr = (ym) => { const [y, m] = String(ym).split('-'); return `${AR_MONTHS[Number(m) - 1] || ''} ${y}`; };

// تفصيل «المحصّل هذا العام» عند الضغط على بطاقته (تحديث 104 — بطلب عبده):
// أولاً جدول شهر بشهر — كل شهر حُصّل فيه كام (كل شهور السنة تظهر حتى
// الفارغة لتعرف أي شهر كان فاضياً) — ثم تقسيم العام حسب طريقة الدفع
async function showCollectedYearDetails() {
  const d = await getDashboard();
  const months = d.collected_this_year_by_month || [];
  const groups = d.collected_year_by_method || [];
  const totCount = groups.reduce((s, g) => s + (Number(g.count) || 0), 0);
  openModal('المحصّل هذا العام — شهر بشهر', months.length || groups.length ? `
    ${months.length ? `<h4 style="margin:4px 0 6px">📅 كل شهر حصل كام</h4>
    <div class="table-wrap"><table>
      <tr><th>الشهر</th><th>عدد السندات</th><th>المبلغ</th></tr>
      ${months.map((x) => `<tr><td><strong>${esc(monthLabelAr(x.month))}</strong></td><td>${x.count}</td><td class="money"><strong>${money(x.total)}</strong></td></tr>`).join('')}
      <tr><td><strong>الإجمالي</strong></td><td><strong>${months.reduce((s, x) => s + x.count, 0)}</strong></td><td class="money"><strong>${money(d.collected_this_year)}</strong></td></tr>
    </table></div>` : ''}
    ${groups.length ? `<h4 style="margin:14px 0 6px">💳 حسب طريقة الدفع</h4>
    <div class="table-wrap"><table>
      <tr><th>القسم / طريقة الدفع</th><th>عدد السندات</th><th>المبلغ</th></tr>
      ${groups.map((g) => `<tr><td><strong>${esc(g.group)}</strong></td><td><strong>${g.count}</strong></td><td><strong>${money(g.total)}</strong></td></tr>${g.items.length > 1 ? g.items.map((x) => `<tr><td style="padding-right:22px">↳ ${esc(x.method)}</td><td>${x.count}</td><td>${money(x.total)}</td></tr>`).join('') : ''}`).join('')}
      <tr><td><strong>الإجمالي</strong></td><td><strong>${totCount}</strong></td><td><strong>${money(d.collected_this_year)}</strong></td></tr>
    </table></div>` : ''}
    <p class="muted">أقسام المحصّل هذا العام: نقدي، وبنك (تحويل بنكي وشبكة/مدى)، ومحافظ إلكترونية (فودافون كاش وإنستاباي)، وشيك، ومنصة إيجار لحساب المكتب. محصّل منصة إيجار لحساب المالك لا يدخل هنا — يظهر في كارته المستقل بلوحة المتابعة.</p>`
    : '<p class="muted">لا توجد تحصيلات هذا العام بعد.</p>');
}

// نتائج البحث الشامل مجمّعة حسب النوع، مع انتقال مباشر للملف/السند المعني
function globalSearchResults(r) {
  const total = r.tenants.length + r.contracts.length + r.payments.length + r.expenses.length + r.units.length;
  if (!total) return '<p class="muted">لا توجد نتائج مطابقة.</p>';
  let html = '';
  if (r.tenants.length) {
    html += `<h4 style="margin:12px 0 6px">المستأجرون</h4>` + r.tenants.map((t) => `
      <div class="card" style="margin-bottom:6px"><strong>${esc(t.name)}</strong>
      <span class="muted">${esc(t.phone || '')} · الهوية: ${esc(t.id_number || '—')}${t.contract_no ? ` · رقم العقد: ${esc(t.contract_no)}` : ''}</span>
      <button class="btn small primary" onclick="tenantProfile(${t.id})">فتح ملف المستأجر</button></div>`).join('');
  }
  if (r.units.length) {
    html += `<h4 style="margin:12px 0 6px">الوحدات</h4>` + r.units.map((u) => `
      <div class="card" style="margin-bottom:6px"><strong>${esc(u.name)}</strong>
      <span class="muted">${esc(u.property_name)} · ${esc(u.type || '')} · ${esc(u.status || '')}</span>
      <button class="btn small" onclick="go('units')">عرض الوحدات</button></div>`).join('');
  }
  if (r.contracts.length) {
    html += `<h4 style="margin:12px 0 6px">العقود</h4>` + r.contracts.map((c) => `
      <div class="card" style="margin-bottom:6px"><strong>عقد رقم ${c.id}</strong> — ${esc(c.tenant_name)} · ${esc(c.unit_name)} (${esc(c.property_name)})
      <span class="muted">من ${esc(c.start_date)} ${c.end_date ? 'إلى ' + esc(c.end_date) : ''} · إجمالي الإيجار: ${money(c.rent_amount)}</span>
      <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap"><button class="btn small primary" onclick="paymentForm(${c.id})">+ سند قبض</button>
      <button class="btn small" onclick="showTenantStatement(${c.id})">كشف حساب</button></div></div>`).join('');
  }
  if (r.payments.length) {
    html += `<h4 style="margin:12px 0 6px">سندات القبض</h4>` + r.payments.map((p) => `
      <div class="card" style="margin-bottom:6px"><strong>سند ${String(p.receipt_no).padStart(4, '0')}</strong> — ${esc(p.tenant_name)} · ${esc(p.unit_name)}
      <span class="muted">${esc(p.payment_date)} · ${esc(p.method)}</span> <span class="money">${money(p.amount)}</span>
      <button class="btn small" onclick="showReceipt(${p.id})">عرض السند</button></div>`).join('');
  }
  if (r.expenses.length) {
    html += `<h4 style="margin:12px 0 6px">سندات الصرف / المصروفات</h4>` + r.expenses.map((e) => `
      <div class="card" style="margin-bottom:6px"><strong>سند صرف ${e.voucher_no ? String(e.voucher_no).padStart(4, '0') : '—'}</strong> — ${esc(e.category)}${e.description ? ' — ' + esc(e.description) : ''}
      <span class="muted">${esc(e.expense_date)} · ${esc(e.property_name)}</span> <span class="money">${money(e.amount)}</span>
      <button class="btn small" onclick="showExpenseVoucher(${e.id})">عرض السند</button></div>`).join('');
  }
  return html;
}

function tenantResultCards(results) {
  if (!results.length) return '<p class="muted">لا توجد نتائج.</p>';
  return results.map((t) => `
    <div class="card" style="margin-bottom:8px">
      <strong>${esc(t.name)}</strong> <span class="muted">${esc(t.phone || '')}</span>
      ${t.contract_no ? `<span class="badge">رقم العقد: ${esc(t.contract_no)}</span>` : ''}
      ${t.units && t.units.length ? `<span class="badge">${esc(t.units.join('، '))}</span>` : ''}
      <div style="margin-top:6px">إجمالي ما سدده: <span class="money">${money(t.total_paid)}</span> ·
      سندات: ${t.receipts_count} · المتأخرات: <span class="${t.arrears > 0 ? 'arrears' : ''}">${money(t.arrears)}</span></div>
      <div style="margin-top:8px"><button class="btn small primary" onclick="tenantProfile(${t.id})">فتح ملف المستأجر</button></div>
    </div>`).join('');
}

// ---------------- تذكير بالدفع عبر واتساب ----------------
// تحويل الرقم المحلي إلى الصيغة الدولية التي يفهمها wa.me (تحديث 71 —
// بطلب عبده: «بيفتح الواتس ولكنه مش بيفتح محادثة المستأجر»): الأرقام
// العربية المشرقية (٠١٢٣) كانت تُحذف كلها فيخرج الرابط بلا رقم، والرقم
// السعودي بلا صفر بادئ أو ببادئة 00 كان يمرّ كما هو فيفتح واتساب على
// رقم غير صالح — تُعالج كل الصيغ هنا لأنها نقطة العبور الوحيدة للروابط.
function normalizePhone(phone) {
  let p = String(phone || '')
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/\D/g, '');
  if (p.startsWith('00')) p = p.slice(2);
  if (/^05\d{8}$/.test(p)) p = '966' + p.slice(1);
  else if (/^5\d{8}$/.test(p)) p = '966' + p;
  else if (/^01\d{9}$/.test(p)) p = '20' + p.slice(1);
  else if (/^1\d{9}$/.test(p)) p = '20' + p;
  return p;
}
function reminderMessage({ company, tenantName, amount, unitName }) {
  return [
    `السلام عليكم ورحمة الله وبركاته، ${tenantName}`,
    company ? `معكم ${company}.` : 'معكم إدارة الأملاك.',
    `نذكّركم بوجود مبلغ متأخر مستحق قدره ${amount} ${CUR.label}${unitName ? ` عن الوحدة (${unitName})` : ''}.`,
    'نرجو التكرم بالسداد في أقرب وقت ممكن، وشاكرين لكم حسن تعاونكم.',
  ].join('\n');
}
function reminderMessageEn({ company, tenantName, amount, unitName, propertyName }) {
  const from = company ? `greetings from ${company}.` : 'greetings from the property management office.';
  const place = unitName
    ? ` for unit ${unitName}${propertyName ? ` (${propertyName})` : ''}`
    : (propertyName ? ` for ${propertyName}` : '');
  return `Dear ${tenantName}, ${from} This is a kind reminder that an amount of ${amount} ${CUR.code} is overdue${place}. We would appreciate payment at your earliest convenience. Thank you.`;
}
function reminderMessageUr({ company, tenantName, amount, unitName, propertyName }) {
  const from = company ? `${company} کی جانب سے` : 'جائیداد انتظامیہ کی جانب سے';
  const place = unitName
    ? `یونٹ ${unitName}${propertyName ? ` (${propertyName})` : ''} کے کرایے کی مد میں`
    : 'آپ کے ذمے کرایے کی مد میں';
  return [
    `محترم ${tenantName} صاحب، السلام علیکم ورحمۃ اللہ وبرکاتہ۔`,
    `${from} اطلاع دی جاتی ہے کہ ${place} مبلغ ${amount} ریال واجب الادا ہے۔`,
    'براہ کرم جلد از جلد ادائیگی کی زحمت فرمائیں۔ آپ کے تعاون کے ہم شکر گزار ہیں۔',
  ].join('\n');
}
// رسائل التذكير المسبق (القسط لم يستحق بعد) — تنبيه ودي قبل الاستحقاق
function preDueMessage({ company, amount, unitName, dueDate }) {
  const office = company || 'إدارة الأملاك';
  return `تذكير ودي من ${office}: قسط الإيجار البالغ ${amount} ${CUR.label}${unitName ? ` للوحدة ${unitName}` : ''} يستحق بتاريخ ${dueDate}. شاكرين تعاونكم.`;
}
function preDueMessageEn({ company, amount, unitName, dueDate }) {
  const office = company || 'the property management office';
  return `Friendly reminder from ${office}: your rent installment of ${amount} ${CUR.code}${unitName ? ` for unit ${unitName}` : ''} is due on ${dueDate}. Thank you for your cooperation.`;
}
function preDueMessageUr({ company, amount, unitName, dueDate }) {
  const office = company || 'جائیداد انتظامیہ';
  return `${office} کی جانب سے دوستانہ یاد دہانی: ${unitName ? `یونٹ ${unitName} کے ` : ''}کرایے کی قسط ${amount} ${CUR.label} بتاریخ ${dueDate} واجب الادا ہے۔ آپ کے تعاون کا شکریہ۔`;
}
function reminderMessageBn({ company, tenantName, amount, unitName, propertyName }) {
  const from = company ? `${company} এর পক্ষ থেকে` : 'সম্পত্তি ব্যবস্থাপনা অফিসের পক্ষ থেকে';
  const place = unitName
    ? `ইউনিট ${unitName}${propertyName ? ` (${propertyName})` : ''} এর ভাড়া বাবদ`
    : (propertyName ? `${propertyName} এর ভাড়া বাবদ` : 'ভাড়া বাবদ');
  return [
    `প্রিয় ${tenantName}, আসসালামু আলাইকুম।`,
    `${from} জানানো যাচ্ছে যে, ${place} ${amount} ${CUR.label} বকেয়া রয়েছে।`,
    'অনুগ্রহ করে যত দ্রুত সম্ভব পরিশোধ করুন। আপনার সহযোগিতার জন্য ধন্যবাদ।',
  ].join('\n');
}
function reminderMessageHi({ company, tenantName, amount, unitName, propertyName }) {
  const from = company ? `${company} की ओर से` : 'संपत्ति प्रबंधन कार्यालय की ओर से';
  const place = unitName
    ? `यूनिट ${unitName}${propertyName ? ` (${propertyName})` : ''} के किराए के रूप में`
    : (propertyName ? `${propertyName} के किराए के रूप में` : 'किराए के रूप में');
  return [
    `प्रिय ${tenantName}, अस्सलामु अलैकुम।`,
    `${from} सूचित किया जाता है कि, ${place} ${amount} ${CUR.label} बकाया है।`,
    'कृपया जल्द से जल्द भुगतान करें। आपके सहयोग के लिए धन्यवाद।',
  ].join('\n');
}
function preDueMessageBn({ company, amount, unitName, dueDate }) {
  const office = company || 'সম্পত্তি ব্যবস্থাপনা অফিস';
  return `${office} এর পক্ষ থেকে বন্ধুত্বপূর্ণ অনুস্মারক: ${unitName ? `ইউনিট ${unitName} এর ` : ''}ভাড়ার কিস্তি ${amount} ${CUR.label}, পরিশোধের তারিখ ${dueDate}। আপনার সহযোগিতার জন্য ধন্যবাদ।`;
}
function preDueMessageHi({ company, amount, unitName, dueDate }) {
  const office = company || 'संपत्ति प्रबंधन कार्यालय';
  return `${office} की ओर से मित्रतापूर्ण अनुस्मारक: ${unitName ? `यूनिट ${unitName} के ` : ''}किराए की किस्त ${amount} ${CUR.label}, भुगतान की तिथि ${dueDate}। आपके सहयोग के लिए धन्यवाद।`;
}
// اختيار القالب حسب الوضع: slots.mode = 'predue' قبل الاستحقاق،
// وغير ذلك رسالة المتأخرات الحالية. الوضع يُحسم من تاريخ الاستحقاق.
function reminderMessageFor(lang, slots) {
  let msg;
  if (slots && slots.mode === 'predue') {
    if (lang === 'en') msg = preDueMessageEn(slots);
    else if (lang === 'ur') msg = preDueMessageUr(slots);
    else if (lang === 'bn') msg = preDueMessageBn(slots);
    else if (lang === 'hi') msg = preDueMessageHi(slots);
    else msg = preDueMessage(slots);
  } else if (lang === 'en') msg = reminderMessageEn(slots);
  else if (lang === 'ur') msg = reminderMessageUr(slots);
  else if (lang === 'bn') msg = reminderMessageBn(slots);
  else if (lang === 'hi') msg = reminderMessageHi(slots);
  else msg = reminderMessage(slots);
  // ترقيم التذكير (تحديث 114 — بطلب عبده): الرقم في أول الرسالة بلغة
  // الرسالة نفسها، ويتصفّر العدّاد عند سداد المتأخرات
  const n = slots && Number(slots.reminderNo);
  if (n >= 1) {
    const head = lang === 'en' ? `Reminder No. (${n})`
      : lang === 'ur' ? `یاد دہانی نمبر (${n})`
      : lang === 'bn' ? `অনুস্মারক নং (${n})`
      : lang === 'hi' ? `अनुस्मारक संख्या (${n})`
      : `تذكير رقم (${n})`;
    msg = `${head}\n${msg}`;
  }
  return msg;
}
// شارة عدّاد التذكيرات جنب الزرار (تحديث 114): كم مرة أُرسل وآخر مرة متى
function reminderCountBadge(tenantId) {
  const t = CACHE.tenants.find((x) => x.id === Number(tenantId));
  const n = t ? Number(t.reminder_count) || 0 : 0;
  if (!n) return '';
  const last = t.last_reminder_at ? String(t.last_reminder_at).slice(0, 10) : '';
  return ` <span class="muted" style="font-size:12px">أُرسل ${n} ${n === 1 ? 'مرة' : 'مرات'}${last ? ` — آخرها ${last}` : ''}</span>`;
}
function reminderLink(phone, message) {
  return `https://wa.me/${normalizePhone(phone)}?text=${encodeURIComponent(message)}`;
}
function reminderBtn(tenantId, arrears) {
  const t = CACHE.tenants.find((x) => x.id === Number(tenantId));
  if (!t || !t.phone) {
    return `<button class="btn small" disabled title="لا يوجد رقم جوال مسجل لهذا المستأجر — أضف الرقم من ملف المستأجر أولاً">💬 تذكير واتساب</button> <span class="muted" style="font-size:12px">لا يوجد جوال مسجل</span>`;
  }
  return `<button class="btn small" onclick="paymentReminder(${tenantId}, ${Number(arrears || 0)})">💬 تذكير واتساب</button>${reminderCountBadge(tenantId)}`;
}
function paymentReminder(tenantId, arrears) {
  const t = CACHE.tenants.find((x) => x.id === Number(tenantId));
  if (!t || !t.phone) return;
  const tContracts = CACHE.contracts.filter((c) => c.tenant_id === t.id);
  const unitNames = tContracts.map((c) => c.unit_name).filter(Boolean);
  const propNames = [...new Set(tContracts.map((c) => c.property_name).filter(Boolean))];
  const slots = {
    mode: 'arrears',
    company: (CACHE.settings || {}).company_name || '',
    tenantName: t.name,
    amount: Number(arrears || 0).toLocaleString('en-US'),
    unitName: unitNames.join('، '),
    propertyName: propNames.join('، '),
  };
  openReminderModal(t, slots);
}
// تذكير من صف «أقساط قادمة»: يجلب القسط التالي غير المسدد للعقد ويختار
// الوضع تلقائياً — اليوم قبل الاستحقاق = تذكير مسبق ودي، وإلا متأخرات.
async function upcomingReminder(tenantId, contractId) {
  const t = CACHE.tenants.find((x) => x.id === Number(tenantId));
  if (!t || !t.phone) return;
  const prof = await api(`/api/tenants/${t.id}/profile`);
  const cc = (prof.contracts || []).find((x) => x.id === Number(contractId));
  if (!cc) return;
  const c = CACHE.contracts.find((x) => x.id === Number(contractId)) || {};
  const nu = cc.next_unpaid;
  const today = todayStr();
  let slots;
  if (nu && nu.due_date && today < nu.due_date) {
    slots = {
      mode: 'predue',
      company: (CACHE.settings || {}).company_name || '',
      tenantName: t.name,
      amount: Number(nu.amount || 0).toLocaleString('en-US'),
      unitName: c.unit_name || '',
      propertyName: c.property_name || '',
      dueDate: nu.due_date,
    };
  } else {
    slots = {
      mode: 'arrears',
      company: (CACHE.settings || {}).company_name || '',
      tenantName: t.name,
      amount: Number(cc.arrears || 0).toLocaleString('en-US'),
      unitName: c.unit_name || '',
      propertyName: c.property_name || '',
    };
  }
  openReminderModal(t, slots);
}
function upcomingReminderBtn(tenantId, contractId) {
  const t = CACHE.tenants.find((x) => x.id === Number(tenantId));
  if (!t || !t.phone) {
    return `<button class="btn small" disabled title="لا يوجد رقم جوال مسجل لهذا المستأجر — أضف الرقم من ملف المستأجر أولاً">💬 تذكير واتساب</button> <span class="muted" style="font-size:12px">لا يوجد جوال مسجل</span>`;
  }
  return `<button class="btn small" onclick="upcomingReminder(${tenantId}, ${contractId})">💬 تذكير واتساب</button>${reminderCountBadge(tenantId)}`;
}
function openReminderModal(t, slots) {
  // رقم هذا التذكير = العدّاد المحفوظ + 1 (تحديث 114) — يُحسب قبل بناء
  // الرسالة ليظهر الرقم فيها، ويُحفظ العدّاد عند فتح واتساب أو النسخ
  slots.reminderNo = (Number(t.reminder_count) || 0) + 1;
  let currentMsg = reminderMessageFor('ar', slots);
  openModal('تذكير بالدفع عبر واتساب', `
    <p class="muted">ده التذكير رقم (${slots.reminderNo}) لـ${esc(t.name)} (${esc(t.phone)}) — راجع الرسالة ثم افتح واتساب لإرسالها:</p>
    <label>لغة الرسالة<select id="reminderLang">
      <option value="ar" selected>العربية</option>
      <option value="en">English</option>
      <option value="ur">اردو</option>
      <option value="bn">বাংলা (بنغالي)</option>
      <option value="hi">हिन्दी (هندي)</option>
    </select></label>
    <div class="amount-words" id="reminderText" style="white-space:pre-wrap">${esc(currentMsg)}</div>
    <div class="form-actions">
      <a class="btn primary" id="reminderWa" style="text-align:center;text-decoration:none;line-height:2" href="${reminderLink(t.phone, currentMsg)}" target="_blank" rel="noopener">💬 فتح واتساب</a>
      <button class="btn" id="copyReminder" type="button">📋 نسخ الرسالة</button>
    </div>
    <p class="error" id="copyMsg"></p>`);
  $('#reminderLang').addEventListener('change', (e) => {
    const lang = e.target.value;
    currentMsg = reminderMessageFor(lang, slots);
    const box = $('#reminderText');
    box.textContent = currentMsg;
    box.dir = (lang === 'en' || lang === 'bn' || lang === 'hi') ? 'ltr' : 'rtl';
    box.style.textAlign = (lang === 'en' || lang === 'bn' || lang === 'hi') ? 'left' : '';
    $('#reminderWa').href = reminderLink(t.phone, currentMsg);
  });
  // حفظ العدّاد مرة واحدة لكل فتح للنافذة: عند فتح واتساب أو نسخ الرسالة
  let reminderCounted = false;
  const countReminderOnce = async () => {
    if (reminderCounted) return;
    reminderCounted = true;
    try {
      const r = await api(`/api/tenants/${t.id}/reminder`, { method: 'POST', body: JSON.stringify({}) });
      t.reminder_count = r.reminder_count;
      t.last_reminder_at = r.last_reminder_at;
      const cached = CACHE.tenants.find((x) => x.id === t.id);
      if (cached) { cached.reminder_count = r.reminder_count; cached.last_reminder_at = r.last_reminder_at; }
    } catch (_) { /* فشل حفظ العدّاد لا يمنع الإرسال */ }
  };
  $('#reminderWa').addEventListener('click', countReminderOnce);
  $('#copyReminder').addEventListener('click', async () => {
    countReminderOnce();
    const out = $('#copyMsg');
    try {
      await navigator.clipboard.writeText(currentMsg);
      out.style.color = 'var(--ok)';
      out.textContent = 'تم نسخ الرسالة ✅ الصقها في أي محادثة.';
    } catch (_) {
      out.textContent = 'تعذّر النسخ التلقائي — حدّد نص الرسالة أعلاه وانسخه يدوياً.';
    }
  });
}

// ---------------- العقارات ----------------
function propertyRowsHtml(list) {
  if (!list.length) return '<p class="muted">لا توجد عقارات مطابقة لبحثك.</p>';
  return `<div class="table-wrap"><table><tr><th>الاسم</th><th>العنوان</th><th>المالك</th><th>الوحدات</th><th></th></tr>
    ${list.map((p) => `<tr><td><strong>${esc(p.name)}</strong></td><td>${esc(p.address || '')}</td><td>${esc(p.owner_name || '')}</td>
      <td>${CACHE.units.filter((u) => u.property_id === p.id).length}</td>
      <td><button class="btn small" onclick="propertyForm(${p.id})">تعديل</button>
      <button class="btn small" onclick="statementFor(${p.id})">كشف حساب</button>
      ${delBtn('properties', p.id, esc(p.name))}</td></tr>`).join('')}</table></div>`;
}
async function viewProperties() {
  await refreshCache();
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>العقارات</h3><button class="btn primary" onclick="propertyForm()">+ إضافة عقار</button></div>
      ${CACHE.properties.length ? `<div class="search-row"><input id="propSearch" placeholder="ابحث باسم العقار أو المالك أو العنوان…"></div>
      <div id="propTableWrap">${propertyRowsHtml(CACHE.properties)}</div>`
      : '<p class="muted">لا توجد عقارات بعد. ابدأ بإضافة أول عقار.</p>'}
    </div>`;
  const propSearchEl = $('#propSearch');
  if (propSearchEl) propSearchEl.addEventListener('input', () => {
    const normP = (s) => String(s || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim().toLowerCase();
    const q = normP(propSearchEl.value);
    const list = q ? CACHE.properties.filter((p) => normP(`${p.name} ${p.owner_name || ''} ${p.address || ''}`).includes(q)) : CACHE.properties;
    $('#propTableWrap').innerHTML = propertyRowsHtml(list);
  });
}
function propertyForm(id) {
  const p = id ? CACHE.properties.find((x) => x.id === id) : {};
  formModal(id ? 'تعديل عقار' : 'إضافة عقار', `
    <label>اسم العقار *<input name="name" required value="${esc(p.name || '')}"></label>
    <label>العنوان<input name="address" value="${esc(p.address || '')}"></label>
    <label>اسم المالك<input name="owner_name" value="${esc(p.owner_name || '')}"></label>
    <label>ملاحظات<textarea name="notes" rows="2">${esc(p.notes || '')}</textarea></label>`,
    async (data) => { id ? await api(`/api/properties/${id}`, { method: 'PUT', body: JSON.stringify(data) }) : await api('/api/properties', { method: 'POST', body: JSON.stringify(data) }); render(); });
}
function statementFor(propertyId) { go('statement'); setTimeout(() => { const s = $('#stmtProperty'); if (s) { s.value = propertyId; loadStatement(); } }, 60); }

// ---------------- الوحدات ----------------
function unitRowsHtml(list) {
  if (!list.length) return '<p class="muted">لا توجد وحدات مطابقة لبحثك.</p>';
  return `<div class="table-wrap"><table><tr><th>الوحدة</th><th>العقار</th><th>النوع</th><th>الدور</th><th>الإيجار الافتراضي</th><th>الحالة</th><th></th></tr>
    ${list.map((u) => `<tr><td><strong>${esc(u.name)}</strong></td><td>${esc(propName(u.property_id))}</td><td>${esc(u.type || '')}</td><td>${esc(u.floor || '')}</td>
      <td>${money(u.default_rent)}</td><td><span class="badge ${u.status === 'مؤجرة' ? 'green' : u.status === 'صيانة' ? 'red' : 'gray'}">${esc(u.status)}</span></td>
      <td><button class="btn small" onclick="meterModal(${u.id})">العدادات</button>
      <button class="btn small" onclick="unitForm(${u.id})">تعديل</button>
      ${delBtn('units', u.id, esc(u.name))}</td></tr>`).join('')}</table></div>`;
}
async function viewUnits() {
  await refreshCache();
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>الوحدات</h3><button class="btn primary" onclick="unitForm()">+ إضافة وحدة</button></div>
      ${CACHE.units.length ? `<div class="search-row"><input id="unitSearch" placeholder="ابحث باسم العقار أو الوحدة…"></div>
      <div id="unitTableWrap">${unitRowsHtml(CACHE.units)}</div>`
      : '<p class="muted">لا توجد وحدات بعد.</p>'}
    </div>`;
  const searchEl = $('#unitSearch');
  if (searchEl) searchEl.addEventListener('input', () => {
    const normU = (s) => String(s || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim().toLowerCase();
    const q = normU(searchEl.value);
    const list = q ? CACHE.units.filter((u) => normU(`${propName(u.property_id)} ${u.name}`).includes(q)) : CACHE.units;
    $('#unitTableWrap').innerHTML = unitRowsHtml(list);
  });
}
// مفتاح مقارنة اسم الوحدة (تحديث 57): مثل السيرفر — مسافات وأرقام موحّدة
function unitNameKeyF(name) {
  return String(name || '').trim().replace(/\s+/g, ' ')
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .toLowerCase();
}
function unitForm(id) {
  const u = id ? CACHE.units.find((x) => x.id === id) : {};
  formModal(id ? 'تعديل وحدة' : 'إضافة وحدة', `
    <label>بحث عن العقار<input id="unitPropSearch" placeholder="اكتب اسم العقار لتصفية القائمة…"></label>
    <label>العقار *<select name="property_id" id="unitPropSelect" required>${CACHE.properties.map((p) => `<option value="${p.id}" ${u.property_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <label>اسم/رقم الوحدة *<input name="name" required value="${esc(u.name || '')}" placeholder="مثال: شقة 3"></label>
    <label>النوع<input name="type" value="${esc(u.type || 'شقة')}"></label>
    <label>الدور<input name="floor" value="${esc(u.floor || '')}"></label>
    <label>الإيجار الافتراضي (${CUR.label})<input name="default_rent" type="number" step="0.01" min="0" value="${u.default_rent ?? 0}"></label>
    <label>الحالة<select name="status">${['شاغرة', 'مؤجرة', 'صيانة'].map((s) => `<option ${u.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <label>ملاحظات<textarea name="notes" rows="2">${esc(u.notes || '')}</textarea></label>`,
    async (data) => { data.property_id = Number(data.property_id); data.default_rent = Number(data.default_rent || 0);
      // فحص فوري قبل الإرسال (والسيرفر يفرضه أيضاً — تحديث 57)
      const key = unitNameKeyF(data.name);
      const dup = (CACHE.units || []).find((x) => Number(x.property_id) === data.property_id && (!id || Number(x.id) !== Number(id)) && unitNameKeyF(x.name) === key);
      if (dup) throw new Error('هذه الوحدة موجودة بالفعل في نفس العقار');
      id ? await api(`/api/units/${id}`, { method: 'PUT', body: JSON.stringify(data) }) : await api('/api/units', { method: 'POST', body: JSON.stringify(data) }); render(); });
  // بحث العقار (تحديث 94 — بطلب عبده: «بقعد ادور كتير»): تصفية فورية
  // لقائمة العقارات بالاسم أو المالك أو العنوان أثناء الكتابة، مع تثبيت
  // الاختيار الحالي أعلى القائمة حتى لا يضيع أثناء التعديل
  const upSearch = document.getElementById('unitPropSearch');
  const upSelect = document.getElementById('unitPropSelect');
  if (upSearch && upSelect) upSearch.addEventListener('input', () => {
    const normU = (s) => String(s || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim().toLowerCase();
    const q = normU(upSearch.value);
    const cur = Number(upSelect.value);
    const list = q ? CACHE.properties.filter((p) => normU(`${p.name} ${p.owner_name || ''} ${p.address || ''}`).includes(q)) : CACHE.properties;
    const pinned = list.some((p) => p.id === cur) ? list : [CACHE.properties.find((p) => p.id === cur), ...list].filter(Boolean);
    upSelect.innerHTML = pinned.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    upSelect.value = String(cur);
  });
}

// ---------------- المستأجرون ----------------
async function viewTenants() {
  await refreshCache();
  const all = await api('/api/tenants-search?q=');
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>المستأجرون</h3><button class="btn primary" onclick="tenantForm()">+ إضافة مستأجر</button></div>
      <div class="search-row"><input id="tenantSearch" placeholder="ابحث بالاسم أو رقم الجوال أو رقم العقد أو رقم الوحدة…"><button class="btn primary" id="tenantSearchBtn">بحث</button></div>
      <div id="tenantResults">${tenantResultCards(all)}</div>
      <div class="table-wrap"><table><tr><th>الاسم</th><th>الجوال</th><th>الهوية</th><th>رقم العقد</th><th></th></tr>
      ${CACHE.tenants.map((t) => `<tr><td><strong>${esc(t.name)}</strong></td><td>${esc(t.phone || '')}</td><td>${esc(t.id_number || '')}</td><td>${esc(t.contract_no || '')}</td>
        <td><button class="btn small primary" onclick="tenantProfile(${t.id})">الملف</button>
        <button class="btn small" onclick="tenantForm(${t.id})">تعديل</button>
        ${delBtn('tenants', t.id, esc(t.name))}</td></tr>`).join('')}</table></div>
    </div>`;
  const run = async () => {
    const q = $('#tenantSearch').value.trim();
    $('#tenantResults').innerHTML = tenantResultCards(await api(`/api/tenants-search?q=${encodeURIComponent(q)}`));
  };
  $('#tenantSearchBtn').addEventListener('click', run);
  $('#tenantSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
}
function tenantForm(id) {
  const t = id ? CACHE.tenants.find((x) => x.id === id) : {};
  formModal(id ? 'تعديل مستأجر' : 'إضافة مستأجر', `
    <label>الاسم *<input name="name" required value="${esc(t.name || '')}"></label>
    <label>رقم الجوال<input name="phone" value="${esc(t.phone || '')}"></label>
    <label>رقم الهوية<input name="id_number" value="${esc(t.id_number || '')}"></label>
    <label>رقم العقد<input name="contract_no" value="${esc(t.contract_no || '')}" placeholder="الرقم الذي تضيفه يظهر في كل سندات المستأجر"></label>
    <label>البريد الإلكتروني<input name="email" value="${esc(t.email || '')}"></label>
    <label>ملاحظات<textarea name="notes" rows="2">${esc(t.notes || '')}</textarea></label>`,
    async (data) => { id ? await api(`/api/tenants/${id}`, { method: 'PUT', body: JSON.stringify(data) }) : await api('/api/tenants', { method: 'POST', body: JSON.stringify(data) }); render(); });
}

// ---------------- خطابات الزيادة والإخلاء (تحديث 43) ----------------
// العربية هي الأساس دائماً، ويمكن إضافة لغة ثانية أسفلها: إنجليزي/أردو/بنغالي
const LETTER_CYCLES = {
  ar: CYCLE_LABELS,
  en: { monthly: 'monthly', quarterly: 'quarterly', semiannual: 'semi-annual', annual: 'annual' },
  ur: { monthly: 'ماہانہ', quarterly: 'سہ ماہی', semiannual: 'ششماہی', annual: 'سالانہ' },
  bn: { monthly: 'মাসিক', quarterly: 'ত্রৈমাসিক', semiannual: 'ষাণ্মাসিক', annual: 'বার্ষিক' },
};
const LETTER_REASONS = {
  expiry: { ar: 'انتهاء مدة العقد', en: 'expiry of the lease term', ur: 'مدتِ کرایہ ختم ہونا', bn: 'ইজারার মেয়াদ শেষ হওয়া' },
  late: { ar: 'التأخر في سداد الإيجار', en: 'delay in rent payment', ur: 'کرایہ کی ادائیگی میں تاخیر', bn: 'ভাড়া পরিশোধে বিলম্ব' },
  owner: { ar: 'رغبة المالك في استرداد الوحدة', en: "the owner's wish to recover the unit", ur: 'مالک کی یونٹ واپس لینے کی خواہش', bn: 'মালিকের ইউনিট ফেরত নেওয়ার ইচ্ছা' },
  breach: { ar: 'مخالفة شروط العقد', en: 'breach of the lease terms', ur: 'معاہدے کی شرائط کی خلاف ورزی', bn: 'ইজারার শর্ত ভঙ্গ' },
  demolition: { ar: 'هدم أو ترميم العقار', en: 'demolition or renovation of the property', ur: 'عمارت کی مسماری یا مرمت', bn: 'ভবন ভেঙে ফেলা বা সংস্কার' },
  other: { ar: 'أسباب إدارية', en: 'administrative reasons', ur: 'انتظامی وجوہات', bn: 'প্রশাসনিক কারণ' },
};
const LETTER_SIG = { ar: 'إدارة المكتب', en: 'The Management', ur: 'دفتر انتظامیہ', bn: 'ব্যবস্থাপনা' };
const LETTER_SIGN_LABEL = { ar: 'التوقيع', en: 'Signature', ur: 'دستخط', bn: 'স্বাক্ষর' };
const LETTER_STAMP_LABEL = { ar: 'الختم', en: 'Stamp', ur: 'مہر', bn: 'সিল' };
const LETTER_TYPE_LABELS = { renewal: 'نهاية إيجار وزيادة عند التجديد', increase: 'زيادة القيمة الإيجارية', eviction: 'إخلاء الوحدة', clearance: 'إخلاء طرف — إقرار المستأجر', mgmt: 'عقد إدارة أملاك', demand: 'إشعار مطالبة بالسداد' };
// تحديث 76: توقيع المستأجر وتاريخه في ذيل إقرار إخلاء الطرف (يوقّع المستأجر لا المكتب)
const LETTER_TENANT_SIG_LABEL = { ar: 'توقيع المستأجر', en: "Tenant's signature", ur: 'کرایہ دار کے دستخط', bn: 'ভাড়াটিয়ার স্বাক্ষর' };
const LETTER_DATE_LABEL = { ar: 'التاريخ', en: 'Date', ur: 'تاریخ', bn: 'তারিখ' };
// تحديث 73: فقرات إضافية لخطاب الإخلاء — المتأخرات (عند سبب التأخر) وبند التسليم والتصفية
function evictExtras(lang, d) {
  const out = [];
  if (d.reasonKey === 'late' && d.arrears) {
    out.push({
      ar: `ونلفت عنايتكم إلى أن إجمالي المتأخرات المستحقة عليكم حتى تاريخه يبلغ ${d.arrears} ${CUR.label}، ويرجى سدادها كاملة قبل تاريخ الإخلاء المحدد أعلاه.`,
      en: `Please note that your total outstanding arrears to date amount to ${d.arrears} ${CUR.code}, which must be settled in full before the vacate date stated above.`,
      ur: `براہ کرم نوٹ فرمائیں کہ آج تک آپ کے ذمے کل بقایاجات ${d.arrears} ${CUR.label} ہیں، جنہیں اوپر دی گئی خالی کرنے کی تاریخ سے پہلے مکمل ادا کرنا ضروری ہے۔`,
      bn: `অনুগ্রহ করে লক্ষ্য করুন, আজ পর্যন্ত আপনার মোট বকেয়া ${d.arrears} ${CUR.label}, যা উপরে উল্লিখিত খালি করার তারিখের আগে সম্পূর্ণ পরিশোধ করতে হবে।`,
    }[lang] || '');
  }
  if (d.handover === '1') {
    out.push({
      ar: 'وعند الإخلاء يرجى تسليم الوحدة والمفاتيح إلى المكتب بحالتها، مع تسوية قراءات عدادات الكهرباء والمياه حتى تاريخ التسليم.',
      en: 'Upon vacating, please hand over the unit and its keys to the office in their condition, with electricity and water meter readings settled up to the handover date.',
      ur: 'خالی کرتے وقت براہ کرم یونٹ اور اس کی چابیاں دفتر کے حوالے کریں، اور حوالگی کی تاریخ تک بجلی اور پانی کے میٹروں کی ریڈنگ کا تصفیہ کریں۔',
      bn: 'খালি করার সময় অনুগ্রহ করে ইউনিট ও এর চাবি অফিসে হস্তান্তর করুন এবং হস্তান্তরের তারিখ পর্যন্ত বিদ্যুৎ ও পানির মিটার রিডিং নিষ্পত্তি করুন।',
    }[lang] || '');
  }
  return out.filter(Boolean);
}
// تاريخ الخطاب مزدوجاً: هجري وميلادي معاً (يُدخل بأي تقويم ويُطبع بالاثنين)
function letterDualDate(ddmmyyyy, lang) {
  const iso = ddmmyyyyToIso(ddmmyyyy);
  if (!iso) return ddmmyyyy || '';
  const hp = isoToHijriParts(iso); const h = `${hp.d}/${hp.m}/${hp.y}`;
  const g = fmtGregFull(iso);
  if (lang === 'en') return `${g} (corresponding to ${h} AH)`;
  if (lang === 'bn') return `${g} (${h} হিজরি)`;
  return `${h} هـ الموافق ${g} م`;
}
function letterText(lang, type, d) {
  const reason = (LETTER_REASONS[d.reasonKey] || LETTER_REASONS.other)[lang];
  const endDate = letterDualDate(d.endDate, lang);
  const effDate = letterDualDate(d.effDate, lang);
  const vacateDate = letterDualDate(d.vacateDate, lang);
  if (type === 'mgmt') {
    // تحديث 79 — عقد إدارة أملاك بين المكتب (الطرف الثاني) والمالك (الطرف الأول)،
    // بنص وبنود نسخة عبده حرفياً؛ النسب (إدارة/خدمات/تحصيل قضائي) ودورة التحويل
    // وبيانات العقار والصك متغيرات من النموذج، والباقي ثابت. عربي فقط (عقد قانوني)،
    // والتوقيع للطرفين معاً
    const deedDate = letterDualDate(d.deedDate, lang);
    const propLine = `عقار الطرف الأول «${d.propertyName}»${d.district ? ` الواقع في حي ${d.district}` : ''}${d.deedNo ? `، صك رقم ${d.deedNo} بتاريخ ${deedDate}` : ''}${d.areaM ? `، مساحته ${d.areaM} متر مربع` : ''}${d.propDesc ? `، عبارة عن ${d.propDesc}` : ''}`;
    // تحديث 105 — البند 4 من التزامات الطرف الأول (نسبة خدمات المكتب) اختياري:
    // بيظهر بس لو نسبة الخدمات أكبر من صفر، ولو صفر بيختفي من العقد خالص.
    // الخطابات بتتعرض من بياناتها المحفوظة، فالتعديل بيظهر بأثر رجعي على أي
    // عقد محفوظ أول ما يتفتح أو يطبع من جديد
    const svcClause = Number(d.servicesPct) > 0 ? [`4- يتم إضافة ${d.servicesPct}% على قيمة إيجار الوحدة السكنية مقابل خدمات المكتب.`] : [];
    return { title: 'عقد إدارة أملاك', dualSig: true, paras: [
      '##موضوع العقد',
      `بعون الله تم الاتفاق بين الطرفين الموضحة بياناتهما أدناه على أن يقوم الطرف الثاني بإدارة ${propLine}.`,
      '##مدة العقد',
      `مدة العقد ${d.durationLabel || 'سنة هجرية واحدة'} تبدأ من تاريخ توقيع العقد ويتجدد لمدة مماثلة تلقائياً ما لم يُخطر أحد الطرفين الآخر بعدم رغبته قبل 30 يوماً من تاريخ نهاية العقد.`,
      '##التزامات الطرف الأول',
      '1- يلتزم بإخطار الطرف الثاني بأي تغيير ينوي القيام به لتحسين المبنى بوقت كافٍ لكي يُخبر المستأجرين والتأكيد عليهم بذلك.',
      '2- يلتزم في حالة رغبته في بيع ملكه المذكور سابقاً بإخطار الطرف الثاني بمدة كافية ليتم إخطار المستأجرين بذلك، وكذا عند رغبته بعدم تجديد أي عقد منتهٍ بمدة 60 يوماً.',
      `3- الموافقة على خصم ${d.mgmtPct}% من إيراد أي إيجار يتم تحصيله مقابل إدارته للعقار.`,
      ...svcClause,
      '##التزامات الطرف الثاني',
      '1- على الطرف الثاني بذل كافة الجهود لتأجير ما يشغر من وحدات العقار أولاً بأول.',
      '2- اقتراح تعديل الإيجار بالزيادة أو النقصان كتابياً للطرف الأول وأخذ الموافقة كتابياً على ذلك.',
      '3- عمل عقود الإيجار وتوثيقها بنظام إيجار.',
      '4- مراجعة فواتير الكهرباء والمياه والتأكد من تصفيتها عند خروج المستأجر.',
      '5- تحصيل الإيجارات المستحقة وعمل كشف حساب واضح ومفصل يشمل المبالغ المستلمة والمتأخرة إن وجدت.',
      '6- متابعة صيانة المبنى وكافة مرافقه ونحوها على حساب الطرف الأول.',
      '7- تسليم الوحدات للمستأجرين سليمة واستلامها منهم بنفس الحال وخصم ما يلحق بها من ضرر من التأمين.',
      `8- في حال تخلف أحد المستأجرين وتعذر التحصيل بالطرق الودية يقوم بالمطالبة بالإيجارات عبر الجهات المختصة، ويتم استقطاع ${d.legalPct}% من كامل المبلغ الذي تم تحصيله من المستأجر عبر الجهات المختصة كما هو مشار إليه سابقاً.`,
      `9- يتم تحويل التحصيل ${d.cycleLabel || 'كل ستة أشهر'}.`,
    ] };
  }
  if (type === 'clearance') {
    // تحديث 76 — إقرار من المستأجر نفسه (بنص عبده): أخلى برغبته دون تدخل من
    // المكتب أو المالك، ويتعهد بسداد وتصفية كافة المستحقات حتى تاريخ الإخلاء؛
    // يوقّع المستأجر في الذيل — لا التزام على المكتب
    const locAr = [d.area ? `منطقة ${d.area}` : '', d.district ? `حي ${d.district}` : ''].filter(Boolean).join('، ');
    const locEn = [d.area ? `${d.area} area` : '', d.district ? `${d.district} district` : ''].filter(Boolean).join(', ');
    if (lang === 'en') return { title: 'Unit Vacating Declaration and Undertaking to Settle Dues', tenantSig: true, paras: [
      `I, ${d.tenantName}, tenant of unit ${d.unitName} at property ${d.propertyName}${locEn ? `, located in ${locEn}` : ''}, hereby declare that I have vacated the said unit of my own free will.`,
      `I undertake to pay and settle all dues related to the unit — rent, electricity, water and maintenance — up to the vacating date (${vacateDate}).`,
    ] };
    if (lang === 'ur') return { title: 'یونٹ خالی کرنے کا اقرار اور واجبات کی ادائیگی کا عہد', tenantSig: true, paras: [
      `میں ${d.tenantName}، یونٹ ${d.unitName}، عمارت ${d.propertyName} کا کرایہ دار، اقرار کرتا ہوں کہ میں نے مذکورہ یونٹ اپنی مرضی سے خالی کر دیا ہے۔`,
      `اور میں عہد کرتا ہوں کہ یونٹ سے متعلق تمام واجبات — کرایہ، بجلی، پانی اور مرمت — خالی کرنے کی تاریخ (${vacateDate}) تک ادا اور طے کروں گا۔`,
    ] };
    if (lang === 'bn') return { title: 'ইউনিট খালি করার ঘোষণা ও বকেয়া পরিশোধের অঙ্গীকার', tenantSig: true, paras: [
      `আমি ${d.tenantName}, ইউনিট ${d.unitName}, সম্পত্তি ${d.propertyName}-এর ভাড়াটিয়া, ঘোষণা করছি যে আমি নিজের ইচ্ছায় উক্ত ইউনিটটি খালি করে দিয়েছি।`,
      `আমি খালি করার তারিখ (${vacateDate}) পর্যন্ত ইউনিট সংক্রান্ত সমস্ত বকেয়া — ভাড়া, বিদ্যুৎ, পানি ও রক্ষণাবেক্ষণ — পরিশোধ ও নিষ্পত্তি করার অঙ্গীকার করছি।`,
    ] };
    return { title: 'إقرار إخلاء وحدة وتعهد بسداد المستحقات', tenantSig: true, paras: [
      `أقر أنا ${d.tenantName}، مستأجر وحدة ${d.unitName} بالعقار ${d.propertyName}${locAr ? `، الكائنة ب${locAr}` : ''}، بأنني قمت بإخلاء الوحدة المشار إليها برغبة مني.`,
      `وأتعهد بسداد وتصفية كافة المستحقات المتعلقة بالوحدة من إيجار أو كهرباء أو مياه أو صيانة حتى تاريخ الإخلاء (${vacateDate}).`,
    ] };
  }
  if (type === 'demand') {
    // تحديث 116 — إشعار مطالبة بالسداد (بطلب عبده): الإيجار حلّ/يحل في
    // تاريخ كذا، والمستحق كذا، عن فترة كذا — واتساب وخطاب مطبوع
    const dueDate = letterDualDate(d.dueDate, lang);
    const from = letterDualDate(d.periodFrom, lang);
    const to = letterDualDate(d.periodTo, lang);
    const past = d.duePast === '1';
    const instAr = d.installmentNo ? ` (القسط رقم ${d.installmentNo})` : '';
    const instEn = d.installmentNo ? ` (installment no. ${d.installmentNo})` : '';
    const arrearsLine = (d.arrearsTotal && d.arrearsTotal !== d.demandAmount) ? {
      ar: `كما نلفت عنايتكم إلى أن إجمالي المستحق عليكم حتى تاريخه يبلغ ${d.arrearsTotal} ${CUR.label}.`,
      en: `Please also note that your total outstanding amount to date is ${d.arrearsTotal} ${CUR.code}.`,
      ur: `براہ کرم یہ بھی نوٹ فرمائیں کہ آج تک آپ کے ذمے کل واجب الادا رقم ${d.arrearsTotal} ${CUR.label} ہے۔`,
      bn: `অনুগ্রহ করে আরও লক্ষ্য করুন, আজ পর্যন্ত আপনার মোট বকেয়া ${d.arrearsTotal} ${CUR.label}।`,
    }[lang] : '';
    const channelsLine = d.paymentChannels ? {
      ar: `قنوات السداد:\n${d.paymentChannels}`,
      en: `Payment channels:\n${d.paymentChannels}`,
      ur: `ادائیگی کے ذرائع:\n${d.paymentChannels}`,
      bn: `পরিশোধের মাধ্যম:\n${d.paymentChannels}`,
    }[lang] : '';
    if (lang === 'en') return { title: 'Rent Payment Demand Notice', stampRow: true, paras: [
      `Dear Mr./Ms. ${d.tenantName},`,
      `Tenant of unit: ${d.unitName} — at property: ${d.propertyName}.`,
      `Please be informed that the rent for the period from ${from} to ${to}${instEn} ${past ? 'became due on' : 'falls due on'} ${dueDate}, and the amount due for payment is ${d.demandAmount} ${CUR.code}.`,
      ...(arrearsLine ? [arrearsLine] : []),
      ...(channelsLine ? [channelsLine] : []),
      'Please arrange payment of the amount due and contact the office to complete the payment procedures. Thank you for your cooperation.',
      `With greetings from ${d.company}`,
    ] };
    if (lang === 'ur') return { title: 'کرایہ کی ادائیگی کا مطالبہ', stampRow: true, paras: [
      `محترم ${d.tenantName} صاحب/صاحبہ،`,
      `یونٹ (${d.unitName})، عمارت (${d.propertyName}) کے کرایہ دار۔`,
      `آپ کو مطلع کیا جاتا ہے کہ ${from} سے ${to} تک کی مدت کا کرایہ ${dueDate} کو واجب الادا ${past ? 'ہو چکا ہے' : 'ہوگا'}، اور ادائیگی کے لیے واجب رقم ${d.demandAmount} ${CUR.label} ہے۔`,
      ...(arrearsLine ? [arrearsLine] : []),
      ...(channelsLine ? [channelsLine] : []),
      'براہ کرم واجب رقم کی ادائیگی کا انتظام فرمائیں اور ادائیگی کے امور مکمل کرنے کے لیے دفتر سے رابطہ کریں۔ آپ کے تعاون کا شکریہ۔',
      `${d.company} کی جانب سے نیک تمناؤں کے ساتھ`,
    ] };
    if (lang === 'bn') return { title: 'ভাড়া পরিশোধের দাবি নোটিশ', stampRow: true, paras: [
      `প্রিয় জনাব/জনাবা ${d.tenantName},`,
      `ইউনিট: ${d.unitName} — সম্পত্তি: ${d.propertyName} — এর ভাড়াটিয়া।`,
      `আপনাকে জানানো যাচ্ছে যে, ${from} থেকে ${to} পর্যন্ত সময়ের ভাড়া ${dueDate} তারিখে ${past ? 'বকেয়া হয়েছে' : 'বকেয়া হবে'}, এবং পরিশোধযোগ্য পরিমাণ ${d.demandAmount} ${CUR.label}।`,
      ...(arrearsLine ? [arrearsLine] : []),
      ...(channelsLine ? [channelsLine] : []),
      'অনুগ্রহ করে বকেয়া পরিমাণ পরিশোধের ব্যবস্থা করুন এবং পরিশোধের কাজ সম্পন্ন করতে অফিসে যোগাযোগ করুন। আপনার সহযোগিতার জন্য ধন্যবাদ।',
      `${d.company} এর পক্ষ থেকে শুভেচ্ছাসহ`,
    ] };
    return { title: 'إشعار مطالبة بسداد الإيجار', stampRow: true, paras: [
      `السيد/ السيدة: ${d.tenantName} — المحترم،`,
      `مستأجر وحدة: ${d.unitName} — بالعقار: ${d.propertyName}.`,
      `نفيدكم بأن إيجار الفترة من ${from} إلى ${to}${instAr} قد ${past ? 'حلّ' : 'يحلّ'} بتاريخ ${dueDate}، والمبلغ المستحق للسداد هو ${d.demandAmount} ${CUR.label}.`,
      ...(arrearsLine ? [arrearsLine] : []),
      ...(channelsLine ? [channelsLine] : []),
      'نرجو التكرم بسداد المبلغ المستحق ومراجعة المكتب لإتمام إجراءات السداد، شاكرين لكم حسن تعاونكم.',
      `مع تحيات ${d.company}`,
    ] };
  }
  if (type === 'renewal') {
    // قالب عبده: نهاية الإيجار + زيادة سنوية عند التجديد + عقد إلكتروني + ختم وتوقيع
    if (lang === 'en') return { title: 'Notice of Lease End and Renewal Terms', stampRow: true, paras: [
      `Dear Mr./Ms. ${d.tenantName},`,
      `Tenant of unit: ${d.unitName} — at property: ${d.propertyName} — owned by: ${d.ownerName}.`,
      `Please be informed that your lease ends on ${endDate}. Kindly note that upon renewal the annual rent will be increased to ${d.newAmount} ${CUR.code} per year, and a new electronic contract will be issued.`,
      'Please let us know whether you agree to renew on these terms, or vacate the unit by the stated date. Thank you for your cooperation.',
      `With greetings from ${d.company}`,
    ] };
    if (lang === 'ur') return { title: 'کرایہ ختم ہونے اور تجدید کی اطلاع', stampRow: true, paras: [
      `محترم ${d.tenantName} صاحب/صاحبہ،`,
      `یونٹ (${d.unitName})، عمارت (${d.propertyName}) کے کرایہ دار — جس کے مالک ${d.ownerName} ہیں۔`,
      `آپ کو مطلع کیا جاتا ہے کہ آپ کا کرایہ ${endDate} کو ختم ہو رہا ہے۔ براہ کرم نوٹ فرمائیں کہ تجدید کی صورت میں کرایہ بڑھا کر سالانہ ${d.newAmount} ${CUR.label} کر دیا جائے گا، اور نیا الیکٹرانک عقد لکھا جائے گا۔`,
      'براہ کرم ان شرائط پر تجدید سے اتفاق یا مقررہ تاریخ تک یونٹ خالی کرنے سے متعلق آگاہ فرمائیں۔ آپ کے تعاون کا شکریہ۔',
      `${d.company} کی جانب سے نیک تمناؤں کے ساتھ`,
    ] };
    if (lang === 'bn') return { title: 'ইজারা শেষ ও নবায়নের নোটিশ', stampRow: true, paras: [
      `প্রিয় জনাব/জনাবা ${d.tenantName},`,
      `ইউনিট: ${d.unitName} — সম্পত্তি: ${d.propertyName} — যার মালিক: ${d.ownerName} — এর ভাড়াটিয়া।`,
      `আপনাকে জানানো যাচ্ছে যে, আপনার ইজারা ${endDate} তারিখে শেষ হচ্ছে। অনুগ্রহ করে লক্ষ্য করুন, নবায়নের ক্ষেত্রে ভাড়া বাড়িয়ে বার্ষিক ${d.newAmount} ${CUR.label} করা হবে এবং একটি নতুন ইলেকট্রনিক চুক্তি করা হবে।`,
      'অনুগ্রহ করে এই শর্তে নবায়নে আপনার সম্মতি জানান অথবা নির্ধারিত তারিখের মধ্যে ইউনিটটি খালি করুন। আপনার সহযোগিতার জন্য ধন্যবাদ।',
      `${d.company} এর পক্ষ থেকে শুভেচ্ছাসহ`,
    ] };
    return { title: 'خطاب بخصوص نهاية الإيجار وتجديده', stampRow: true, paras: [
      `السيد/ السيدة: ${d.tenantName} — المحترم،`,
      `مستأجر وحدة: ${d.unitName} — بالعقار: ${d.propertyName} — لمالكها: ${d.ownerName}.`,
      `نحيطكم علماً بنهاية الإيجار بتاريخ ${endDate}، ويرجى العلم بأنه سيتم زيادة الإيجار إلى ${d.newAmount} ${CUR.label} سنوياً عند التجديد، مع كتابة عقد إلكتروني جديد.`,
      'نرجو التكرم بإفادتنا بموافقتكم على التجديد بالشروط المذكورة أعلاه، أو إخلاء الوحدة في الموعد المحدد، شاكرين لكم حسن تعاونكم.',
      `مع تحيات ${d.company}`,
    ] };
  }
  if (lang === 'en') {
    if (type === 'increase') return { title: 'Notice of Rent Increase', paras: [
      `Dear Mr./Ms. ${d.tenantName},`,
      `Tenant of unit (${d.unitName}) at property (${d.propertyName}).`,
      `Please be informed that the annual rent for the above unit will become ${d.newAmount} ${CUR.code} per year instead of ${d.oldAmount} ${CUR.code}, effective ${effDate}.`,
      'This increase is as stated by the owner. Please contact the office to complete the renewal procedures. Thank you for your cooperation.',
    ] };
    return { title: 'Notice of Eviction', paras: [
      `Dear Mr./Ms. ${d.tenantName},`,
      `Tenant of unit (${d.unitName}) at property (${d.propertyName}).`,
      `Please be informed that you are required to vacate the above unit no later than ${vacateDate}, for the following reason: ${reason}.`,
      ...evictExtras('en', d),
      'Please contact the office to arrange the handover of the unit and settle any outstanding amounts. Thank you for your cooperation.',
    ] };
  }
  if (lang === 'ur') {
    if (type === 'increase') return { title: 'کرایہ میں اضافے کی اطلاع', paras: [
      `محترم ${d.tenantName} صاحب/صاحبہ،`,
      `یونٹ (${d.unitName})، عمارت (${d.propertyName}) کے کرایہ دار۔`,
      `آپ کو مطلع کیا جاتا ہے کہ مذکورہ یونٹ کا سالانہ کرایہ ${d.oldAmount} ${CUR.label} سے بڑھا کر ${d.newAmount} ${CUR.label} سالانہ کر دیا گیا ہے، جو ${effDate} سے نافذ ہوگا۔`,
      'یہ اضافہ مالک کے بیان کے مطابق ہے۔ براہ کرم تجدید کے امور مکمل کرنے کے لیے دفتر سے رابطہ فرمائیں۔ آپ کے تعاون کا شکریہ۔',
    ] };
    return { title: 'یونٹ خالی کرنے کی اطلاع', paras: [
      `محترم ${d.tenantName} صاحب/صاحبہ،`,
      `یونٹ (${d.unitName})، عمارت (${d.propertyName}) کے کرایہ دار۔`,
      `آپ کو مطلع کیا جاتا ہے کہ درج ذیل وجہ کی بنا پر آپ کو ${vacateDate} تک یونٹ خالی کرنا ہوگا: ${reason}۔`,
      ...evictExtras('ur', d),
      'براہ کرم یونٹ کی حوالگی اور واجبات کی ادائیگی کے لیے دفتر سے رابطہ فرمائیں۔ آپ کے تعاون کا شکریہ۔',
    ] };
  }
  if (lang === 'bn') {
    if (type === 'increase') return { title: 'ভাড়া বৃদ্ধির নোটিশ', paras: [
      `প্রিয় জনাব/জনাবা ${d.tenantName},`,
      `ইউনিট (${d.unitName}), সম্পত্তি (${d.propertyName}) এর ভাড়াটিয়া।`,
      `আপনাকে জানানো যাচ্ছে যে, উক্ত ইউনিটের বার্ষিক ভাড়া ${d.oldAmount} ${CUR.label} থেকে বাড়িয়ে ${d.newAmount} ${CUR.label} করা হয়েছে, যা ${effDate} থেকে কার্যকর হবে।`,
      'এই বৃদ্ধি মালিকের বিবৃতি অনুযায়ী করা হয়েছে। নবায়নের কাজ সম্পন্ন করতে অনুগ্রহ করে অফিসে যোগাযোগ করুন। আপনার সহযোগিতার জন্য ধন্যবাদ।',
    ] };
    return { title: 'ইউনিট খালি করার নোটিশ', paras: [
      `প্রিয় জনাব/জনাবা ${d.tenantName},`,
      `ইউনিট (${d.unitName}), সম্পত্তি (${d.propertyName}) এর ভাড়াটিয়া।`,
      `আপনাকে জানানো যাচ্ছে যে, নিম্নলিখিত কারণে আপনাকে ${vacateDate} তারিখের মধ্যে ইউনিটটি খালি করতে হবে: ${reason}।`,
      ...evictExtras('bn', d),
      'ইউনিট হস্তান্তর ও বকেয়া পরিশোধের জন্য অনুগ্রহ করে অফিসে যোগাযোগ করুন। আপনার সহযোগিতার জন্য ধন্যবাদ।',
    ] };
  }
  if (type === 'increase') return { title: 'خطاب زيادة القيمة الإيجارية', paras: [
    `السيد/ السيدة: ${d.tenantName} — المحترم،`,
    `مستأجر وحدة: ${d.unitName} — بالعقار: ${d.propertyName}.`,
    `نفيدكم بأنه تقرر تعديل القيمة الإيجارية السنوية للوحدة المذكورة أعلاه لتصبح ${d.newAmount} ${CUR.label} سنوياً بدلاً من ${d.oldAmount} ${CUR.label}، وذلك اعتباراً من تاريخ ${effDate}.`,
    'وتأتي هذه الزيادة حسب إفادة المالك. نرجو التكرم بمراجعة المكتب لإتمام إجراءات التجديد، شاكرين لكم حسن تعاونكم.',
  ] };
  return { title: 'خطاب إخلاء وحدة سكنية', paras: [
    `السيد/ السيدة: ${d.tenantName} — المحترم،`,
    `مستأجر وحدة: ${d.unitName} — بالعقار: ${d.propertyName}.`,
    `نفيدكم بضرورة إخلاء الوحدة المذكورة أعلاه في موعد أقصاه ${vacateDate}، وذلك بسبب: ${reason}.`,
    ...evictExtras('ar', d),
    'نرجو التكرم بالتواصل مع المكتب لترتيب استلام الوحدة وتسوية أي مستحقات قائمة، شاكرين لكم حسن تعاونكم.',
  ] };
}
function ddmmyyyyToIso(s) { const m = String(s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; }
// قراءة تاريخ من نموذج الخطاب حسب تقويم الإدخال المختار — يعيد ISO ميلادياً دائماً
function ltDateIso(dateId, p) {
  const cal = document.getElementById('ltCal');
  if (cal && cal.value === 'hijri') {
    return hijriToIso(document.getElementById(p + 'Hy').value, document.getElementById(p + 'Hm').value, document.getElementById(p + 'Hd').value) || '';
  }
  const el = document.getElementById(dateId);
  return el ? el.value : '';
}
function unformatNum(s) { return String(s || '').replace(/[^\d.]/g, ''); }
let editingLetterId = null;
function letterForm(contractId, editRow, forceManual, forceType) {
  const c = contractId ? CACHE.contracts.find((x) => x.id === Number(contractId)) : null;
  let ed = {};
  if (editRow) { try { ed = JSON.parse(editRow.data || '{}'); } catch (e) { ed = {}; } }
  // تحديث 76: إخلاء الطرف يقبل إدخالاً يدوياً بلا عقد (من تبويب الخطابات أو باختيار الوضع اليدوي)
  // تحديث 79: عقد إدارة الأملاك أيضاً بلا عقد مستأجر — يُفتح من تبويب الخطابات (forceType)
  const manualCapable = !!c || !!forceManual || !!forceType || (editRow && (editRow.type === 'clearance' || editRow.type === 'mgmt'));
  if (!c && !manualCapable) return;
  const manual0 = !!forceManual || ed.manual === '1' || (!c && !forceType);
  const today = todayStr();
  editingLetterId = editRow ? editRow.id : null;
  const type0 = editRow ? editRow.type : (forceType || (c ? 'renewal' : 'clearance'));
  const langs0 = editRow ? String(editRow.lang2 || '').split(',') : [];
  const sel = (v) => (type0 === v ? ' selected' : '');
  const chk = (l) => (langs0.includes(l) ? ' checked' : '');
  const disp = (t) => (type0 === t ? '' : ' class="hidden"');
  openModal(`📄 ${editRow ? `تعديل خطاب رقم ${editRow.id}` : (c ? `خطاب للمستأجر: ${esc(c.tenant_name)}` : (type0 === 'mgmt' ? 'عقد إدارة أملاك — بين المكتب والمالك' : 'إخلاء طرف — إدخال يدوي'))}`, `
    ${c ? `<p class="muted">خطاب رسمي للمستأجر — الوحدة ${esc(c.unit_name)} · ${esc(c.property_name)} · قيمة العقد الحالية: ${money(c.rent_amount)} سنوياً</p>` : (type0 === 'mgmt' ? '<p class="muted">عقد بين المكتب (الطرف الثاني) والمالك (الطرف الأول) بنودُه ثابتة من نسختك — املأ بيانات العقار والمالك والنسب وسيُحفظ في الخطابات.</p>' : '<p class="muted">إقرار إخلاء طرف لمستأجر غير مسجل بعقد في البرنامج — اكتب بياناته يدوياً وستُحفظ مع الخطاب.</p>')}
    <label>نوع الخطاب<select id="ltType">
      <option value="renewal"${sel('renewal')}${c ? '' : ' disabled'}>نهاية الإيجار وزيادة عند التجديد</option>
      <option value="increase"${sel('increase')}${c ? '' : ' disabled'}>زيادة القيمة الإيجارية</option>
      <option value="eviction"${sel('eviction')}${c ? '' : ' disabled'}>إخلاء الوحدة</option>
      <option value="clearance"${sel('clearance')}>إخلاء طرف — إقرار المستأجر</option>
      <option value="mgmt"${sel('mgmt')}>عقد إدارة أملاك (بين المكتب والمالك)</option>
      <option value="demand"${sel('demand')}${c ? '' : ' disabled'}>إشعار مطالبة بالسداد</option>
    </select></label>
    <label>تقويم إدخال التواريخ<select id="ltCal">
      <option value="gregorian" selected>ميلادي</option>
      <option value="hijri">هجري</option>
    </select></label>
    <p class="muted" style="margin:-4px 0 10px">تقدر تدخل التاريخ هجري أو ميلادي — والخطاب بيطبع التاريخ بالتقويمين معاً دائماً.</p>
    <div id="ltRenewal"${disp('renewal')}>
      <label>تاريخ نهاية الإيجار<input id="ltEnd" type="date" value="${esc(editRow ? ddmmyyyyToIso(ed.endDate) : ((c && c.end_date) || today))}"><span id="ltEndH" style="display:none;gap:4px;align-items:center"><input id="ltEndHd" type="number" min="1" max="30" placeholder="اليوم" style="width:70px"><select id="ltEndHm">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select><input id="ltEndHy" type="number" min="1300" max="1600" placeholder="السنة" style="width:90px"></span></label>
      <label>قيمة الإيجار السنوية الجديدة (${esc(CUR.label)})<input id="ltNewR" type="number" min="0" step="any" placeholder="مثال: 120000" value="${esc(editRow ? unformatNum(ed.newAmount) : '')}"></label>
    </div>
    <div id="ltIncrease"${disp('increase')}>
      <label>قيمة الإيجار السنوية الجديدة (${esc(CUR.label)})<input id="ltNew" type="number" min="0" step="any" placeholder="مثال: 120000" value="${esc(editRow ? unformatNum(ed.newAmount) : '')}"></label>
      <label>اعتباراً من تاريخ<input id="ltFrom" type="date" value="${esc(editRow ? ddmmyyyyToIso(ed.effDate) : today)}"><span id="ltFromH" style="display:none;gap:4px;align-items:center"><input id="ltFromHd" type="number" min="1" max="30" placeholder="اليوم" style="width:70px"><select id="ltFromHm">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select><input id="ltFromHy" type="number" min="1300" max="1600" placeholder="السنة" style="width:90px"></span></label>
    </div>
    <div id="ltEviction"${disp('eviction')}>
      <label>تاريخ الإخلاء (آخر موعد)<input id="ltDate" type="date" value="${esc(editRow ? ddmmyyyyToIso(ed.vacateDate) : ((c && c.end_date) || addMonthsStr(today, 1)))}"><span id="ltDateH" style="display:none;gap:4px;align-items:center"><input id="ltDateHd" type="number" min="1" max="30" placeholder="اليوم" style="width:70px"><select id="ltDateHm">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select><input id="ltDateHy" type="number" min="1300" max="1600" placeholder="السنة" style="width:90px"></span></label>
      <label>سبب الإخلاء<select id="ltReason">
        ${Object.entries(LETTER_REASONS).map(([k, v]) => `<option value="${k}"${editRow && ed.reasonKey === k ? ' selected' : ''}>${esc(v.ar)}</option>`).join('')}
      </select></label>
      <label>أو اختر مهلة إخلاء من اليوم<select id="ltGrace">
        <option value="">— استخدام التاريخ اللي فوق —</option>
        ${[30, 60, 90].map((n) => `<option value="${n}"${editRow && String(ed.graceDays) === String(n) ? ' selected' : ''}>مهلة ${n} يوم من اليوم</option>`).join('')}
      </select></label>
      <p class="muted" style="margin:-4px 0 10px">المتأخرات الحالية على هذا العقد: <strong>${money((c && c.arrears) || 0)}</strong> — هتظهر في الخطاب تلقائياً لو سبب الإخلاء هو التأخر في السداد.</p>
      <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="ltHandover" style="width:auto"${editRow ? (ed.handover === '1' ? ' checked' : '') : ' checked'}> إضافة بند التسليم والتصفية (المفاتيح + عدادات الكهرباء والمياه)</label>
    </div>
    <div id="ltClearance"${disp('clearance')}>
      <label>مصدر البيانات</label>
      <div style="display:flex;gap:16px;flex-wrap:wrap;margin:4px 0 10px">
        <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="ltClrMode" id="ltClrModeContract" style="width:auto"${manual0 ? '' : ' checked'}${c ? '' : ' disabled'}> من العقد المسجل</label>
        <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="ltClrMode" id="ltClrModeManual" style="width:auto"${manual0 ? ' checked' : ''}> إدخال يدوي (المستأجر مالوش عقد)</label>
      </div>
      <div id="ltManualFields"${manual0 ? '' : ' class="hidden"'}>
        <label>اسم المستأجر<input id="ltMName" type="text" placeholder="الاسم كما سيظهر في الإقرار" value="${esc(editRow ? (ed.tenantName || '') : '')}"></label>
        <label>الوحدة<input id="ltMUnit" type="text" placeholder="مثال: شقة 3" value="${esc(editRow ? (ed.unitName || '') : '')}"></label>
        <label>العقار<input id="ltMProp" type="text" placeholder="مثال: عمارة النور" value="${esc(editRow ? (ed.propertyName || '') : '')}"></label>
      </div>
      <label>المنطقة<input id="ltArea" type="text" placeholder="مثال: الشميسي" value="${esc(editRow ? (ed.area || '') : '')}"></label>
      <label>الحي<input id="ltDistrict" type="text" placeholder="مثال: حي البديعة" value="${esc(editRow ? (ed.district || '') : '')}"></label>
      <label>تاريخ الإخلاء<input id="ltClrDate" type="date" value="${esc(editRow ? ddmmyyyyToIso(ed.vacateDate) : today)}"><span id="ltClrDateH" style="display:none;gap:4px;align-items:center"><input id="ltClrDateHd" type="number" min="1" max="30" placeholder="اليوم" style="width:70px"><select id="ltClrDateHm">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select><input id="ltClrDateHy" type="number" min="1300" max="1600" placeholder="السنة" style="width:90px"></span></label>
      <p class="muted" style="margin:-4px 0 10px">إقرار يوقّعه المستأجر نفسه: أخلى برغبته، ويتعهد بسداد وتصفية كافة المستحقات حتى تاريخ الإخلاء.</p>
    </div>
    <div id="ltMgmt"${disp('mgmt')}>
      <label>اختر عقاراً مسجلاً (اختياري — يملأ الاسم والمالك تلقائياً)<select id="ltMgmtPropSel">
        <option value="">— إدخال يدوي —</option>
        ${(CACHE.properties || []).map((p) => `<option value="${p.id}"${editRow && String(ed.propertyId) === String(p.id) ? ' selected' : ''}>${esc(p.name)}${p.owner_name ? ` — ${esc(p.owner_name)}` : ''}</option>`).join('')}
      </select></label>
      <label>اسم العقار<input id="ltMgmtPropName" type="text" placeholder="مثال: عمارة العرنوس" value="${esc(editRow ? (ed.propertyName || '') : '')}"></label>
      <label>اسم المالك (الطرف الأول)<input id="ltMgmtOwner" type="text" placeholder="اسم المالك كما سيظهر في العقد" value="${esc(editRow ? (ed.ownerName || '') : '')}"></label>
      <label>رقم هوية المالك<input id="ltMgmtOwnerId" type="text" placeholder="رقم الهوية / الإقامة" value="${esc(editRow ? (ed.ownerId || '') : '')}"></label>
      <label>جوال المالك (للإرسال واتساب — لا يظهر في العقد)<input id="ltMgmtOwnerPhone" type="text" placeholder="05xxxxxxxx" value="${esc(editRow ? (ed.ownerPhone || '') : '')}"></label>
      <label>الحي<input id="ltMgmtDistrict" type="text" placeholder="مثال: الشميسي" value="${esc(editRow ? (ed.district || '') : '')}"></label>
      <label>رقم الصك<input id="ltMgmtDeedNo" type="text" placeholder="رقم صك الملكية" value="${esc(editRow ? (ed.deedNo || '') : '')}"></label>
      <label>تاريخ الصك<input id="ltDeedDate" type="date" value="${esc(editRow ? ddmmyyyyToIso(ed.deedDate) : '')}"><span id="ltDeedDateH" style="display:none;gap:4px;align-items:center"><input id="ltDeedDateHd" type="number" min="1" max="30" placeholder="اليوم" style="width:70px"><select id="ltDeedDateHm">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select><input id="ltDeedDateHy" type="number" min="1300" max="1600" placeholder="السنة" style="width:90px"></span></label>
      <label>المساحة (متر مربع)<input id="ltMgmtArea" type="text" placeholder="مثال: 103.48" value="${esc(editRow ? (ed.areaM || '') : '')}"></label>
      <label>وصف العقار<input id="ltMgmtDesc" type="text" placeholder="مثال: بيت 3 أدوار" value="${esc(editRow ? (ed.propDesc || '') : '')}"></label>
      <label>مدة العقد (هجرية)<select id="ltMgmtYears">
        ${[['1', 'سنة واحدة'], ['2', 'سنتان'], ['3', '3 سنوات'], ['4', '4 سنوات'], ['5', '5 سنوات']].map(([v, l]) => `<option value="${v}"${(editRow ? (ed.durationYears || '1') : '1') === v ? ' selected' : ''}>${l}</option>`).join('')}
      </select></label>
      <label>نسبة الإدارة — خصم من الإيجار المحصّل (%)<input id="ltMgmtPct" type="number" min="0" step="any" value="${esc(editRow ? (ed.mgmtPct || '5') : '5')}"></label>
      <label>نسبة خدمات المكتب — تُضاف على إيجار الوحدة (%) — البند الرابع في العقد، حطها صفر لو مش عايزه يظهر<input id="ltMgmtSvcPct" type="number" min="0" step="any" value="${esc(editRow ? (ed.servicesPct ?? '5') : '5')}"></label>
      <label>نسبة التحصيل عبر الجهات المختصة (%)<input id="ltMgmtLegalPct" type="number" min="0" step="any" value="${esc(editRow ? (ed.legalPct || '10') : '10')}"></label>
      <label>تحويل التحصيل للمالك<select id="ltMgmtCycle">
        ${['شهرياً', 'كل ثلاثة أشهر', 'كل ستة أشهر'].map((x) => `<option value="${x}"${(editRow ? ed.cycleLabel : 'كل ستة أشهر') === x ? ' selected' : ''}>${x}</option>`).join('')}
      </select></label>
      <p class="muted" style="margin:-4px 0 10px">بنود العقد ثابتة من نسختك وتتجدد تلقائياً لمدة مماثلة: التزامات الطرف الأول 3 بنود ثابتة + بند رابع (نسبة خدمات المكتب) بيظهر بس لو النسبة أكبر من صفر، والتزامات الطرف الثاني 9 بنود — والمدة والنسب اللي فوق بتتركب مكانها في البنود. العقد بيطبع في صفحة واحدة وبحدود حول الصفحة.</p>
    </div>
    <div id="ltDemand"${disp('demand')}>
      <label>المبلغ المستحق للسداد (${esc(CUR.label)})<input id="ltDemandAmt" type="number" min="0" step="any" placeholder="مثال: 9000" value="${esc(editRow ? unformatNum(ed.demandAmount) : '')}"></label>
      <label>تاريخ الحلول (الاستحقاق)<input id="ltDue" type="date" value="${esc(editRow ? ddmmyyyyToIso(ed.dueDate) : today)}"><span id="ltDueH" style="display:none;gap:4px;align-items:center"><input id="ltDueHd" type="number" min="1" max="30" placeholder="اليوم" style="width:70px"><select id="ltDueHm">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select><input id="ltDueHy" type="number" min="1300" max="1600" placeholder="السنة" style="width:90px"></span></label>
      <label>الفترة من<input id="ltPerFrom" type="date" value="${esc(editRow ? ddmmyyyyToIso(ed.periodFrom) : today)}"><span id="ltPerFromH" style="display:none;gap:4px;align-items:center"><input id="ltPerFromHd" type="number" min="1" max="30" placeholder="اليوم" style="width:70px"><select id="ltPerFromHm">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select><input id="ltPerFromHy" type="number" min="1300" max="1600" placeholder="السنة" style="width:90px"></span></label>
      <label>الفترة إلى<input id="ltPerTo" type="date" value="${esc(editRow ? ddmmyyyyToIso(ed.periodTo) : today)}"><span id="ltPerToH" style="display:none;gap:4px;align-items:center"><input id="ltPerToHd" type="number" min="1" max="30" placeholder="اليوم" style="width:70px"><select id="ltPerToHm">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select><input id="ltPerToHy" type="number" min="1300" max="1600" placeholder="السنة" style="width:90px"></span></label>
      <label>رقم القسط (اختياري)<input id="ltInstNo" type="number" min="1" step="1" placeholder="مثال: 3" value="${esc(editRow ? (ed.installmentNo || '') : '')}"></label>
      <label>قنوات السداد (كل قناة في سطر — بتتملى من الإعدادات)<textarea id="ltChannels" rows="3" placeholder="مثال: تحويل بنكي — آيبان SA00...">${esc(editRow ? (ed.paymentChannels || '') : ((CACHE.settings || {}).payment_channels || 'نقداً\nشيك\nتحويل بنكي'))}</textarea></label>
      <p class="muted" style="margin:-4px 0 10px">الحقول بتتملى تلقائياً من القسط التالي غير المسدد في العقد — عدّلها لو عايز تطالب بمبلغ أو فترة مختلفة. الإشعار بيطلع واتساب نصي وخطاب مطبوع، وبيتحفظ في الخطابات.</p>
    </div>
    <label id="ltLangsLabel">لغات إضافية مع العربية (تقدر تختار أكتر من لغة)</label>
    <div id="ltLangsRow" style="display:flex;gap:16px;flex-wrap:wrap;margin:4px 0 10px">
      <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="ltLangEn" style="width:auto"${chk('en')}> English</label>
      <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="ltLangUr" style="width:auto"${chk('ur')}> اردو</label>
      <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="ltLangBn" style="width:auto"${chk('bn')}> বাংলা (بنغالي)</label>
    </div>
    <div class="form-actions">
      <button class="btn primary" onclick="showLetter(${c ? c.id : 'null'})">${editRow ? 'حفظ التعديل وعرض الخطاب' : 'عرض الخطاب وحفظه'}</button>
    </div>
    <p class="muted" style="font-size:12px">${editRow ? 'التعديل هيتخزن على نفس الخطاب — مش هيتعمل خطاب جديد.' : 'يُحفظ الخطاب تلقائياً عند عرضه — تجده في تبويب «الخطابات».'}</p>`);
  const ltTypeSync = () => {
    const v = $('#ltType').value;
    $('#ltRenewal').classList.toggle('hidden', v !== 'renewal');
    $('#ltIncrease').classList.toggle('hidden', v !== 'increase');
    $('#ltEviction').classList.toggle('hidden', v !== 'eviction');
    $('#ltClearance').classList.toggle('hidden', v !== 'clearance');
    $('#ltMgmt').classList.toggle('hidden', v !== 'mgmt');
    $('#ltDemand').classList.toggle('hidden', v !== 'demand');
    // تحديث 79: عقد الإدارة عربي فقط — إخفاء اختيار اللغات الإضافية عند اختياره
    const lgL = document.getElementById('ltLangsLabel'), lgR = document.getElementById('ltLangsRow');
    if (lgL) lgL.classList.toggle('hidden', v === 'mgmt');
    if (lgR) lgR.classList.toggle('hidden', v === 'mgmt');
  };
  $('#ltType').addEventListener('change', ltTypeSync);
  ltTypeSync();
  // تحديث 79: اختيار عقار مسجل في عقد الإدارة يملأ اسم العقار والمالك تلقائياً
  const mgmtSel = document.getElementById('ltMgmtPropSel');
  if (mgmtSel) mgmtSel.addEventListener('change', () => {
    const p = (CACHE.properties || []).find((x) => String(x.id) === String(mgmtSel.value));
    if (!p) return;
    document.getElementById('ltMgmtPropName').value = p.name || '';
    if (p.owner_name) document.getElementById('ltMgmtOwner').value = p.owner_name;
    if (p.owner_phone) document.getElementById('ltMgmtOwnerPhone').value = p.owner_phone;
  });
  // تحديث 76: تبديل وضع إخلاء الطرف (من العقد / يدوي) يظهر أو يخفي حقول الإدخال اليدوي
  const clrModeSync = () => { const m = document.getElementById('ltClrModeManual'); const f = document.getElementById('ltManualFields'); if (m && f) f.classList.toggle('hidden', !m.checked); };
  const clrC = document.getElementById('ltClrModeContract'), clrM = document.getElementById('ltClrModeManual');
  if (clrC) clrC.addEventListener('change', clrModeSync);
  if (clrM) clrM.addEventListener('change', clrModeSync);
  clrModeSync();
  // تحديث 73: اختيار مهلة بالأيام يملأ تاريخ الإخلاء تلقائياً (ميلادي وهجري معاً)
  const ltGraceEl = document.getElementById('ltGrace');
  if (ltGraceEl) ltGraceEl.addEventListener('change', () => {
    const n = Number(ltGraceEl.value);
    if (!n) return;
    const iso = addDaysStr(todayStr(), n);
    const inp = document.getElementById('ltDate');
    if (inp) inp.value = iso;
    const hp = isoToHijriParts(iso);
    const hd = document.getElementById('ltDateHd'), hm = document.getElementById('ltDateHm'), hy = document.getElementById('ltDateHy');
    if (hd && hm && hy) { hd.value = hp.d; hm.value = hp.m; hy.value = hp.y; }
  });
  // تقويم إدخال التواريخ: التبديل بين الميلادي والهجري مع مزامنة القيم بينهما
  const ltPairs = [['ltEnd', 'ltEnd'], ['ltFrom', 'ltFrom'], ['ltDate', 'ltDate'], ['ltClrDate', 'ltClrDate'], ['ltDeedDate', 'ltDeedDate'], ['ltDue', 'ltDue'], ['ltPerFrom', 'ltPerFrom'], ['ltPerTo', 'ltPerTo']];
  // تحديث 116: تعبئة إشعار المطالبة تلقائياً من القسط التالي غير المسدد
  if (c && !editRow) {
    api(`/api/tenants/${c.tenant_id}/profile`).then((prof) => {
      const cc = (prof.contracts || []).find((x) => x.id === c.id);
      const nu = cc && cc.next_unpaid;
      if (!nu) return;
      const amt = document.getElementById('ltDemandAmt');
      if (amt && !amt.value) amt.value = nu.remaining;
      const due = document.getElementById('ltDue');
      if (due && nu.due_date) due.value = nu.due_date;
      const pf = document.getElementById('ltPerFrom');
      if (pf && nu.due_date) pf.value = nu.due_date;
      const pt = document.getElementById('ltPerTo');
      if (pt && nu.due_date) {
        const months = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 }[c.cycle] || 1;
        pt.value = addDaysStr(addMonthsStr(nu.due_date, months), -1);
      }
      const inst = document.getElementById('ltInstNo');
      if (inst && !inst.value && nu.index) inst.value = nu.index;
    }).catch(() => {});
  }
  const ltSyncH = (dateId, p) => { const iso = document.getElementById(dateId).value; if (!iso) return; const hp = isoToHijriParts(iso); document.getElementById(p + 'Hd').value = hp.d; document.getElementById(p + 'Hm').value = hp.m; document.getElementById(p + 'Hy').value = hp.y; };
  const ltSyncG = (dateId, p) => { const iso = hijriToIso(document.getElementById(p + 'Hy').value, document.getElementById(p + 'Hm').value, document.getElementById(p + 'Hd').value); if (iso) document.getElementById(dateId).value = iso; };
  $('#ltCal').addEventListener('change', (e) => {
    const hijri = e.target.value === 'hijri';
    for (const [dateId, p] of ltPairs) {
      const inp = document.getElementById(dateId), span = document.getElementById(p + 'H');
      if (!inp || !span) continue;
      if (hijri) { ltSyncH(dateId, p); inp.style.display = 'none'; span.style.display = 'inline-flex'; }
      else { ltSyncG(dateId, p); span.style.display = 'none'; inp.style.display = ''; }
    }
  });
}
// تجميع مستند الخطاب (HTML) من بياناته — للخطاب الجديد والمحفوظ معاً
function renderLetterDoc(type, lang2Csv, d, s) {
  const block = (lang) => {
    const L = letterText(lang, type, d);
    const dir = (lang === 'en' || lang === 'bn') ? 'ltr' : 'rtl';
    const align = dir === 'ltr' ? 'left' : 'right';
    // تحديث 77 (بطلب عبده): في إخلاء الطرف تظهر قيم الاسم والوحدة والعقار بخط عريض مميز
    // تحديث 79: نفس التمييز لاسم المالك والعقار في عقد إدارة الأملاك
    const boldVals = type === 'clearance' ? [d.tenantName, d.unitName, d.propertyName].map((v) => String(v || '').trim()).filter(Boolean).sort((a, b) => b.length - a.length)
      : type === 'mgmt' ? [d.ownerName, d.propertyName].map((v) => String(v || '').trim()).filter(Boolean).sort((a, b) => b.length - a.length) : [];
    const paraHtml = (p) => { let h = esc(p).replace(/\n/g, '<br>'); for (const v of boldVals) h = h.split(esc(v)).join(`<strong>${esc(v)}</strong>`); return h; };
    const footer = L.dualSig
      ? `<div class="letter-stamp-row" style="justify-content:space-between;gap:28px"><div>الطرف الأول (المالك)<br>الاسم: <strong>${esc(d.ownerName || '')}</strong><br>رقم الهوية: ${esc(d.ownerId || '')}<br>التوقيع: ____________</div><div>الطرف الثاني (المكتب)<br>الاسم: ${esc(s.company_name || d.company || '')}<br><br>التوقيع: ____________</div></div>`
      : L.tenantSig
      ? `<div class="letter-stamp-row"><div>${esc(LETTER_TENANT_SIG_LABEL[lang] || LETTER_TENANT_SIG_LABEL.ar)}: ____________</div><div>${esc(LETTER_DATE_LABEL[lang] || LETTER_DATE_LABEL.ar)}: ____________</div></div>`
      : L.stampRow
      ? `<div class="letter-stamp-row"><div>${esc(LETTER_STAMP_LABEL[lang] || LETTER_STAMP_LABEL.ar)}: ____________</div><div>${esc(LETTER_SIGN_LABEL[lang] || LETTER_SIGN_LABEL.ar)}: ____________</div></div>`
      : `<div class="letter-sig">${esc(LETTER_SIG[lang] || LETTER_SIG.ar)}${s.company_name ? `<br>${esc(s.company_name)}` : ''}<br>${esc(LETTER_SIGN_LABEL[lang] || LETTER_SIGN_LABEL.ar)}: ____________</div>`;
    return `<div dir="${dir}" style="text-align:${align}">
      <h2>${esc(L.title)}</h2>
      ${L.paras.map((p) => p.startsWith('##') ? `<p class="letter-h">${esc(p.slice(2))}</p>` : `<p>${paraHtml(p)}</p>`).join('')}
      ${footer}
    </div>`;
  };
  const today = todayStr();
  const extras = String(lang2Csv || '').split(',').map((x) => x.trim()).filter(Boolean);
  return `<div class="letter-doc${extras.length >= 2 ? ' letter-many' : ''}${type === 'mgmt' ? ' letter-mgmt' : ''}">
    ${companyHeader(s)}
    <div class="r-no">التاريخ: ${esc(fmtGregFull(today))} م — الموافق ${esc(fmtHijriFull(today))}</div>
    ${block('ar')}
    ${extras.map((l) => `<hr style="margin:22px 0;border:none;border-top:1.5px dashed #999">${block(l)}`).join('')}
  </div>`;
}
function letterPlainText(type, lang2Csv, d, s) {
  const plain = (lang) => { const L = letterText(lang, type, d); const tail = L.dualSig ? `الطرف الأول (المالك): ${d.ownerName || ''} — رقم الهوية: ${d.ownerId || ''} — التوقيع: ____________\nالطرف الثاني (المكتب): ${s.company_name || d.company || ''} — التوقيع: ____________` : L.tenantSig ? `${LETTER_TENANT_SIG_LABEL[lang] || LETTER_TENANT_SIG_LABEL.ar}: ____________   ${LETTER_DATE_LABEL[lang] || LETTER_DATE_LABEL.ar}: ____________` : `${LETTER_SIG[lang] || LETTER_SIG.ar}${s.company_name ? ` — ${s.company_name}` : ''}`; return `${L.title}\n\n${L.paras.map((p) => p.startsWith('##') ? p.slice(2) : p).join('\n\n')}\n${tail}`; };
  const extras = String(lang2Csv || '').split(',').map((x) => x.trim()).filter(Boolean);
  return [plain('ar'), ...extras.map((l) => plain(l))].join('\n\n————————\n\n');
}
let lastSavedLetterKey = '';
async function showLetter(contractId) {
  const type = $('#ltType').value;
  // تحديث 76: إخلاء الطرف بالوضع اليدوي لا يحتاج عقداً — البيانات من الحقول اليدوية
  // تحديث 79: عقد إدارة الأملاك أيضاً بلا عقد مستأجر — الطرفان هما المالك والمكتب
  const isMgmt = type === 'mgmt';
  const manual = type === 'clearance' && document.getElementById('ltClrModeManual') && document.getElementById('ltClrModeManual').checked;
  const c = (manual || isMgmt) ? null : CACHE.contracts.find((x) => x.id === Number(contractId));
  if (!manual && !isMgmt && !c) return;
  if (manual && !document.getElementById('ltMName').value.trim()) { alert('من فضلك اكتب اسم المستأجر أولاً'); return; }
  if (isMgmt && (!document.getElementById('ltMgmtOwner').value.trim() || !document.getElementById('ltMgmtPropName').value.trim())) { alert('من فضلك اكتب اسم المالك واسم العقار أولاً'); return; }
  const t = c ? (CACHE.tenants.find((x) => x.id === c.tenant_id) || {}) : {};
  const s = CACHE.settings || {};
  const langs = [];
  if ($('#ltLangEn').checked) langs.push('en');
  if ($('#ltLangUr').checked) langs.push('ur');
  if ($('#ltLangBn').checked) langs.push('bn');
  const lang2 = isMgmt ? '' : langs.join(',');
  const fmtN = (n) => Number(n || 0).toLocaleString('en-US');
  const prop = c ? ((CACHE.properties || []).find((p) => p.id === c.property_id) || {}) : {};
  const newVal = type === 'renewal' ? $('#ltNewR').value : (type === 'increase' ? $('#ltNew').value : '');
  if ((type === 'renewal' || type === 'increase') && !(Number(newVal) > 0)) { alert('من فضلك أدخل قيمة الإيجار السنوية الجديدة أولاً'); return; }
  if (type === 'demand' && !(Number(document.getElementById('ltDemandAmt').value) > 0)) { alert('من فضلك أدخل المبلغ المستحق للسداد أولاً'); return; }
  const d = {
    tenantName: manual ? document.getElementById('ltMName').value.trim() : (c ? c.tenant_name : ''),
    unitName: manual ? document.getElementById('ltMUnit').value.trim() : (c ? c.unit_name : ''),
    propertyName: isMgmt ? document.getElementById('ltMgmtPropName').value.trim() : (manual ? document.getElementById('ltMProp').value.trim() : c.property_name),
    ownerName: isMgmt ? document.getElementById('ltMgmtOwner').value.trim() : (prop.owner_name || ''), company: s.company_name || 'سليمان الحصين للعقارات',
    cycle: c ? c.cycle : '', oldAmount: fmtN(c ? c.rent_amount : 0), newAmount: fmtN(newVal),
    endDate: fmtGregFull(ltDateIso('ltEnd', 'ltEnd')),
    effDate: fmtGregFull(ltDateIso('ltFrom', 'ltFrom')),
    vacateDate: type === 'clearance' ? fmtGregFull(ltDateIso('ltClrDate', 'ltClrDate')) : fmtGregFull(ltDateIso('ltDate', 'ltDate')),
    reasonKey: $('#ltReason') ? $('#ltReason').value : 'other',
    // تحديث 73: لقطة المتأخرات وبند التسليم ومهلة الإخلاء لخطاب الإخلاء
    arrears: (type === 'eviction' && $('#ltReason') && $('#ltReason').value === 'late' && c && Number(c.arrears) > 0) ? fmtN(c.arrears) : '',
    handover: (type === 'eviction' && document.getElementById('ltHandover') && document.getElementById('ltHandover').checked) ? '1' : '',
    graceDays: type === 'eviction' ? (document.getElementById('ltGrace') ? document.getElementById('ltGrace').value : '') : '',
    // تحديث 76: بيانات إخلاء الطرف — الوضع اليدوي والمنطقة والحي
    manual: manual ? '1' : '',
    area: type === 'clearance' ? document.getElementById('ltArea').value.trim() : '',
    district: type === 'clearance' ? document.getElementById('ltDistrict').value.trim() : (isMgmt ? document.getElementById('ltMgmtDistrict').value.trim() : ''),
    // تحديث 79: بيانات عقد إدارة الأملاك — المالك والصك والنسب ودورة التحويل
    ownerId: isMgmt ? document.getElementById('ltMgmtOwnerId').value.trim() : '',
    ownerPhone: isMgmt ? document.getElementById('ltMgmtOwnerPhone').value.trim() : '',
    deedNo: isMgmt ? document.getElementById('ltMgmtDeedNo').value.trim() : '',
    deedDate: isMgmt ? fmtGregFull(ltDateIso('ltDeedDate', 'ltDeedDate')) : '',
    areaM: isMgmt ? document.getElementById('ltMgmtArea').value.trim() : '',
    propDesc: isMgmt ? document.getElementById('ltMgmtDesc').value.trim() : '',
    mgmtPct: isMgmt ? (document.getElementById('ltMgmtPct').value || '5') : '',
    servicesPct: isMgmt ? (document.getElementById('ltMgmtSvcPct').value || '5') : '',
    legalPct: isMgmt ? (document.getElementById('ltMgmtLegalPct').value || '10') : '',
    cycleLabel: isMgmt ? document.getElementById('ltMgmtCycle').value : '',
    propertyId: isMgmt ? document.getElementById('ltMgmtPropSel').value : '',
    durationYears: isMgmt ? document.getElementById('ltMgmtYears').value : '',
    durationLabel: isMgmt ? ({ '1': 'سنة هجرية واحدة', '2': 'سنتان هجريتان', '3': 'ثلاث سنوات هجرية', '4': 'أربع سنوات هجرية', '5': 'خمس سنوات هجرية' })[document.getElementById('ltMgmtYears').value] || 'سنة هجرية واحدة' : '',
    // تحديث 116: بيانات إشعار المطالبة — المبلغ والحلول والفترة وقنوات السداد
    demandAmount: type === 'demand' ? fmtN(document.getElementById('ltDemandAmt').value) : '',
    dueDate: type === 'demand' ? fmtGregFull(ltDateIso('ltDue', 'ltDue')) : '',
    duePast: type === 'demand' ? ((ltDateIso('ltDue', 'ltDue') || '') <= todayStr() ? '1' : '') : '',
    periodFrom: type === 'demand' ? fmtGregFull(ltDateIso('ltPerFrom', 'ltPerFrom')) : '',
    periodTo: type === 'demand' ? fmtGregFull(ltDateIso('ltPerTo', 'ltPerTo')) : '',
    installmentNo: type === 'demand' ? document.getElementById('ltInstNo').value.trim() : '',
    paymentChannels: type === 'demand' ? document.getElementById('ltChannels').value.trim() : '',
    arrearsTotal: type === 'demand' && c && Number(c.arrears) > 0 ? fmtN(c.arrears) : '',
  };
  const doc = renderLetterDoc(type, lang2, d, s);
  const waText = letterPlainText(type, lang2, d, s);
  // الحفظ التلقائي (أو تحديث الخطاب الجاري تعديله) — طلب عبده: حفظ الخطابات للرجوع لها
  const key = `${editingLetterId || 'new'}|${c ? c.id : 'manual'}|${type}|${lang2}|${JSON.stringify(d)}`;
  let savedNote = '';
  if (key !== lastSavedLetterKey) {
    try {
      const payload = { tenant_id: c ? c.tenant_id : null, contract_id: c ? c.id : null, type, lang2, data: JSON.stringify(d), text: waText };
      if (editingLetterId) {
        await api(`/api/letters/${editingLetterId}`, { method: 'PUT', body: JSON.stringify(payload) });
        savedNote = `<p class="muted" style="font-size:12px">✅ تم تحديث الخطاب رقم ${editingLetterId} — تجده في تبويب «الخطابات».</p>`;
      } else {
        const row = await api('/api/letters', { method: 'POST', body: JSON.stringify(payload) });
        savedNote = `<p class="muted" style="font-size:12px">✅ حُفظ الخطاب برقم ${row.id} — تجده في تبويب «الخطابات».</p>`;
      }
      // خطاب الزيادة يجدول الزيادة على العقد تلقائياً (تحديث 48 — بطلب عبده):
      // الأقساط التي تبدأ من تاريخ السريان تُحسب بالمبلغ السنوي الجديد من
      // نفسها، وأول سند قبض في الفترة الجديدة يطلع بالمبلغ الجديد جاهزاً
      if (type === 'increase' && Number(newVal) > 0 && ddmmyyyyToIso(d.effDate)) {
        try {
          await api(`/api/contracts/${c.id}`, { method: 'PUT', body: JSON.stringify({ increase_new_annual: Number(newVal), increase_eff_date: ddmmyyyyToIso(d.effDate) }) });
          savedNote += `<p class="muted" style="font-size:12px">📈 وتمت جدولة الزيادة على العقد تلقائياً: الأقساط التي تبدأ من ${esc(d.effDate)} هتتحسب بـ ${money(Number(newVal))} سنوياً.</p>`;
          refreshCache();
        } catch (_) {}
      }
      lastSavedLetterKey = key;
    } catch (e) { savedNote = '<p class="error" style="font-size:12px">تعذّر حفظ الخطاب (ظهر لك للطباعة والإرسال فقط).</p>'; }
  }
  const waBtn = `<button class="btn" onclick="shareDocPdf()">📤 إرسال الخطاب PDF واتساب</button>`;
  const waTextBtn = (type === 'demand' && t.phone) ? `<a class="btn" style="text-align:center;text-decoration:none;line-height:2" href="${reminderLink(t.phone, waText)}" target="_blank" rel="noopener">💬 إرسال الإشعار واتساب (نص)</a>` : '';
  setDocPdf(`خطاب-${(c ? c.tenant_name : (d.tenantName || d.ownerName)) || 'مستأجر'}.pdf`, t.phone || d.ownerPhone || '');
  openModal(LETTER_TYPE_LABELS[type] || 'خطاب للمستأجر', doc + `
    <div class="form-actions" style="margin-top:12px"><button class="btn primary" onclick="printStatement()">🖨️ معاينة وطباعة</button>${waTextBtn}${waBtn}</div>${savedNote}`);
  $('#printArea').innerHTML = doc;
}
// ---------------- الخطابات المحفوظة ----------------
let LETTERS_FILTER = 'active';
async function viewLetters() {
  await refreshCache();
  const rows = await api('/api/letters');
  const sorted = [...rows].sort((a, b) => b.id - a.id);
  const counts = { active: sorted.filter((r) => !r.archived).length, archived: sorted.filter((r) => r.archived).length, all: sorted.length };
  const visible = sorted.filter((r) => LETTERS_FILTER === 'all' ? true : LETTERS_FILTER === 'archived' ? !!r.archived : !r.archived);
  const dataOf = (r) => { try { return JSON.parse(r.data || '{}'); } catch (e) { return {}; } };
  const tenantNameOf = (r) => { const x = (CACHE.tenants || []).find((y) => y.id === Number(r.tenant_id)); return x ? x.name : (dataOf(r).tenantName || dataOf(r).ownerName || ''); };
  const unitLabelOf = (r) => { const cc = (CACHE.contracts || []).find((x) => x.id === Number(r.contract_id)); if (cc) return `${cc.unit_name} — ${cc.property_name}`; const dd = dataOf(r); return dd.unitName ? `${dd.unitName} — ${dd.propertyName || ''}` : (dd.propertyName || ''); };
  const langLabel = (csv) => String(csv || '').split(',').filter(Boolean).map((l) => ({ en: 'English', ur: 'اردو', bn: 'বাংলা' })[l] || l).join(' + ');
  const chip = (key, label) => `<button class="btn small ${LETTERS_FILTER === key ? 'primary' : ''}" onclick="LETTERS_FILTER='${key}';viewLetters()">${label} (${counts[key]})</button>`;
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>📄 الخطابات المحفوظة</h3><span style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" onclick="letterForm(null, null, false, 'mgmt')">+ عقد إدارة أملاك</button><button class="btn primary" onclick="letterForm(null, null, true)">+ إخلاء طرف (إدخال يدوي)</button></span></div>
      <p class="muted">كل خطاب تعرضه من ملف مستأجر أو من العقود يُحفظ هنا تلقائياً — تقدر تعدّله أو تأرشفه أو تحذفه وترجع له في أي وقت.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0">${chip('active', 'النشطة')}${chip('archived', 'المؤرشفة')}${chip('all', 'الكل')}</div>
      ${visible.length ? `<div class="table-wrap"><table><tr><th>رقم</th><th>التاريخ</th><th>المستأجر</th><th>الوحدة</th><th>النوع</th><th>لغات إضافية</th><th></th></tr>
        ${visible.map((r) => `<tr${r.archived ? ' style="opacity:.65"' : ''}><td>${r.id}</td><td>${esc(fmtDateTime(r.created_at))}</td>
          <td><strong>${esc(tenantNameOf(r))}</strong>${r.archived ? ' <span class="badge">مؤرشف</span>' : ''}</td>
          <td>${esc(unitLabelOf(r))}</td>
          <td>${esc(LETTER_TYPE_LABELS[r.type] || r.type)}</td>
          <td>${r.lang2 ? esc(langLabel(r.lang2)) : '—'}</td>
          <td style="white-space:nowrap"><button class="btn small" onclick="showSavedLetter(${r.id})">عرض</button>
          <button class="btn small" onclick="editSavedLetter(${r.id})">تعديل</button>
          ${r.type === 'eviction' && !r.archived ? `<button class="btn small" onclick="markEvicted(${r.id})">تم الإخلاء</button>` : ''}
          <button class="btn small" onclick="toggleArchiveLetter(${r.id}, ${r.archived ? 'false' : 'true'})">${r.archived ? 'استعادة' : 'أرشفة'}</button>
          ${delBtn('letters', r.id, `خطاب رقم ${r.id}`)}</td></tr>`).join('')}</table></div>`
      : '<p class="muted">لا توجد خطابات هنا — اعرض أي خطاب من ملف مستأجر وسيُحفظ هنا.</p>'}
    </div>`;
}
async function toggleArchiveLetter(id, v) {
  await api(`/api/letters/${id}`, { method: 'PUT', body: JSON.stringify({ archived: v }) });
  viewLetters();
}
async function editSavedLetter(id) {
  const r = await api(`/api/letters/${id}`);
  await refreshCache();
  letterForm(r.contract_id, r);
}
async function showSavedLetter(id) {
  const r = await api(`/api/letters/${id}`);
  const s = CACHE.settings || {};
  let d = {};
  try { d = JSON.parse(r.data || '{}'); } catch (e) { d = {}; }
  const doc = renderLetterDoc(r.type, r.lang2 || '', d, s);
  const t = (CACHE.tenants || []).find((x) => x.id === Number(r.tenant_id)) || {};
  const waBtn = `<button class="btn" onclick="shareDocPdf()">📤 إرسال الخطاب PDF واتساب</button>`;
  const waTextBtn = (r.type === 'demand' && t.phone) ? `<a class="btn" style="text-align:center;text-decoration:none;line-height:2" href="${reminderLink(t.phone, letterPlainText(r.type, r.lang2 || '', d, s))}" target="_blank" rel="noopener">💬 إرسال الإشعار واتساب (نص)</a>` : '';
  setDocPdf(`خطاب-رقم-${r.id}.pdf`, t.phone || d.ownerPhone || '');
  openModal(`خطاب محفوظ رقم ${r.id} — ${esc(LETTER_TYPE_LABELS[r.type] || '')}`, doc + `
    <div class="form-actions" style="margin-top:12px"><button class="btn primary" onclick="printStatement()">🖨️ معاينة وطباعة</button>${waTextBtn}${waBtn}</div>`);
  $('#printArea').innerHTML = doc;
}
// تحديث 73: تنفيذ الإخلاء فعلياً من خطاب الإخلاء المحفوظ — إنهاء العقد + أرشفة الخطاب + تنبيه التأمين المحتجَز
async function markEvicted(letterId) {
  const r = await api(`/api/letters/${letterId}`);
  if (!r || r.type !== 'eviction') return;
  await refreshCache();
  const cid = Number(r.contract_id);
  const c = (CACHE.contracts || []).find((x) => x.id === cid);
  const t = (CACHE.tenants || []).find((x) => x.id === Number(r.tenant_id)) || {};
  if (!confirm(`تأكيد تنفيذ الإخلاء للمستأجر ${t.name || ''}؟\nسيتم إنهاء العقد نهائياً وأرشفة خطاب الإخلاء.`)) return;
  if (c && c.status !== 'ended') {
    await api(`/api/contracts/${cid}`, { method: 'PUT', body: JSON.stringify({ status: 'ended' }) });
  }
  await api(`/api/letters/${letterId}`, { method: 'PUT', body: JSON.stringify({ archived: true }) });
  let ins = null;
  try {
    const pays = await api('/api/payments');
    ins = pays.find((p) => p.purpose === 'تأمين' && Number(p.contract_id) === cid && (Number(p.amount) - Number(p.refunded_amount || 0)) > 0) || null;
  } catch (_) {}
  await refreshCache();
  if (ins) {
    const held = Number(ins.amount) - Number(ins.refunded_amount || 0);
    openModal('تم الإخلاء ✅', `<p>تم إنهاء العقد وأرشفة خطاب الإخلاء رقم ${letterId}.</p>
      <p>يوجد <strong>تأمين محتجَز</strong> لهذا المستأجر بقيمة <strong>${money(held)}</strong> لم يُردّ بعد.</p>
      <div class="form-actions"><button class="btn primary" onclick="closeModal();refundInsuranceForm(${ins.id})">↩️ رد التأمين الآن</button>
      <button class="btn" onclick="closeModal();viewLetters()">لاحقاً</button></div>`);
  } else {
    alert('تم إنهاء العقد وأرشفة الخطاب. لا يوجد تأمين محتجَز على هذا العقد.');
    viewLetters();
  }
}

// ---------------- نهاية خطابات الزيادة والإخلاء ----------------

async function tenantProfile(id) {
  const p = await api(`/api/tenants/${id}/profile`);
  openModal(`ملف المستأجر: ${p.tenant.name}`, `
    <div class="cards" style="grid-template-columns:repeat(3,1fr)">
      <div class="card good"><div class="lbl">إجمالي ما سدده</div><div class="num" style="font-size:18px">${money(p.total_paid)}</div></div>
      <div class="card"><div class="lbl">عدد السندات</div><div class="num" style="font-size:18px">${p.receipts_count}</div></div>
      <div class="card warn"><div class="lbl">المتأخرات</div><div class="num" style="font-size:18px">${money(p.arrears)}</div></div>
    </div>
    <p class="muted">الجوال: ${esc(p.tenant.phone || '—')} · الهوية: ${esc(p.tenant.id_number || '—')}${p.tenant.contract_no ? ` · رقم العقد: ${esc(p.tenant.contract_no)}` : ''}</p>
    <div style="margin:8px 0;display:flex;gap:8px;flex-wrap:wrap">
      ${p.arrears > 0 ? reminderBtn(p.tenant.id, p.arrears) : ''}
      <button class="btn small" onclick="showAttachments('tenant', ${p.tenant.id}, 'المستأجر')">📎 مرفقات المستأجر</button>
    </div>
    <h4>العقود</h4>
    ${p.contracts.length ? p.contracts.map((c) => `<div class="card" style="margin-bottom:6px">
      <strong>${esc(c.unit_name)}</strong> — ${esc(c.property_name)} · إجمالي الإيجار: ${money(c.rent_amount)} · القسط: ${money(c.installment_amount)} × ${c.installments_total} (${esc(CYCLE_LABELS[c.cycle] || c.cycle)})<br>
      <span class="muted">من ${esc(c.start_date)} ${c.end_date ? 'إلى ' + esc(c.end_date) : ''}</span><br>
      المدفوع: ${money(c.total_paid)} · المستحق: ${money(c.total_due)} · المتأخرات: <span class="${c.arrears > 0 ? 'arrears' : ''}">${money(c.arrears)}</span>${Number(c.opening_paid) > 0 ? `<br><span class="muted">منه رصيد افتتاحي (محصّل قبل البرنامج): ${money(c.opening_paid)}</span>` : ''}
      <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap"><button class="btn small primary" onclick="closeModal();paymentForm(${c.id})">+ سند قبض لهذا العقد</button>
      <button class="btn small" onclick="showTenantStatement(${c.id})">كشف حساب</button>
      <button class="btn small" onclick="letterForm(${c.id})">📄 خطاب زيادة/إخلاء</button>
      <button class="btn small" onclick="printLease(${c.id})">طباعة العقد</button>
      <button class="btn small" onclick="showAttachments('contract', ${c.id}, 'العقد')">📎 مرفقات العقد</button></div></div>`).join('') : '<p class="muted">لا توجد عقود.</p>'}
    <h4>سجل الدفعات الكامل</h4>
    ${p.payments.length ? `<div class="table-wrap"><table><tr><th>السند</th><th>التاريخ</th><th>الوحدة</th><th>المبلغ</th><th>الطريقة</th><th></th></tr>
      ${p.payments.map((pay) => `<tr><td>${String(pay.receipt_no).padStart(4, '0')}</td><td>${esc(pay.payment_date)}</td><td>${esc(pay.unit_name)}</td><td class="money">${money(pay.amount)}</td><td>${esc(pay.method)}</td>
      <td><button class="btn small" onclick="showReceipt(${pay.id})">عرض السند</button></td></tr>`).join('')}</table></div>` : '<p class="muted">لا توجد دفعات مسجلة.</p>'}
  `);
}

// زر حذف — يظهر للمدير فقط (الخادم يرفض حذف الموظف أصلاً برسالة واضحة)
function delBtn(table, id, label) {
  if (!IS_ADMIN()) return '';
  return `<button class="btn small danger" onclick="del('${table}', ${id}, '${label}')">حذف</button>`;
}

async function del(table, id, label) {
  confirmDelete(label, async () => { await api(`/api/${table}/${id}`, { method: 'DELETE' }); render(); });
}

// ---------------- العقود ----------------
async function viewContracts() {
  await refreshCache();
  const tenantById = Object.fromEntries(CACHE.tenants.map((t) => [t.id, t]));
  const propById = Object.fromEntries(CACHE.properties.map((p) => [p.id, p]));
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>العقود</h3><button class="btn primary" onclick="contractForm()">+ إضافة عقد</button></div>
      <div class="search-row"><input id="ctFilter" placeholder="ابحث باسم المستأجر أو رقم الجوال أو رقم العقد أو الوحدة أو العقار…"></div>
      <p class="muted" id="ctCount" style="margin:2px 0 8px"></p>
      <div id="ctTable"></div>
    </div>`;
  // بحث فوري في قائمة العقود (تحديث 54 — عبده: ممكن يبقى عندي أكتر من ألف عقد)
  // يطابق: اسم المستأجر، جواله، رقم عقده، الوحدة، العقار، المالك — مع توحيد
  // الأرقام العربية (٠١٢٣) والإنجليزية حتى يعمل البحث برقم الجوال بأي شكل
  const norm = (s) => String(s || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  const draw = (list) => {
    document.getElementById('ctCount').textContent = CACHE.contracts.length ? `عرض ${list.length} من ${CACHE.contracts.length} عقد` : '';
    document.getElementById('ctTable').innerHTML = !CACHE.contracts.length
      ? '<p class="muted">لا توجد عقود بعد.</p>'
      : (list.length
        ? `<div class="table-wrap"><table><tr><th>المستأجر</th><th>الوحدة</th><th>الإيجار</th><th>الفترة</th><th>المدفوع</th><th>المستحق</th><th>المتأخرات</th><th>الحالة</th><th></th></tr>${list.map((c) => `<tr><td><strong>${esc(c.tenant_name)}</strong></td><td>${esc(c.unit_name)} — ${esc(c.property_name)}</td>
          <td>${money(c.rent_amount)} <span class="muted">(إجمالي العقد)</span><br><span class="muted">القسط: ${money(c.installment_amount)} × ${c.installments_total} (${esc(CYCLE_LABELS[c.cycle] || c.cycle)})</span>${c.increase ? `<br><span class="badge" style="background:#fdf6e3;color:#7a5b00;border:1px solid #e5cf8a">📈 زيادة ${money(c.increase.annual)} سنوياً من ${esc(fmtGregFull(c.increase.eff_date))}</span>` : ''}</td>
          <td>${esc(contractDateDisp(c, c.start_date))}<br><span class="muted">${c.end_date ? 'إلى ' + esc(contractDateDisp(c, c.end_date)) : 'مفتوح'}</span>${c.calendar === 'hijri' ? ' <span class="badge">هجري</span>' : ''}</td>
          <td class="money paid-green">${money(c.total_paid)}${Number(c.opening_paid) > 0 ? `<br><span class="muted" style="font-size:11px">منه افتتاحي: ${money(c.opening_paid)}</span>` : ''}</td><td>${money(c.total_due)}</td>
          <td class="${c.arrears > 0 ? 'arrears due-red' : ''}">${money(c.arrears)}</td>
          <td><span class="badge ${(CONTRACT_STATUS[c.status] || CONTRACT_STATUS.ended)[1]}">${(CONTRACT_STATUS[c.status] || CONTRACT_STATUS.ended)[0]}</span></td>
          <td><button class="btn small primary" onclick="paymentForm(${c.id})">+ سند</button>
          <button class="btn small" onclick="renewContract(${c.id})">🔄 تجديد</button>
          <button class="btn small" onclick="showTenantStatement(${c.id})">كشف حساب</button>
          <button class="btn small" onclick="letterForm(${c.id})">📄 خطاب</button>
          <button class="btn small" onclick="printLease(${c.id})">طباعة العقد</button>
          <button class="btn small" onclick="showAttachments('contract', ${c.id}, 'العقد')">📎</button>
          <button class="btn small" onclick="contractForm(${c.id})">تعديل</button>
          ${delBtn('contracts', c.id, `عقد ${esc(c.tenant_name)}`)}</td></tr>`).join('')}</table></div>`
        : '<p class="muted">لا توجد عقود مطابقة للبحث.</p>');
  };
  draw(CACHE.contracts);
  document.getElementById('ctFilter').addEventListener('input', (e) => {
    const q = norm(e.target.value.trim());
    if (!q) return draw(CACHE.contracts);
    draw(CACHE.contracts.filter((c) => {
      const t = tenantById[c.tenant_id] || {};
      const p = propById[c.property_id] || {};
      return norm(`${c.tenant_name || ''} ${t.phone || ''} ${t.contract_no || ''} ${c.unit_name || ''} ${c.property_name || ''} ${p.owner_name || ''}`).includes(q);
    }));
  });
}
// حساب عدد الدفعات من التواريخ والدورة في نموذج العقد (نفس منطق الخادم)
const CYCLE_MONTHS_F = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };
const CYCLE_YEAR_COUNT_F = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1 };
function addMonthsStr(dateStr, n) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const target = new Date(y, (m || 1) - 1 + n, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d || 1, lastDay));
  const p = (x) => String(x).padStart(2, '0');
  return `${target.getFullYear()}-${p(target.getMonth() + 1)}-${p(target.getDate())}`;
}
function periodCountStr(startStr, endStr, cycle) {
  if (!startStr || !endStr || endStr < startStr) return 0;
  const step = CYCLE_MONTHS_F[cycle] || 1;
  // تحديث 74: عدّ بخطوات مثبّتة من البداية (لا خطو تراكمي) — حتى لا ينحرف
  // العدد بعد فبراير للعقود التي تبدأ أيام 29–31 (كانت تطلع 13 بدل 12)
  let count = 0;
  while (count < 1200) { if (addMonthsStr(startStr, count * step) > endStr) break; count++; }
  return count;
}

function contractForm(id, prefill) {
  const c = id ? CACHE.contracts.find((x) => x.id === id) : (prefill || {});
  formModal(id ? 'تعديل عقد' : (prefill ? 'تجديد عقد — راجع البيانات ثم احفظ كعقد جديد' : 'إضافة عقد'), `
    <label>بحث الوحدة<input id="ctUnitSearch" type="text" placeholder="ابحث باسم الوحدة أو العقار…"></label>
    <label>الوحدة *<select name="unit_id" required>${CACHE.units.map((u) => `<option value="${u.id}" ${c.unit_id === u.id ? 'selected' : ''}>${esc(u.name)} — ${esc(propName(u.property_id))}</option>`).join('')}</select></label>
    <label>بحث المستأجر<input id="ctTenantSearch" type="text" placeholder="ابحث بالاسم أو رقم الجوال أو رقم العقد…"></label>
    <label>المستأجر *<select name="tenant_id" required>${CACHE.tenants.map((t) => `<option value="${t.id}" ${c.tenant_id === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
    <label>تقويم العقد<select name="calendar" id="ctCal"><option value="gregorian" ${c.calendar !== 'hijri' ? 'selected' : ''}>ميلادي</option><option value="hijri" ${c.calendar === 'hijri' ? 'selected' : ''}>هجري</option></select></label>
    <div id="ctGreg">
      <label>تاريخ البداية *<input name="start_date" type="date" required value="${esc(c.start_date || todayStr())}"></label>
      <label>تاريخ النهاية (اختياري)<input name="end_date" type="date" value="${esc(c.end_date || '')}"></label>
    </div>
    <div id="ctHijri" class="hidden">
      <label>تاريخ البداية (هجري) *<span style="display:flex;gap:6px">
        <input id="csHd" name="cs_h_d" type="number" min="1" max="30" placeholder="اليوم">
        <select id="csHm" name="cs_h_m">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select>
        <input id="csHy" name="cs_h_y" type="number" min="1300" max="1600" placeholder="السنة">
      </span></label>
      <label>تاريخ النهاية (هجري — اختياري)<span style="display:flex;gap:6px">
        <input id="ceHd" name="ce_h_d" type="number" min="1" max="30" placeholder="اليوم">
        <select id="ceHm" name="ce_h_m">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select>
        <input id="ceHy" name="ce_h_y" type="number" min="1300" max="1600" placeholder="السنة">
      </span></label>
    </div>
    <label>مدة العقد — من تاريخ البداية (دي غير دورة السداد)</label>
    <div class="chips" id="ctDurChips">${[[3, '3 شهور'], [6, '6 شهور'], [12, 'سنة'], [24, 'سنتين']].map(([m, l]) => `<button type="button" class="chip dur-chip" data-months="${m}">${l}</button>`).join('')}</div>
    <p class="muted" style="margin:-4px 0 10px">اختيار المدة يملأ تاريخ النهاية تلقائياً (البداية + المدة − يوم). وتقدر تعدّل تاريخ النهاية يدوياً في أي وقت.</p>
    <label>إجمالي إيجار العقد (لكامل المدة) (${CUR.label}) *<input name="rent_amount" type="number" step="0.01" min="0" required value="${c.rent_amount ?? ''}"></label>
    ${c.increase_amount ? `<div style="margin:-4px 0 10px">
      <div class="muted" style="margin-bottom:6px">مبلغ العقد الجديد — اختر جاهزاً أو اكتب مبلغاً آخر بنفسك في الخانة اللي فوق (من خطاب الزيادة: ${money(c.increase_amount)} سنوياً اعتباراً من ${esc(fmtGregFull(c.increase_eff))}):</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="chip rent-choice" data-rent-choice="${c.prev_amount}">نفس السابق: ${money(c.prev_amount)}</button>
        <button type="button" class="chip rent-choice" data-rent-choice="${c.increase_amount}">مبلغ الزيادة المُبلَّغ: ${money(c.increase_amount)}</button>
        <button type="button" class="chip rent-choice" data-rent-choice="custom">مبلغ آخر — اكتبه بنفسك</button>
      </div>
    </div>` : ''}
    <label>دورة السداد — المستأجر يدفع كل قد إيه؟</label>
    <div class="chips" id="ctCycleChips">${[['monthly', 'شهري'], ['quarterly', 'ربع سنوي'], ['semiannual', 'كل 6 شهور'], ['annual', 'سنوي']].map(([v, l]) => `<button type="button" class="chip cycle-chip${(c.cycle || 'monthly') === v ? ' active' : ''}" data-cycle="${v}">${l}</button>`).join('')}</div>
    <input type="hidden" name="cycle" value="${c.cycle || 'monthly'}">
    <label>عدد الدفعات (الأقساط)<input name="installments_count" type="number" step="1" min="1" value="${c.installments_count ?? ''}" placeholder="يُحسب تلقائياً من المدة"></label>
    <p class="muted" id="ctHint" style="margin:-4px 0 10px"></p>
    <label>محصّل قبل استخدام البرنامج — رصيد افتتاحي (${CUR.label})<input name="opening_paid" type="number" step="0.01" min="0" value="${c.opening_paid ?? ''}" placeholder="0"></label>
    <p class="muted" style="margin:-4px 0 10px">للعقود التي بدأت قبل البرنامج: المبلغ الذي حصّلته فعلياً من المستأجر قبل البرنامج. يغطي أقدم الأقساط ويُلغي المتأخرات الوهمية، وهو ليس سند قبض ولا يدخل في محصلات الشهور.</p>
    ${Number(c.increase_new_annual) > 0 && c.increase_eff_date ? `<div style="background:#fdf6e3;border:1px solid #e5cf8a;border-radius:8px;padding:8px 10px;margin:6px 0">📈 <strong>زيادة مجدولة على هذا العقد:</strong> ${money(c.increase_new_annual)} سنوياً — تسري تلقائياً على الأقساط التي تبدأ من ${esc(fmtGregFull(c.increase_eff_date))} (سُجّلت من خطاب الزيادة).<br><button type="button" class="btn small danger" id="ctClearInc" style="margin-top:6px">إلغاء الزيادة المجدولة</button></div>` : ''}
    <label>التأمين (${CUR.label})<input name="deposit" type="number" step="0.01" min="0" value="${c.deposit ?? 0}"></label>
    <label>الحالة<select name="status"><option value="active" ${c.status === 'active' ? 'selected' : ''}>سارٍ</option><option value="renewed" ${c.status === 'renewed' ? 'selected' : ''}>مُجدَّد</option><option value="ended" ${c.status === 'ended' ? 'selected' : ''}>منتهٍ</option><option value="vacated" ${c.status === 'vacated' ? 'selected' : ''}>خرج وإخلاء</option></select></label>
    <label>ملاحظات<textarea name="notes" rows="2">${esc(c.notes || '')}</textarea></label>`,
    async (data) => {
      // تقويم العقد: في وضع الهجري تُحوَّل المدخلات إلى ميلادي ISO (صيغة التخزين القياسية)
      if (data.calendar !== 'hijri') data.calendar = 'gregorian';
      if (data.calendar === 'hijri') {
        const sIso = hijriToIso(data.cs_h_y, data.cs_h_m, data.cs_h_d);
        if (!sIso) throw new Error('تاريخ بداية العقد الهجري غير مكتمل أو غير صالح');
        data.start_date = sIso;
        if (data.ce_h_y || data.ce_h_d) {
          const eIso = hijriToIso(data.ce_h_y, data.ce_h_m, data.ce_h_d);
          if (!eIso) throw new Error('تاريخ نهاية العقد الهجري غير مكتمل أو غير صالح');
          data.end_date = eIso;
        } else data.end_date = null;
      }
      delete data.cs_h_d; delete data.cs_h_m; delete data.cs_h_y;
      delete data.ce_h_d; delete data.ce_h_m; delete data.ce_h_y;
      data.unit_id = Number(data.unit_id); data.tenant_id = Number(data.tenant_id);
      data.rent_amount = Number(data.rent_amount); data.deposit = Number(data.deposit || 0);
      data.opening_paid = Math.max(0, Number(data.opening_paid || 0));
      data.installments_count = data.installments_count ? Number(data.installments_count) : null;
      if (!data.end_date) data.end_date = null;
      if (id) {
        await api(`/api/contracts/${id}`, { method: 'PUT', body: JSON.stringify(data) });
      } else {
        await api('/api/contracts', { method: 'POST', body: JSON.stringify(data) });
        // عند حفظ تجديد: يُعلَّم العقد الأصلي تلقائياً بحالة «مُجدَّد»
        if (c && c.renewed_from) {
          try { await api(`/api/contracts/${c.renewed_from}`, { method: 'PUT', body: JSON.stringify({ status: 'renewed' }) }); } catch (_) {}
        }
      }
      render();
    });
  // تعبئة عدد الدفعات تلقائياً من التواريخ والدورة (قابلة للتجاوز اليدوي) + تلميح حي لقيمة الدفعة
  const form = document.getElementById('modalForm');
  if (form) {
    const startEl = form.elements.start_date, endEl = form.elements.end_date,
      cycleEl = form.elements.cycle, rentEl = form.elements.rent_amount,
      countEl = form.elements.installments_count, hintEl = document.getElementById('ctHint');
    // بحث حي عند الوحدة وعند المستأجر: تصفية القائمتين أثناء الكتابة مع الحفاظ على الاختيار الحالي
    const unitSel = form.elements.unit_id, tenantSel = form.elements.tenant_id;
    const unitSearchEl = document.getElementById('ctUnitSearch');
    const tenantSearchEl = document.getElementById('ctTenantSearch');
    const refillUnits = () => {
      const q = (unitSearchEl.value || '').trim();
      const cur = unitSel.value;
      unitSel.innerHTML = CACHE.units.filter((u) => !q || String(u.name || '').includes(q) || String(propName(u.property_id) || '').includes(q))
        .map((u) => `<option value="${u.id}">${esc(u.name)} — ${esc(propName(u.property_id))}</option>`).join('');
      if ([...unitSel.options].some((o) => o.value === cur)) unitSel.value = cur;
    };
    const refillTenants = () => {
      const q = (tenantSearchEl.value || '').trim();
      const cur = tenantSel.value;
      tenantSel.innerHTML = CACHE.tenants.filter((t) => !q || String(t.name || '').includes(q) || String(t.phone || '').includes(q) || String(t.contract_no || '').includes(q))
        .map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
      if ([...tenantSel.options].some((o) => o.value === cur)) tenantSel.value = cur;
    };
    unitSearchEl.addEventListener('input', refillUnits);
    tenantSearchEl.addEventListener('input', refillTenants);
    // إلغاء الزيادة المجدولة (تحديث 48)
    const clrInc = document.getElementById('ctClearInc');
    if (clrInc) clrInc.addEventListener('click', async () => {
      if (!confirm('إلغاء الزيادة المجدولة من هذا العقد؟ الأقساط هترجع للمبلغ الأصلي.')) return;
      try {
        await api(`/api/contracts/${id}`, { method: 'PUT', body: JSON.stringify({ increase_new_annual: null, increase_eff_date: null }) });
        await refreshCache();
        closeModal();
        contractForm(id);
      } catch (e) { alert(e.message); }
    });
    // تقويم العقد (ميلادي/هجري): مزامنة الاتجاهين بين حقول التاريخ الميلادية
    // والهجرية حتى تعمل حسابات المدة وعدد الدفعات من القيم الميلادية دائماً
    const calSel = document.getElementById('ctCal');
    const ctGregBox = document.getElementById('ctGreg');
    const ctHijriBox = document.getElementById('ctHijri');
    const fillHijriFromGreg = () => {
      const s = startEl.value ? isoToHijriParts(startEl.value) : null;
      const e = endEl.value ? isoToHijriParts(endEl.value) : null;
      if (s) { $('#csHd').value = s.d; $('#csHm').value = s.m; $('#csHy').value = s.y; }
      if (e) { $('#ceHd').value = e.d; $('#ceHm').value = e.m; $('#ceHy').value = e.y; }
    };
    const fillGregFromHijri = () => {
      const s = hijriToIso($('#csHy').value, $('#csHm').value, $('#csHd').value);
      const e = hijriToIso($('#ceHy').value, $('#ceHm').value, $('#ceHd').value);
      if (s) startEl.value = s;
      if (e) endEl.value = e;
    };
    const applyCal = () => {
      if (calSel.value === 'hijri') { fillHijriFromGreg(); ctGregBox.classList.add('hidden'); ctHijriBox.classList.remove('hidden'); }
      else { fillGregFromHijri(); ctHijriBox.classList.add('hidden'); ctGregBox.classList.remove('hidden'); }
    };
    calSel.addEventListener('change', applyCal);
    ['csHd', 'csHm', 'csHy', 'ceHd', 'ceHm', 'ceHy'].forEach((hid) => {
      const el = document.getElementById(hid);
      if (el) el.addEventListener('change', () => { fillGregFromHijri(); onDates(); });
    });
    if (calSel.value === 'hijri') applyCal();
    const autoCount = () => {
      // لعقد هجري تُعدّ الفترات بأشهر هجرية (السنة الهجرية أقصر من الميلادية)
      const n = calSel.value === 'hijri'
        ? periodCountHijriStr(startEl.value, endEl.value, cycleEl.value)
        : periodCountStr(startEl.value, endEl.value, cycleEl.value);
      return n > 0 ? n : (CYCLE_YEAR_COUNT_F[cycleEl.value] || 12);
    };
    let countTouched = c.installments_count != null && Number(c.installments_count) !== autoCount();
    if (!countEl.value) countEl.value = autoCount();
    const refreshHint = () => {
      const total = Number(rentEl.value) || 0;
      let n = parseInt(countEl.value, 10);
      if (!n || n < 1) n = autoCount();
      const base = Math.round((total / n) * 100) / 100;
      const last = Math.round((total - base * (n - 1)) * 100) / 100;
      hintEl.textContent = total > 0
        ? `قيمة الدفعة الواحدة: ${money(base)}${last !== base ? ` (الدفعة الأخيرة: ${money(last)})` : ''} — على ${n} دفعة`
        : 'أدخل إجمالي الإيجار لعرض قيمة الدفعة الواحدة.';
    };
    const onDates = () => { if (!countTouched) countEl.value = autoCount(); refreshHint(); };
    [startEl, endEl, cycleEl].forEach((el) => el.addEventListener('change', onDates));
    // أزرار دورة السداد (تحديث 49): الضغط على زر يفعّله ويحدّث عدد الدفعات والتلميح
    form.querySelectorAll('.cycle-chip').forEach((btn) => btn.addEventListener('click', () => {
      form.querySelectorAll('.cycle-chip').forEach((b) => b.classList.toggle('active', b === btn));
      cycleEl.value = btn.dataset.cycle;
      cycleEl.dispatchEvent(new Event('change'));
    }));
    // أزرار مدة العقد (تحديث 58): تملأ تاريخ النهاية = البداية + المدة − يوم
    // (بأشهر هجرية لعقد هجري)، وتتفعّل تلقائياً إذا طابقت المدة الحالية خياراً جاهزاً
    const durChips = form.querySelectorAll('.dur-chip');
    const durEndFor = (months) => startEl.value ? addDaysStr(stepMonthsStr({ calendar: calSel.value }, startEl.value, months), -1) : '';
    const markDur = () => {
      let active = null;
      if (startEl.value && endEl.value) [3, 6, 12, 24].forEach((m) => { if (durEndFor(m) === endEl.value) active = m; });
      durChips.forEach((b) => b.classList.toggle('active', Number(b.dataset.months) === active));
    };
    durChips.forEach((btn) => btn.addEventListener('click', () => {
      const endIso = durEndFor(Number(btn.dataset.months));
      if (!endIso) return;
      endEl.value = endIso;
      if (calSel.value === 'hijri') fillHijriFromGreg();
      onDates();
      markDur();
    }));
    [startEl, endEl].forEach((el) => el.addEventListener('change', markDur));
    ['csHd', 'csHm', 'csHy', 'ceHd', 'ceHm', 'ceHy'].forEach((hid) => {
      const el = document.getElementById(hid);
      if (el) el.addEventListener('change', markDur);
    });
    calSel.addEventListener('change', markDur);
    markDur();
    // اختيار مبلغ التجديد (تحديث 53): نفس السابق / مبلغ الزيادة المُبلَّغ / مبلغ آخر يدوي
    const rentChoices = form.querySelectorAll('.rent-choice');
    if (rentChoices.length) {
      const markChoice = () => {
        const v = Number(rentEl.value) || 0;
        let matched = false;
        rentChoices.forEach((b) => { if (b.dataset.rentChoice !== 'custom' && Number(b.dataset.rentChoice) === v) matched = true; });
        rentChoices.forEach((b) => b.classList.toggle('active', b.dataset.rentChoice === 'custom' ? !matched : Number(b.dataset.rentChoice) === v));
      };
      rentChoices.forEach((btn) => btn.addEventListener('click', () => {
        if (btn.dataset.rentChoice === 'custom') { rentEl.focus(); rentEl.select(); }
        else { rentEl.value = btn.dataset.rentChoice; rentEl.dispatchEvent(new Event('input')); }
        markChoice();
      }));
      rentEl.addEventListener('input', markChoice);
      markChoice();
    }
    calSel.addEventListener('change', onDates);
    rentEl.addEventListener('input', refreshHint);
    countEl.addEventListener('input', () => { countTouched = true; refreshHint(); });
    refreshHint();
  }
}

// ---------------- إرسال السند واتساب + رمز QR ----------------
// نص رسالة واتساب لملخص سند قبض (دالة صافية تُستخدم في كل أماكن عرض السند)
function receiptWhatsAppText(r) {
  const p = r.payment || {};
  const s = r.summary || {};
  const company = (r.settings || {}).company_name || '';
  const lines = [
    `السلام عليكم ورحمة الله وبركاته، ${r.tenant ? r.tenant.name : ''}`,
    company ? `معكم ${company}.` : 'معكم إدارة الأملاك.',
    `تم استلام مبلغ ${money(p.amount)} — سند قبض رقم ${String(r.receipt_no).padStart(4, '0')} بتاريخ ${p.payment_date || ''}.`,
    `المبلغ بالحروف: ${tafqeet(p.amount)}`,
  ];
  if (p.period_from && p.period_to) lines.push(`فترة السداد: من ${p.period_from} إلى ${p.period_to}.`);
  lines.push(`طريقة الدفع: ${p.method || ''}.`);
  // المتبقي من العقد تفصيلة إيجارية: تظهر في رسالة سندات الإيجار فقط
  if ((p.purpose || 'إيجار') === 'إيجار' && s.remaining_on_contract !== null && s.remaining_on_contract !== undefined) {
    lines.push(`المتبقي من كامل العقد: ${money(s.remaining_on_contract)}.`);
  }
  lines.push('شاكرين لكم حسن تعاونكم.');
  return lines.join('\n');
}
function receiptWaLink(r) {
  const phone = r.tenant ? r.tenant.phone : '';
  return `https://wa.me/${normalizePhone(phone)}?text=${encodeURIComponent(receiptWhatsAppText(r))}`;
}
// زر إرسال السند PDF واتساب (تحديث 47): يُنشئ PDF من السند ويشاركه —
// قائمة المشاركة لا تحتاج رقم الجوال (يختار عبده المحادثة بنفسه)
function receiptWaBtn(r) {
  return `<button class="btn" onclick="shareDocPdf()">📤 إرسال السند PDF واتساب</button>`;
}
// زر إرسال من قائمة السندات: يفتح السند ومنه زر إرسال PDF
async function sendReceiptWhatsApp(paymentId) {
  await showReceipt(paymentId);
}
// توليد رمز QR (SVG) محلياً بالكامل عبر مكتبة qrcode.js المضمّنة — بلا أي شبكة
let qrUtf8Ready = false;
function makeQrSvg(text) {
  try {
    if (typeof qrcode === 'undefined') return '';
    if (!qrUtf8Ready && qrcode.stringToBytesFuncs && qrcode.stringToBytesFuncs['UTF-8']) {
      qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
      qrUtf8Ready = true;
    }
    const qr = qrcode(0, 'M');
    qr.addData(String(text || ''), 'Byte');
    qr.make();
    return qr.createSvgTag({ cellSize: 3, margin: 4, scalable: true });
  } catch (_) { return ''; }
}

// ---------------- تجديد العقود ----------------
// بيانات تعبئة نموذج التجديد: نفس شروط العقد القديم (المستأجر والوحدة وإجمالي
// الإيجار والدورة وعدد الدفعات والتأمين والملاحظات)، مع إزاحة التواريخ بمدة
// العقد الأصلي بحيث يبدأ الجديد بعد يوم واحد من نهاية القديم.
// دالة صافية — لا يُحفظ شيء حتى يؤكد المستخدم النموذج عبر إنشاء عقد جديد.
function renewalPrefill(c) {
  const out = {
    renewed_from: c.id,
    tenant_id: c.tenant_id, unit_id: c.unit_id,
    rent_amount: c.rent_amount, cycle: c.cycle,
    installments_count: c.installments_count ?? null,
    deposit: c.deposit ?? 0, notes: c.notes || '', status: 'active',
    start_date: '', end_date: '',
  };
  if (c.start_date && c.end_date) {
    const durDays = Math.round((isoToLocalDate(c.end_date) - isoToLocalDate(c.start_date)) / 86400000);
    out.start_date = addDaysStr(c.end_date, 1);
    out.end_date = addDaysStr(out.start_date, durDays);
  } else {
    out.start_date = todayStr();
    out.end_date = '';
  }
  // زيادة مجدولة من خطاب زيادة (تحديث 48) تاريخ سريانها وصل أو عدى مع بداية
  // العقد الجديد: تصبح هي إجمالي الإيجار الجديد بدل نسخ المبلغ القديم
  // (تحديث 52 — حالة محمد موب عالم: زيادة 10,000 من 2027-03-18).
  // تنبيه: increase_eff_date يصل من قاعدة البيانات بصيغة تاريخ كاملة
  // (2027-03-18T00:00:00.000Z) — لازم يُقصّ لأول 10 أحرف قبل المقارنة وإلا
  // تفشل المقارنة النصية بصمت (سبب عدم تطبيق 52 على جهاز عبده).
  // تحديث 53: نمرّر المبلغين للنموذج ليعرض خيارات (السابق / الزيادة / آخر).
  const incAmt = Number(c.increase_new_annual) || 0;
  const incEff = c.increase_eff_date ? String(c.increase_eff_date).slice(0, 10) : '';
  if (incAmt > 0 && incEff && out.start_date && incEff <= out.start_date) {
    out.prev_amount = c.rent_amount;
    out.increase_amount = incAmt;
    out.increase_eff = incEff;
    out.applied_increase_from = c.rent_amount;
    out.applied_increase_eff = incEff;
    out.rent_amount = incAmt;
  }
  return out;
}
function renewContract(id) {
  const c = CACHE.contracts.find((x) => x.id === Number(id));
  if (!c) return;
  contractForm(null, renewalPrefill(c));
}

// ---------------- سندات القبض والدفعات ----------------
async function viewPayments() {
  const [, payments] = await Promise.all([refreshCache(), getPayments()]);
  const sorted = [...payments].sort((a, b) => (b.receipt_no || 0) - (a.receipt_no || 0));
  const contractById = Object.fromEntries(CACHE.contracts.map((c) => [c.id, c]));
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>سندات القبض</h3><button class="btn primary" onclick="paymentForm()">+ إضافة سند قبض</button></div>
      <div class="search-row"><input id="payFilter" placeholder="تصفية بالاسم أو الوحدة أو رقم السند…"></div>
      <div id="payTable"></div>
      <div style="margin-top:10px"><button class="btn" onclick="toggleTrash()">🗑️ السندات المحذوفة (قابلة للاسترجاع)</button></div>
      <div id="payTrash" style="margin-top:8px"></div>
    </div>`;
  const draw = (list) => {
    $('#payTable').innerHTML = list.length ? `<div class="table-wrap"><table><tr><th>رقم السند</th><th>التاريخ</th><th>الفترة</th><th>المستأجر</th><th>الوحدة</th><th>المبلغ</th><th>الطريقة</th><th></th></tr>
      ${list.map((p) => { const c = contractById[p.contract_id] || {}; const t = CACHE.tenants.find((x) => x.id === c.tenant_id) || {}; const waBtn = t.phone
        ? `<button class="btn small" onclick="sendReceiptWhatsApp(${p.id})">📤 واتساب</button>`
        : `<button class="btn small" disabled title="لا يوجد رقم جوال مسجل لهذا المستأجر — أضف الرقم من ملف المستأجر أولاً">📤 واتساب</button>`; return `<tr><td><strong>${String(p.receipt_no).padStart(4, '0')}</strong>${p.edit_count ? ' <span class="badge">معدّل</span>' : ''}</td><td>${esc(String(p.payment_date).slice(0, 10))}${issuedTimeHM(p.created_at) ? `<div class="muted" style="font-size:11px">🕐 ${esc(issuedTimeHM(p.created_at))}</div>` : ''}</td>
        <td class="muted" style="white-space:nowrap;font-size:12px">${p.period_from ? `${esc(String(p.period_from).slice(0, 10))} – ${esc(String(p.period_to || '').slice(0, 10))}` : '—'}</td>
        <td>${p.contract_id ? esc(c.tenant_name || '') : `${esc(p.payer_name || '')} <span class="badge">${(p.purpose || '') === 'عربون' ? 'عربون — بدون عقد' : 'تصفية — بدون عقد'}</span>`}${p.contract_id && (p.purpose || '') === 'تأمين' ? ` <span class="badge amber">تأمين</span>${Number(p.refunded_amount || 0) > 0 ? `<div class="muted" style="font-size:11px">${Number(p.refunded_amount) >= Number(p.amount) ? 'تم ردّ التأمين بالكامل ✓' : `رُدّ منه ${money(p.refunded_amount)} — المتبقي محتجَز ${money(Number(p.amount) - Number(p.refunded_amount))}`}</div>` : ''}` : ''}</td><td>${p.contract_id ? esc(c.unit_name || '') : esc((CACHE.units.find((u) => u.id === p.unit_id) || {}).name || (CACHE.properties.find((pr) => pr.id === p.property_id) || {}).name || '')}</td><td class="money">${money(p.amount)}</td><td>${esc(p.method)}${p.method_date ? `<div class="muted" style="font-size:11px">تاريخ العملية: ${esc(String(p.method_date).slice(0, 10))}</div>` : ''}</td>
        <td><button class="btn small" onclick="showReceipt(${p.id})">عرض/طباعة</button>
        <button class="btn small" onclick="editPayment(${p.id})">تعديل</button>
        ${waBtn}
        <button class="btn small" onclick="showAttachments('payment', ${p.id}, 'سند القبض')">📎</button>
        ${(p.purpose || '') === 'تأمين' && Number(p.refunded_amount || 0) < Number(p.amount) ? `<button class="btn small" onclick="refundInsuranceForm(${p.id})">↩️ رد التأمين</button>` : ''}
        ${delBtn('payments', p.id, `سند ${String(p.receipt_no).padStart(4, '0')} — سيُنقل إلى السندات المحذوفة ويمكن استرجاعه`)}</td></tr>`; }).join('')}</table></div>`
      : '<p class="muted">لا توجد سندات مطابقة.</p>';
  };
  draw(sorted);
  $('#payFilter').addEventListener('input', (e) => {
    const q = e.target.value.trim();
    draw(sorted.filter((p) => { const c = contractById[p.contract_id] || {}; return !q || `${c.tenant_name} ${c.unit_name} ${p.payer_name || ''} ${p.receipt_no}`.includes(q); }));
  });
}

async function editPayment(id) {
  try {
    const p = await api(`/api/payments/${id}`);
    paymentForm(null, null, p);
  } catch (e) { alert(e.message); }
}
let trashOpen = false;
async function toggleTrash() {
  const box = $('#payTrash');
  if (!box) return;
  if (trashOpen) { box.innerHTML = ''; trashOpen = false; return; }
  const trash = await api('/api/payments-trash');
  trashOpen = true;
  const contractById = Object.fromEntries(CACHE.contracts.map((c) => [c.id, c]));
  box.innerHTML = trash.length ? `<div class="table-wrap"><table><tr><th>رقم السند</th><th>التاريخ</th><th>المستأجر</th><th>المبلغ</th><th>حُذف بتاريخ</th><th></th></tr>
    ${trash.map((p) => { const c = contractById[p.contract_id] || {}; return `<tr><td><strong>${String(p.receipt_no).padStart(4, '0')}</strong></td><td>${esc(String(p.payment_date).slice(0, 10))}</td><td>${esc(c.tenant_name || p.payer_name || '')}</td><td class="money">${money(p.amount)}</td><td class="muted">${esc(String(p.deleted_at || '').slice(0, 10))}</td>
    <td><button class="btn small" onclick="showReceipt(${p.id})">عرض</button>
    <button class="btn small primary" onclick="restorePayment(${p.id})">↩️ استرجاع</button></td></tr>`; }).join('')}</table></div>`
    : '<p class="muted">لا توجد سندات محذوفة.</p>';
}
async function restorePayment(id) {
  await api(`/api/payments/${id}/restore`, { method: 'POST' });
  trashOpen = false;
  render();
}

// ---------------- العربون (تحديث 60 — بطلب عبده: «خانة العربون لوحده») ----------------
// تبويب مستقل لمبالغ الحجز بلا عقود: القائمة تُظهر «استلمت من مين» وبكم
// ومتى وعلى أي عقار/وحدة، وزر الاستلام يفتح نموذجاً خاصاً بسيطاً.
async function viewDeposits() {
  const [, payments] = await Promise.all([refreshCache(), getPayments()]);
  const list = payments
    .filter((p) => (p.purpose || 'إيجار') === 'عربون')
    .sort((a, b) => (b.receipt_no || 0) - (a.receipt_no || 0));
  const total = list.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  // المحتجَز فعلياً بعد الرد (تحديث 110): ردّ العربون ينقّص المحتجَز
  const heldOf = (p) => Math.max(0, Math.round((Number(p.amount || 0) - Number(p.refunded_amount || 0)) * 100) / 100);
  const totalHeld = Math.round(list.reduce((s, p) => s + heldOf(p), 0) * 100) / 100;
  const totalRefunded = Math.round(list.reduce((s, p) => s + (Number(p.refunded_amount) || 0), 0) * 100) / 100;
  const propName = (id) => (CACHE.properties.find((pr) => pr.id === id) || {}).name || '';
  const unitName = (id) => (CACHE.units.find((u) => u.id === id) || {}).name || '';
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>العربون — مبالغ حجز بلا عقود</h3><button class="btn primary" onclick="depositForm()">+ استلام عربون</button></div>
      <p class="muted">كل عربون استلمته محفوظ هنا بسنده: استلمت من مين، وبكم، ومتى، وعلى أي عقار أو وحدة. العربون مبلغ حجز معلّق — لا يدخل في كشوف الملاك ولا في محصّل الشهر ولا الملخص الشهري.</p>
      <div class="cards">
        <div class="card"><div class="lbl">العربون المحتجَز حالياً</div><div class="num">${money(totalHeld)}</div></div>
        <div class="card"><div class="lbl">إجمالي العربون المستلم</div><div class="num">${money(total)}</div></div>
        <div class="card"><div class="lbl">إجمالي المردود</div><div class="num">${money(totalRefunded)}</div></div>
        <div class="card"><div class="lbl">عدد سندات العربون</div><div class="num">${list.length}</div></div>
      </div>
      <div id="depTable" style="margin-top:12px"></div>
    </div>`;
  $('#depTable').innerHTML = list.length ? `<div class="table-wrap"><table><tr><th>رقم السند</th><th>التاريخ</th><th>استلمت من</th><th>العقار / الوحدة</th><th>المبلغ</th><th>الطريقة</th><th></th></tr>
    ${list.map((p) => `<tr><td><strong>${String(p.receipt_no).padStart(4, '0')}</strong>${p.edit_count ? ' <span class="badge">معدّل</span>' : ''}</td><td>${esc(String(p.payment_date).slice(0, 10))}</td><td>${esc(p.payer_name || '')}</td><td>${esc([propName(p.property_id), unitName(p.unit_id)].filter(Boolean).join(' — '))}</td><td class="money">${money(p.amount)}${Number(p.refunded_amount || 0) > 0 ? `<div class="muted" style="font-size:11px">${heldOf(p) <= 0 ? 'تم ردّ العربون بالكامل ✓' : `رُدّ منه ${money(p.refunded_amount)} — المتبقي محتجَز ${money(heldOf(p))}`}</div>` : ''}</td><td>${esc(p.method)}${p.method_date ? `<div class="muted" style="font-size:11px">تاريخ العملية: ${esc(String(p.method_date).slice(0, 10))}</div>` : ''}</td>
      <td><button class="btn small" onclick="showReceipt(${p.id})">عرض/طباعة</button>
      <button class="btn small" onclick="editDeposit(${p.id})">تعديل</button>
      ${heldOf(p) > 0 ? `<button class="btn small" onclick="refundDepositForm(${p.id})">↩️ رد العربون</button>` : ''}
      ${Number(p.refunded_amount || 0) > 0 ? '' : `<button class="btn small" onclick="convertDeposit(${p.id})">تحويل لدفعة إيجار</button>`}
      ${delBtn('payments', p.id, `سند عربون ${String(p.receipt_no).padStart(4, '0')} — سيُنقل إلى السندات المحذوفة ويمكن استرجاعه`)}</td></tr>`).join('')}</table></div>`
    : '<p class="muted">لا توجد مبالغ عربون مسجلة بعد — دوس «+ استلام عربون» عند أول حجز.</p>';
}

async function editDeposit(id) {
  try {
    const p = await api(`/api/payments/${id}`);
    depositForm(p);
  } catch (e) { alert(e.message); }
}

// تحويل عربون إلى دفعة إيجار مقدمة على عقد (تحديث 62): اختيار العقد فقط،
// والمبلغ وتاريخ الاستلام الأصلي يثبتان كما هما — السند نفسه يتحول بلا حذف
// ولا إعادة إدخال، ويُعرض بعدها سند القبض الجديد للطباعة إن أراد
async function convertDeposit(id) {
  try {
    await refreshCache();
    const p = await api(`/api/payments/${id}`);
    if (!CACHE.contracts.length) { alert('لا توجد عقود مسجلة بعد — أنشئ العقد أولاً ثم حوّل العربون إليه'); return; }
    // ترشيح مسبق: عقد سارٍ على نفس وحدة الحجز إن وُجد
    const pre = CACHE.contracts.find((c) => p.unit_id && c.unit_id === p.unit_id && c.status === 'active')
      || CACHE.contracts.find((c) => p.unit_id && c.unit_id === p.unit_id);
    formModal(`تحويل عربون إلى دفعة إيجار — سند رقم ${String(p.receipt_no || '').padStart(4, '0')}`, `
      <p class="muted">السند نفسه هيتحول لدفعة إيجار مقدمة على العقد المختار: المبلغ ${money(p.amount)} وتاريخ الاستلام الأصلي ${esc(String(p.payment_date).slice(0, 10))} يثبتان كما هما. هيخرج من العربون المحتجَز ويدخل في محصّل العقد وكشف مالكه ويتخصم من أقساطه.</p>
      <label>العقد *<select name="contract_id" required>
        ${CACHE.contracts.map((c) => `<option value="${c.id}" ${pre && pre.id === c.id ? 'selected' : ''}>${esc(c.tenant_name || tenantName(c.tenant_id))} — ${esc(c.unit_name || '')} (${esc(c.property_name || '')}) · يبدأ ${esc(String(c.start_date || '').slice(0, 10))}</option>`).join('')}
      </select></label>`,
      async (data) => {
        if (!data.contract_id) throw new Error('اختر العقد');
        const row = await api(`/api/payments/${id}/convert-to-rent`, { method: 'POST', body: JSON.stringify({ contract_id: Number(data.contract_id) }) });
        render();
        setTimeout(() => showReceipt(row.id), 80);
      }, 'تحويل الآن');
  } catch (e) { alert(e.message); }
}

// ردّ تأمين للمستأجر (تحديث 64): تصفية التأمين المحتجَز عند الخروج —
// يُنشئ سند صرف «رد تأمين» ويُخصم من المردود على سند القبض نفسه
async function refundInsuranceForm(id, fromDetails = false) {
  let p = (CACHE.payments || []).find((x) => x.id === id);
  if (!p) { CACHE.payments = await api('/api/payments'); p = CACHE.payments.find((x) => x.id === id); }
  if (!p) return;
  const remaining = Math.round((Number(p.amount || 0) - Number(p.refunded_amount || 0)) * 100) / 100;
  if (remaining <= 0) { alert('التأمين مردود بالكامل من قبل'); return; }
  const c = CACHE.contracts.find((x) => x.id === p.contract_id) || {};
  formModal(`ردّ تأمين — سند قبض رقم ${String(p.receipt_no || '').padStart(4, '0')}`, `
    <p class="muted">تصفية تأمين ${esc(c.tenant_name || '')}: التأمين المستلم ${money(p.amount)}${Number(p.refunded_amount || 0) > 0 ? ` — رُدّ منه قبل كده ${money(p.refunded_amount)}` : ''}، والمتبقي المحتجَز ${money(remaining)}. الرد هيتسجل بسند صرف «رد تأمين» برقمه في خانة سندات الصرف، ومش هيدخل كشوف الملاك ولا الملخص الشهري.</p>
    <label>مبلغ الرد (${CUR.label}) *<input name="amount" type="number" step="0.01" min="0.01" max="${remaining}" required value="${remaining}"></label>
    <div class="grid2">
      <label>تاريخ الرد<input name="expense_date" type="date" value="${todayStr()}"></label>
      <label>طريقة الرد<select name="payment_method">${PAY_METHODS.map((m) => `<option ${p.method === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    </div>
    <label>ملاحظات (اختياري — مثل: خصم صيانة)<input name="notes" placeholder="سبب أي خصم من التأمين إن وجد"></label>`,
  async (data) => {
    const amount = Number(data.amount);
    if (!(amount > 0)) throw new Error('أدخل مبلغ الرد');
    if (amount > remaining) throw new Error(`مبلغ الرد أكبر من التأمين المتبقي (${money(remaining)})`);
    const r = await api(`/api/payments/${id}/refund-insurance`, { method: 'POST', body: JSON.stringify({ amount, expense_date: data.expense_date || undefined, payment_method: data.payment_method, notes: data.notes || '' }) });
    await refreshCache();
    alert(`تم ردّ ${money(amount)} للمستأجر — اتسجلت بسند صرف رقم ${String(r.expense.voucher_no || '').padStart(4, '0')} (فئة: رد تأمين)`);
    if (fromDetails) { go('dashboard'); showInsuranceDetails(); } else { go('payments'); }
  });
}

// ردّ عربون لمن دفعه (تحديث 110 — بطلب عبده): لو الحجز ما تمش، الرد
// بيتسجل بسند صرف «رد عربون» ويتخصم من المحتجَز — بدل حذف سند القبض
async function refundDepositForm(id) {
  let p = (CACHE.payments || []).find((x) => x.id === id);
  if (!p) { CACHE.payments = await api('/api/payments'); p = CACHE.payments.find((x) => x.id === id); }
  if (!p) return;
  const remaining = Math.round((Number(p.amount || 0) - Number(p.refunded_amount || 0)) * 100) / 100;
  if (remaining <= 0) { alert('العربون مردود بالكامل من قبل'); return; }
  formModal(`ردّ عربون — سند قبض رقم ${String(p.receipt_no || '').padStart(4, '0')}`, `
    <p class="muted">ردّ عربون ${esc(p.payer_name || '')}: العربون المستلم ${money(p.amount)}${Number(p.refunded_amount || 0) > 0 ? ` — رُدّ منه قبل كده ${money(p.refunded_amount)}` : ''}، والمتبقي المحتجَز ${money(remaining)}. الرد هيتسجل بسند صرف «رد عربون» برقمه في خانة سندات الصرف، وسند القبض الأصلي هيفضل زي ما هو، ومش هيدخل كشوف الملاك ولا الملخص الشهري.</p>
    <label>مبلغ الرد (${CUR.label}) *<input name="amount" type="number" step="0.01" min="0.01" max="${remaining}" required value="${remaining}"></label>
    <div class="grid2">
      <label>تاريخ الرد<input name="expense_date" type="date" value="${todayStr()}"></label>
      <label>طريقة الرد<select name="payment_method">${PAY_METHODS.map((m) => `<option ${p.method === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    </div>
    <label>ملاحظات (اختياري — مثل: إلغاء الحجز)<input name="notes" placeholder="سبب الرد أو أي خصم منه إن وجد"></label>`,
  async (data) => {
    const amount = Number(data.amount);
    if (!(amount > 0)) throw new Error('أدخل مبلغ الرد');
    if (amount > remaining) throw new Error(`مبلغ الرد أكبر من العربون المتبقي (${money(remaining)})`);
    const r = await api(`/api/payments/${id}/refund-deposit`, { method: 'POST', body: JSON.stringify({ amount, expense_date: data.expense_date || undefined, payment_method: data.payment_method, notes: data.notes || '' }) });
    await refreshCache();
    alert(`تم ردّ ${money(amount)} — اتسجلت بسند صرف رقم ${String(r.expense.voucher_no || '').padStart(4, '0')} (فئة: رد عربون)`);
    go('deposits');
  });
}

// تفاصيل التأمين المحتجَز (تحديث 67 — بطلب عبده): مين دفع وكام، والمردود
// والمحتجَز لكل سند، مع زر الرد من نفس الشاشة — والإجمالي يقلّ مع كل ردّ.
async function showInsuranceDetails() {
  await refreshCache();
  const allPayments = await api('/api/payments');
  CACHE.payments = allPayments;
  const contractById = Object.fromEntries(CACHE.contracts.map((c) => [c.id, c]));
  const list = allPayments
    .filter((p) => (p.purpose || '') === 'تأمين')
    .map((p) => ({ p, held: Math.max(0, Math.round((Number(p.amount || 0) - Number(p.refunded_amount || 0)) * 100) / 100) }))
    .sort((a, b) => (b.held > 0) - (a.held > 0) || String(b.p.payment_date).localeCompare(String(a.p.payment_date)));
  const totalHeld = Math.round(list.reduce((s, x) => s + x.held, 0) * 100) / 100;
  const rows = list.map(({ p, held }) => {
    const c = contractById[p.contract_id] || {};
    return `<tr>
      <td><strong>${String(p.receipt_no || '').padStart(4, '0')}</strong></td>
      <td>${esc(c.tenant_name || '')}</td>
      <td>${esc([c.property_name, c.unit_name].filter(Boolean).join(' — '))}</td>
      <td>${esc(String(p.payment_date || '').slice(0, 10))}</td>
      <td class="money">${money(p.amount)}</td>
      <td class="money">${money(p.refunded_amount || 0)}</td>
      <td class="money"><strong>${money(held)}</strong></td>
      <td>${held > 0 ? `<button class="btn small" onclick="refundInsuranceForm(${p.id}, true)">↩️ رد التأمين</button>` : '<span class="muted">تم الرد بالكامل ✓</span>'}</td>
    </tr>`;
  }).join('');
  openModal('🛡️ التأمين المحتجَز — التفاصيل', `
    <p class="muted">إجمالي التأمين المحتجَز حالياً: <strong>${money(totalHeld)}</strong> — بيقلّ تلقائياً مع كل ردّ. التأمين مالوش علاقة بالإيجار ولا الخدمات ولا يدخل محصّل المكتب ولا كشوف الملاك.</p>
    ${list.length ? `<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>رقم السند</th><th>المستأجر</th><th>العقار / الوحدة</th><th>التاريخ</th><th>التأمين</th><th>المردود</th><th>المحتجَز</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">لا توجد سندات تأمين حتى الآن.</p>'}
    <div class="form-actions"><button class="btn" onclick="closeModal()">إغلاق</button></div>`);
}

// مواعيد سداد الباقي (تحديث 101 — بطلب عبده: «اربط تواريخ سداد الباقي برا
// بحيث لو دخلت عليها اعرف المواعيد»): قائمة من لوحة المتابعة بكل عقد عليه
// باقي غير مسدد وموعد سداده — الموعد اليدوي المتفق عليه مع المستأجر إن
// وُجد، وإلا تاريخ استحقاق القسط؛ مرتبة حسب أقرب موعد
async function showRemainingDueDetails() {
  const d = await getDashboard();
  const list = d.remaining_due_list || [];
  if (!list.length) { openModal('📅 تواريخ سداد الباقي', '<p class="muted">لا يوجد أي باقي غير مسدد حالياً — كل الأقساط مسددة بالكامل.</p><div class="form-actions"><button class="btn" onclick="closeModal()">إغلاق</button></div>'); return; }
  const overdueCount = list.filter((r) => r.status === 'متأخر').length;
  openModal('📅 تواريخ سداد الباقي', `
    <p class="muted">${list.length} عقد عليه باقي غير مسدد${overdueCount ? ` — منها ${overdueCount} متأخر` : ''} — مرتبة حسب أقرب موعد. «حسب الاتفاق» يعني الموعد اللي كتبته في السند مع المستأجر، و«استحقاق القسط» يعني تاريخ القسط المحسوب.</p>
    <div style="overflow-x:auto"><table class="tbl"><thead><tr><th>المستأجر</th><th>الوحدة / العقار</th><th>القسط</th><th>الباقي</th><th>موعد السداد</th><th>المصدر</th></tr></thead>
    <tbody>${list.map((r) => `<tr>
      <td>${esc(r.tenant_name || '')}</td>
      <td>${esc(r.unit_name || '')} — ${esc(r.property_name || '')}</td>
      <td>القسط ${r.installment_index} من ${r.installments_total}</td>
      <td class="${r.status === 'متأخر' ? 'due-red' : ''}"><strong>${money(r.remaining)}</strong>${r.status === 'متأخر' ? ' (متأخر)' : ''}</td>
      <td>${esc(fmtHijriFull(r.due_date))} <span class="muted">(${esc(fmtGregFull(r.due_date))} م)</span></td>
      <td>${r.due_source === 'manual' ? '🤝 حسب الاتفاق' : 'استحقاق القسط'}</td>
    </tr>`).join('')}</tbody></table></div>
    <div class="form-actions"><button class="btn" onclick="closeModal()">إغلاق</button></div>`);
}

// تفاصيل المحصّل عبر «منصة إيجار — لحساب المالك» (تحديث 92 — بطلب عبده):
// مال يصل المالك مباشرة ولا يدخل إجماليات المحصّل، فيظهر هنا منفصلاً
async function showEjarOwnerDetails() {
  await refreshCache();
  const d = await getDashboard();
  const allPayments = await api('/api/payments');
  CACHE.payments = allPayments;
  const contractById = Object.fromEntries(CACHE.contracts.map((c) => [c.id, c]));
  const list = allPayments
    .filter((p) => String(p.method || '') === 'منصة إيجار — لحساب المالك' && !['عربون', 'تأمين'].includes(p.purpose || ''))
    .sort((a, b) => String(b.payment_date).localeCompare(String(a.payment_date)));
  const rows = list.map((p) => {
    const c = contractById[p.contract_id] || {};
    return `<tr>
      <td><strong>${String(p.receipt_no || '').padStart(4, '0')}</strong></td>
      <td>${esc(c.tenant_name || p.payer_name || '')}</td>
      <td>${esc([c.property_name, c.unit_name].filter(Boolean).join(' — '))}</td>
      <td>${esc(String(p.payment_date || '').slice(0, 10))}</td>
      <td>${esc(p.purpose_label ? `${p.purpose_label} (${p.purpose || 'أخرى'})` : (p.purpose || 'إيجار'))}</td>
      <td class="money"><strong>${money(p.amount)}</strong></td>
    </tr>`;
  }).join('');
  openModal('🏦 منصة إيجار — لحساب المالك (منفصل)', `
    <p class="muted">دي مبالغ اتحصّلت عبر منصة إيجار ووصلت <strong>حساب المالك مباشرة</strong> — عشان كده لا تدخل في «المحصّل اليوم / هذا الشهر / هذا العام». هذا الشهر: <strong>${money(d.ejar_owner_this_month ?? 0)}</strong> · اليوم: <strong>${money(d.ejar_owner_today ?? 0)}</strong> · هذا العام: <strong>${money(d.ejar_owner_this_year ?? 0)}</strong>. وهي محسوبة عادي في مدفوعات المستأجر وكشف حساب المالك.</p>
    ${list.length ? `<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>رقم السند</th><th>المستأجر</th><th>العقار / الوحدة</th><th>التاريخ</th><th>مقابل</th><th>المبلغ</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">لا توجد سندات «منصة إيجار — لحساب المالك» حتى الآن.</p>'}
    <div class="form-actions"><button class="btn" onclick="closeModal()">إغلاق</button></div>`);
}

// تفاصيل العقود المنتهية (تحديث 70 — بطلب عبده): كل عقد انتهى — يدوياً أو
// تلقائياً بعد تاريخ نهايته (تحديث 69) — بمدفوعه ومتبقيه ومتأخراته، مع زر
// تجديد مباشر لأن المنتهي هو أول مرشح للتجديد
async function showEndedContracts() {
  await refreshCache();
  const list = CACHE.contracts
    .filter((c) => c.status === 'ended')
    .sort((a, b) => String(b.end_date || '').localeCompare(String(a.end_date || '')));
  const total = list.reduce((s, c) => s + Number(c.rent_amount || 0), 0);
  const rows = list.map((c) => `<tr>
      <td><strong>${esc(c.tenant_name || '')}</strong></td>
      <td>${esc([c.property_name, c.unit_name].filter(Boolean).join(' — '))}</td>
      <td>${esc(contractDateDisp(c, c.end_date))}${c.calendar === 'hijri' ? ' <span class="badge">هجري</span>' : ''}</td>
      <td class="money">${money(c.rent_amount || 0)}</td>
      <td class="money paid-green">${money(c.total_paid || 0)}</td>
      <td class="money due-red">${money(c.remaining_on_contract || 0)}</td>
      <td class="money due-red">${money(c.arrears || 0)}</td>
      <td><button class="btn small" onclick="renewContract(${c.id})">🔄 تجديد</button></td>
    </tr>`).join('');
  openModal('📄 العقود المنتهية — التفاصيل', `
    <p class="muted">عدد العقود المنتهية: <strong>${list.length}</strong> — إجمالي قيمتها: <strong>${money(total)}</strong>. العقد بيبقى منتهي تلقائياً من تاني يوم تاريخ نهايته، ولو مدّدت تاريخ نهايته من تعديل العقد بيرجع ساري لوحده.</p>
    ${list.length ? `<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>المستأجر</th><th>العقار / الوحدة</th><th>تاريخ الانتهاء</th><th>قيمة العقد</th><th>المدفوع</th><th>المتبقي</th><th>متأخرات</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">لا توجد عقود منتهية حتى الآن.</p>'}
    <div class="form-actions"><button class="btn" onclick="closeModal()">إغلاق</button></div>`);
}

// نموذج استلام عربون: من مين، بكم، متى، وبأي طريقة — والعقار/الوحدة اختياريان
async function depositForm(editPayment = null) {
  await refreshCache();
  formModal(editPayment ? `تعديل عربون — سند رقم ${String(editPayment.receipt_no || '').padStart(4, '0')}` : 'استلام عربون', `
    <label>استلمت من *<input name="payer_name" id="depPayer" value="${editPayment ? esc(editPayment.payer_name || '') : ''}" placeholder="اسم من دفع العربون"></label>
    <label>المبلغ (${CUR.label}) *<input name="amount" type="number" step="0.01" min="0.01" required value="${editPayment ? editPayment.amount : ''}"></label>
    <label>تاريخ الاستلام<input name="payment_date" type="date" value="${editPayment ? String(editPayment.payment_date).slice(0, 10) : todayStr()}"></label>
    <label>العقار (اختياري)<select name="property_id" id="depProp"><option value="">— بدون عقار —</option>${CACHE.properties.map((pr) => `<option value="${pr.id}" ${editPayment && editPayment.property_id === pr.id ? 'selected' : ''}>${esc(pr.name)}</option>`).join('')}</select></label>
    <label>الوحدة (اختياري — وحدة الحجز)<select name="unit_id" id="depUnit"><option value="">— بدون وحدة —</option></select></label>
    <label>طريقة الدفع<select name="method" id="depMethod">${PAY_METHODS.map((m) => `<option ${editPayment && editPayment.method === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <label id="depMethodDateWrap" class="hidden">تاريخ العملية (التحويل / الشيك / المنصة)<input name="method_date" id="depMethodDate" type="date" value="${editPayment && editPayment.method_date ? String(editPayment.method_date).slice(0, 10) : ''}"><span class="muted" style="display:block;font-weight:normal">إن اختلف تاريخ التحويل أو الشيك أو المنصة عن تاريخ السند اكتبه هنا — واتركه فارغاً إن كان نفسه.</span></label>
    <label>ملاحظات<input name="notes" value="${esc(editPayment ? (editPayment.notes || '') : '')}"></label>`,
    async (data) => {
      const payer = String(data.payer_name || '').trim();
      if (!payer) throw new Error('اكتب اسم من دفع العربون — خانة «استلمت من» إلزامية');
      const payload = {
        contract_id: null, purpose: 'عربون', payer_name: payer,
        amount: Number(data.amount), payment_date: data.payment_date,
        method: data.method,
        method_date: METHODS_WITH_DATE.includes(data.method) ? (data.method_date || null) : null,
        property_id: data.property_id ? Number(data.property_id) : null,
        unit_id: data.unit_id ? Number(data.unit_id) : null,
        notes: data.notes || '',
      };
      if (editPayment) {
        await api(`/api/payments/${editPayment.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        render();
        setTimeout(() => showReceipt(editPayment.id), 80);
      } else {
        const p = await api('/api/payments', { method: 'POST', body: JSON.stringify(payload) });
        render();
        setTimeout(() => showReceipt(p.id, true), 80);
      }
    }, editPayment ? 'حفظ التعديل' : 'حفظ وإصدار السند');
  const form = document.getElementById('modalForm');
  if (form) {
    const propEl = document.getElementById('depProp');
    const unitEl = document.getElementById('depUnit');
    const fillUnits = () => {
      const pid = propEl.value ? Number(propEl.value) : null;
      const cur = unitEl.value || (editPayment && editPayment.unit_id ? String(editPayment.unit_id) : '');
      unitEl.innerHTML = '<option value="">— بدون وحدة —</option>' + CACHE.units
        .filter((u) => !pid || u.property_id === pid)
        .map((u) => `<option value="${u.id}" ${String(u.id) === cur ? 'selected' : ''}>${esc(u.name)}${pid ? '' : ' — ' + esc((CACHE.properties.find((pr) => pr.id === u.property_id) || {}).name || '')}</option>`).join('');
    };
    if (propEl) propEl.addEventListener('change', fillUnits);
    fillUnits();
    const methodEl = document.getElementById('depMethod');
    const mdWrap = document.getElementById('depMethodDateWrap');
    const syncMd = () => { if (methodEl && mdWrap) mdWrap.classList.toggle('hidden', !METHODS_WITH_DATE.includes(methodEl.value)); };
    if (methodEl) methodEl.addEventListener('change', syncMd);
    syncMd();
  }
}

function addDaysStr(dateStr, n) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + n);
  const p = (x) => String(x).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}
// الفترة الافتراضية لسند قبض حسب العقد وتاريخ الدفع (مرآة لمنطق الخادم في calc.paymentPeriod):
// فترة القسط الذي يقع فيه تاريخ الدفع — من بدايته إلى بداية الفترة التالية − يوم، بحد أقصى نهاية العقد
function defaultPeriodClient(contract, paymentDateStr) {
  if (!contract || !contract.start_date) return null;
  const step = CYCLE_MONTHS_F[contract.cycle] || 1;
  const payDate = paymentDateStr || todayStr();
  const limit = contract.end_date || stepMonthsStr(contract, payDate, step);
  const starts = [];
  if (contract.calendar === 'hijri') {
    // بدايات الفترات من أصل البداية بأشهر هجرية — بلا انحراف متراكم لليوم
    let i = 0;
    while (i < 1200) { const cur = addMonthsHijriStr(contract.start_date, i * step); if (cur > limit) break; starts.push(cur); i++; }
  } else {
    // تحديث 74: خطوات مثبّتة من البداية مثل فرع الهجري (لا خطو تراكمي منحنٍ)
    let i = 0;
    while (i < 1200) { const cur = addMonthsStr(contract.start_date, i * step); if (cur > limit) break; starts.push(cur); i++; }
  }
  if (!starts.length) starts.push(contract.start_date);
  let idx = 0;
  starts.forEach((s, i) => { if (s <= payDate) idx = i; });
  const total = Number(contract.installments_total) || 0;
  if (total > 0 && idx > total - 1) idx = total - 1;
  const from = starts[Math.min(idx, starts.length - 1)];
  let to;
  if (contract.calendar === 'hijri') {
    to = addDaysStr(addMonthsHijriStr(contract.start_date, (idx + 1) * step), -1);
  } else {
    to = addDaysStr(addMonthsStr(contract.start_date, (idx + 1) * step), -1);
  }
  if (contract.end_date && to > contract.end_date) to = contract.end_date;
  return { period_from: from, period_to: to };
}

async function paymentForm(contractId, presetAmount, editPayment = null) {
  // سندات العربون تُحرَّر من نموذجها الخاص في تبويب العربون (تحديث 60)
  if (editPayment && (editPayment.purpose || 'إيجار') === 'عربون') return depositForm(editPayment);
  await refreshCache();
  const active = CACHE.contracts.filter((c) => c.status === 'active');
  const pool = editPayment ? CACHE.contracts : [...active];
  // عقد يُفتح من قائمة المتأخرين قد يكون منتهياً (تحديث 103 — بلاغ عبده):
  // قائمة المتأخرين تشمل العقود المنتهية التي عليها متأخرات، ونموذج السند
  // كان يبحث في العقود السارية فقط فلا يجده ويفتح على أول عقد سارٍ بدلاً
  // منه — فيُضاف العقد المطلوب صراحةً إلى القائمة حتى لو منتهٍ
  if (!editPayment && contractId) {
    const passed = CACHE.contracts.find((c) => c.id === Number(contractId));
    if (passed && !pool.some((c) => c.id === passed.id)) pool.push(passed);
  }
  const sel = editPayment ? editPayment.contract_id : (contractId || (active[0] && active[0].id));
  const c0 = pool.find((c) => c.id === sel);
  // وضع السند (تحديث 59): «بعقد» افتراضياً، أو «بدون عقد — تصفية إيجار»
  // لاستلام مبلغ تصفية لا عقد له؛ وإن لم توجد عقود سارية فالوضع الثاني هو المتاح
  let payMode = editPayment && editPayment.purpose_label ? 'open' : (editPayment && !editPayment.contract_id ? 'nocontract' : 'contract');
  if (!editPayment && !active.length) payMode = 'nocontract';
  formModal(editPayment ? `تعديل سند قبض رقم ${String(editPayment.receipt_no || '').padStart(4, '0')}` : 'إضافة سند قبض', `
    <div class="chips" style="margin-bottom:10px">
      <button type="button" class="chip pay-mode" data-mode="contract">بعقد</button>
      <button type="button" class="chip pay-mode" data-mode="nocontract">بدون عقد — تصفية إيجار</button>
      <button type="button" class="chip pay-mode" data-mode="open">سند مفتوح — اكتب البيان بنفسك</button>
    </div>
    <div id="payContractBox">
    <label>بحث العقار<input id="payPropSearch" type="text" placeholder="اكتب اسم العقار للتصفية…"></label>
    <label>العقار<select id="payProp"></select></label>
    <label>بحث المستأجر<input id="payTenantSearch" type="text" placeholder="ابحث بالاسم أو رقم الجوال أو رقم العقد…"></label>
    <label>المستأجر<select id="payTenant"></select></label>
    <label>العقد (الوحدة) *<select name="contract_id" id="payContract"></select></label>
    <p class="muted" id="payUnitInfo" style="margin:-4px 0 10px"></p>
    <label>رقم القسط<select name="installment_no" id="payInstallment"><option value="">تلقائي — حسب ترتيب السندات</option></select></label>
    <p class="muted" style="margin:-4px 0 10px">اختر رقم القسط إن كانت الدفعة عن قسط بعينه — مهم عند أول سند للمستأجر إن لم يكن عن القسط الأول؛ وستُضبط فترة السداد تلقائياً على فترة ذلك القسط.</p>
    ${editPayment ? '' : `<div class="chips">
      <button type="button" class="chip" id="chipArrears" onclick="setPayAmount(${c0 ? c0.arrears : 0})">سداد المتأخرات: ${money(c0 ? c0.arrears : 0)}</button>
      <button type="button" class="chip" id="chipInstallment" onclick="setPayAmount(${c0 ? (c0.installment_amount ?? c0.rent_amount) : 0})">قيمة قسط واحد: ${money(c0 ? (c0.installment_amount ?? c0.rent_amount) : 0)}</button>
    </div>`}
    </div>
    <div id="payNoContractBox" class="hidden">
      <label>اسم الدافع *<input name="payer_name" id="payPayerName" value="${editPayment ? esc(editPayment.payer_name || '') : ''}" placeholder="اسم من سلّم مبلغ التصفية"></label>
      <label>العقار (اختياري)<select name="nc_property_id" id="payNcProp"><option value="">— بدون عقار (لا يظهر في كشف مالك) —</option>${CACHE.properties.map((pr) => `<option value="${pr.id}" ${editPayment && editPayment.property_id === pr.id ? 'selected' : ''}>${esc(pr.name)}</option>`).join('')}</select></label>
      <label>الوحدة (اختياري)<select name="nc_unit_id" id="payNcUnit"><option value="">— بدون وحدة —</option></select></label>
      <p class="muted" style="margin:-4px 0 10px">سند تصفية إيجار بلا عقد: يدخل في المحصّل العام، ويظهر في كشف مالك العقار المختار، ولا يؤثر على أقساط أو متأخرات أي عقد. الوحدة المختارة تظهر في السند.</p>
    </div>
    <div id="payOpenBox" class="hidden">
      <label>البيان (اكتب أي حاجة) *<input name="purpose_label" id="payOpenLabel" value="${editPayment ? esc(editPayment.purpose_label || '') : ''}" placeholder="مثال: مقابل صيانة المصعد / دفعة من حساب الإيجار"></label>
      <label>يُحسب في الحسابات كـ<select name="open_purpose" id="payOpenPurpose">${['إيجار', 'خدمات', 'مياه', 'كهرباء', 'أخرى'].map((x) => `<option ${editPayment && (editPayment.purpose || '') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label>العقد (اختياري — لو اخترته هيسمع على أقساطه ومتأخراته لو تصنيفه إيجار)<select name="open_contract_id" id="payOpenContract"><option value="">— بدون عقد —</option>${pool.map((cc) => `<option value="${cc.id}" ${editPayment && editPayment.contract_id === cc.id ? 'selected' : ''}>${esc(cc.tenant_name)} — ${esc(cc.unit_name)} — ${esc(cc.property_name)}</option>`).join('')}</select></label>
      <label>اسم الدافع (لو بدون عقد) *<input name="open_payer_name" id="payOpenPayer" value="${editPayment ? esc(editPayment.payer_name || '') : ''}" placeholder="اسم من سلّم المبلغ"></label>
      <label>العقار (اختياري — لو بدون عقد، عشان يظهر في كشف مالكه)<select name="open_property_id" id="payOpenProp"><option value="">— بدون عقار —</option>${CACHE.properties.map((pr) => `<option value="${pr.id}" ${editPayment && editPayment.property_id === pr.id ? 'selected' : ''}>${esc(pr.name)}</option>`).join('')}</select></label>
      <p class="muted" style="margin:-4px 0 10px">سند مفتوح: البيان اللي تكتبه يظهر في خانة «مقابل» في السند، والمبلغ يتسمع في المحصّل وحسب تصنيفه — إيجار على عقد ينقص المتأخرات، وخدمات مال مكتب لا تظهر في كشف المالك.</p>
    </div>
    <label>المبلغ (${CUR.label}) *<input name="amount" id="payAmount" type="number" step="0.01" min="0.01" required value="${editPayment ? editPayment.amount : ''}"></label>
    <label>تاريخ الدفع<input name="payment_date" type="date" value="${editPayment ? String(editPayment.payment_date).slice(0, 10) : todayStr()}"></label>
    <label>تقويم فترة السداد<select name="period_cal" id="periodCal"><option value="greg" selected>ميلادي</option><option value="hijri">هجري</option></select></label>
    <div id="periodGreg">
      <label>فترة السداد — من<input name="period_from" id="periodFrom" type="date"></label>
      <label>فترة السداد — إلى<input name="period_to" id="periodTo" type="date"></label>
    </div>
    <div id="periodHijri" class="hidden">
      <label>فترة السداد — من (هجري)<span style="display:flex;gap:6px">
        <input name="pf_h_d" id="pfHd" type="number" min="1" max="30" placeholder="اليوم">
        <select name="pf_h_m" id="pfHm">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select>
        <input name="pf_h_y" id="pfHy" type="number" min="1300" max="1600" placeholder="السنة">
      </span></label>
      <label>فترة السداد — إلى (هجري)<span style="display:flex;gap:6px">
        <input name="pt_h_d" id="ptHd" type="number" min="1" max="30" placeholder="اليوم">
        <select name="pt_h_m" id="ptHm">${HIJRI_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('')}</select>
        <input name="pt_h_y" id="ptHy" type="number" min="1300" max="1600" placeholder="السنة">
      </span></label>
    </div>
    <label>طريقة الدفع<select name="method" id="payMethod">${PAY_METHODS.map((m) => `<option ${editPayment && editPayment.method === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <label id="methodDateWrap" class="hidden">تاريخ العملية (التحويل / الشيك / المنصة)<input name="method_date" id="payMethodDate" type="date" value="${editPayment && editPayment.method_date ? String(editPayment.method_date).slice(0, 10) : ''}"><span class="muted" style="display:block;font-weight:normal">إن اختلف تاريخ التحويل أو الشيك أو المنصة عن تاريخ السند اكتبه هنا — واتركه فارغاً إن كان نفسه.</span></label>
    <label id="purposeWrap">المقابل (الغرض)<select name="purpose" id="payPurpose">${PAY_PURPOSES.map((x) => `<option ${x === (editPayment ? (editPayment.purpose || 'إيجار') : 'إيجار') ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    <label id="remDueWrap">تاريخ سداد الباقي (اختياري)<input name="remaining_due_date" id="payRemDueDate" type="date" value="${editPayment && editPayment.remaining_due_date ? String(editPayment.remaining_due_date).slice(0, 10) : ''}"><span class="muted" style="display:block;font-weight:normal">إن اتفقت مع المستأجر على موعد لسداد باقي الإيجار اكتبه هنا — يظهر في السند بدل تاريخ استحقاق القسط.</span></label>
    <p class="muted" style="margin:0">تنبيه: دفعات الإيجار فقط تُحتسب في الأقساط والمتأخرات؛ وباقي الأغراض تحصيلات لا تُنقص متأخرات الإيجار، ودفعات «خدمات» لا تظهر في كشف حساب المالك. فترة سند «خدمات» هي فترة العقد كاملة — من بدايته إلى نهايته.</p>
    <label>ملاحظات<input name="notes" value="${esc(editPayment ? (editPayment.notes || '') : '')}"></label>`,
    async (data) => {
      if (payMode === 'open') {
        // سند مفتوح (تحديث 118 — بطلب عبده): بيان حر + تصنيف حسابي،
        // بعقد اختياري أو بدون عقد
        const label = String(data.purpose_label || '').trim();
        if (!label) throw new Error('اكتب بيان السند المفتوح أولاً');
        data.purpose_label = label;
        data.purpose = data.open_purpose || 'أخرى';
        data.contract_id = data.open_contract_id ? Number(data.open_contract_id) : null;
        data.installment_no = null;
        if (data.contract_id) {
          delete data.payer_name;
          data.property_id = null;
          data.unit_id = null;
        } else {
          const payer = String(data.open_payer_name || '').trim();
          if (!payer) throw new Error('اكتب اسم الدافع — أو اختر عقداً');
          data.payer_name = payer;
          data.property_id = data.open_property_id ? Number(data.open_property_id) : null;
          data.unit_id = null;
        }
        if (!data.period_from) data.period_from = null;
        if (!data.period_to) data.period_to = null;
      } else if (payMode === 'nocontract') {
        // سند تصفية بلا عقد (تحديث 59): اسم الدافع إلزامي، والغرض ثابت،
        // والعقار اختياري من القائمة المنفصلة، والفترة اختيارية كما هي
        const payer = String(data.payer_name || '').trim();
        if (!payer) throw new Error('اكتب اسم الدافع — سند التصفية يحتاج اسم من سلّم المبلغ');
        data.payer_name = payer;
        data.property_id = data.nc_property_id ? Number(data.nc_property_id) : null;
        data.unit_id = data.nc_unit_id ? Number(data.nc_unit_id) : null;
        data.contract_id = null;
        data.installment_no = null;
        data.purpose = 'تصفية إيجار';
        if (!data.period_from) data.period_from = null;
        if (!data.period_to) data.period_to = null;
      } else {
        if (!data.contract_id) throw new Error('اختر المستأجر والعقد أولاً — عدّل البحث إن لم يظهر');
        data.installment_no = data.installment_no ? Number(data.installment_no) : null;
        delete data.payer_name;
      }
      delete data.nc_property_id;
      delete data.nc_unit_id;
      delete data.open_purpose;
      delete data.open_contract_id;
      delete data.open_payer_name;
      delete data.open_property_id;
      if (payMode !== 'open') data.purpose_label = '';
      // فترة السداد: في وضع الهجري تُحوَّل المدخلات إلى ميلادي ISO (صيغة التخزين القياسية)
      if (data.period_cal === 'hijri') {
        const f = hijriToIso(data.pf_h_y, data.pf_h_m, data.pf_h_d);
        const t = hijriToIso(data.pt_h_y, data.pt_h_m, data.pt_h_d);
        if (!f || !t) throw new Error('تاريخ فترة السداد الهجري غير مكتمل أو غير صالح');
        data.period_from = f;
        data.period_to = t;
      }
      delete data.period_cal;
      delete data.pf_h_d; delete data.pf_h_m; delete data.pf_h_y;
      delete data.pt_h_d; delete data.pt_h_m; delete data.pt_h_y;
      if (data.period_from && data.period_to && data.period_to < data.period_from) {
        throw new Error('تاريخ نهاية فترة السداد يجب أن يكون بعد تاريخ بدايتها أو مساوياً له');
      }
      // تاريخ العملية يُحفظ فقط لطرق التحويل/الشيك/المنصة (تحديث 56)
      if (!METHODS_WITH_DATE.includes(data.method)) data.method_date = '';
      // تاريخ سداد الباقي يُحفظ فقط لسندات الإيجار (تحديث 100)
      if (data.purpose !== 'إيجار') data.remaining_due_date = '';
      if (editPayment) {
        await api(`/api/payments/${editPayment.id}`, { method: 'PUT', body: JSON.stringify({ ...data, contract_id: data.contract_id ? Number(data.contract_id) : null, amount: Number(data.amount) }) });
        render();
        setTimeout(() => showReceipt(editPayment.id), 80);
      } else {
        const payment = await api('/api/payments', { method: 'POST', body: JSON.stringify({ ...data, contract_id: data.contract_id ? Number(data.contract_id) : null, amount: Number(data.amount) }) });
        render();
        setTimeout(() => showReceipt(payment.id, true), 80);
      }
    }, editPayment ? 'حفظ التعديل' : 'حفظ وإصدار السند');
  // تعبئة فترة السداد افتراضياً من فترة القسط، مع إبقائها قابلة للتعديل،
  // ومزامنة حقول الهجري/الميلادي عند تبديل التقويم
  const form = document.getElementById('modalForm');
  if (form) {
    // وضع «بدون عقد — تصفية إيجار» (تحديث 59): تبديل أقسام النموذج
    const contractBox = document.getElementById('payContractBox');
    const ncBox = document.getElementById('payNoContractBox');
    const purposeWrap = document.getElementById('purposeWrap');
    const applyPayMode = () => {
      const nc = payMode === 'nocontract';
      const open = payMode === 'open';
      if (contractBox) contractBox.classList.toggle('hidden', nc || open);
      if (ncBox) ncBox.classList.toggle('hidden', !nc);
      const openBox = document.getElementById('payOpenBox');
      if (openBox) openBox.classList.toggle('hidden', !open);
      if (purposeWrap) purposeWrap.classList.toggle('hidden', nc || open);
      const remDue = document.getElementById('remDueWrap');
      if (remDue) remDue.classList.toggle('hidden', nc || open || (form.elements.purpose && form.elements.purpose.value !== 'إيجار'));
      const svc = document.getElementById('svcPeriod');
      if (svc && nc) svc.classList.add('hidden');
      form.querySelectorAll('.pay-mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === payMode));
    };
    form.querySelectorAll('.pay-mode').forEach((b) => b.addEventListener('click', () => { payMode = b.dataset.mode; applyPayMode(); }));
    applyPayMode();
    // وحدات التصفية (تحديث 86): قائمة وحدات العقار المختار في وضع «بدون عقد»،
    // تُعاد تعبئتها عند تغيير العقار؛ وبدون عقار تُعرض كل الوحدات مع اسم عقارها
    const ncPropEl = document.getElementById('payNcProp');
    const ncUnitEl = document.getElementById('payNcUnit');
    const fillNcUnits = () => {
      if (!ncUnitEl) return;
      const pid = ncPropEl && ncPropEl.value ? Number(ncPropEl.value) : null;
      const cur = ncUnitEl.value;
      const list = CACHE.units.filter((u) => !pid || u.property_id === pid);
      ncUnitEl.innerHTML = '<option value="">— بدون وحدة —</option>' + list.map((u) => `<option value="${u.id}">${esc(u.name)}${pid ? '' : ' — ' + esc((CACHE.properties.find((pr) => pr.id === u.property_id) || {}).name || '')}</option>`).join('');
      if ([...ncUnitEl.options].some((o) => o.value === cur)) ncUnitEl.value = cur;
    };
    if (ncPropEl) ncPropEl.addEventListener('change', fillNcUnits);
    fillNcUnits();
    if (editPayment && editPayment.unit_id && ncUnitEl) ncUnitEl.value = String(editPayment.unit_id);
    const contractEl = form.elements.contract_id;
    const dateEl = form.elements.payment_date;
    const calEl = document.getElementById('periodCal');
    const fromEl = document.getElementById('periodFrom');
    const toEl = document.getElementById('periodTo');
    const gregBox = document.getElementById('periodGreg');
    const hijriBox = document.getElementById('periodHijri');
    // إظهار خانة «تاريخ العملية» فقط لطرق التحويل/الشيك/المنصة (تحديث 56)
    const methodEl = document.getElementById('payMethod');
    const methodDateWrap = document.getElementById('methodDateWrap');
    const syncMethodDate = () => { if (methodEl && methodDateWrap) methodDateWrap.classList.toggle('hidden', !METHODS_WITH_DATE.includes(methodEl.value)); };
    if (methodEl) methodEl.addEventListener('change', syncMethodDate);
    syncMethodDate();
    // خانة «تاريخ سداد الباقي» تظهر فقط لسندات الإيجار بعقد (تحديث 100)
    const remPurposeEl = document.getElementById('payPurpose');
    const syncRemDue = () => { const w = document.getElementById('remDueWrap'); if (w) w.classList.toggle('hidden', !(remPurposeEl && remPurposeEl.value === 'إيجار') || payMode === 'nocontract'); };
    if (remPurposeEl) remPurposeEl.addEventListener('change', syncRemDue);
    syncRemDue();
    let periodTouched = false;
    let toTouched = false;
    // تُسنَد بعد تعريف fillInstallments بالأسفل؛ قبلها تبقى بلا عمل حتى لا
    // تنكسر التهيئة الأولى (تحديث 51)
    let refreshInstallments = () => {};
    let svcMonths = 0;
    const gregToHijriFill = () => {
      const f = isoToHijriParts(fromEl.value);
      const t = isoToHijriParts(toEl.value);
      if (f) { $('#pfHd').value = f.d; $('#pfHm').value = f.m; $('#pfHy').value = f.y; }
      if (t) { $('#ptHd').value = t.d; $('#ptHm').value = t.m; $('#ptHy').value = t.y; }
    };
    const hijriToGregFill = () => {
      const f = hijriToIso($('#pfHy').value, $('#pfHm').value, $('#pfHd').value);
      const t = hijriToIso($('#ptHy').value, $('#ptHm').value, $('#ptHd').value);
      if (f) fromEl.value = f;
      if (t) toEl.value = t;
    };
    const applyDefaultPeriod = () => {
      if (payMode === 'nocontract' || payMode === 'open') return; // فترة التصفية/السند المفتوح يدوية اختيارية
      const c = pool.find((x) => x.id === Number(contractEl.value));
      // الخدمات مربوطة بفترة العقد كاملة (تحديث 89 — بطلب عبده: «تتربط
      // بتاريخ العقد ونهايته»): من تاريخ بداية العقد إلى تاريخ نهايته
      if (c && form.elements.purpose && form.elements.purpose.value === 'خدمات' && c.start_date && c.end_date) {
        toTouched = false;
        fromEl.value = String(c.start_date).slice(0, 10);
        toEl.value = String(c.end_date).slice(0, 10);
        if (calEl.value === 'hijri') gregToHijriFill();
        return;
      }
      // قسط مختار صراحةً: الفترة فترة ذلك القسط دائماً (تحديث 113 — بلاغ
      // عبده: اختار القسط الثالث فطلع السند بفترة أول دفعة) — أي إعادة
      // حساب بعد الاختيار (تغيير التاريخ أو العقد أو الغرض) كانت ترجع
      // لفترة تاريخ الدفع وتمسح فترة القسط المختار
      const instSel = document.getElementById('payInstallment');
      const instNo = instSel && form.elements.purpose && form.elements.purpose.value === 'إيجار'
        ? Number(instSel.value) : 0;
      let def = null;
      if (c && c.start_date && instNo >= 1) {
        const step = CYCLE_MONTHS_F[c.cycle] || 1;
        const from = stepMonthsStr(c, c.start_date, (instNo - 1) * step);
        let to = addDaysStr(stepMonthsStr(c, c.start_date, instNo * step), -1);
        if (c.end_date && to > c.end_date) to = c.end_date;
        def = { period_from: from, period_to: to };
      } else {
        def = defaultPeriodClient(c, dateEl.value);
      }
      if (!def) return;
      toTouched = false;
      fromEl.value = def.period_from;
      toEl.value = def.period_to;
      if (calEl.value === 'hijri') gregToHijriFill();
    };
    calEl.addEventListener('change', () => {
      if (calEl.value === 'hijri') { gregToHijriFill(); gregBox.classList.add('hidden'); hijriBox.classList.remove('hidden'); }
      else { hijriToGregFill(); hijriBox.classList.add('hidden'); gregBox.classList.remove('hidden'); }
    });
    // في وضع الهجري: عند إدخال بداية الفترة هجرياً تُحسب نهايتها بالأشهر
    // الهجرية نفسها — نفس اليوم بعد مدة الدورة (أو مدة الخدمة المختارة):
    // «٩/٦/١٤٤٨ ينتهي ٩/٩/١٤٤٨» لعقد ربع سنوي (طلب عبده)
    const autoPeriodToHijri = () => {
      if (calEl.value !== 'hijri' || toTouched) return;
      const f = hijriToIso($('#pfHy').value, $('#pfHm').value, $('#pfHd').value);
      if (!f) return;
      fromEl.value = f;
      const c = pool.find((x) => x.id === Number(contractEl.value));
      const isSvc = form.elements.purpose && form.elements.purpose.value === 'خدمات';
      const months = (isSvc && svcMonths) ? svcMonths : (CYCLE_MONTHS_F[c?.cycle] || 1);
      const t = addMonthsHijriStr(f, months);
      if (t) { toEl.value = t; gregToHijriFill(); }
    };
    fromEl.addEventListener('change', () => { periodTouched = true; });
    toEl.addEventListener('change', () => { periodTouched = true; toTouched = true; });
    ['pfHd', 'pfHm', 'pfHy'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', () => { periodTouched = true; autoPeriodToHijri(); });
    });
    ['ptHd', 'ptHm', 'ptHy'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', () => { periodTouched = true; toTouched = true; });
    });
    // بحث واختيار متسلسل: عقار ← مستأجر ← عقد، والوحدة تظهر تلقائياً بمجرد اختيار المستأجر
    const propSearchEl = document.getElementById('payPropSearch');
    const propEl = document.getElementById('payProp');
    const tenantSearchEl = document.getElementById('payTenantSearch');
    const tenantEl = document.getElementById('payTenant');
    const unitInfoEl = document.getElementById('payUnitInfo');
    const propIdOf = (c) => { const u = CACHE.units.find((x) => x.id === c.unit_id); return u ? u.property_id : null; };
    const propsInPool = [...new Map(pool.map((c) => [propIdOf(c), c.property_name])).entries()];
    const onContractChanged = () => {
      const c = pool.find((x) => x.id === Number(contractEl.value));
      if (unitInfoEl) unitInfoEl.textContent = c ? `الوحدة: ${c.unit_name} · العقار: ${c.property_name}` : 'لا يوجد عقد مطابق — عدّل البحث أو الاختيار';
      const ca = document.getElementById('chipArrears');
      const ci = document.getElementById('chipInstallment');
      if (c && ca) { ca.textContent = `سداد المتأخرات: ${money(c.arrears)}`; ca.onclick = () => setPayAmount(c.arrears); }
      if (c && ci) { const v = c.installment_amount ?? c.rent_amount; ci.textContent = `قيمة قسط واحد: ${money(v)}`; ci.onclick = () => setPayAmount(v); }
      if (!periodTouched) applyDefaultPeriod();
    };
    const fillContracts = () => {
      const tid = tenantEl.value ? Number(tenantEl.value) : null;
      const cur = contractEl.value;
      const list = pool.filter((c) => c.tenant_id === tid);
      contractEl.innerHTML = list.map((c) => `<option value="${c.id}">${esc(c.unit_name)} — من ${esc(c.start_date)} إلى ${esc(c.end_date || '')}</option>`).join('');
      if ([...contractEl.options].some((o) => o.value === cur)) contractEl.value = cur;
      onContractChanged();
      // قائمة الأقساط لازم تتحدث مع العقد الجديد فوراً — كانت تفضل بمبالغ
      // العقد الأول في القائمة (تحديث 51: بلاغ عبده عن اختلاط المبالغ)
      refreshInstallments();
    };
    const fillTenants = () => {
      const pid = propEl.value ? Number(propEl.value) : null;
      const q = (tenantSearchEl.value || '').trim();
      const cur = tenantEl.value;
      const seen = new Map();
      pool.forEach((c) => { if (pid === null || propIdOf(c) === pid) { if (!seen.has(c.tenant_id)) seen.set(c.tenant_id, c.tenant_name); } });
      const list = [...seen.entries()].filter(([tid, name]) => {
        if (!q) return true;
        const t = CACHE.tenants.find((x) => x.id === tid) || {};
        return String(name || '').includes(q) || String(t.phone || '').includes(q) || String(t.contract_no || '').includes(q);
      });
      tenantEl.innerHTML = list.map(([tid, name]) => `<option value="${tid}">${esc(name || '')}</option>`).join('');
      if ([...tenantEl.options].some((o) => o.value === cur)) tenantEl.value = cur;
      fillContracts();
    };
    const fillProps = () => {
      const q = (propSearchEl.value || '').trim();
      const cur = propEl.value;
      propEl.innerHTML = `<option value="">كل العقارات</option>` + propsInPool.filter(([, name]) => !q || String(name || '').includes(q)).map(([id, name]) => `<option value="${id}">${esc(name || '')}</option>`).join('');
      if ([...propEl.options].some((o) => o.value === cur)) propEl.value = cur;
    };
    propSearchEl.addEventListener('input', () => { fillProps(); fillTenants(); });
    propEl.addEventListener('change', fillTenants);
    tenantSearchEl.addEventListener('input', fillTenants);
    tenantEl.addEventListener('change', fillContracts);
    contractEl.addEventListener('change', onContractChanged);
    dateEl.addEventListener('change', () => { if (!periodTouched) applyDefaultPeriod(); });
    fillProps();
    if (c0) propEl.value = String(propIdOf(c0) ?? '');
    fillTenants();
    if (c0) { tenantEl.value = String(c0.tenant_id); fillContracts(); contractEl.value = String(c0.id); onContractChanged(); }
    applyDefaultPeriod();
    // رقم القسط الصريح: قائمة تُبنى من العقد المختار حالياً، وفترته تُملأ تلقائياً
    const instEl = document.getElementById('payInstallment');
    const purposeEl = form.elements.purpose;
    const installmentPeriodClient = (contract, k) => {
      if (!contract || !contract.start_date || !k) return null;
      const step = CYCLE_MONTHS_F[contract.cycle] || 1;
      const from = stepMonthsStr(contract, contract.start_date, (k - 1) * step);
      let to = addDaysStr(stepMonthsStr(contract, contract.start_date, k * step), -1);
      if (contract.end_date && to > contract.end_date) to = contract.end_date;
      return { period_from: from, period_to: to };
    };
    const fillInstallments = () => {
      const c = pool.find((x) => x.id === Number(contractEl.value));
      const cur = instEl.value;
      const n = c ? (Number(c.installments_total) || 0) : 0;
      const amounts = c && Array.isArray(c.installment_amounts) ? c.installment_amounts : [];
      instEl.innerHTML = `<option value="">تلقائي — حسب ترتيب السندات</option>` + Array.from({ length: n }, (_, i) => `<option value="${i + 1}">القسط رقم ${i + 1}${amounts[i] != null ? ` — ${money(amounts[i])}` : ''}</option>`).join('');
      if ([...instEl.options].some((o) => o.value === cur)) instEl.value = cur;
    };
    refreshInstallments = fillInstallments;
    const svcBox = document.getElementById('svcPeriod');
    const syncPurpose = () => {
      const isRent = !purposeEl || purposeEl.value === 'إيجار';
      instEl.disabled = !isRent;
      if (!isRent) instEl.value = '';
      // تغيير الغرض يعيد ضبط الفترة على قاعدته (تحديث 89): الخدمات على
      // فترة العقد كاملة، وغيرها على فترة القسط الحالي
      periodTouched = false;
      toTouched = false;
      applyDefaultPeriod();
    };
    if (svcBox) svcBox.querySelectorAll('[data-svc-months]').forEach((btn) => btn.addEventListener('click', () => {
      const months = Number(btn.dataset.svcMonths);
      svcMonths = months;
      const from = (calEl.value === 'hijri' && fromEl.value) ? fromEl.value : (dateEl.value || todayStr());
      fromEl.value = from;
      // في وضع الهجري تُحسب المدة بأشهر هجرية (نفس اليوم)، وإلا ميلادية
      toEl.value = calEl.value === 'hijri' ? addMonthsHijriStr(from, months) : addDaysStr(addMonthsStr(from, months), -1);
      periodTouched = true;
      toTouched = true;
      if (calEl.value === 'hijri') gregToHijriFill();
    }));
    contractEl.addEventListener('change', fillInstallments);
    instEl.addEventListener('change', () => {
      // شريحة «قيمة قسط واحد» تعكس مبلغ القسط المختار نفسه — ومعه الزيادة
      // المجدولة إن كان القسط من فترة ما بعد سريانها (تحديث 48)
      const c0 = pool.find((x) => x.id === Number(contractEl.value));
      const ciEl = document.getElementById('chipInstallment');
      if (c0 && ciEl) {
        const k = Number(instEl.value);
        const amts = Array.isArray(c0.installment_amounts) ? c0.installment_amounts : [];
        const v = (k >= 1 && amts[k - 1] != null) ? amts[k - 1] : (c0.installment_amount ?? c0.rent_amount);
        ciEl.textContent = `قيمة قسط واحد: ${money(v)}`;
        ciEl.onclick = () => setPayAmount(v);
      }
      // اختيار رقم القسط يفرض فترة ذلك القسط من العقد دائماً (تحديث 50 — بطلب
      // عبده: «لما احط رقم القسط خلي التاريخ يبقى تلقائي بناء على العقد») —
      // حتى لو عدّل الفترة يدوياً قبل الاختيار؛ تعديله اليدوي بعد الاختيار
      // يبقى كما هو ولا يُستبدل إلا باختيار قسط آخر
      const c = pool.find((x) => x.id === Number(contractEl.value));
      if (instEl.value) {
        const per = installmentPeriodClient(c, Number(instEl.value));
        if (per) { fromEl.value = per.period_from; toEl.value = per.period_to; toTouched = false; if (calEl.value === 'hijri') gregToHijriFill(); }
      } else if (!periodTouched) applyDefaultPeriod();
    });
    if (purposeEl) purposeEl.addEventListener('change', syncPurpose);
    fillInstallments();
    if (editPayment && editPayment.installment_no) instEl.value = String(editPayment.installment_no);
    syncPurpose();
    if (editPayment) {
      // في وضع التعديل: فترة السند المحفوظة هي الأساس ولا تُستبدل بالافتراضية
      periodTouched = true;
      if (editPayment.period_from) fromEl.value = String(editPayment.period_from).slice(0, 10);
      if (editPayment.period_to) toEl.value = String(editPayment.period_to).slice(0, 10);
    }
  }
}
function setPayAmount(v) { const el = $('#payAmount'); if (el) el.value = v; }
$('#quickReceipt').addEventListener('click', () => paymentForm());

async function showReceipt(paymentId, justCreated = false) {
  const r = await api(`/api/payments/${paymentId}/receipt`);
  const p = r.payment;
  const s = r.summary || {};
  // سند غير الإيجار (خدمات/مياه/كهرباء/أخرى): بلا صف عقد ولا موقف إيجار — الوحدة فقط
  const isRent = (p.purpose || 'إيجار') === 'إيجار';
  const qrSvg = r.qr_text ? makeQrSvg(r.qr_text) : '';
  // صف «العقار / الوحدة»: كل سندات القبض — إيجار وغيره — تعرض العقار
  // والوحدة معاً بما توفّر منهما (تحديث 97 — بطلب عبده: «اي سند قبض غير
  // الايجار حط العقار بردو مش الوحده بس»؛ قبلها كانت الخدمات والعربون
  // والمياه وغيرها تعرض الوحدة فقط — تحديثات 68/86)
  const puParts = [];
  if (r.property && r.property.name) puParts.push(r.property.name);
  if (r.unit && r.unit.name) puParts.push(r.unit.name);
  const propUnitRow = puParts.length ? `<tr><td>العقار / الوحدة</td><td>${esc(puParts.join(' — '))}</td></tr>` : '';
  // مواعيد استحقاق المتأخرات (تحديث 99 — بطلب عبده): تُعرض جنب رقم
  // المتأخرات — تاريخ واحد إن كان قسطاً واحداً متأخراً، وقائمة الأقساط
  // بتواريخها إن تعددت
  const overdue = r.overdue_installments || [];
  const arrearsDates = !isRent || !overdue.length ? '' : (overdue.length === 1
    ? `<br><span style="font-size:12px">يستحق في ${esc(fmtHijriFull(overdue[0].due_date))} (الموافق ${esc(fmtGregFull(overdue[0].due_date))} م)</span>`
    : `<br><span style="font-size:12px">مواعيد الاستحقاق: ${overdue.map((o) => `القسط ${o.index} في ${esc(fmtHijriFull(o.due_date))}`).join('، ')}</span>`);
  // تاريخ سداد الباقي اليدوي (تحديث 100) صفٌّ مستقل: يظهر فقط إن كتب عبده
  // تاريخاً في السند؛ وصف «تستحق الدفعة التالية في» يبقى كما كان
  // (تحديث 92): محسوب من القسط، ويظهر فقط حين يكون الباقي «باقي»
  // (تحديث 101 — بطلب عبده: «وتاريخ الدفعه القادمه خليها زي ما كانت»)
  const manualDueRow = (p.remaining_due_date && r.installment_balance)
    ? `<tr><td>تاريخ سداد الباقي</td><td style="white-space:nowrap;font-size:13px">${esc(fmtHijriFull(p.remaining_due_date))} (الموافق ${esc(fmtGregFull(p.remaining_due_date))} م)</td></tr>` : '';
  const nextDueRow = (r.installment_balance && r.installment_balance.status === 'باقي')
    ? `<tr><td>تستحق الدفعة التالية في</td><td style="white-space:nowrap;font-size:13px">${esc(fmtHijriFull(r.installment_balance.due_date))} (الموافق ${esc(fmtGregFull(r.installment_balance.due_date))} م)</td></tr>` : '';
  const html = `
    <div class="receipt-doc">
      ${companyHeader(r.settings)}
      <h2>سند قبض</h2>
      <div class="r-no">رقم السند: ${String(r.receipt_no).padStart(4, '0')} · التاريخ: ${esc(p.payment_date)}</div>
      ${issuedAtLine(p.created_at, p.payment_date)}
      ${p.edit_count ? `<div class="doc-stamp">نسخة معدّلة${p.edited_at ? ` — آخر تعديل: ${esc(String(p.edited_at).slice(0, 10))}` : ''}</div>` : ''}
      ${p.deleted_at ? `<div class="doc-stamp deleted">سند محذوف — للاطلاع فقط</div>` : ''}
      ${!r.contract ? `<div class="doc-stamp">${(p.purpose || '') === 'عربون' ? 'عربون حجز' : (p.purpose_label ? 'سند مفتوح' : 'تصفية إيجار')}</div>` : ''}
      ${(p.purpose || '') === 'تأمين' && Number(p.refunded_amount || 0) > 0 ? `<div class="doc-stamp">${Number(p.refunded_amount) >= Number(p.amount) ? 'تم ردّ التأمين للمستأجر بالكامل' : `رُدّ من التأمين ${money(p.refunded_amount)} — المتبقي محتجَز ${money(Number(p.amount) - Number(p.refunded_amount))}`}</div>` : ''}
      <table>
        <tr><td>استلمنا من السيد/ة</td><td><strong>${esc(r.tenant ? r.tenant.name : '')}</strong></td></tr>
        ${r.tenant && r.tenant.phone ? `<tr><td>رقم المستأجر (الجوال)</td><td><strong>${esc(r.tenant.phone)}</strong></td></tr>` : ''}
        ${r.tenant && r.tenant.id_number ? `<tr><td>رقم الهوية</td><td>${esc(r.tenant.id_number)}</td></tr>` : ''}
        ${propUnitRow}
        ${['تأمين', 'خدمات', 'عربون'].includes(p.purpose || '') && r.property && r.property.owner_name ? `<tr><td>مالك الوحدة</td><td>${esc(r.property.owner_name)}</td></tr>` : ''}
        ${p.period_from && p.period_to && (p.purpose || '') !== 'تأمين' ? `<tr><td>الفترة</td><td style="white-space:nowrap;font-size:13px">من ${esc(fmtHijriFull(p.period_from))} (الموافق ${esc(fmtGregFull(p.period_from))} م)<br>إلى ${esc(fmtHijriFull(p.period_to))} (الموافق ${esc(fmtGregFull(p.period_to))} م)</td></tr>` : ''}
        ${isRent && r.tenant && r.tenant.contract_no ? `<tr><td>رقم العقد</td><td><strong>${esc(r.tenant.contract_no)}</strong></td></tr>` : ''}
        <tr><td>المبلغ المستلم</td><td><strong>${money(p.amount)}</strong></td></tr>
        <tr><td>طريقة الدفع</td><td>${esc(p.method)}${p.method_date ? ` — تاريخ العملية: ${esc(String(p.method_date).slice(0, 10))}` : ''}</td></tr>
        <tr><td>مقابل</td><td>${esc(p.purpose_label ? `${p.purpose_label} (${p.purpose || 'أخرى'})` : (p.purpose || 'إيجار'))}</td></tr>
        ${r.issued_by ? `<tr><td>أصدره</td><td>${esc(r.issued_by)}</td></tr>` : ''}
        ${p.notes ? `<tr><td>ملاحظات</td><td>${esc(p.notes)}</td></tr>` : ''}
        ${isRent ? `<tr><td>باقي إيجار مستحق (متأخرات)</td><td class="due-red">${money(s.arrears)}${arrearsDates}</td></tr>` : ''}
        ${r.installment_balance ? `<tr><td>باقي القسط رقم ${r.installment_balance.index} من ${r.installment_balance.total}</td><td class="due-red"><strong>${money(r.installment_balance.remaining)}</strong> (${r.installment_balance.status})</td></tr>` : (r.installment ? `<tr><td>الأقساط</td><td class="paid-green"><strong>مسددة بالكامل ✓</strong></td></tr>` : '')}
        ${manualDueRow}${nextDueRow}
      </table>
      <div class="amount-words">المبلغ بالحروف: ${esc(tafqeet(p.amount))}</div>
      ${r.verify_code ? `<div class="receipt-verify">${qrSvg ? `<div class="qr-box">${qrSvg}</div>` : ''}
        <div class="verify-note">رمز التحقق: <strong>${esc(r.verify_code)}</strong><br><span class="muted">امسح رمز QR بكاميرا الجوال لعرض بيانات السند ومقارنتها مع هذه الورقة.</span></div></div>` : ''}
      <div class="signatures"><div>توقيع المستلم: ____________</div><div>توقيع المدير: ____________</div></div>
    </div>
    <div class="form-actions" style="margin-top:12px"><button class="btn primary" onclick="printReceipt()">🖨️ معاينة وطباعة</button>${receiptWaBtn(r)}</div>`;
  setDocPdf(`سند-قبض-${String(r.receipt_no).padStart(4, '0')}.pdf`, r.tenant ? r.tenant.phone : '');
  openModal(justCreated ? `✅ تم إصدار سند قبض رقم ${String(r.receipt_no).padStart(4, '0')}` : 'سند قبض', html);
  $('#printArea').innerHTML = html.split('<div class="form-actions"')[0];
}
function printReceipt() { showPrintPreview(); }
// معاينة الطباعة (تحديث 40 — بطلب عبده): المستند يظهر كما سيُطبع تماماً في
// صفحة بيضاء، والطباعة الفعلية لا تبدأ إلا بزر «طباعة الآن» داخل المعاينة
function showPrintPreview() {
  const area = $('#printArea');
  const page = $('#printPreviewPage');
  if (!area || !page || !area.innerHTML.trim()) { window.print(); return; }
  page.innerHTML = area.innerHTML;
  const pv = $('#printPreview');
  pv.classList.remove('hidden');
  pv.scrollTop = 0;
}
function closePrintPreview() {
  const pv = $('#printPreview');
  if (pv) pv.classList.add('hidden');
}
function printNowFromPreview() { window.print(); }
// ---------------- إرسال المستند PDF عبر واتساب (تحديث 47 — بطلب عبده) ----------------
// واتساب لا يقبل إرفاق ملفات عبر روابط wa.me، فالحل: إنشاء PDF من المستند
// نفسه داخل الجهاز ثم مشاركته عبر قائمة مشاركة النظام (يختار عبده واتساب
// والمستأجر) — وإن لم يدعم المتصفح مشاركة الملفات يُنزَّل الملف وتُفتح
// محادثة المستأجر لإرفاقه يدوياً.
let lastDocPdf = { file: 'document.pdf', phone: '' };
function setDocPdf(file, phone) { lastDocPdf = { file: file || 'document.pdf', phone: phone || '' }; }
async function shareDocPdf() {
  const cleanup = () => {
    document.documentElement.classList.remove('pdf-mode');
    const st = document.getElementById('pdfStage');
    if (st) st.remove();
  };
  try {
    if (typeof html2canvas === 'undefined' || !window.jspdf || !window.jspdf.jsPDF) {
      alert('مكتبات إنشاء PDF لم تُحمَّل بعد — حدّث الصفحة وحاول مرة أخرى');
      return;
    }
    const src = document.querySelector('#printArea > div');
    if (!src) { alert('لا يوجد مستند معروض حالياً — افتح السند أو الخطاب أو كشف الحساب أولاً'); return; }
    const stage = document.createElement('div');
    stage.id = 'pdfStage';
    stage.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;background:#fff;padding:10px;direction:rtl';
    stage.appendChild(src.cloneNode(true));
    document.body.appendChild(stage);
    document.documentElement.classList.add('pdf-mode');
    await new Promise((r) => setTimeout(r, 80));
    const canvas = await html2canvas(stage, { scale: 2, backgroundColor: '#ffffff', logging: false });
    cleanup();
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF('p', 'mm', 'a4');
    const img = canvas.toDataURL('image/jpeg', 0.92);
    const pageW = 210, pageH = 297;
    const imgH = (canvas.height * pageW) / canvas.width;
    const onePageDoc = src.classList.contains('receipt-doc') || src.classList.contains('letter-doc');
    if (imgH <= pageH) {
      pdf.addImage(img, 'JPEG', 0, 0, pageW, imgH);
    } else if (onePageDoc) {
      // السندات والخطابات ورقة واحدة دائماً: تصغير متناسب عند الحاجة
      const w = (pageW * pageH) / imgH;
      pdf.addImage(img, 'JPEG', (pageW - w) / 2, 0, w, pageH);
    } else {
      let page = 0;
      while (page * pageH < imgH) {
        if (page > 0) pdf.addPage();
        pdf.addImage(img, 'JPEG', 0, -page * pageH, pageW, imgH);
        page++;
      }
    }
    const blob = pdf.output('blob');
    const file = new File([blob], lastDocPdf.file, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: lastDocPdf.file }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = lastDocPdf.file;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    if (lastDocPdf.phone) {
      alert('تم تنزيل ملف PDF على جهازك — هتتفتح دلوقتي محادثة المستأجر في واتساب، أرفق الملف اللي نزل من المحادثة.');
      window.open(reminderLink(lastDocPdf.phone, 'مرفق لكم المستند بصيغة PDF.'), '_blank', 'noopener');
    } else {
      alert('تم تنزيل ملف PDF على جهازك — أرفقه من داخل واتساب للمستأجر.');
    }
  } catch (e) {
    cleanup();
    alert('تعذّر إنشاء ملف PDF — حاول مرة أخرى');
  }
}

// ---------------- المصروفات ----------------
async function viewExpenses() {
  const [, expenses] = await Promise.all([refreshCache(), api('/api/expenses')]);
  const sorted = [...expenses].sort((a, b) => String(b.expense_date).localeCompare(String(a.expense_date)));
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>المصروفات</h3><button class="btn primary" onclick="expenseForm()">+ إضافة مصروف</button></div>
      ${sorted.length ? `<div class="table-wrap"><table><tr><th>رقم السند</th><th>التاريخ</th><th>العقار</th><th>الوحدة</th><th>التصنيف</th><th>المستفيد</th><th>الوصف</th><th>المبلغ</th><th></th></tr>
        ${sorted.map((e) => `<tr><td><strong>${e.voucher_no ? String(e.voucher_no).padStart(4, '0') : '—'}</strong></td><td>${esc(String(e.expense_date).slice(0, 10))}</td><td>${esc(e.property_id ? propName(e.property_id) : 'المكتب')}</td><td>${esc(e.unit_id ? unitName(e.unit_id) : '—')}</td>
          <td><span class="badge">${esc(e.category)}</span></td><td>${esc(e.payee || '')}</td><td>${esc(e.description || '')}</td><td class="money">${money(e.amount)}</td>
          <td><button class="btn small" onclick="showExpenseVoucher(${e.id})">سند الصرف</button>
          <button class="btn small" onclick="showAttachments('expense', ${e.id}, 'سند الصرف')">📎</button>
          <button class="btn small" onclick="expenseForm(${e.id})">تعديل</button>
          ${delBtn('expenses', e.id, `مصروف ${esc(e.category)}`)}</td></tr>`).join('')}</table></div>
        <p>إجمالي المصروفات: <strong>${money(sorted.reduce((s, e) => s + Number(e.amount || 0), 0))}</strong></p>`
      : '<p class="muted">لا توجد مصروفات بعد.</p>'}
    </div>`;
}
// ---------------- سندات الصرف (تبويب مستقل) ----------------
// نفس سجلات المصروفات وسنداتها المرقّمة — باب ثانٍ لنفس البيانات بلا أي تكرار:
// الإضافة من هنا تمرّ بنموذج المصروف نفسه فيُصدَر السند المرقّم ويُعرض للطباعة.
async function viewVouchers() {
  const [, expenses] = await Promise.all([refreshCache(), api('/api/expenses')]);
  const sorted = [...expenses].sort((a, b) => (b.voucher_no || 0) - (a.voucher_no || 0));
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>سندات الصرف</h3><button class="btn primary" onclick="expenseForm()">+ إضافة سند صرف</button></div>
      <div class="search-row"><input id="vchFilter" placeholder="بحث برقم السند أو اسم المستفيد…">
      <select id="vchProperty" style="width:auto"><option value="">كل العقارات</option>${CACHE.properties.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
      <div id="vchTable"></div>
    </div>`;
  const draw = (list) => {
    const total = list.reduce((s, e) => s + Number(e.amount || 0), 0);
    $('#vchTable').innerHTML = (list.length ? `<div class="table-wrap"><table><tr><th>رقم السند</th><th>التاريخ</th><th>المستفيد</th><th>العقار</th><th>الوحدة</th><th>التصنيف</th><th>المبلغ</th><th>طريقة الدفع</th><th>أصدره</th><th></th></tr>
      ${list.map((e) => `<tr><td><strong>${e.voucher_no ? String(e.voucher_no).padStart(4, '0') : '—'}</strong></td><td>${esc(String(e.expense_date).slice(0, 10))}${issuedTimeHM(e.created_at) ? `<div class="muted" style="font-size:11px">🕐 ${esc(issuedTimeHM(e.created_at))}</div>` : ''}</td><td>${esc(e.payee || '')}</td><td>${esc(e.property_id ? propName(e.property_id) : 'المكتب')}</td><td>${esc(e.unit_id ? unitName(e.unit_id) : '—')}</td>
      <td><span class="badge">${esc(e.category)}</span></td><td class="money">${money(e.amount)}</td><td>${esc(e.payment_method || '')}</td><td>${esc(e.created_by || '')}</td>
      <td><button class="btn small" onclick="showExpenseVoucher(${e.id})">عرض السند</button></td></tr>`).join('')}</table></div>`
      : '<p class="muted">لا توجد سندات مطابقة.</p>')
      + `<p>عدد السندات المعروضة: <strong>${list.length}</strong> · إجمالي المبالغ: <strong>${money(total)}</strong></p>`;
  };
  const apply = () => {
    const q = $('#vchFilter').value.trim();
    const pid = $('#vchProperty').value;
    draw(sorted.filter((e) => {
      if (pid && Number(e.property_id) !== Number(pid)) return false;
      if (!q) return true;
      return `${e.payee || ''} ${e.voucher_no || ''} ${e.voucher_no ? String(e.voucher_no).padStart(4, '0') : ''}`.includes(q);
    }));
  };
  draw(sorted);
  $('#vchFilter').addEventListener('input', apply);
  $('#vchProperty').addEventListener('change', apply);
}

async function expenseForm(id) {
  await refreshCache();
  let e = {};
  if (id) { try { e = await api(`/api/expenses/${id}`); } catch (_) { e = {}; } }
  const cats = ['صيانة', 'كهرباء', 'مياه', 'مرافق', 'سباكة', 'لياسة', 'بويات ودهانات', 'نجارة', 'تكييف', 'مصعد', 'زجاج وألمنيوم', 'مواد بناء', 'أجور عمال', 'نظافة', 'حراسة', 'عمولات', 'نقل ومشال', 'دفعة للمالك', 'أخرى'];
  const methods = PAY_METHODS;
  formModal(id ? 'تعديل مصروف' : 'إضافة مصروف', `
    <label>العقار<select name="property_id" id="expProperty"><option value="" ${id && e.property_id == null ? 'selected' : ''}>— مصروف مكتب (بدون عقار) —</option>${CACHE.properties.map((p) => `<option value="${p.id}" ${e.property_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <label>الوحدة (اختياري)<select name="unit_id" id="expUnit"><option value="">— كل العقار —</option></select></label>
    <label>التصنيف<select name="category">${cats.map((c) => `<option ${e.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <label>اسم المستفيد<input name="payee" value="${esc(e.payee || '')}" placeholder="لمن صُرف المبلغ؟"></label>
    <label>المبلغ (${CUR.label}) *<input name="amount" type="number" step="0.01" min="0.01" required value="${e.amount ?? ''}"></label>
    <label>طريقة السداد<select name="payment_method">${methods.map((m) => `<option ${e.payment_method === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <label>التاريخ<input name="expense_date" type="date" value="${esc(String(e.expense_date || todayStr()).slice(0, 10))}"></label>
    <label>الوصف<input name="description" value="${esc(e.description || '')}"></label>`,
    async (data) => {
      data.property_id = data.property_id ? Number(data.property_id) : null; data.amount = Number(data.amount);
      if (!data.property_id) data.unit_id = '';
      data.unit_id = data.unit_id ? Number(data.unit_id) : null;
      const saved = id ? await api(`/api/expenses/${id}`, { method: 'PUT', body: JSON.stringify(data) }) : await api('/api/expenses', { method: 'POST', body: JSON.stringify(data) });
      render();
      if (!id && saved && saved.id) setTimeout(() => showExpenseVoucher(saved.id, true), 80);
    }, id ? 'حفظ' : 'حفظ وإصدار سند الصرف');
  const fillUnits = () => {
    const pid = Number($('#expProperty').value);
    $('#expUnit').innerHTML = '<option value="">— كل العقار —</option>' + CACHE.units.filter((u) => u.property_id === pid).map((u) => `<option value="${u.id}" ${e.unit_id === u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('');
  };
  $('#expProperty').addEventListener('change', fillUnits);
  fillUnits();
}

async function showExpenseVoucher(expenseId, justCreated = false) {
  const r = await api(`/api/expenses/${expenseId}/voucher`);
  const e = r.expense;
  const html = `
    <div class="receipt-doc">
      ${companyHeader(r.settings)}
      <h2>سند صرف</h2>
      <div class="r-no">رقم السند: ${r.voucher_no ? String(r.voucher_no).padStart(4, '0') : '—'} · التاريخ: ${esc(e.expense_date)}</div>
      ${issuedAtLine(e.created_at, e.expense_date)}
      <table>
        <tr><td>اصرفوا إلى السيد/ة</td><td><strong>${esc(e.payee || '')}</strong></td></tr>
        <tr><td>المبلغ المصروف</td><td><strong>${money(e.amount)}</strong></td></tr>
        <tr><td>طريقة السداد</td><td>${esc(e.payment_method || 'نقداً')}</td></tr>
        ${r.issued_by ? `<tr><td>أصدره</td><td>${esc(r.issued_by)}</td></tr>` : ''}
        <tr><td>التصنيف / سبب الصرف</td><td>${esc(e.category)}${e.description ? ' — ' + esc(e.description) : ''}</td></tr>
        <tr><td>العقار / الوحدة</td><td>${r.property ? esc(r.property.name) + (r.unit ? ' — ' + esc(r.unit.name) : '') : 'المكتب'}</td></tr>
      </table>
      <div class="amount-words">المبلغ بالحروف: ${esc(tafqeet(e.amount))}</div>
      <div class="signatures"><div>المستلم: ____________</div><div>المحاسب: ____________</div><div>الاعتماد: ____________</div></div>
    </div>
    <div class="form-actions" style="margin-top:12px"><button class="btn primary" onclick="printReceipt()">🖨️ معاينة وطباعة</button><button class="btn" onclick="shareDocPdf()">📤 إرسال السند PDF واتساب</button></div>`;
  setDocPdf(`سند-صرف-${r.voucher_no ? String(r.voucher_no).padStart(4, '0') : 'بدون-رقم'}.pdf`, '');
  openModal(justCreated ? `✅ تم إصدار سند صرف رقم ${r.voucher_no ? String(r.voucher_no).padStart(4, '0') : ''}` : 'سند صرف', html);
  $('#printArea').innerHTML = html.split('<div class="form-actions"')[0];
}

// ---------------- كشف حساب مستأجر ----------------
async function showTenantStatement(contractId) {
  const s = await api(`/api/contracts/${contractId}/statement`);
  const doc = `
    <div class="statement-doc">
      ${companyHeader(s.settings)}
      <h2>كشف حساب مستأجر</h2>
      <p style="text-align:center" class="muted">المستأجر: ${esc(s.tenant ? s.tenant.name : '')} · الجوال: ${esc(s.tenant ? (s.tenant.phone || '—') : '—')} · الوحدة: ${esc(s.unit ? s.unit.name : '')} — ${esc(s.property ? s.property.name : '')}<br>
      العقد: من ${esc(s.contract.start_date)} ${s.contract.end_date ? 'إلى ' + esc(s.contract.end_date) : '(مفتوح)'} · إجمالي الإيجار: ${money(s.contract.rent_amount)} · قيمة القسط: ${money(s.summary.installment_amount)} (${s.summary.installments_total} دفعة — ${esc(s.summary.cycle_label || '')})</p>
      <table><tr><th>التاريخ</th><th>البيان</th><th>مستحق</th><th>مدفوع (إيجار)</th><th>مدفوعات أخرى</th><th>رصيد الإيجار</th></tr>
      ${s.ledger.map((r) => r.type === 'other'
        ? `<tr><td>${esc(r.date)}</td><td>${esc(r.description)}</td><td>—</td><td>—</td><td>${money(r.other_amount)}</td><td>${money(r.balance)}</td></tr>`
        : `<tr><td>${esc(r.date)}</td><td>${esc(r.description)}</td><td>${r.due ? money(r.due) : '—'}</td><td>${r.paid ? money(r.paid) : '—'}</td><td>—</td><td>${money(r.balance)}</td></tr>`).join('')}
      </table>
      <h3 style="text-align:center">إجمالي المستحق: ${money(s.total_due)} · إجمالي مدفوعات الإيجار: ${money(s.total_paid)}${s.total_other_paid ? ` · مدفوعات أخرى: ${money(s.total_other_paid)}` : ''} · رصيد الإيجار المتبقي: ${money(s.remaining)}</h3>
    </div>`;
  setDocPdf(`كشف-حساب-${s.tenant ? s.tenant.name : 'مستأجر'}.pdf`, s.tenant ? s.tenant.phone : '');
  openModal('كشف حساب مستأجر', doc + `<div class="form-actions" style="margin-top:12px"><button class="btn primary" onclick="printStatement()">🖨️ معاينة وطباعة</button><button class="btn" onclick="shareDocPdf()">📤 إرسال الكشف PDF واتساب</button></div>`);
  $('#printArea').innerHTML = doc;
}

// ---------------- طباعة عقد إيجار ----------------
function printLease(contractId) {
  const c = CACHE.contracts.find((x) => x.id === Number(contractId));
  if (!c) return;
  const tenant = CACHE.tenants.find((t) => t.id === c.tenant_id) || {};
  const unit = CACHE.units.find((u) => u.id === c.unit_id) || {};
  const property = CACHE.properties.find((p) => p.id === (unit.property_id || c.property_id)) || {};
  const s = CACHE.settings || {};
  const lessor = property.owner_name
    ? `${esc(property.owner_name)}${s.company_name ? ` — ويمثله في الإدارة: ${esc(s.company_name)}` : ''}`
    : (s.company_name ? `${esc(s.company_name)} (بصفته مكتب الإدارة المفوّض من المالك)` : '____________');
  const doc = `
    <div class="statement-doc">
      ${companyHeader(s)}
      <h2>عقد إيجار</h2>
      <table>
        <tr><td>الطرف الأول (المؤجر)</td><td>${lessor}</td></tr>
        <tr><td>الطرف الثاني (المستأجر)</td><td><strong>${esc(tenant.name || c.tenant_name || '')}</strong></td></tr>
        <tr><td>جوال المستأجر</td><td>${esc(tenant.phone || '—')}</td></tr>
        <tr><td>هوية المستأجر</td><td>${esc(tenant.id_number || '—')}</td></tr>
        ${tenant.contract_no ? `<tr><td>رقم العقد</td><td>${esc(tenant.contract_no)}</td></tr>` : ''}
        <tr><td>الوحدة المؤجرة</td><td>${esc(unit.name || c.unit_name || '')}${unit.type ? ' (' + esc(unit.type) + ')' : ''}${unit.floor ? ' — الدور: ' + esc(unit.floor) : ''}</td></tr>
        <tr><td>العقار / العنوان</td><td>${esc(property.name || c.property_name || '')}${property.address ? ' — ' + esc(property.address) : ''}</td></tr>
        <tr><td>الأجرة</td><td>إجمالي إيجار العقد لكامل المدة: ${money(c.rent_amount)}</td></tr>
        <tr><td>الدفعات</td><td>قيمة القسط: ${money(c.installment_amount)} × ${c.installments_total} دفعة — دورة السداد: ${esc(CYCLE_LABELS[c.cycle] || c.cycle)}</td></tr>
        <tr><td>مدة العقد</td><td>من ${esc(contractDateDisp(c, c.start_date))} ${c.end_date ? 'إلى ' + esc(contractDateDisp(c, c.end_date)) : '(عقد مفتوح حتى إشعار آخر باتفاق الطرفين)'}${c.calendar === 'hijri' ? ' (بالتقويم الهجري)' : ''}</td></tr>
        ${Number(c.deposit) ? `<tr><td>مبلغ التأمين</td><td>${money(c.deposit)}</td></tr>` : ''}
      </table>
      <h4>بنود عامة</h4>
      <ol style="line-height:2">
        <li>يلتزم المستأجر بسداد الأجرة في مواعيد استحقاقها وفق دورة السداد المذكورة أعلاه.</li>
        <li>مدة هذا العقد هي المدة المذكورة أعلاه، ولا يتجدد إلا باتفاق خطي بين الطرفين.</li>
        <li>يلتزم المستأجر بالمحافظة على الوحدة المؤجرة وعدم إجراء تعديلات جوهرية عليها دون موافقة خطية من المؤجر.</li>
        <li>تكون أعمال الصيانة وفق ما يتفق عليه الطرفان، ويلتزم كل طرف بما يخصه منها.</li>
        <li>حُرر هذا العقد من نسختين متطابقتين، بيد كل طرف نسخة للعمل بموجبها.</li>
      </ol>
      <div class="signatures"><div>الطرف الأول (المؤجر): ____________</div><div>الطرف الثاني (المستأجر): ____________</div></div>
      <div class="signatures"><div>شاهد أول: ____________</div><div>شاهد ثانٍ: ____________</div></div>
    </div>`;
  openModal('عقد إيجار — جاهز للطباعة', doc + `<div class="form-actions" style="margin-top:12px"><button class="btn primary" onclick="printStatement()">🖨️ معاينة وطباعة</button></div>`);
  $('#printArea').innerHTML = doc;
}

// ---------------- المرفقات ----------------
let ATT_CTX = null;
function fmtSize(n) {
  n = Number(n || 0);
  if (n < 1024) return `${n} بايت`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} ك.ب`;
  return `${(n / (1024 * 1024)).toFixed(2)} م.ب`;
}
async function showAttachments(entityType, entityId, title) {
  ATT_CTX = { entityType, entityId, title };
  openModal(`📎 مرفقات — ${esc(title)}`, `
    <div id="attList"><p class="muted">جارٍ التحميل…</p></div>
    <label>رفع ملف جديد (صورة أو PDF — حتى 3 ميجابايت)<input type="file" id="attFile" accept="image/*,application/pdf"></label>
    <p class="error" id="attMsg"></p>`);
  const load = async () => {
    const list = await api(`/api/attachments?entity_type=${entityType}&entity_id=${entityId}`);
    $('#attList').innerHTML = list.length ? `<div class="table-wrap"><table><tr><th>الملف</th><th>الحجم</th><th>التاريخ</th><th></th></tr>
      ${list.map((a) => `<tr><td>${esc(a.filename)}</td><td>${fmtSize(a.size)}</td><td>${esc(String(a.created_at).slice(0, 10))}</td>
      <td><a class="btn small" style="text-decoration:none" href="/api/attachments/${a.id}/download?token=${encodeURIComponent(token())}" target="_blank" rel="noopener">فتح/تنزيل</a>
      ${IS_ADMIN() ? `<button class="btn small danger" onclick="deleteAttachment(${a.id})">حذف</button>` : ''}</td></tr>`).join('')}</table></div>`
      : '<p class="muted">لا توجد مرفقات بعد.</p>';
  };
  await load();
  $('#attFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const msg = $('#attMsg');
    if (file.size > 3 * 1024 * 1024) { msg.textContent = 'حجم الملف يتجاوز 3 ميجابايت'; return; }
    msg.style.color = 'var(--muted)';
    msg.textContent = 'جارٍ الرفع…';
    try {
      const dataUrl = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.onerror = rej;
        r.readAsDataURL(file);
      });
      await api('/api/attachments', {
        method: 'POST',
        body: JSON.stringify({ entity_type: entityType, entity_id: entityId, filename: file.name, mime: file.type, data_base64: String(dataUrl).split(',')[1] }),
      });
      msg.textContent = '';
      await load();
    } catch (err) { msg.style.color = ''; msg.textContent = err.message; }
  });
}
async function deleteAttachment(id) {
  await api(`/api/attachments/${id}`, { method: 'DELETE' });
  if (ATT_CTX) showAttachments(ATT_CTX.entityType, ATT_CTX.entityId, ATT_CTX.title);
}

// ---------------- عدادات الكهرباء والمياه ----------------
// يرتّب القراءات زمنياً ويحسب استهلاك كل قراءة مقابل سابقتها من نفس النوع
function meterHistory(readings) {
  const sorted = [...readings].sort((a, b) =>
    String(a.reading_date).localeCompare(String(b.reading_date)) || (a.id - b.id));
  const lastByType = {};
  return sorted.map((r) => {
    const prev = lastByType[r.meter_type];
    const consumption = prev
      ? Math.round((Number(r.reading_value) - Number(prev.reading_value)) * 100) / 100
      : null;
    const row = { ...r, consumption, prev_date: prev ? String(prev.reading_date).slice(0, 10) : null };
    lastByType[r.meter_type] = r;
    return row;
  });
}
async function meterModal(unitId) {
  await refreshCache();
  const all = await api('/api/meter_readings');
  const hist = meterHistory(all.filter((r) => r.unit_id === Number(unitId))).reverse();
  openModal(`عدادات الوحدة: ${esc(unitName(unitId))}`, `
    <form id="meterForm">
      <label>نوع العداد<select name="meter_type"><option value="electricity">⚡ كهرباء</option><option value="water">💧 مياه</option></select></label>
      <label>القراءة *<input name="reading_value" type="number" step="0.01" min="0" required></label>
      <label>تاريخ القراءة<input name="reading_date" type="date" value="${todayStr()}"></label>
      <label>ملاحظات<input name="notes"></label>
      <div class="form-actions"><button class="btn primary" type="submit">حفظ القراءة</button></div>
      <p class="error" id="meterError"></p>
    </form>
    <h4>سجل القراءات</h4>
    ${hist.length ? `<div class="table-wrap"><table><tr><th>التاريخ</th><th>النوع</th><th>القراءة</th><th>الاستهلاك</th><th>الفترة</th><th></th></tr>
      ${hist.map((r) => `<tr><td>${esc(String(r.reading_date).slice(0, 10))}</td><td>${r.meter_type === 'water' ? '💧 مياه' : '⚡ كهرباء'}</td>
      <td>${Number(r.reading_value).toLocaleString('en-US')}</td>
      <td>${r.consumption === null ? '—' : `<strong>${Number(r.consumption).toLocaleString('en-US')}</strong>`}</td>
      <td class="muted">${r.prev_date ? 'من ' + esc(r.prev_date) : 'أول قراءة'}</td>
      <td>${IS_ADMIN() ? `<button class="btn small danger" onclick="deleteMeter(${r.id}, ${unitId})">حذف</button>` : ''}</td></tr>`).join('')}</table></div>`
    : '<p class="muted">لا توجد قراءات بعد.</p>'}`);
  let meterSaving = false;
  $('#meterForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (meterSaving) return;
    meterSaving = true;
    const data = Object.fromEntries(new FormData(e.target).entries());
    try {
      await api('/api/meter_readings', {
        method: 'POST',
        body: JSON.stringify({
          unit_id: Number(unitId), meter_type: data.meter_type,
          reading_value: Number(data.reading_value),
          reading_date: data.reading_date || todayStr(), notes: data.notes || '',
        }),
      });
      meterModal(unitId);
    } catch (err) { $('#meterError').textContent = err.message; }
  });
}
async function deleteMeter(id, unitId) {
  await api(`/api/meter_readings/${id}`, { method: 'DELETE' });
  meterModal(unitId);
}

// ---------------- كشف حساب المالك ----------------
async function viewStatement() {
  await refreshCache();
  const now = new Date();
  const first = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  main().innerHTML = `
    <div class="section">
      <h3>كشف حساب المالك</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px">
        <label>العقار<select id="stmtProperty">${CACHE.properties.map((p) => `<option value="${p.id}">${esc(p.name)} — ${esc(p.owner_name || '')}</option>`).join('')}</select></label>
        <label>من تاريخ<input id="stmtFrom" type="date" value="${first}"></label>
        <label>إلى تاريخ<input id="stmtTo" type="date" value="${todayStr()}"></label>
      </div>
      <button class="btn primary" onclick="loadStatement()">عرض الكشف</button>
      <div id="stmtResult" style="margin-top:14px"></div>
    </div>`;
}
async function loadStatement() {
  const pid = $('#stmtProperty').value;
  const from = $('#stmtFrom').value, to = $('#stmtTo').value;
  const s = await api(`/api/properties/${pid}/statement?from=${from}&to=${to}`);
  const doc = `
    <div class="statement-doc">
      ${companyHeader(s.settings)}
      <h2>كشف حساب مالك</h2>
      <p style="text-align:center" class="muted">العقار: ${esc(s.property.name)} · المالك: ${esc(s.property.owner_name || '—')} · الفترة: ${esc(from)} إلى ${esc(to)}</p>
      <h4>الإيرادات (الإيجارات المحصلة)</h4>
      <table><tr><th>التاريخ</th><th>رقم السند</th><th>البيان</th><th>المبلغ</th></tr>
      ${s.income.map((r) => `<tr><td>${esc(r.date)}</td><td>${String(r.receipt_no).padStart(4, '0')}</td><td>${esc(r.description)}</td><td>${money(r.amount)}</td></tr>`).join('')}
      <tr><td colspan="3"><strong>إجمالي الإيرادات</strong></td><td><strong>${money(s.total_income)}</strong></td></tr></table>
      <h4>المصروفات</h4>
      <table><tr><th>التاريخ</th><th>البيان</th><th>المبلغ</th></tr>
      ${s.expenses.map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.description)}</td><td>${money(r.amount)}</td></tr>`).join('')}
      <tr><td colspan="2"><strong>إجمالي المصروفات</strong></td><td><strong>${money(s.total_expenses)}</strong></td></tr></table>
      ${s.payouts && s.payouts.length ? `<h4>دفعات للمالك</h4>
      <table><tr><th>التاريخ</th><th>البيان</th><th>المبلغ</th></tr>
      ${s.payouts.map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.description)}</td><td>${money(r.amount)}</td></tr>`).join('')}
      <tr><td colspan="2"><strong>إجمالي دفعات المالك</strong></td><td><strong>${money(s.total_payouts)}</strong></td></tr></table>` : ''}
      <h3 style="text-align:center">الصافي المستحق للمالك: ${money(s.net)}</h3>
    </div>`;
  $('#stmtResult').innerHTML = doc + `<div class="form-actions"><button class="btn primary" onclick="printStatement()">🖨️ معاينة وطباعة</button>
  <button class="btn" onclick="downloadStatementXlsx(${s.property.id}, '${esc(from)}', '${esc(to)}')">⬇️ تنزيل إكسل</button></div>`;
  $('#printArea').innerHTML = doc;
}
function printStatement() { showPrintPreview(); }
function downloadStatementXlsx(propertyId, from, to) {
  const a = document.createElement('a');
  a.href = `/api/properties/${propertyId}/statement.xlsx?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&token=${encodeURIComponent(token())}`;
  a.download = `statement-${propertyId}-${from}-${to}.xlsx`;
  a.click();
}

// ---------------- الملاك: قائمة وكشف حساب مجمّع ----------------
let ownersCache = [];
async function viewOwners() {
  ownersCache = await api('/api/owners');
  main().innerHTML = `
    <div class="section">
      <h3>👤 الملاك</h3>
      <p class="muted">الرصيد المستحق الحالي (لكل الفترات) = كل ما حُصّل على عقارات المالك (عدا دفعات «خدمات» فهي مال المكتب) − مصروفات عقاراته العادية − الدفعات المسلَّمة له بتصنيف «دفعة للمالك».</p>
      ${ownersCache.length ? `<div class="table-wrap"><table><tr><th>المالك</th><th>العقارات</th><th>الوحدات</th><th>المحصّل (بدون خدمات)</th><th>المصروفات</th><th>دفعات للمالك</th><th>الرصيد المستحق الحالي</th><th></th></tr>
      ${ownersCache.map((o, i) => `<tr><td><strong>${esc(o.name)}</strong></td><td>${o.properties_count}</td><td>${o.units_count}</td><td>${money(o.total_collected)}</td><td>${money(o.total_expenses)}</td><td>${money(o.total_payouts)}</td><td><strong>${money(o.balance)}</strong></td>
      <td><button class="btn small" onclick="ownerStatementModal(${i})">📄 كشف حساب مجمّع</button></td></tr>`).join('')}
      </table></div>` : '<p class="muted">لا يوجد ملاك بعد — أضف اسم المالك في بيانات العقار.</p>'}
    </div>`;
}
function ownerStatementModal(idx) {
  const o = ownersCache[idx];
  if (!o) return;
  const now = new Date();
  const first = `${now.getFullYear()}-01-01`;
  openModal(`كشف حساب مجمّع — ${o.name}`, `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <label>من تاريخ<input id="ownFrom" type="date" value="${first}"></label>
      <label>إلى تاريخ<input id="ownTo" type="date" value="${todayStr()}"></label>
    </div>
    <div class="form-actions"><button class="btn primary" onclick="loadOwnerCombined(${idx})">عرض الكشف</button></div>
    <div id="ownStmtResult" style="margin-top:12px"></div>`);
}
async function loadOwnerCombined(idx) {
  const o = ownersCache[idx];
  if (!o) return;
  const from = $('#ownFrom').value, to = $('#ownTo').value;
  const r = await api(`/api/owners/statement?owner=${encodeURIComponent(o.key)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  const moneyTable = (title, rows, noLabel, totalLabel, total) => `
      <h4>${title}</h4>
      <table><tr><th>التاريخ</th>${noLabel ? `<th>${noLabel}</th>` : ''}<th>البيان</th><th>المبلغ</th></tr>
      ${rows.map((x) => `<tr><td>${esc(x.date)}</td>${noLabel ? `<td>${x.receipt_no ? String(x.receipt_no).padStart(4, '0') : (x.voucher_no ? String(x.voucher_no).padStart(4, '0') : '—')}</td>` : ''}<td>${esc(x.description)}</td><td>${money(x.amount)}</td></tr>`).join('')}
      <tr><td colspan="${noLabel ? 3 : 2}"><strong>${totalLabel}</strong></td><td><strong>${money(total)}</strong></td></tr></table>`;
  const doc = `
    <div class="statement-doc">
      ${companyHeader(r.settings)}
      <h2>كشف حساب مالك — مجمّع (كل العقارات)</h2>
      <p style="text-align:center" class="muted">المالك: ${esc(r.owner.name)} · الفترة: ${esc(from)} إلى ${esc(to)}</p>
      <h3 style="text-align:center">الرصيد المستحق الحالي (لكل الفترات): ${money(r.balance)}</h3>
      ${r.sections.map((sec) => `
      <h3 style="margin-top:18px">العقار: ${esc(sec.property.name)}</h3>
      ${moneyTable('الإيرادات (المحصلة)', sec.income, 'رقم السند', 'إجمالي إيرادات العقار', sec.total_income)}
      ${moneyTable('المصروفات', sec.expenses, null, 'إجمالي مصروفات العقار', sec.total_expenses)}
      ${sec.payouts.length ? moneyTable('دفعات للمالك', sec.payouts, 'رقم السند', 'إجمالي دفعات المالك — العقار', sec.total_payouts) : ''}
      <p><strong>صافي العقار للفترة: ${money(sec.net)}</strong></p>`).join('')}
      <h4>الإجماليات العامة للفترة</h4>
      <table><tr><th>إجمالي الإيرادات</th><th>إجمالي المصروفات</th><th>إجمالي دفعات المالك</th><th>صافي الفترة</th></tr>
      <tr><td>${money(r.total_income)}</td><td>${money(r.total_expenses)}</td><td>${money(r.total_payouts)}</td><td><strong>${money(r.net)}</strong></td></tr></table>
    </div>`;
  $('#ownStmtResult').innerHTML = doc + `<div class="form-actions"><button class="btn primary" onclick="printStatement()">🖨️ معاينة وطباعة</button>
  <button class="btn" onclick="downloadOwnerCombinedXlsx(${idx}, '${esc(from)}', '${esc(to)}')">⬇️ تنزيل إكسل</button></div>`;
  $('#printArea').innerHTML = doc;
}
function downloadOwnerCombinedXlsx(idx, from, to) {
  const o = ownersCache[idx];
  if (!o) return;
  const a = document.createElement('a');
  a.href = `/api/owners/statement.xlsx?owner=${encodeURIComponent(o.key)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&token=${encodeURIComponent(token())}`;
  a.download = `owner-statement-${from}-${to}.xlsx`;
  a.click();
}

// ---------------- الملخص الشهري للمكتب ----------------
async function viewMonthly() {
  await refreshCache();
  const now = new Date();
  const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  main().innerHTML = `
    <div class="section">
      <h3>📊 الملخص الشهري للمكتب</h3>
      <div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap">
        <label style="margin:0">الشهر<input id="monthlyMonth" type="month" value="${cur}"></label>
        <button class="btn primary" onclick="loadMonthly()">عرض الملخص</button>
      </div>
      <div id="monthlyResult" style="margin-top:14px"></div>
    </div>`;
  await loadMonthly();
}
async function loadMonthly() {
  const month = $('#monthlyMonth').value;
  if (!month) return;
  const r = await api(`/api/reports/monthly?month=${encodeURIComponent(month)}`);
  const doc = `
    <div class="statement-doc">
      ${companyHeader(r.settings)}
      <h2>الملخص الشهري للمكتب — ${esc(month)}</h2>
      <div class="cards" style="grid-template-columns:repeat(3,1fr)">
        <div class="card good"><div class="lbl">إجمالي المحصّل (${r.payments_count} سند)</div><div class="num" style="font-size:18px">${money(r.total_collected)}</div></div>
        <div class="card warn"><div class="lbl">إجمالي المصروفات (${r.expenses_count})</div><div class="num" style="font-size:18px">${money(r.total_expenses)}</div></div>
        <div class="card"><div class="lbl">الصافي</div><div class="num" style="font-size:18px">${money(r.net)}</div></div>
      </div>
      ${r.ejar_owner_count ? `<p class="muted">🏦 <strong>منصة إيجار — لحساب المالك (منفصل):</strong> ${money(r.ejar_owner_total)} — ${r.ejar_owner_count} سند. دي مبالغ وصلت حساب المالك مباشرة، فهي مش داخلة في إجمالي المحصّل ولا الصافي فوق.</p>` : ''}
      ${r.office ? `<h4>رصيد المكتب</h4>
      <table><tr><th>البند</th><th>هذا الشهر</th><th>التراكمي (منذ البداية)</th></tr>
      <tr><td>تحصيل «خدمات» — دخل المكتب</td><td class="paid-green">${money(r.office.services_month)}</td><td>${money(r.office.services_total)}</td></tr>
      <tr><td>مصروفات المكتب (بدون عقار)</td><td class="due-red">${money(r.office.expenses_month)}</td><td>${money(r.office.expenses_total)}</td></tr>
      <tr><td><strong>رصيد المكتب</strong></td><td><strong>${money(r.office.month_net)}</strong></td><td><strong>${money(r.office.balance)}</strong></td></tr></table>` : ''}
      <h4>حسب العقار</h4>
      ${r.by_property.length ? `<table><tr><th>العقار</th><th>المحصّل</th><th>المصروفات</th><th>الصافي</th></tr>
      ${r.by_property.map((x) => `<tr><td>${esc(x.property_name)}</td><td>${money(x.collected)}</td><td>${money(x.expenses)}</td><td><strong>${money(x.net)}</strong></td></tr>`).join('')}
      <tr><td><strong>الإجمالي</strong></td><td><strong>${money(r.total_collected)}</strong></td><td><strong>${money(r.total_expenses)}</strong></td><td><strong>${money(r.net)}</strong></td></tr></table>`
      : '<p class="muted">لا توجد حركة مالية في هذا الشهر.</p>'}
      <h4>المحصّل حسب طريقة الدفع</h4>
      ${(r.by_method_grouped && r.by_method_grouped.length) ? `<table><tr><th>القسم / طريقة الدفع</th><th>عدد السندات</th><th>المبلغ</th></tr>
      ${r.by_method_grouped.map((g) => `<tr><td><strong>${esc(g.group)}</strong></td><td><strong>${g.count}</strong></td><td><strong>${money(g.total)}</strong></td></tr>${g.items.length > 1 ? g.items.map((x) => `<tr><td style="padding-right:22px">↳ ${esc(x.method)}</td><td>${x.count}</td><td>${money(x.total)}</td></tr>`).join('') : ''}`).join('')}
      <tr><td><strong>الإجمالي</strong></td><td><strong>${r.payments_count}</strong></td><td><strong>${money(r.total_collected)}</strong></td></tr></table>`
      : '<p class="muted">لا توجد تحصيلات في هذا الشهر.</p>'}
      <h4>التحصيل حسب المقابل</h4>
      ${(r.by_purpose && r.by_purpose.length) ? `<table><tr><th>المقابل</th><th>عدد السندات</th><th>المبلغ</th></tr>
      ${r.by_purpose.map((x) => `<tr><td>${esc(x.purpose)}</td><td>${x.count}</td><td>${money(x.total)}</td></tr>`).join('')}</table>`
      : '<p class="muted">لا توجد تحصيلات في هذا الشهر.</p>'}
    </div>`;
  $('#monthlyResult').innerHTML = doc + `<div class="form-actions"><button class="btn primary" onclick="printStatement()">🖨️ معاينة وطباعة</button></div>`;
  $('#printArea').innerHTML = doc;
}

// ---------------- التقارير (سندات القبض / سندات الصرف) ----------------
async function viewReports() {
  await refreshCache();
  const now = new Date();
  const first = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  main().innerHTML = `
    <div class="section">
      <h3>📋 التقارير</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px">
        <label>نوع التقرير<select id="repType">
          <option value="receipts">تقرير سندات القبض</option>
          <option value="expenses">تقرير سندات الصرف / المصروفات</option>
        </select></label>
        <label>العقار<select id="repProperty">
          <option value="">كل العقارات</option>
          ${CACHE.properties.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}
        </select></label>
        <label>من تاريخ<input id="repFrom" type="date" value="${first}"></label>
        <label>إلى تاريخ<input id="repTo" type="date" value="${todayStr()}"></label>
      </div>
      <button class="btn primary" onclick="loadReports()">عرض التقرير</button>
      <div id="repResult" style="margin-top:14px"></div>
    </div>`;
  await loadReports();
}
async function loadReports() {
  const type = $('#repType').value;
  const pid = $('#repProperty').value;
  const from = $('#repFrom').value, to = $('#repTo').value;
  const qs = `type=${encodeURIComponent(type)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${pid ? `&property_id=${encodeURIComponent(pid)}` : ''}`;
  const r = await api(`/api/reports/vouchers?${qs}`);
  const isReceipts = type === 'receipts';
  const title = isReceipts ? 'تقرير سندات القبض' : 'تقرير سندات الصرف';
  const propLabel = r.property_id != null ? esc(r.property_name) : 'كل العقارات';
  let tableHtml;
  if (!r.rows.length) {
    tableHtml = '<p class="muted">لا توجد بيانات في هذه الفترة</p>';
  } else if (isReceipts) {
    tableHtml = `<div class="table-wrap"><table><tr><th>التاريخ</th><th>رقم السند</th><th>اسم المستأجر</th><th>العقار</th><th>الوحدة</th><th>المبلغ</th><th>فترة السداد</th><th>طريقة الدفع</th><th>المقابل</th><th>المتبقي على العقد (حالياً)</th></tr>
      ${r.rows.map((x) => `<tr><td>${esc(x.date)}</td><td>${String(x.receipt_no).padStart(4, '0')}</td><td>${esc(x.tenant_name)}</td><td>${esc(x.property_name)}</td><td>${esc(x.unit_name)}</td><td class="money">${money(x.amount)}</td><td>${esc(x.period_label)}</td><td>${esc(x.method)}</td><td>${esc(x.purpose || 'إيجار')}</td><td>${x.remaining_on_contract == null ? '—' : money(x.remaining_on_contract)}</td></tr>`).join('')}
      <tr><td colspan="5"><strong>الإجمالي — عدد السندات: ${r.count}</strong></td><td><strong>${money(r.total_amount)}</strong></td><td colspan="4"></td></tr></table></div>
      ${(r.by_purpose && r.by_purpose.length) ? `<h4>الإجمالي حسب المقابل</h4><table><tr><th>المقابل</th><th>عدد السندات</th><th>المبلغ</th></tr>
      ${r.by_purpose.map((x) => `<tr><td>${esc(x.purpose)}</td><td>${x.count}</td><td>${money(x.total)}</td></tr>`).join('')}</table>` : ''}`;
  } else {
    tableHtml = `<div class="table-wrap"><table><tr><th>التاريخ</th><th>رقم سند الصرف</th><th>المستفيد</th><th>العقار</th><th>الوحدة</th><th>التصنيف</th><th>المبلغ</th><th>طريقة الدفع</th></tr>
      ${r.rows.map((x) => `<tr><td>${esc(x.date)}</td><td>${String(x.voucher_no).padStart(4, '0')}</td><td>${esc(x.payee)}</td><td>${esc(x.property_name)}</td><td>${esc(x.unit_name)}</td><td>${esc(x.category)}</td><td class="money">${money(x.amount)}</td><td>${esc(x.payment_method)}</td></tr>`).join('')}
      <tr><td colspan="6"><strong>الإجمالي — عدد سندات الصرف: ${r.count}</strong></td><td><strong>${money(r.total_amount)}</strong></td><td></td></tr></table></div>`;
  }
  const doc = `
    <div class="statement-doc">
      ${companyHeader(r.settings)}
      <h2>${title}</h2>
      <p style="text-align:center" class="muted">الفترة: من ${esc(from)} إلى ${esc(to)} · العقار: ${propLabel}</p>
      ${tableHtml}
    </div>`;
  $('#repResult').innerHTML = doc + `<div class="form-actions"><button class="btn primary" onclick="printStatement()">🖨️ معاينة وطباعة</button>
  <button class="btn" onclick="downloadReportXlsx('${esc(type)}', '${esc(from)}', '${esc(to)}', '${esc(pid)}')">⬇️ تنزيل إكسل</button></div>`;
  $('#printArea').innerHTML = doc;
}
function downloadReportXlsx(type, from, to, pid) {
  const qs = `type=${encodeURIComponent(type)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${pid ? `&property_id=${encodeURIComponent(pid)}` : ''}&token=${encodeURIComponent(token())}`;
  const a = document.createElement('a');
  a.href = `/api/reports/vouchers.xlsx?${qs}`;
  a.download = `report-${type}-${from}-${to}.xlsx`;
  a.click();
}

// ---------------- سجل الحركات ----------------
// صياغة وقت الحركة بالميلادي وبتوقيت الرياض (Asia/Riyadh)
function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(0, 16);
  return new Intl.DateTimeFormat('ar-u-ca-gregory', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(d);
}
const AUDIT_ENTITY_LABELS = { payments: 'سندات القبض', expenses: 'المصروفات وسندات الصرف', contracts: 'العقود', tenants: 'المستأجرون', properties: 'العقارات', units: 'الوحدات', meter_readings: 'قراءات العدادات', settings: 'الإعدادات', users: 'المستخدمون', backups: 'النسخ الاحتياطية', letters: 'الخطابات' };
const AUDIT_ACTION_LABELS = { create: 'إضافة', update: 'تعديل', delete: 'حذف', restore: 'استعادة' };
async function viewAudit() {
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>📜 سجل الحركات</h3>
        <select id="auditFilter" style="width:auto">
          <option value="">كل الحركات</option>
          ${Object.entries(AUDIT_ENTITY_LABELS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}
        </select></div>
      <p class="muted">سجل تدقيق بكل عمليات الإضافة والتعديل والحذف ومن نفّذها ومتى — للاطلاع فقط ولا يمكن حذف قيوده.</p>
      <div id="auditList"><p class="muted">جارٍ التحميل…</p></div>
    </div>`;
  const load = async () => {
    const f = $('#auditFilter').value;
    const rows = await api(`/api/audit?limit=200${f ? `&entity=${encodeURIComponent(f)}` : ''}`);
    $('#auditList').innerHTML = rows.length ? `<div class="table-wrap"><table><tr><th>الوقت</th><th>المستخدم</th><th>النوع</th><th>العملية</th><th>البيان</th></tr>
      ${rows.map((r) => `<tr><td style="white-space:nowrap">${esc(fmtDateTime(r.created_at))}</td><td>${esc(r.actor || '')}</td>
        <td><span class="badge gray">${esc(AUDIT_ENTITY_LABELS[r.entity] || r.entity)}</span></td>
        <td><span class="badge ${r.action === 'create' ? 'green' : r.action === 'delete' ? 'red' : 'gray'}">${esc(AUDIT_ACTION_LABELS[r.action] || r.action)}</span></td>
        <td>${esc(r.summary || '')}</td></tr>`).join('')}</table></div>`
      : '<p class="muted">لا توجد حركات مسجلة بعد.</p>';
  };
  $('#auditFilter').addEventListener('change', load);
  await load();
}

// ---------------- المستخدمون (للمدير فقط) ----------------
async function viewUsers() {
  const data = await api('/api/users');
  const roleBadge = (r) => (r === 'admin' ? '<span class="badge green">مدير</span>' : '<span class="badge gray">موظف</span>');
  main().innerHTML = `
    <div class="section">
      <div class="section-head"><h3>👥 المستخدمون</h3><button class="btn primary" onclick="userForm()">+ إضافة مستخدم</button></div>
      <p class="muted">كل مستخدم يدخل بحسابه الخاص، ويظهر اسمه الظاهر على السندات التي يصدرها وفي سجل الحركات. الموظف يضيف ويعدّل ويعرض كل شيء، لكن الحذف والإعدادات وإدارة المستخدمين والتصدير للمدير فقط. لا يُحذف أي حساب نهائياً — الإيقاف فقط، حفاظاً على سجل التدقيق.</p>
      <div class="table-wrap"><table><tr><th>اسم المستخدم</th><th>الاسم الظاهر</th><th>الدور</th><th>الحالة</th><th>تاريخ الإنشاء</th><th></th></tr>
        <tr><td><strong>${esc(data.bootstrap.username)}</strong></td><td>${esc(data.bootstrap.display_name)}</td>
          <td>${roleBadge('admin')}</td><td><span class="badge green">نشط</span></td><td class="muted">—</td>
          <td><span class="muted" style="font-size:12px">المدير الرئيسي — يُدار من إعدادات الخادم</span></td></tr>
        ${data.users.map((u) => `<tr><td><strong>${esc(u.username)}</strong></td><td>${esc(u.display_name || '')}</td>
          <td>${roleBadge(u.role)}</td>
          <td><span class="badge ${u.active ? 'green' : 'red'}">${u.active ? 'نشط' : 'موقوف'}</span></td>
          <td>${esc(fmtDateTime(u.created_at))}</td>
          <td><button class="btn small" onclick="userResetPassword(${u.id}, '${esc(u.username)}')">إعادة تعيين كلمة السر</button>
          <button class="btn small ${u.active ? 'danger' : ''}" onclick="userToggleActive(${u.id}, ${u.active ? 'false' : 'true'}, '${esc(u.username)}')">${u.active ? 'إيقاف' : 'تفعيل'}</button></td></tr>`).join('')}
      </table></div>
    </div>`;
}
function userForm() {
  formModal('إضافة مستخدم', `
    <label>اسم المستخدم *<input name="username" required autocomplete="off" placeholder="اسم الدخول — 3 أحرف على الأقل وبدون مسافات"></label>
    <label>الاسم الظاهر<input name="display_name" placeholder="يظهر على السندات — مثال: موظف الاستقبال"></label>
    <label>كلمة المرور *<input name="password" type="password" required autocomplete="new-password" placeholder="6 أحرف على الأقل"></label>
    <label>الدور<select name="role"><option value="staff">موظف — إضافة وتعديل وعرض، بدون حذف أو إعدادات</option><option value="admin">مدير — كل الصلاحيات</option></select></label>`,
    async (data) => { await api('/api/users', { method: 'POST', body: JSON.stringify(data) }); render(); });
}
async function userToggleActive(id, makeActive, username) {
  try {
    await api(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify({ active: !!makeActive }) });
    render();
  } catch (e) { openModal('تنبيه', `<p class="error">${esc(e.message)}</p>`); }
}
function userResetPassword(id, username) {
  formModal(`إعادة تعيين كلمة سر «${username}»`, `
    <label>كلمة المرور الجديدة *<input name="password" type="password" required autocomplete="new-password" placeholder="6 أحرف على الأقل"></label>`,
    async (data) => { await api(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify({ password: data.password }) }); });
}

// ---------------- إعدادات المؤسسة ----------------
// ---------------- لوحة الإعلانات العامة (إدارة) ----------------
let LST_FILTER = 'pending';
const LST_STATUS = { pending: ['بانتظار المراجعة', '#fdf6e0', '#8a6d1a'], approved: ['معتمد', '#e7f6ee', '#0d6e3f'], rejected: ['مرفوض', '#fdecea', '#a93226'], hidden: ['مخفي', '#eef1f1', '#5a6f73'] };
function lstWa(phone) { return normalizePhone(phone); }
async function viewListings() {
  const s = (CACHE.settings || {});
  const all = await api('/api/listings');
  const counts = { all: all.length, pending: 0, approved: 0, rejected: 0, hidden: 0 };
  all.forEach((l) => { if (counts[l.status] !== undefined) counts[l.status]++; });
  const rows = all
    .filter((l) => LST_FILTER === 'all' || l.status === LST_FILTER)
    .sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || b.id - a.id);
  const photoMap = {};
  await Promise.all(rows.map(async (l) => {
    try { photoMap[l.id] = await api(`/api/attachments?entity_type=listing&entity_id=${l.id}`); } catch (_) { photoMap[l.id] = []; }
  }));
  const chip = (key, label) => `<button class="btn small ${LST_FILTER === key ? 'primary' : ''}" onclick="LST_FILTER='${key}';viewListings()">${label} (${key === 'all' ? counts.all : counts[key]})</button>`;
  main().innerHTML = `
    <div class="section">
      <h3>🏠 إعلانات اللوحة العامة</h3>
      ${s.listings_enabled === '1'
        ? `<p class="muted">اللوحة مفعّلة — رابطها العام: <a href="/board" target="_blank" rel="noopener">${location.origin}/board</a> • أي مالك يقدر يرسل إعلاناً من هناك ويدخل عندك «بانتظار المراجعة» ولا يظهر إلا باعتمادك.</p>`
        : `<p class="error">اللوحة غير مفعّلة حالياً — فعّلها من «إعدادات المؤسسة» قسم «لوحة الإعلانات العامة» حتى تعمل الصفحات العامة وتصلك إعلانات الملّاك.</p>`}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        ${chip('pending', 'بانتظار المراجعة')} ${chip('approved', 'المعتمدة')} ${chip('rejected', 'المرفوضة')} ${chip('hidden', 'المخفية')} ${chip('all', 'الكل')}
        <span style="flex:1"></span>
        <button class="btn primary" onclick="listingForm(null)">+ إعلان جديد</button>
      </div>
      ${rows.length ? `<div class="table-wrap"><table>
        <tr><th>الصورة</th><th>الإعلان</th><th>النوع</th><th>السعر</th><th>المنطقة</th><th>المعلن / الجوال</th><th>الحالة</th><th>👁️ / 💬</th><th>إجراءات</th></tr>
        ${rows.map((l) => { const st = LST_STATUS[l.status] || LST_STATUS.pending; const ph = photoMap[l.id] || []; return `<tr>
          <td>${ph.length ? `<img src="/api/attachments/${ph[0].id}/download?token=<redacted>}" alt="" style="width:64px;height:48px;object-fit:cover;border-radius:8px">` : '<span class="muted">بلا صور</span>'}</td>
          <td><b>${esc(l.title)}</b>${l.featured ? ' ⭐' : ''}<br><span class="muted">#${l.id} • ${esc(String(l.created_at || '').slice(0, 10))}</span></td>
          <td>${esc(l.kind)}</td>
          <td>${money(l.price)}</td>
          <td>${esc(l.area_name || '')}${l.size_m2 ? `<br><span class="muted">${esc(l.size_m2)} م²</span>` : ''}</td>
          <td>${esc(l.owner_name || '')}<br><a href="https://wa.me/${lstWa(l.phone)}" target="_blank" rel="noopener">${esc(l.phone || '')}</a></td>
          <td><span style="background:${st[1]};color:${st[2]};padding:3px 10px;border-radius:999px;font-size:12.5px;font-weight:700">${st[0]}</span></td>
          <td>${Number(l.views) || 0} / ${Number(l.wa_clicks) || 0}</td>
          <td style="white-space:nowrap">
            ${l.status !== 'approved' ? `<button class="btn small primary" onclick="approveListing(${l.id})">اعتماد</button>` : `<a class="btn small" style="text-decoration:none" href="/board/${l.id}" target="_blank" rel="noopener">عرض</a>`}
            ${l.status !== 'rejected' ? `<button class="btn small" onclick="rejectListing(${l.id})">رفض</button>` : ''}
            <button class="btn small" onclick="toggleFeatured(${l.id}, ${l.featured ? 'false' : 'true'})">${l.featured ? 'إلغاء التمييز' : '⭐ تمييز'}</button>
            <button class="btn small" onclick="showAttachments('listing', ${l.id}, ${JSON.stringify(l.title)})">الصور (${ph.length})</button>
            <button class="btn small" onclick="listingForm(${l.id})">تعديل</button>
            <button class="btn small danger" onclick="deleteListing(${l.id})">حذف</button>
          </td></tr>`; }).join('')}
      </table></div>` : '<p class="muted">لا توجد إعلانات في هذا القسم بعد.</p>'}
    </div>`;
}
async function approveListing(id) { await api(`/api/listings/${id}/approve`, { method: 'POST' }); viewListings(); }
async function rejectListing(id) { await api(`/api/listings/${id}/reject`, { method: 'POST' }); viewListings(); }
async function toggleFeatured(id, v) { await api(`/api/listings/${id}`, { method: 'PUT', body: JSON.stringify({ featured: v }) }); viewListings(); }
async function deleteListing(id) {
  const l = (await api('/api/listings')).find((x) => x.id === id);
  confirmDelete(`الإعلان «${l ? l.title : id}»`, async () => { await api(`/api/listings/${id}`, { method: 'DELETE' }); viewListings(); });
}
async function listingForm(id) {
  const l = id ? (await api('/api/listings')).find((x) => x.id === id) : null;
  formModal(l ? 'تعديل إعلان' : 'إعلان جديد', `
    <label>عنوان الإعلان<input name="title" required value="${esc(l?.title || '')}"></label>
    <div class="form-grid">
      <label>النوع<select name="kind"><option value="إيجار" ${l?.kind !== 'بيع' ? 'selected' : ''}>للإيجار</option><option value="بيع" ${l?.kind === 'بيع' ? 'selected' : ''}>للبيع</option></select></label>
      <label>السعر<input name="price" type="number" step="any" required value="${l?.price ?? ''}"></label>
      <label>المنطقة<input name="area_name" value="${esc(l?.area_name || '')}"></label>
      <label>المساحة (م²)<input name="size_m2" type="number" step="any" value="${l?.size_m2 ?? ''}"></label>
      <label>الغرف<input name="rooms" type="number" value="${l?.rooms ?? ''}"></label>
      <label>الحمامات<input name="baths" type="number" value="${l?.baths ?? ''}"></label>
      <label>الدور<input name="floor" value="${esc(l?.floor || '')}"></label>
      <label>اسم المعلن<input name="owner_name" value="${esc(l?.owner_name || '')}"></label>
      <label>جوال المعلن (واتساب)<input name="phone" value="${esc(l?.phone || '')}"></label>
      ${l ? `<label>الحالة<select name="status">${Object.entries(LST_STATUS).map(([k, v]) => `<option value="${k}" ${l.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></label>` : ''}
    </div>
    <label>الوصف<textarea name="description" rows="3">${esc(l?.description || '')}</textarea></label>
    <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="featured" style="width:auto" ${l?.featured ? 'checked' : ''}> إعلان مميز (يظهر أولاً)</label>
    ${l ? '<p class="muted">لإضافة أو حذف صور الإعلان استخدم زر «الصور» في القائمة.</p>' : '<p class="muted">بعد الحفظ أضف صور الإعلان من زر «الصور» في القائمة.</p>'}
  `, async (data) => {
    data.featured = data.featured === 'on';
    if (data.size_m2 === '') data.size_m2 = null;
    if (data.rooms === '') data.rooms = null;
    if (data.baths === '') data.baths = null;
    if (l) await api(`/api/listings/${l.id}`, { method: 'PUT', body: JSON.stringify(data) });
    else await api('/api/listings', { method: 'POST', body: JSON.stringify(data) });
    viewListings();
  });
}

async function viewSettings() {
  const s = await api('/api/settings');
  main().innerHTML = `
    <div class="section">
      <h3>إعدادات المؤسسة</h3>
      <p class="muted">اسم المؤسسة أو المكتب وبياناته — تظهر في ترويسة سندات القبض وسندات الصرف وكشوف الملاك عند الطباعة. اتركها فارغة إن لم ترد طباعتها.</p>
      <form id="settingsForm">
        <label>اسم الشركة / المؤسسة / المكتب<input name="company_name" value="${esc(s.company_name || '')}" placeholder="مثال: مكتب سليمان الحصين لإدارة الأملاك"></label>
        <label>العنوان<input name="company_address" value="${esc(s.company_address || '')}" placeholder="مثال: الرياض — حي الشميسي، شارع ..."></label>
        <label>أرقام الهواتف<input name="company_phones" value="${esc(s.company_phones || '')}" placeholder="مثال: 05xxxxxxxx — 011xxxxxxx"></label>
        <label>بيانات إضافية (سجل تجاري / رقم ضريبي…)<input name="company_extra" value="${esc(s.company_extra || '')}" placeholder="مثال: س.ت 1010xxxxxx"></label>
        <label>قنوات السداد (تظهر في إشعار المطالبة بالسداد — كل قناة في سطر)<textarea name="payment_channels" rows="3" placeholder="مثال: تحويل بنكي — بنك الراجحي — آيبان SA00 0000 0000 0000 0000 0000&#10;نقداً أو شبكة في المكتب">${esc(s.payment_channels || '')}</textarea></label>
        <label>البلد (العملة والمنطقة الزمنية)<select name="country">
          <option value="sa" ${s.country !== 'eg' ? 'selected' : ''}>السعودية — ريال سعودي (ر.س)</option>
          <option value="eg" ${s.country === 'eg' ? 'selected' : ''}>مصر — جنيه مصري (ج.م)</option>
        </select></label>
        <p class="muted" style="margin:0 0 10px">اختيار البلد يضبط العملة في السندات والتقارير والتفقيط، والمنطقة الزمنية لحساب «اليوم» والمتأخرات، ويضيف طرق دفع محلية (فودافون كاش وإنستاباي في مصر).</p>
        <label>شعار المكتب (صورة PNG أو JPG أو WebP — حتى 700 كيلوبايت)<input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp"></label>
        <div id="logoPreview" style="margin-bottom:10px"></div>
        <div class="form-actions"><button type="submit" class="btn primary">حفظ الإعدادات</button></div>
        <p class="error" id="settingsMsg"></p>
      </form>
    </div>
    <div class="section">
      <h3>🏠 لوحة الإعلانات العامة</h3>
      <p class="muted">صفحة عامة باسم مكتبك لعرض الشقق للبيع والإيجار: أي مالك يقدر يرسل إعلانه من هناك، ويدخل عندك في تبويب «الإعلانات» بانتظار المراجعة — لا يظهر للناس إلا باعتمادك. شارك رابط اللوحة في إعلاناتك وحالات الواتساب.</p>
      <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="boardEnabled" style="width:auto" ${s.listings_enabled === '1' ? 'checked' : ''}> تفعيل لوحة الإعلانات العامة</label>
      <p style="margin:10px 0 0">رابط اللوحة: <a href="/board" target="_blank" rel="noopener">${location.origin}/board</a>
      <button type="button" class="btn small" id="boardCopy">نسخ الرابط</button>
      <a class="btn small" style="text-decoration:none" href="/board" target="_blank" rel="noopener">فتح اللوحة</a></p>
      <p class="muted" id="boardMsg" style="margin:6px 0 0"></p>
    </div>
    <div class="section">
      <h3>🕌 التذكير بالذكر</h3>
      <p class="muted">تنبيه صوتي بالاستغفار والصلاة على النبي ﷺ أثناء فتح التطبيق. إعداد شخصي يُحفظ على هذا الجهاز فقط، ولا يدخل في إعدادات الخادم أو النسخ الاحتياطي.</p>
      <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="dhikrEnabled" style="width:auto"> تفعيل التذكير بالذكر</label>
      <label>كل كم دقيقة؟<select id="dhikrInterval">
        <option value="15">كل 15 دقيقة</option>
        <option value="30">كل 30 دقيقة</option>
        <option value="60">كل 60 دقيقة</option>
      </select></label>
      <label>نوع الذكر<select id="dhikrMode">
        <option value="istighfar">الاستغفار</option>
        <option value="salawat">الصلاة على النبي</option>
        <option value="alternate">بالتناوب</option>
      </select></label>
      <div class="form-actions"><button type="button" class="btn" id="dhikrPreview">🔊 تشغيل تجريبي</button></div>
      <p class="muted" id="dhikrMsg" style="margin:0"></p>
    </div>`;
  let logoValue = s.company_logo || '';
  let logoDirty = false;
  const drawLogoPreview = () => {
    $('#logoPreview').innerHTML = logoValue
      ? `<img class="logo-preview" src="${logoValue}" alt="شعار المكتب"><div style="margin-top:6px"><button type="button" class="btn small danger" id="logoRemove">إزالة الشعار</button></div>`
      : '<p class="muted" style="margin:0">لا يوجد شعار حالياً.</p>';
    const rm = $('#logoRemove');
    if (rm) rm.addEventListener('click', () => { logoValue = ''; logoDirty = true; $('#logoFile').value = ''; drawLogoPreview(); });
  };
  drawLogoPreview();
  $('#logoFile').addEventListener('change', (e) => {
    const file = e.target.files[0];
    const msg = $('#settingsMsg');
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      msg.style.color = ''; msg.textContent = 'صيغة الشعار غير صالحة — يجب أن تكون صورة PNG أو JPG أو WebP'; return;
    }
    if (file.size > 700 * 1024) {
      msg.style.color = ''; msg.textContent = 'حجم الشعار يتجاوز الحد الأقصى (700 كيلوبايت)'; return;
    }
    const reader = new FileReader();
    reader.onload = () => { logoValue = String(reader.result); logoDirty = true; msg.textContent = ''; drawLogoPreview(); };
    reader.onerror = () => { msg.textContent = 'تعذّرت قراءة ملف الشعار'; };
    reader.readAsDataURL(file);
  });
  $('#settingsForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const data = Object.fromEntries(new FormData(ev.target).entries());
    if (logoDirty) data.company_logo = logoValue;
    try {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify(data) });
      logoDirty = false;
      await refreshCache().catch(() => {});
      const msg = $('#settingsMsg');
      msg.style.color = 'var(--ok)';
      msg.textContent = 'تم حفظ الإعدادات ✅';
    } catch (err) { const msg = $('#settingsMsg'); msg.style.color = ''; msg.textContent = err.message; }
  });
  // لوحة الإعلانات العامة: التفعيل يُحفظ فوراً عند التبديل
  $('#boardEnabled').addEventListener('change', async (e) => {
    const msg = $('#boardMsg');
    try {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify({ listings_enabled: e.target.checked ? '1' : '' }) });
      await refreshCache().catch(() => {});
      msg.style.color = 'var(--ok)';
      msg.textContent = e.target.checked ? 'تم تفعيل اللوحة ✅' : 'تم إيقاف اللوحة — صفحاتها العامة لا تظهر الآن';
    } catch (err) { msg.style.color = ''; msg.textContent = err.message; }
  });
  $('#boardCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(`${location.origin}/board`); $('#boardMsg').textContent = 'تم نسخ رابط اللوحة ✅'; }
    catch (_) { $('#boardMsg').textContent = 'انسخ الرابط يدوياً من الأعلى'; }
  });
  // إعدادات التذكير بالذكر — محلية على هذا الجهاز فقط (localStorage)
  const dp = dhikrPrefs();
  $('#dhikrEnabled').checked = dp.enabled;
  $('#dhikrInterval').value = String(dp.intervalMin);
  $('#dhikrMode').value = dp.mode;
  const saveDhikr = () => {
    dhikrSavePrefs({ enabled: $('#dhikrEnabled').checked, intervalMin: Number($('#dhikrInterval').value), mode: $('#dhikrMode').value });
    dhikrStart();
    $('#dhikrMsg').textContent = 'تم حفظ إعداد التذكير على هذا الجهاز ✅';
  };
  ['dhikrEnabled', 'dhikrInterval', 'dhikrMode'].forEach((id) => $('#' + id).addEventListener('change', saveDhikr));
  $('#dhikrPreview').addEventListener('click', () => { dhikrInteracted = true; dhikrPlay(dhikrKind(dhikrPrefs().mode)); });
}

// ---------------- التصدير والنسخ الاحتياطي ----------------
async function viewBackup() {
  main().innerHTML = `
    <div class="section">
      <h3>تصدير الجداول (CSV — يفتح في Excel)</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${[['properties', 'العقارات'], ['units', 'الوحدات'], ['tenants', 'المستأجرون'], ['contracts-full', 'العقود مع الملخصات'], ['payments', 'الدفعات والسندات'], ['expenses', 'المصروفات'], ['meter_readings', 'قراءات العدادات'], ['attachments', 'المرفقات (البيانات فقط)']]
          .map(([t, l]) => `<button class="btn" onclick="downloadCsv('${t}')">⬇️ ${l}</button>`).join('')}
      </div>
    </div>
    <div class="section">
      <h3>📥 استيراد العقود من إكسل (تفعيل عميل جديد)</h3>
      <p class="muted">نزّل القالب، املأ صفاً لكل عقد (العقار والوحدة والمستأجر يُنشأون تلقائياً)، ثم ارفع الملف. ستظهر معاينة بالأخطاء قبل أي حفظ، ولن يُستورد إلا الصفوف السليمة.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button class="btn" onclick="downloadImportTemplate()">⬇️ تنزيل قالب الاستيراد</button>
        <label style="margin:0">رفع ملف إكسل:<input type="file" id="excelImportFile" accept=".xlsx" style="width:auto"></label>
      </div>
      <p class="error" id="excelImportMsg"></p>
    </div>
    <div class="section">
      <h3>نسخة احتياطية كاملة (JSON)</h3>
      <p class="muted">ملف واحد فيه كل بيانات النظام. احتفظ به في مكان آمن، ويمكنك استرجاعه في أي وقت.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button class="btn primary" onclick="downloadBackup()">⬇️ تنزيل النسخة الاحتياطية</button>
        <label style="margin:0">استرجاع نسخة:<input type="file" id="importFile" accept=".json" style="width:auto"></label>
      </div>
      <p class="error" id="importMsg"></p>
    </div>
    <div class="section">
      <h3>🗂️ النسخ الاحتياطية التلقائية</h3>
      <p class="muted">يحتفظ البرنامج بآخر نسخة احتياطية كاملة فقط — تُحدَّث تلقائياً بعد كل عملية، ونسخة أمان إضافية تظهر مؤقتاً عند الاستعادة أو الاستيراد. يمكنك أيضاً أخذ نسخة يدوياً في أي وقت (تحل محل النسخة الحالية). الاستعادة تستبدل كل البيانات الحالية، وقبلها يأخذ النظام نسخة أمان «قبل استعادة» من الحالة الحالية تلقائياً فتبقى ظاهرة في القائمة حتى التغيير التالي.</p>
      <p class="muted" id="driveStatusLine">رفع جوجل درايف: جارٍ التحقق…</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
        <button class="btn primary" onclick="takeManualBackup()">📸 أخذ نسخة الآن</button>
        <span class="muted" id="backupMsg"></span>
      </div>
      <div id="backupsList"><p class="muted">جارٍ التحميل…</p></div>
    </div>`;
  loadBackupsList();
  $('#excelImportFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const msg = $('#excelImportMsg');
    msg.style.color = '';
    msg.textContent = 'جارٍ قراءة الملف…';
    try {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const prev = await api('/api/import-excel', { method: 'POST', body: JSON.stringify({ data_base64: b64, mode: 'preview' }) });
      msg.textContent = '';
      const cycleLabels = { monthly: 'شهري', quarterly: 'ربع سنوي', semiannual: 'نصف سنوي', annual: 'سنوي' };
      openModal('معاينة استيراد إكسل', `
        <p class="muted">الملف فيه ${prev.total} صف: <strong>${prev.valid.length} سليم</strong> سيُستورد، و${prev.invalid.length} به أخطاء سيُتخطى. لم يُحفظ شيء بعد.</p>
        ${prev.valid.length ? `<div class="table-wrap" style="max-height:300px;overflow:auto"><table>
          <tr><th>الصف</th><th>العقار</th><th>الوحدة</th><th>المستأجر</th><th>البداية</th><th>الإيجار الكلي</th><th>الدورة</th></tr>
          ${prev.valid.map((r) => `<tr><td>${r.row_no}</td><td>${esc(r.property_name)}</td><td>${esc(r.unit_name)}</td><td>${esc(r.tenant_name)}</td><td>${esc(r.start_date || '')}${r.calendar === 'hijri' ? ' (هجري)' : ''}</td><td>${money(r.rent_amount)}</td><td>${cycleLabels[r.cycle] || r.cycle}</td></tr>`).join('')}
        </table></div>` : ''}
        ${prev.invalid.length ? `<p class="error">صفوف بها أخطاء لن تُستورد:</p>
          <ul style="margin:0 0 10px;padding-inline-start:20px">${prev.invalid.map((r) => `<li>الصف ${r.row_no}${r.tenant_name ? ` (${esc(r.tenant_name)})` : ''}: ${esc(r.errors.join('؛ '))}</li>`).join('')}</ul>` : ''}
        <div class="form-actions">
          <button class="btn primary" id="excelImportConfirm" ${prev.valid.length ? '' : 'disabled'}>✅ استيراد ${prev.valid.length} عقد</button>
          <button class="btn" type="button" onclick="closeModal()">إلغاء</button>
        </div>
        <p class="error" id="excelImportModalMsg"></p>`);
      const confirmBtn = $('#excelImportConfirm');
      if (confirmBtn) confirmBtn.addEventListener('click', async () => {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'جارٍ الاستيراد…';
        try {
          const r = await api('/api/import-excel', { method: 'POST', body: JSON.stringify({ data_base64: b64, mode: 'import' }) });
          closeModal();
          const m2 = $('#excelImportMsg');
          if (m2) {
            m2.style.color = 'var(--ok)';
            m2.textContent = `تم الاستيراد ✅ عقود جديدة: ${r.created.contracts}، عقارات: ${r.created.properties}، وحدات: ${r.created.units}، مستأجرون: ${r.created.tenants}${r.skipped.length ? ` — تُخطي ${r.skipped.length} صف (أخطاء أو تكرار)` : ''}`;
          }
          refreshCache(true).catch(() => {});
        } catch (err) {
          const mm = $('#excelImportModalMsg');
          if (mm) mm.textContent = 'فشل الاستيراد: ' + err.message;
          confirmBtn.disabled = false;
        }
      });
    } catch (err) { msg.textContent = 'فشل قراءة الملف: ' + err.message; }
  });
  $('#importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!confirm('الاسترجاع سيستبدل كل البيانات الحالية. هل أنت متأكد؟')) return;
    try {
      const parsed = JSON.parse(await file.text());
      await api('/api/import', { method: 'POST', body: JSON.stringify(parsed) });
      $('#importMsg').style.color = 'var(--ok)';
      $('#importMsg').textContent = 'تم الاسترجاع بنجاح ✅';
      render();
    } catch (err) { $('#importMsg').textContent = 'فشل الاسترجاع: ' + err.message; }
  });
}
function downloadImportTemplate() {
  const a = document.createElement('a');
  a.href = `/api/import-template.xlsx?token=${encodeURIComponent(sessionStorage.getItem('pm_token') || '')}`;
  a.download = 'قالب-استيراد-العقود.xlsx';
  a.click();
}
function downloadCsv(table) {
  const a = document.createElement('a');
  a.href = `/api/export/${table}.csv?token=${encodeURIComponent(token())}`;
  a.download = `${table}.csv`;
  a.click();
}
function downloadBackup() {
  const a = document.createElement('a');
  a.href = `/api/backup?token=${encodeURIComponent(token())}`;
  a.download = 'property-backup.json';
  a.click();
}

// ---------------- النسخ الاحتياطية التلقائية (لقطات النظام) ----------------
const BACKUP_TRIGGER_LABELS = { auto: 'تلقائية', manual: 'يدوية', 'pre-restore': 'قبل استعادة', 'pre-import': 'قبل استيراد' };
function driveCell(b) {
  if (b.drive_status === 'synced') return '<span class="badge green">✓ تم الرفع</span>';
  if (b.drive_status === 'failed') return `<span class="badge red" title="${esc(b.drive_error || '')}">✗ فشل الرفع</span>`;
  return '<span class="muted">—</span>';
}
async function loadBackupsList() {
  const box = $('#backupsList');
  if (!box) return;
  try {
    const resp = await api('/api/backups');
    const rows = Array.isArray(resp) ? resp : (resp.backups || []);
    const statusLine = $('#driveStatusLine');
    if (statusLine && !Array.isArray(resp)) {
      statusLine.innerHTML = resp.drive_configured
        ? 'رفع جوجل درايف: <strong>مفعّل ✓</strong> — تُرفع كل نسخة تلقائياً إلى مجلد Drive، ويُحتفظ بأحدث نسخة واحدة فقط هناك.'
        : 'رفع جوجل درايف: <strong>غير مفعّل</strong> — يُفعَّل من إعدادات الخادم (متغيرات البيئة في Render). النسخ محفوظة داخل قاعدة البيانات فقط.';
    }
    box.innerHTML = rows.length ? `<div class="table-wrap"><table><tr><th>الوقت</th><th>النوع</th><th>الحجم</th><th>درايف</th><th></th></tr>
      ${rows.map((b) => `<tr><td style="white-space:nowrap">${esc(fmtDateTime(b.created_at))}</td>
        <td><span class="badge ${b.trigger === 'manual' ? 'green' : (b.trigger === 'pre-restore' || b.trigger === 'pre-import') ? 'red' : 'gray'}">${esc(BACKUP_TRIGGER_LABELS[b.trigger] || b.trigger)}</span></td>
        <td>${fmtSize(b.size_bytes)}</td>
        <td>${driveCell(b)}</td>
        <td><a class="btn small" style="text-decoration:none" href="/api/backups/${b.id}/download?token=${encodeURIComponent(token())}">⬇️ تنزيل</a>
        <button class="btn small danger" onclick="restoreBackup(${b.id}, '${esc(fmtDateTime(b.created_at))}')">استعادة</button></td></tr>`).join('')}</table></div>`
      : '<p class="muted">لا توجد نسخ محفوظة بعد — ستظهر أول نسخة تلقائياً بعد أول تغيير في البيانات.</p>';
  } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
}
async function takeManualBackup() {
  const msg = $('#backupMsg');
  try {
    await api('/api/backups', { method: 'POST' });
    if (msg) { msg.style.color = 'var(--ok)'; msg.textContent = 'تم أخذ النسخة ✅'; }
    loadBackupsList();
  } catch (e) { if (msg) { msg.style.color = ''; msg.textContent = e.message; } }
}
function restoreBackup(id, whenLabel) {
  openModal('تأكيد استعادة نسخة احتياطية', `
    <p>سيتم استبدال <strong>كل البيانات الحالية</strong> بمحتوى النسخة المحفوظة بتاريخ <strong>${esc(whenLabel)}</strong>.</p>
    <p class="muted">قبل الاستبدال، سيأخذ النظام تلقائياً نسخة أمان من الحالة الحالية (نوعها «قبل استعادة»)، فيمكنك الرجوع إليها إن احتجت.</p>
    <div class="form-actions"><button class="btn danger" id="restoreYes">استعادة النسخة</button>
    <button class="btn" id="restoreNo">إلغاء</button></div>
    <p class="error" id="restoreMsg"></p>`);
  $('#restoreNo').addEventListener('click', closeModal);
  $('#restoreYes').addEventListener('click', async () => {
    try {
      await api(`/api/backups/${id}/restore`, { method: 'POST' });
      closeModal();
      render();
    } catch (e) { $('#restoreMsg').textContent = e.message; }
  });
}

// ---------------- تثبيت التطبيق (PWA) ----------------
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  $('#installBtn').classList.remove('hidden');
});
$('#installBtn').addEventListener('click', async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  await deferredInstall.userChoice;
  deferredInstall = null;
  $('#installBtn').classList.add('hidden');
});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---------------- التذكير بالذكر (إعداد شخصي على هذا الجهاز فقط — localStorage) ----------------
const DHIKR_KEY = 'pm_dhikr';
const DHIKR_CLIPS = {
  istighfar: { src: 'dhikr-istighfar.mp3', text: 'أستغفر الله' },
  salawat: { src: 'dhikr-salawat.mp3', text: 'اللهم صلِّ وسلِّم على نبينا محمد ﷺ' },
};
function dhikrPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(DHIKR_KEY) || '{}') || {}; } catch (_) { p = {}; }
  return {
    enabled: !!p.enabled,
    intervalMin: [15, 30, 60].includes(Number(p.intervalMin)) ? Number(p.intervalMin) : 30,
    mode: ['istighfar', 'salawat', 'alternate'].includes(p.mode) ? p.mode : 'alternate',
  };
}
function dhikrSavePrefs(p) { localStorage.setItem(DHIKR_KEY, JSON.stringify(p)); }
let dhikrAudio = null;       // عنصر صوت واحد مشترك لكل المقاطع
let dhikrTimer = null;
let dhikrAltNext = 'istighfar';
let dhikrInteracted = false; // لا تشغيل صوتي قبل أول تفاعل من المستخدم (سياسات المتصفح)
let dhikrToastTimer = null;
function dhikrKind(mode) {
  if (mode === 'istighfar' || mode === 'salawat') return mode;
  const k = dhikrAltNext;
  dhikrAltNext = k === 'istighfar' ? 'salawat' : 'istighfar';
  return k;
}
function showDhikrToast(text) {
  const el = $('#dhikrToast');
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(dhikrToastTimer);
  dhikrToastTimer = setTimeout(() => el.classList.add('hidden'), 8000);
}
function dhikrPlay(kind) {
  const clip = DHIKR_CLIPS[kind] || DHIKR_CLIPS.istighfar;
  showDhikrToast(clip.text);
  try {
    if (!dhikrAudio) { dhikrAudio = new Audio(); dhikrAudio.volume = 0.7; dhikrAudio.preload = 'auto'; }
    if (!dhikrAudio.src || !dhikrAudio.src.endsWith(clip.src)) dhikrAudio.src = clip.src;
    dhikrAudio.currentTime = 0;
    const pr = dhikrAudio.play();
    if (pr && pr.catch) pr.catch(() => {}); // منع المتصفح التشغيل: نتجاهل بهدوء ونحاول في الموعد التالي
  } catch (_) { /* صامت — بلا أخطاء */ }
}
function dhikrStop() { if (dhikrTimer) { clearInterval(dhikrTimer); dhikrTimer = null; } }
function dhikrStart() {
  dhikrStop();
  const p = dhikrPrefs();
  if (!p.enabled) return;
  dhikrTimer = setInterval(() => {
    if (!token() || !dhikrInteracted) return; // يعمل فقط أثناء تسجيل الدخول وبعد أول تفاعل
    dhikrPlay(dhikrKind(dhikrPrefs().mode));
  }, p.intervalMin * 60 * 1000);
}
// أول تفاعل من المستخدم: يفتح باب التشغيل الصوتي ويشغّل المحرك إن كان مفعّلاً
['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, () => {
  if (dhikrInteracted) return;
  dhikrInteracted = true;
  dhikrStart();
}, { passive: true }));
const dhikrToastEl = $('#dhikrToast');
if (dhikrToastEl) dhikrToastEl.addEventListener('click', () => dhikrToastEl.classList.add('hidden'));

// ---------------- ساعة الترويسة: التاريخ والوقت الآن (بتوقيت بلد الإعدادات) ----------------
function tickHeaderClock() {
  const el = document.getElementById('headerClock');
  if (!el) return;
  const now = new Date();
  el.textContent = `${fmtClockWeekday.format(now)} ${fmtRiyadhDate.format(now)} م · ${fmtClockHijri.format(now)} · 🕐 ${fmtClockTime.format(now)}`;
}
let headerClockTimer = null;
function startHeaderClock() {
  tickHeaderClock();
  if (!headerClockTimer) headerClockTimer = setInterval(tickHeaderClock, 1000);
}

// ---------------- البدء ----------------
async function startApp() {
  $('#loginScreen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  // جلسة قديمة بلا بيانات مستخدم محفوظة: اجلبها من الخادم (الدور من القاعدة)
  if (!ME && token()) {
    try { setME(await api('/api/me')); } catch (_) { /* api() يسجّل الخروج عند 401 */ }
  }
  applyRoleUI();
  dhikrStart();
  startHeaderClock();
  render();
}
if (token()) startApp();
