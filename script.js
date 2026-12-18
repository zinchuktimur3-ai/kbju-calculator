/* КБЖУ Калькулятор — расчёты и интерфейс калькулятора.
   Разделы: 1 помощники · 2 формулы · 3 валидация · 4 отрисовка · 5 хранение · 6 события.
   Справочники — в data.js, дневник веса — в weight.js */
'use strict';

/* ================== 1. Общие помощники (используются и в weight.js) ================== */
const $ = (selector, root = document) => root.querySelector(selector);
const roundTo = (n, step) => Math.round(n / step) * step;
const fmt = (n, digits = 0) =>
  Number(n).toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const parseNumber = (s) => Number(String(s).replace(',', '.').replace(/\s/g, ''));
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const signedPercent = (x) => (x === 0 ? '0%' : `${x > 0 ? '+' : '−'}${Math.round(Math.abs(x) * 100)}%`);

/* localStorage бывает недоступен (приватный режим, песочница) — поэтому try/catch */
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* игнорируем */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* игнорируем */ } },
};

/** Всплывающее уведомление; можно передать кнопку действия (например «Вернуть») */
function showToast(text, action = null) {
  const toast = $('#toast');
  const btn = $('#toast-action');
  $('#toast-text').textContent = text;
  btn.hidden = !action;
  btn.onclick = null;
  if (action) {
    btn.textContent = action.label;
    btn.onclick = () => { action.onClick(); toast.classList.remove('is-visible'); };
  }
  toast.classList.add('is-visible');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove('is-visible'), action ? 5000 : 2400);
}

/** Плавно «докручивает» число от текущего значения до нового */
function animateNumber(el, target, digits = 0) {
  cancelAnimationFrame(el._raf);
  const from = Number(el.dataset.value) || 0;
  el.dataset.value = target;
  if (prefersReducedMotion()) { el.textContent = fmt(target, digits); return; }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / 900);
    el.textContent = fmt(from + (target - from) * easeOutCubic(t), digits);
    if (t < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}

/* ================== 2. Формулы ================== */

/** Базовый обмен веществ (BMR) по формуле Миффлина — Сан-Жеора, ккал */
function calcBMR(sex, weight, height, age) {
  const base = 10 * weight + 6.25 * height - 5 * age;
  return sex === 'male' ? base + 5 : base - 161;
}

/** Суточный расход энергии (TDEE) = BMR × коэффициент активности */
const calcTDEE = (bmr, activityFactor) => bmr * activityFactor;

/** Целевые калории с поправкой на цель и защитой от слишком низких значений */
function calcTargetCalories(tdee, goal, sex) {
  const raw = tdee * (1 + goal.adjust);
  const min = MIN_CALORIES[sex];
  const clamped = raw < min;
  return { calories: roundTo(clamped ? min : raw, 10), raw: Math.round(raw), min, clamped };
}

/**
 * Белки, жиры, углеводы в граммах.
 * Белок — по цели, жиры — 0.9 г/кг (при нехватке калорий снижаются, но не ниже 0.7 г/кг),
 * углеводы — все оставшиеся калории.
 */
function calcMacros(calories, weight, goal) {
  const protein = weight * goal.proteinPerKg;
  const kcalAfterProtein = calories - protein * KCAL_PER_GRAM.protein;

  let fat = weight * FAT_PER_KG;
  let fatReduced = false;
  if (kcalAfterProtein - fat * KCAL_PER_GRAM.fat < 0) {
    fat = Math.max(weight * FAT_MIN_PER_KG, kcalAfterProtein / KCAL_PER_GRAM.fat);
    fatReduced = true;
  }
  const carbs = Math.max(0, (kcalAfterProtein - fat * KCAL_PER_GRAM.fat) / KCAL_PER_GRAM.carbs);
  return {
    protein: Math.round(protein), fat: Math.round(fat), carbs: Math.round(carbs),
    fatReduced, carbsZero: Math.round(carbs) === 0,
  };
}

/** Доля каждого макронутриента в калориях, % (сумма всегда 100) */
function calcMacroPercents({ protein, fat, carbs }) {
  const p = protein * KCAL_PER_GRAM.protein;
  const f = fat * KCAL_PER_GRAM.fat;
  const c = carbs * KCAL_PER_GRAM.carbs;
  const total = p + f + c || 1;
  const pp = Math.round((p / total) * 100);
  const fp = Math.round((f / total) * 100);
  return { protein: pp, fat: fp, carbs: Math.max(0, 100 - pp - fp) };
}

