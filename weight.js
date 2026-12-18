/* =========================================================
   КБЖУ Калькулятор — дневник веса
   Записи хранятся в localStorage: [{ date: 'ГГГГ-ММ-ДД', weight: 75.2 }]
   График — чистый canvas: точки взвешиваний + линия среднего за 7 дней
   ========================================================= */
'use strict';

const WEIGHT_KEY = 'kbju-calculator:weights';
const WEIGHT_GOAL_KEY = 'kbju-calculator:weight-goal';
const DAY_MS = 86400000;
const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_LONG = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/* ---------- Даты (локальное время, без сдвига часовых поясов) ---------- */
const pad2 = (n) => String(n).padStart(2, '0');
const toISODate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const fromISODate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dayTime = (s) => fromISODate(s).getTime();
const shortDate = (s) => { const d = fromISODate(s); return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`; };
const longDate = (s) => {
  const d = fromISODate(s);
  const year = d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS_LONG[d.getMonth()]}${year}`;
};
const kg = (n, digits = 1) => `${fmt(n, digits)} кг`;
const signedKg = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n), 1)}`;

/* ---------- Состояние ---------- */
const wEls = {
  canvas: $('#weight-chart'), tip: $('#weight-tip'), empty: $('#weight-empty'),
  form: $('#weight-form'), date: $('#w-date'), value: $('#w-value'), goal: $('#w-goal'), error: $('#w-error'),
  list: $('#weight-list'), start: $('#w-start'), now: $('#w-now'), change: $('#w-change'), left: $('#w-left'),
};
const W = { entries: loadEntries(), goal: null, range: '90', points: [], hover: -1 };

function loadEntries() {
  const raw = store.get(WEIGHT_KEY);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((e) => e && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && Number.isFinite(e.weight))
    .sort((a, b) => a.date.localeCompare(b.date));
}
const saveEntries = () => store.set(WEIGHT_KEY, W.entries);

/* ---------- Расчёты ---------- */

/** Скользящее среднее: для каждой записи — среднее всех записей за 7 дней до неё включительно */
function rollingAverage(entries, days = 7) {
  return entries.map((e, i) => {
    const t = dayTime(e.date);
    let sum = 0;
    let n = 0;
    for (let j = i; j >= 0 && t - dayTime(entries[j].date) < days * DAY_MS; j--) { sum += entries[j].weight; n++; }
    return sum / n;
  });
}

/** Записи выбранного периода (вместе со средним, посчитанным по всей истории) */
function visibleSeries() {
  const avg = rollingAverage(W.entries);
  const all = W.entries.map((e, i) => ({ ...e, avg: avg[i] }));
  if (W.range === 'all' || !all.length) return all;
  const from = dayTime(all.at(-1).date) - (Number(W.range) - 1) * DAY_MS;
  return all.filter((e) => dayTime(e.date) >= from);
}

/** «Красивый» шаг сетки для диапазона значений */
const niceStep = (span) => (span <= 2.5 ? 0.5 : span <= 6 ? 1 : span <= 14 ? 2 : span <= 30 ? 5 : 10);

/* ---------- График ---------- */
function drawWeightChart(animate = false) {
  const canvas = wEls.canvas;
  cancelAnimationFrame(canvas._raf);
  const series = visibleSeries();
  wEls.empty.hidden = series.length > 0;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  W.points = [];
  if (!series.length) return;

  const C = { accent: cssVar('--accent'), good: cssVar('--accent-2'), muted: cssVar('--muted'), bg: cssVar('--bg') };
  const L = 44, R = 14, T = 16, B = 30;
  const pw = w - L - R, ph = h - T - B;

  // Ось X — по времени; одну точку ставим в центр
  let t0 = dayTime(series[0].date), t1 = dayTime(series.at(-1).date);
  if (t0 === t1) { t0 -= 3 * DAY_MS; t1 += 3 * DAY_MS; }
  const X = (t) => L + ((t - t0) / (t1 - t0)) * pw;

  // Ось Y — по весам и средним; цель добавляем, если она недалеко от данных
  const values = series.flatMap((e) => [e.weight, e.avg]);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (W.goal && Math.abs(W.goal - mean) < 15) values.push(W.goal);
  const step = niceStep(Math.max(...values) - Math.min(...values));
  const yMin = Math.floor((Math.min(...values) - step * 0.4) / step) * step;
  const yMax = Math.ceil((Math.max(...values) + step * 0.4) / step) * step;
  const Y = (v) => T + (1 - (v - yMin) / (yMax - yMin)) * ph;
  const digits = step < 1 ? 1 : 0;

  W.points = series.map((e) => ({ x: X(dayTime(e.date)), y: Y(e.weight), ya: Y(e.avg), entry: e }));

  const drawStatic = () => {
    ctx.font = `600 11px ${cssVar('--font')}`;
    ctx.textBaseline = 'middle';
    // Горизонтальная сетка и подписи веса
    for (let v = yMin; v <= yMax + 1e-9; v += step) {
      ctx.fillStyle = 'rgba(241, 245, 249, 0.06)';
      ctx.fillRect(L, Math.round(Y(v)), pw, 1);
      ctx.fillStyle = C.muted;
      ctx.textAlign = 'right';
      ctx.fillText(fmt(v, digits), L - 10, Y(v));
    }
    // Подписи дат (до 6 штук)
    const labels = Math.min(6, Math.max(2, Math.floor(pw / 90)));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (let i = 0; i < labels; i++) {
      const t = t0 + ((t1 - t0) * i) / (labels - 1);
      const text = shortDate(toISODate(new Date(t)));
      const x = Math.min(w - ctx.measureText(text).width / 2 - 2, Math.max(L, X(t)));
      ctx.fillStyle = C.muted;
      ctx.fillText(text, x, h - 8);
    }
    // Линия цели
    if (W.goal && W.goal >= yMin && W.goal <= yMax) {
      const gy = Math.round(Y(W.goal)) + 0.5;
      ctx.save();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = C.good;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(L, gy); ctx.lineTo(L + pw, gy); ctx.stroke();
      ctx.restore();
      const text = `цель ${fmt(W.goal, W.goal % 1 ? 1 : 0)} кг`;
      ctx.font = `800 11px ${cssVar('--font')}`;
      const tw = ctx.measureText(text).width + 16;
      const ty = gy - 26 < T ? gy + 6 : gy - 26;
      ctx.fillStyle = 'rgba(52, 211, 153, 0.16)';
      ctx.beginPath(); ctx.roundRect(L + pw - tw, ty, tw, 20, 6); ctx.fill();
      ctx.fillStyle = C.good;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, L + pw - tw / 2, ty + 10);
    }
  };

  const drawSeries = (progress) => {
    const pts = W.points;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, L + pw * progress + 12, h);
    ctx.clip();
    if (pts.length > 1) {
      // Заливка под линией среднего
      const grad = ctx.createLinearGradient(0, T, 0, T + ph);
      grad.addColorStop(0, 'rgba(190, 242, 100, 0.28)');
      grad.addColorStop(1, 'rgba(190, 242, 100, 0)');
      ctx.beginPath();
      ctx.moveTo(pts[0].x, T + ph);
      pts.forEach((p) => ctx.lineTo(p.x, p.ya));
      ctx.lineTo(pts.at(-1).x, T + ph);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      // Линия среднего за 7 дней
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.ya) : ctx.moveTo(p.x, p.ya)));
      ctx.strokeStyle = C.accent;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(190, 242, 100, 0.6)';
      ctx.shadowBlur = 12;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    // Точки взвешиваний
    pts.forEach((p, i) => {
      const isLast = i === pts.length - 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, isLast ? 6 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = isLast ? C.accent : C.bg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = isLast ? 'rgba(190, 242, 100, 0.3)' : 'rgba(190, 242, 100, 0.75)';
      if (isLast) { ctx.lineWidth = 8; }
      ctx.stroke();
    });
    ctx.restore();
    // Выделение точки под курсором
    const hp = pts[W.hover];
    if (hp && progress === 1) {
      ctx.fillStyle = 'rgba(241, 245, 249, 0.12)';
      ctx.fillRect(Math.round(hp.x), T, 1, ph);
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = C.accent;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = C.bg;
      ctx.stroke();
    }
  };

  const duration = animate && !prefersReducedMotion() ? 900 : 0;
  const start = performance.now();
  const frame = (now) => {
    const t = duration ? Math.min(1, (now - start) / duration) : 1;
    ctx.clearRect(0, 0, w, h);
    drawStatic();
    drawSeries(easeOutCubic(t));
    if (t < 1) canvas._raf = requestAnimationFrame(frame);
  };
  frame(start);
}

/** Подсказка с весом при наведении / касании */
function handlePointer(e) {
  if (!W.points.length) return;
  const rect = wEls.canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  let best = 0;
  W.points.forEach((p, i) => { if (Math.abs(p.x - x) < Math.abs(W.points[best].x - x)) best = i; });
  if (best !== W.hover) { W.hover = best; drawWeightChart(false); }
  const p = W.points[best];
  wEls.tip.innerHTML = `<strong>${kg(p.entry.weight)}</strong><span>${longDate(p.entry.date)} · ср. ${fmt(p.entry.avg, 1)}</span>`;
  wEls.tip.hidden = false;
  const half = wEls.tip.offsetWidth / 2;
  wEls.tip.style.left = `${Math.min(rect.width - half, Math.max(half, p.x))}px`;
  wEls.tip.style.top = `${p.y}px`;
}
function hideTip() {
  wEls.tip.hidden = true;
  if (W.hover !== -1) { W.hover = -1; drawWeightChart(false); }
}

/* ---------- Статистика и список ---------- */
function renderWeightStats() {
  const list = W.entries;
  const setStat = (el, text, cls = '') => { el.textContent = text; el.className = cls; };
  if (!list.length) {
    [wEls.start, wEls.now, wEls.change].forEach((el) => setStat(el, '—'));
    setStat(wEls.left, W.goal ? kg(W.goal) : 'задайте', 'is-accent');
    return;
  }
  const start = list[0].weight;
  const now = list.at(-1).weight;
  const diff = now - start;
  setStat(wEls.start, kg(start));
  setStat(wEls.now, kg(now));
  // Изменение «хорошее», если вес движется к цели; без цели — нейтральное
  let cls = '';
  if (W.goal && diff !== 0) cls = Math.abs(now - W.goal) < Math.abs(start - W.goal) ? 'is-good' : 'is-bad';
  setStat(wEls.change, `${signedKg(diff)} кг`, cls);
  if (!W.goal) setStat(wEls.left, 'задайте', 'is-accent');
  else if (Math.abs(now - W.goal) < 0.05) setStat(wEls.left, 'достигнута', 'is-good');
  else setStat(wEls.left, kg(Math.abs(now - W.goal)), 'is-accent');
}

function renderWeightList() {
  const recent = W.entries.slice(-4).reverse();
  wEls.list.innerHTML = recent.map((e) => {
    const idx = W.entries.indexOf(e);
    const prev = W.entries[idx - 1];
    const d = prev ? e.weight - prev.weight : 0;
    const cls = d > 0 ? 'up' : d < 0 ? 'down' : '';
    return `<li>
      <time datetime="${e.date}">${shortDate(e.date)}</time>
      <b>${kg(e.weight)}</b>
      <span class="d ${cls}">${prev ? signedKg(d) : ''}</span>
      <button type="button" data-delete="${e.date}" aria-label="Удалить запись за ${longDate(e.date)}"><svg class="icon"><use href="#i-x"/></svg></button>
    </li>`;
  }).join('');
}

function renderWeight(animate = false) {
  renderWeightStats();
  renderWeightList();
  drawWeightChart(animate);
}

/* ---------- События ---------- */
function upsertEntry(date, weight) {
  const existing = W.entries.find((e) => e.date === date);
  if (existing) existing.weight = weight;
  else W.entries.push({ date, weight });
  W.entries.sort((a, b) => a.date.localeCompare(b.date));
  saveEntries();
  return Boolean(existing);
}

wEls.form.addEventListener('submit', (e) => {
  e.preventDefault();
  const date = wEls.date.value;
  const weight = parseNumber(wEls.value.value);
  let error = '';
  if (!date) error = 'Выберите дату';
  else if (date > toISODate(new Date())) error = 'Дата не может быть в будущем';
  else if (!wEls.value.value.trim()) error = 'Введите вес';
  else if (!Number.isFinite(weight) || weight < LIMITS.weight.min || weight > LIMITS.weight.max) error = `Вес: от ${LIMITS.weight.min} до ${LIMITS.weight.max} кг`;
  wEls.error.textContent = error;
  if (error) { (date ? wEls.value : wEls.date).focus(); return; }

  const value = Math.round(weight * 10) / 10;
  const updated = upsertEntry(date, value);
  wEls.value.value = '';
  renderWeight(true);

  // Если это самая свежая запись — предлагаем обновить расчёт КБЖУ
  const isLatest = W.entries.at(-1).date === date;
  const formWeight = parseNumber(els.form.elements.weight.value);
  const action = isLatest && lastResult && formWeight !== value
    ? { label: 'Обновить расчёт', onClick: () => { els.form.elements.weight.value = fmt(value, value % 1 ? 1 : 0); calculateAndRender({ scroll: false }); } }
    : null;
  showToast(updated ? `Запись за ${shortDate(date)} обновлена` : `Записано: ${kg(value)}`, action);
});

wEls.value.addEventListener('input', () => { wEls.error.textContent = ''; });

wEls.goal.addEventListener('change', () => {
  const raw = wEls.goal.value.trim();
  const goal = parseNumber(raw);
  if (raw && (!Number.isFinite(goal) || goal < LIMITS.weight.min || goal > LIMITS.weight.max)) {
    wEls.error.textContent = `Цель: от ${LIMITS.weight.min} до ${LIMITS.weight.max} кг`;
    return;
  }
  wEls.error.textContent = '';
  W.goal = raw ? Math.round(goal * 10) / 10 : null;
  if (W.goal) store.set(WEIGHT_GOAL_KEY, W.goal); else store.remove(WEIGHT_GOAL_KEY);
  renderWeight(false);
});

wEls.list.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-delete]');
  if (!btn) return;
  const date = btn.dataset.delete;
  const removed = W.entries.find((x) => x.date === date);
  W.entries = W.entries.filter((x) => x.date !== date);
  saveEntries();
  renderWeight(false);
  showToast(`Запись за ${shortDate(date)} удалена`, {
    label: 'Вернуть',
    onClick: () => { upsertEntry(removed.date, removed.weight); renderWeight(false); },
  });
});

document.querySelectorAll('.range button').forEach((btn) => btn.addEventListener('click', () => {
  W.range = btn.dataset.range;
  document.querySelectorAll('.range button').forEach((b) => b.classList.toggle('is-active', b === btn));
  W.hover = -1;
  drawWeightChart(true);
}));

wEls.canvas.addEventListener('pointermove', handlePointer);
wEls.canvas.addEventListener('pointerdown', handlePointer);
wEls.canvas.addEventListener('pointerleave', hideTip);

// Перерисовка при изменении размера блока графика
new ResizeObserver(() => drawWeightChart(false)).observe(wEls.canvas);

/* ---------- Старт ---------- */
(function initWeight() {
  const today = toISODate(new Date());
  wEls.date.value = today;
  wEls.date.max = today;
  const goal = store.get(WEIGHT_GOAL_KEY);
  if (Number.isFinite(goal)) { W.goal = goal; wEls.goal.value = fmt(goal, goal % 1 ? 1 : 0); }
  renderWeight(true);
})();