/** Индекс массы тела = вес / рост² (рост в метрах) */
function calcBMI(weight, heightCm) {
  const m = heightCm / 100;
  return weight / (m * m);
}

const getBMICategory = (bmi) => BMI_CATEGORIES.find((c) => bmi < c.max);

/** Делит дневные КБЖУ по приёмам пищи (25 / 35 / 30 / 10 %) */
function splitIntoMeals(calories, macros) {
  return MEALS.map((meal) => ({
    ...meal,
    calories: Math.round(calories * meal.share),
    protein: Math.round(macros.protein * meal.share),
    fat: Math.round(macros.fat * meal.share),
    carbs: Math.round(macros.carbs * meal.share),
  }));
}

/** Собирает предупреждения для пользователя */
function collectWarnings(target, macros, sex) {
  const warnings = [];
  if (target.clamped) {
    warnings.push(`Расчётная калорийность (${fmt(target.raw)} ккал) ниже безопасного минимума, поэтому она поднята до ${fmt(target.min)} ккал для ${sex === 'male' ? 'мужчин' : 'женщин'}. Сильный дефицит без контроля врача не рекомендуется.`);
  }
  if (macros.fatReduced && !macros.carbsZero) {
    warnings.push('Калорий мало, поэтому жиры снижены ближе к минимуму (0,7 г/кг).');
  }
  if (macros.carbsZero) {
    warnings.push('Белки и жиры занимают всю калорийность — на углеводы не остаётся. Проверьте данные или обратитесь к специалисту.');
  }
  return warnings;
}

/** Главный расчёт: из проверенных данных формы — полный результат */
function calculateAll(data) {
  const goal = GOALS[data.goal];
  const bmr = calcBMR(data.sex, data.weight, data.height, data.age);
  const tdee = calcTDEE(bmr, data.activity);
  const target = calcTargetCalories(tdee, goal, data.sex);
  const macros = calcMacros(target.calories, data.weight, goal);
  const bmiValue = calcBMI(data.weight, data.height);
  return {
    input: data, goal, bmr: Math.round(bmr), tdee: Math.round(tdee), target, macros,
    percents: calcMacroPercents(macros),
    bmi: { value: bmiValue, ...getBMICategory(bmiValue) },
    meals: splitIntoMeals(target.calories, macros),
    warnings: collectWarnings(target, macros, data.sex),
  };
}

/* ================== 3. Валидация ================== */

/** Проверяет «сырые» значения формы. Возвращает числа и тексты ошибок по полям. */
function validateInput(raw) {
  const errors = {};
  const data = {
    sex: raw.sex === 'female' ? 'female' : 'male',
    activity: ACTIVITY_VALUES.includes(Number(raw.activity)) ? Number(raw.activity) : 1.2,
    goal: Object.hasOwn(GOALS, raw.goal) ? raw.goal : 'maintain',
  };
  for (const [field, rule] of Object.entries(LIMITS)) {
    const value = String(raw[field] ?? '').trim();
    const num = parseNumber(value);
    if (value === '') errors[field] = `Укажите ${rule.accusative}`;
    else if (!Number.isFinite(num)) errors[field] = `Введите число, например ${rule.example}`;
    else if (num < rule.min || num > rule.max) errors[field] = `${rule.label}: от ${rule.min} до ${rule.max} ${rule.unit}`;
    else if (rule.integer && !Number.isInteger(num)) errors[field] = `${rule.label} — целое число`;
    else data[field] = num;
  }
  return { data, errors, isValid: Object.keys(errors).length === 0 };
}

/* ================== 4. Отрисовка ================== */
const els = {
  form: $('#calc-form'), goals: $('#goals'), results: $('#results'), placeholder: $('#placeholder'),
  warnings: $('#warnings'), summary: $('#summary-line'), goalBadge: $('#goal-badge'),
  kcal: $('#kcal-value'), bmrChip: $('#bmr-chip'), tdeeChip: $('#tdee-chip'), bmiChip: $('#bmi-chip'),
  chart: $('#macro-chart'), donutRatio: $('#donut-ratio'),
  bmiValue: $('#bmi-value'), bmiCategory: $('#bmi-category'), bmiMarker: $('#bmi-marker'), bmiNote: $('#bmi-note'),
  meals: $('#meals'), tips: $('#tips'), tipsTitle: $('#tips-title'),
  resetBtn: $('#reset-btn'), copyBtn: $('#copy-btn'),
};
let lastResult = null;

/** Карточки целей из справочника GOALS */
function renderGoalCards() {
  els.goals.innerHTML = Object.entries(GOALS).map(([id, g]) => `
    <label class="goal">
      <input type="radio" name="goal" value="${id}" ${id === 'maintain' ? 'checked' : ''}>
      <span class="goal__body"><span class="goal__title">${g.title}</span><span class="goal__note">${g.note}</span></span>
    </label>`).join('');
}

/** Кольцевая диаграмма БЖУ на чистом canvas (с анимацией) */
function drawMacroChart(canvas, macros, animate = true) {
  cancelAnimationFrame(canvas._raf);
  const size = canvas.clientWidth;
  if (!size) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const segments = ['protein', 'fat', 'carbs'].map((key) => ({
    kcal: macros[key] * KCAL_PER_GRAM[key], color: cssVar(`--${key}`),
  }));
  const total = segments.reduce((sum, s) => sum + s.kcal, 0) || 1;
  const c = size / 2;
  const lineWidth = size * 0.12;
  const radius = c - lineWidth / 2 - 4;
  const gap = segments.filter((s) => s.kcal > 0).length > 1 ? 0.06 : 0;
  const duration = animate && !prefersReducedMotion() ? 1000 : 0;
  const start = performance.now();

  const frame = (now) => {
    const t = duration ? Math.min(1, (now - start) / duration) : 1;
    const progress = easeOutCubic(t);
    ctx.clearRect(0, 0, size, size);
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.05)';
    ctx.arc(c, c, radius, 0, Math.PI * 2);
    ctx.stroke();

    let angle = -Math.PI / 2;
    for (const seg of segments) {
      const sweep = (seg.kcal / total) * Math.PI * 2 * progress;
      if (sweep > gap + 0.02) {
        ctx.beginPath();
        ctx.strokeStyle = seg.color;
        ctx.shadowColor = seg.color;
        ctx.shadowBlur = 14;
        // round-cap выступает за дугу, поэтому сокращаем её на толщину линии
        const capAngle = lineWidth / 2 / radius;
        ctx.arc(c, c, radius, angle + gap / 2 + capAngle, angle + sweep - gap / 2 - capAngle);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      angle += sweep;
    }
    if (t < 1) canvas._raf = requestAnimationFrame(frame);
  };
  canvas._raf = requestAnimationFrame(frame);
}

/** Выводит весь результат на страницу */
function renderResults(r, { replay = true } = {}) {
  lastResult = r;
  const { macros, percents, input } = r;
  els.placeholder.hidden = true;
  els.results.hidden = false;

  els.warnings.hidden = r.warnings.length === 0;
  els.warnings.innerHTML = r.warnings
    .map((w) => `<p><svg class="icon"><use href="#i-alert"/></svg><span>${w}</span></p>`).join('');

  const activity = els.form.elements.activity.selectedOptions[0].textContent.split(/[:(]/)[0].trim();
  els.summary.textContent = `${input.sex === 'male' ? 'Мужчина' : 'Женщина'} · ${input.age} лет · ${fmt(input.height, input.height % 1 ? 1 : 0)} см · ${fmt(input.weight, input.weight % 1 ? 1 : 0)} кг · ${activity.toLowerCase()}`;
  els.goalBadge.textContent = r.target.clamped
    ? `${r.goal.title} · поднято до минимума`
    : `${r.goal.title} · ${r.goal.adjust === 0 ? 'без изменений' : signedPercent(r.goal.adjust)}`;

  // Главная цифра и чипы
  animateNumber(els.kcal, r.target.calories);
  els.bmrChip.textContent = fmt(r.bmr);
  els.tdeeChip.textContent = fmt(r.tdee);
  els.bmiChip.textContent = fmt(r.bmi.value, 1);

  // Карточки макронутриентов
  const maxPct = Math.max(percents.protein, percents.fat, percents.carbs) || 1;
  for (const key of ['protein', 'fat', 'carbs']) {
    animateNumber($(`#${key}-value`), macros[key]);
    $(`#${key}-pct`).textContent = `${percents[key]}%`;
    $(`#${key}-hint`).textContent = `${fmt(macros[key] / input.weight, 1)} г на кг · ${fmt(macros[key] * KCAL_PER_GRAM[key])} ккал`;
    $(`#${key}-bar`).style.width = `${(percents[key] / maxPct) * 100}%`;
  }

  // Диаграмма
  els.donutRatio.textContent = `${percents.protein}/${percents.fat}/${percents.carbs}`;
  drawMacroChart(els.chart, macros, replay);

  // ИМТ
  animateNumber(els.bmiValue, Number(r.bmi.value.toFixed(1)), 1);
  els.bmiCategory.textContent = r.bmi.label;
  els.bmiCategory.style.setProperty('--bmi', r.bmi.color);
  const pos = (r.bmi.value - BMI_SCALE.min) / (BMI_SCALE.max - BMI_SCALE.min);
  els.bmiMarker.style.left = `${Math.min(1, Math.max(0, pos)) * 100}%`;
  els.bmiNote.textContent = input.age < 18
    ? 'Для подростков ИМТ оценивают по возрастным таблицам ВОЗ — категория здесь ориентировочная.'
    : 'ИМТ не учитывает соотношение мышц и жира — у спортсменов он может быть завышен.';

  // Меню на день
  els.meals.innerHTML = r.meals.map((m) => `
    <div class="meal">
      <div class="meal__head"><span class="meal__title">${m.title}</span><span class="meal__share">${Math.round(m.share * 100)}%</span></div>
      <p class="meal__kcal">${fmt(m.calories)}<small>ккал</small></p>
      <div class="meal__macros">
        <span class="mchip mchip--p">Б ${m.protein}</span><span class="mchip mchip--f">Ж ${m.fat}</span><span class="mchip mchip--c">У ${m.carbs}</span>
      </div>
      <ul class="meal__foods">${m.foods.map((f) => `<li>${f}</li>`).join('')}</ul>
    </div>`).join('');

  // Советы
  els.tipsTitle.textContent = `Советы: ${r.goal.short}`;
  els.tips.innerHTML = r.goal.tips.map((t) => `<li>${t}</li>`).join('');

  if (replay) replayRevealAnimation();
}

/** Перезапускает каскадную анимацию появления блоков */
function replayRevealAnimation() {
  const blocks = [...els.results.querySelectorAll('.reveal')].filter((el) => !el.hidden);
  blocks.forEach((el, i) => el.style.setProperty('--i', i));
  els.results.classList.remove('is-animating');
  void els.results.offsetWidth;   // форсируем reflow, чтобы анимация началась заново
  els.results.classList.add('is-animating');
}

/** Показывает/скрывает ошибки под полями */
function showErrors(errors) {
  for (const field of Object.keys(LIMITS)) {
    const input = els.form.elements[field];
    const message = errors[field] || '';
    input.closest('.input').classList.toggle('invalid', Boolean(message));
    input.setAttribute('aria-invalid', String(Boolean(message)));
    $(`#${field}-error`).textContent = message;
  }
}

/* ================== 5. Данные формы, хранение, копирование ================== */
function readForm() {
  const fd = new FormData(els.form);
  return {
    sex: fd.get('sex') || 'male',
    age: (fd.get('age') || '').trim(),
    height: (fd.get('height') || '').trim(),
    weight: (fd.get('weight') || '').trim(),
    activity: fd.get('activity') || '1.375',
    goal: fd.get('goal') || 'maintain',
  };
}

function fillForm(raw) {
  const f = els.form.elements;
  if (raw.sex) f.sex.value = raw.sex;
  ['age', 'height', 'weight'].forEach((k) => { f[k].value = raw[k] ?? ''; });
  if (ACTIVITY_VALUES.includes(Number(raw.activity))) f.activity.value = raw.activity;
  if (Object.hasOwn(GOALS, raw.goal)) f.goal.value = raw.goal;
}

/** Текстовая версия результата для копирования */
function buildResultText(r) {
  const { macros: m, percents: p } = r;
  const lines = [
    '🥗 КБЖУ Калькулятор — результат', '',
    `Параметры: ${els.summary.textContent}`,
    `Цель: ${r.goal.title} (${r.goal.note})`,
    `BMR: ${fmt(r.bmr)} ккал · TDEE: ${fmt(r.tdee)} ккал`, '',
    `🔥 Калории: ${fmt(r.target.calories)} ккал`,
    `🥩 Белки: ${m.protein} г (${p.protein}%)`,
    `🥑 Жиры: ${m.fat} г (${p.fat}%)`,
    `🍞 Углеводы: ${m.carbs} г (${p.carbs}%)`,
    `⚖️ ИМТ: ${fmt(r.bmi.value, 1)} — ${r.bmi.label}`, '',
    'Примерное меню на день:',
    ...r.meals.map((x) => `${x.emoji} ${x.title} (${Math.round(x.share * 100)}%): ${fmt(x.calories)} ккал — Б ${x.protein} г, Ж ${x.fat} г, У ${x.carbs} г`),
  ];
  if (r.warnings.length) lines.push('', ...r.warnings.map((w) => `⚠️ ${w}`));
  lines.push('', 'Это ориентировочный расчёт, не медицинская рекомендация. При заболеваниях проконсультируйтесь с врачом.');
  return lines.join('\n');
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Запасной вариант для старых браузеров и file://
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

/* ================== 6. События и навигация ================== */

/** Проверяет форму и, если всё верно, считает и показывает результат */
function calculateAndRender({ replay = true, scroll = true, focusError = true } = {}) {
  const raw = readForm();
  const { data, errors, isValid } = validateInput(raw);
  showErrors(errors);
  if (!isValid) {
    if (focusError) els.form.elements[Object.keys(errors)[0]].focus();
    return false;
  }
  store.set(STORAGE_KEY, raw);
  renderResults(calculateAll(data), { replay });
  if (scroll && window.innerWidth <= 860) {
    els.results.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }
  return true;
}

els.form.addEventListener('submit', (e) => { e.preventDefault(); calculateAndRender(); });

// Сохраняем ввод на лету и убираем ошибку у поля, которое правят
els.form.addEventListener('input', (e) => {
  store.set(STORAGE_KEY, readForm());
  const field = e.target.name;
  if (LIMITS[field]) {
    e.target.closest('.input').classList.remove('invalid');
    e.target.removeAttribute('aria-invalid');
    $(`#${field}-error`).textContent = '';
  }
});

// Смена пола / активности / цели сразу пересчитывает уже показанный результат
els.form.addEventListener('change', (e) => {
  if (!els.results.hidden && ['sex', 'activity', 'goal'].includes(e.target.name)) {
    calculateAndRender({ replay: false, scroll: false, focusError: false });
  }
});

els.resetBtn.addEventListener('click', () => {
  els.form.reset();
  els.form.elements.goal.value = 'maintain';
  showErrors({});
  store.remove(STORAGE_KEY);
  lastResult = null;
  els.results.hidden = true;
  els.results.classList.remove('is-animating');
  els.placeholder.hidden = false;
  document.querySelectorAll('[data-value]').forEach((el) => { el.dataset.value = 0; });
  els.form.elements.age.focus();
  showToast('Данные сброшены');
});

els.copyBtn.addEventListener('click', async () => {
  if (!lastResult) return;
  const ok = await copyToClipboard(buildResultText(lastResult));
  showToast(ok ? 'Результат скопирован' : 'Не удалось скопировать');
});

/** Подсветка активного раздела в навигации при прокрутке */
function updateActiveTab() {
  const line = window.innerHeight * 0.35;
  const sections = [['calc', $('#calc')], ['menu', $('#menu')], ['weight', $('#weight')]]
    .filter(([, el]) => el && el.offsetParent !== null);
  let active = 'calc';
  for (const [id, el] of sections) if (el.getBoundingClientRect().top <= line) active = id;
  if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) active = 'weight';
  document.querySelectorAll('[data-section]').forEach((a) => a.classList.toggle('is-active', a.dataset.section === active));
}
let scrollTicking = false;
window.addEventListener('scroll', () => {
  if (!scrollTicking) { scrollTicking = true; requestAnimationFrame(() => { updateActiveTab(); scrollTicking = false; }); }
}, { passive: true });

// «Меню» без расчёта ведёт к форме
document.querySelectorAll('[data-section="menu"]').forEach((a) => a.addEventListener('click', (e) => {
  if (!els.results.hidden) return;
  e.preventDefault();
  $('#calc').scrollIntoView({ behavior: 'smooth' });
  showToast('Сначала рассчитайте норму');
}));

// Перерисовываем диаграмму при изменении размера окна (без анимации)
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (lastResult) drawMacroChart(els.chart, lastResult.macros, false); }, 150);
});

/* ---------- Старт ---------- */
function init() {
  renderGoalCards();
  const saved = store.get(STORAGE_KEY);
  if (saved && typeof saved === 'object') {
    fillForm(saved);
    if (validateInput(saved).isValid) calculateAndRender({ scroll: false, focusError: false });
  }
  updateActiveTab();
}

init();
