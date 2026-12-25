// Storage names and the backup format keep the app's first name (car-care), so older records and backups still work.
const $ = id => document.getElementById(id), KEY = 'car-care.data', CAR = 'car-care.current', ALERTED = 'car-care.alerted';
let data = { cars: [], items: [], logs: [] }, carId = null, locked = false, ready = null; // ready: a prepared backup file
const today = () => iso(new Date());
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2);
const fmt = s => toDate(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const num = n => n.toLocaleString();
const LABEL = { overdue: 'Overdue', soon: 'Due soon', ok: 'OK' };

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const k in props) k in n ? n[k] = props[k] : n.setAttribute(k, props[k]);
  n.append(...kids.filter(k => k != null && k !== false)); return n;
}
const button = (text, onclick, className = '') => el('button', { type: 'button', textContent: text, onclick, className });
function problem(t) { $('problem').textContent = t; $('problem').hidden = !t; }

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    data = { cars: [], items: [], logs: [] };
    if (raw) { const d = JSON.parse(raw); if (![d.cars, d.items, d.logs].every(Array.isArray)) throw 0; data = d; }
    carId = localStorage.getItem(CAR); locked = false;
  } catch { locked = true; problem('Your saved records could not be opened. Saving is turned off so nothing gets overwritten.'); }
}
// Changes are made on a copy, so a failed save leaves the screen and storage in step.
const photoIds = d => new Set([...d.items, ...d.logs].map(x => x.photo).filter(Boolean));
function change(fn) {
  if (locked) return false;
  const next = structuredClone(data); fn(next);
  try { localStorage.setItem(KEY, JSON.stringify(next)); }
  catch { problem('That could not be saved on this device.'); return false; }
  const keep = photoIds(next);
  for (const id of photoIds(data)) if (!keep.has(id)) photoDelete(id); // its record was deleted or its picture replaced
  data = next; ready = null; $('backup').textContent = 'Save backup';
  problem(''); draw(); return true;
}
function pickCar(id) { carId = id; localStorage.setItem(CAR, id); draw(); }

// Picture picker for a form. Nothing is stored until the form is saved.
function photoField(id) {
  let kept = id || null, fresh = null, turn = 0, busy = false;
  const img = el('img', { alt: 'Chosen picture', hidden: true }), file = el('input', { type: 'file', accept: 'image/*', hidden: true }),
    camera = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true }), note = el('p', { className: 'error', role: 'alert' });
  // Two buttons, because newer Android phones offer only the gallery for a plain picture input.
  const snap = button('Take photo', () => camera.click()), pick = button('Choose picture', () => file.click()), remove = button('Remove', () => { turn++; kept = fresh = null; busy = false; show(null); }, 'danger');
  const show = url => { img.hidden = !url; if (url) img.src = url; pick.textContent = 'Choose picture'; remove.hidden = !(kept || fresh); };
  show(null);
  if (kept) { const t = turn; thumbURL(kept).then(u => { if (t === turn) show(u); }); }
  file.onchange = camera.onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const t = ++turn; busy = true; note.textContent = ''; pick.textContent = 'Preparing…';
    try { const p = await shrinkPhoto(f); if (t !== turn) return; fresh = p; show(jpegURL(p.thumb)); }
    catch { if (t !== turn) return; note.textContent = 'That picture couldn’t be opened. Try another one.'; pick.textContent = 'Choose picture'; }
    busy = false;
  };
  return { node: el('div', { className: 'photo' }, 'Picture (optional)', el('div', {}, img, snap, pick, remove), file, camera, note), get kept() { return kept; }, get fresh() { return fresh; }, get busy() { return busy; } };
}
function thumb(id, text) {
  const img = el('img', { alt: '' });
  thumbURL(id).then(u => { if (u) img.src = u; });
  return el('button', { type: 'button', className: 'thumb', ariaLabel: 'View picture', onclick: e => { e.stopPropagation(); viewPhoto(id, text); } }, img);
}
async function viewPhoto(id, text) {
  const p = await photoGet(id).catch(() => null);
  if (!p) return alert('That picture couldn’t be found on this device.');
  const url = jpegURL(p.full);
  $('viewer-img').src = url; $('viewer-text').textContent = text;
  $('viewer').onclose = () => { $('viewer-img').removeAttribute('src'); URL.revokeObjectURL(url); };
  $('viewer').showModal();
}
$('viewer-close').onclick = () => $('viewer').close();

// Forms: fields are [key, label, input attributes]; save(values) returns an error message or nothing.
function form(title, fields, save, { intro, saveLabel = 'Save', extra = [], more = [], close = true, photo } = {}) {
  const pic = photo === undefined ? null : photoField(photo), go = el('button', { textContent: saveLabel, className: 'primary' });
  const inputs = {}, error = el('p', { className: 'error', role: 'alert' });
  const f = el('form', { noValidate: true }, el('h2', { textContent: title }), intro && el('p', { className: 'muted', textContent: intro }));
  for (const [key, label, attrs = {}] of fields) {
    const { tag = 'input', options, half, ...rest } = attrs, input = el(tag, rest);
    if (options) { input.append(...options.map(([v, t]) => el('option', { value: v, textContent: t }))); input.value = rest.value; }
    inputs[key] = input; f.append(el('label', { className: half ? 'half' : '' }, label, input));
  }
  if (pic) f.append(pic.node);
  f.append(error, el('div', { className: 'row' }, close && button('Close', () => $('dialog').close()), go), ...extra);
  f.onsubmit = async e => {
    e.preventDefault();
    if (go.disabled) return;
    if (pic?.busy) { error.textContent = 'The picture is still being prepared. Try again in a moment.'; return; }
    const v = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()]));
    if (!pic?.fresh) { error.textContent = save(v, pic?.kept) || ''; return; }
    // Once Save is tapped the entry is kept, even if the window is closed while the picture is stored.
    const id = newId(), saving = on => { go.disabled = f.inert = on; go.textContent = on ? 'Saving…' : saveLabel; };
    saving(true);
    try { await photoPut(id, pic.fresh); }
    catch { saving(false); if (!$('dialog').open) $('dialog').showModal(); error.textContent = 'The picture couldn’t be saved, so nothing was saved yet. Try again, or remove the picture.'; return; }
    saving(false);
    const failed = save(v, id);
    if (failed) { photoDelete(id); error.textContent = failed; if (!$('dialog').open) $('dialog').showModal(); }
  };
  $('dialog').replaceChildren(f, ...more);
  $('dialog').oncancel = close ? null : e => e.preventDefault();
  if (!$('dialog').open) $('dialog').showModal();
  $('dialog').scrollTop = 0;
}
const whole = (v, max = 2e6) => { const t = v.replace(/,/g, ''); return t === '' ? null : /^\d+$/.test(t) && +t <= max ? +t : NaN; };
const NUM = { inputMode: 'numeric', autocomplete: 'off' };

// "cars" holds everything being tracked: cars, homes (type "home") and custom categories (type "other").
// Buttons that move a tab right away, with the current order shown below them. "All" always stays first.
function orderButtons(id) {
  const order = el('p', { className: 'muted', role: 'status' }), at = list => list.findIndex(c => c.id === id);
  const move = step => {
    if (change(d => { const i = at(d.cars), j = i + step; if (d.cars[i] && d.cars[j]) [d.cars[i], d.cars[j]] = [d.cars[j], d.cars[i]]; })) show();
  };
  const left = button('← Move left', () => move(-1)), right = button('Move right →', () => move(1));
  const show = () => {
    const i = at(data.cars);
    left.disabled = i === 0; right.disabled = i === data.cars.length - 1;
    order.replaceChildren('Tab order: ', ...data.cars.flatMap((c, n) => [n ? ', ' : '', c.id === id ? el('b', { textContent: c.name }) : c.name]));
  };
  show(); return el('div', {}, el('h3', { textContent: 'Move this tab' }), el('div', { className: 'row' }, left, right), order);
}
function carForm(car, type = car?.type || 'car') {
  const miles = type === 'car', word = type === 'other' ? 'category' : type;
  form(`${car ? 'Edit' : 'Add a'} ${word}`, [
    ['name', 'Name', { value: car?.name || '', placeholder: { car: 'For example, Honda CR-V', home: 'For example, Mom’s house', other: 'For example, Garden, Pets or Health' }[type], maxLength: 60 }],
    ...(!miles ? [] : [['odo', 'Current mileage', { ...NUM, value: car?.odo ?? '' }],
      ['perMonth', 'About how many miles do you drive a month?', { ...NUM, value: car?.perMonth ?? 1000 }]]),
  ], v => {
    if (!v.name) return `Enter a name for the ${word}.`;
    const odo = !miles ? null : whole(v.odo), perMonth = !miles ? null : whole(v.perMonth, 20000);
    if (miles && (odo == null || isNaN(odo))) return 'Enter the current mileage as a whole number.';
    if (miles && !perMonth) return 'Enter the miles you drive a month. A rough guess is fine.';
    let id = car?.id || newId();
    if (!change(d => {
      if (!miles && car) d.cars.find(c => c.id === id).name = v.name;
      else if (type === 'home') id = addHome(d, v.name, newId);
      else if (type === 'other') d.cars.push({ id, type, name: v.name });
      else if (car) { const c = d.cars.find(c => c.id === id); if (c.odo !== odo) c.odoDate = today(); Object.assign(c, { name: v.name, odo, perMonth }); }
      else { d.cars.push({ id, name: v.name, odo, odoDate: today(), perMonth }); d.items.push(...STARTERS.map(s => ({ ...s, id: newId(), carId: id }))); }
    })) return 'That could not be saved.';
    pickCar(id); $('dialog').close();
  }, {
    intro: car || type === 'home' ? '' : miles ? 'The monthly miles are used to estimate when mileage-based service is due.' : 'It gets its own button at the top. You can then add any tasks you like to it.',
    extra: car ? [...(data.cars.length > 1 ? [orderButtons(car.id)] : []), el('div', { className: 'row' }, button(`Delete this ${word}`, () => {
      if (!confirm(`Delete ${car.name} and all of its records?`)) return;
      if (change(d => { d.cars = d.cars.filter(c => c.id !== car.id); d.items = d.items.filter(i => i.carId !== car.id); d.logs = d.logs.filter(l => l.carId !== car.id); })) { $('dialog').close(); pickCar('all'); }
    }, 'danger'))] : [],
  });
}
function chooseNew() {
  const pick = (text, note, type) => el('button', { type: 'button', className: 'item', onclick: () => carForm(null, type) }, el('span', {}, el('b', { textContent: text }), el('small', { textContent: note })));
  $('dialog').oncancel = null;
  $('dialog').replaceChildren(el('h2', { textContent: 'What would you like to add?' }), el('div', {},
    pick('Your own category', 'Starts empty, for anything you want to track', 'other'),
    pick('Another home', 'Comes with common household tasks', 'home'),
    pick('A car', 'Comes with common car tasks and mileage', 'car')), el('div', { className: 'row' }, button('Close', () => $('dialog').close())));
  if (!$('dialog').open) $('dialog').showModal();
}
function renameAll() {
  form(`Rename “${data.allName || 'All'}”`, [['name', 'Name', { value: data.allName || 'All', maxLength: 30 }]], v => {
    if (!change(d => { d.allName = v.name === 'All' ? '' : v.name; })) return 'That could not be saved.';
    $('dialog').close();
  }, { intro: 'This is the button that shows everything together. Leave it blank to go back to “All”.' });
}
function mileageForm(car) {
  form('Update mileage', [['odo', 'Current mileage', { ...NUM, value: car.odo }]], v => {
    const odo = whole(v.odo);
    if (odo == null || isNaN(odo)) return 'Enter the mileage as a whole number.';
    if (odo < car.odo && !confirm('That is lower than the saved mileage. Save it anyway?')) return;
    if (change(d => Object.assign(d.cars.find(c => c.id === car.id), { odo, odoDate: today() }))) $('dialog').close();
  });
}
function scheduleForm(item, car) {
  const expiry = item?.kind === 'expiry', [every, unit] = item ? periodOf(item) : ['', 'months'];
  form(item ? `Edit ${item.name}` : 'Add a task', [
    ['name', 'Name', { value: item?.name || '', maxLength: 60 }],
    ...(item ? [] : [['kind', 'Type', { tag: 'select', value: 'service', options: [['service', 'Repeats on a schedule'], ['expiry', 'Expiration date']] }]]),
    ...(expiry ? [['due', 'Expiration date', { type: 'date', value: item.due || '' }]] : []),
    ['every', expiry ? 'Usually renewed every' : 'Repeats every', { ...NUM, half: true, value: every, placeholder: 'Number' }],
    ['unit', 'Period', { tag: 'select', half: true, value: unit, options: (expiry ? ['months', 'years'] : ['days', 'weeks', 'months', 'years']).map(u => [u, u[0].toUpperCase() + u.slice(1)]) }],
    ...(expiry || !hasMiles(car) ? [] : [['miles', 'Or every how many miles? (whichever comes first)', { ...NUM, value: item?.miles || '' }]]),
    ['lead', 'Remind me how many days before?', { ...NUM, value: item?.lead ?? 14 }],
  ], (v, photo) => {
    const kind = item?.kind || v.kind, miles = kind === 'expiry' ? 0 : whole(v.miles ?? '') ?? 0, lead = whole(v.lead, 365) ?? 0, n = whole(v.every, 3650) ?? 0;
    const { months, days } = toPeriod(n, v.unit);
    if (!v.name) return 'Enter a name.';
    if ([miles, lead, n].some(isNaN)) return 'Use whole numbers, such as 6.';
    if (months > 240 || days > 7300) return 'The longest period is 20 years.';
    if (kind === 'expiry' && days) return 'Choose months or years for something that expires.';
    if (kind === 'service' && !miles && !n) return hasMiles(car) ? 'Enter how often it repeats, by time, miles or both.' : 'Enter how often it repeats.';
    if (v.due && !validDate(v.due)) return 'Enter a valid date.';
    const id = item?.id || newId();
    if (!change(d => {
      const next = { name: v.name, kind, miles, months, days, lead, photo: photo || undefined, ...(kind === 'expiry' ? { due: v.due ?? '' } : {}) };
      if (item) { Object.assign(d.items.find(i => i.id === id), next); for (const l of d.logs) if (l.itemId === id) l.name = v.name; } else d.items.push({ id, carId: car.id, ...next });
    })) return 'That could not be saved.';
    openItem(id);
  }, { photo: item?.photo || null, extra: item ? [el('div', { className: 'row' }, button('Delete this task', () => {
    if (confirm(`Delete ${item.name} and its history?`) && change(d => { d.items = d.items.filter(i => i.id !== item.id); d.logs = d.logs.filter(l => l.itemId !== item.id); })) $('dialog').close();
  }, 'danger'))] : [] });
}
function logForm(item, car, log) {
  const expiry = item.kind === 'expiry', base = item.due && item.due > today() ? item.due : today();
  form(log ? `Edit: ${log.name}` : expiry ? `Renewed: ${item.name}` : `Done: ${item.name}`, [
    ['date', expiry ? 'Date renewed' : 'Date done', { type: 'date', value: log?.date || today(), max: today() }],
    ...(expiry && !log ? [['newDue', 'New expiration date', { type: 'date', value: item.due ? addMonths(base === item.due ? item.due : today(), item.months || 12) : '' }]] : []),
    ...(expiry || !hasMiles(car) ? [] : [['miles', 'Mileage at the time', { ...NUM, value: log ? log.miles ?? '' : car.odo ?? '' }]]),
    ['cost', 'Cost (optional)', { inputMode: 'decimal', autocomplete: 'off', value: log?.cost ?? '' }],
    ['note', 'Notes (optional)', { tag: 'textarea', rows: 2, value: log?.note || '', placeholder: !car.type ? 'Shop, parts used…' : isHome(car) ? 'Company, filter model…' : '', maxLength: 1000 }],
  ], (v, photo) => {
    const miles = expiry || !hasMiles(car) ? null : whole(v.miles), money = v.cost.replace(/[$,]/g, ''), cost = money === '' ? null : /^\d+(\.\d{1,2})?$/.test(money) ? +money : NaN;
    if (!validDate(v.date) || v.date > today()) return 'Enter a date that isn’t in the future.';
    if (Number.isNaN(miles)) return 'Enter the mileage as a whole number.';
    if (!expiry && item.miles && miles == null) return 'Enter the mileage. A close guess is fine.';
    if (Number.isNaN(cost)) return 'Enter the cost as a number, such as 49.99.';
    if ('newDue' in v && (!validDate(v.newDue) || v.newDue <= v.date)) return 'Enter the new expiration date from your paperwork.';
    if (!change(d => {
      const it = d.items.find(i => i.id === item.id), c = d.cars.find(c => c.id === car.id);
      if (log) Object.assign(d.logs.find(l => l.id === log.id), { date: v.date, miles, cost, note: v.note, photo: photo || undefined });
      else {
        d.logs.push({ id: newId(), carId: car.id, itemId: item.id, name: item.name, date: v.date, miles, cost, note: v.note, ...(photo ? { photo } : {}), ...(v.newDue ? { newDue: v.newDue, oldDue: it.due || '' } : {}) });
        if (v.newDue) it.due = v.newDue;
      }
      if (miles != null && miles > c.odo && v.date >= c.odoDate) Object.assign(c, { odo: miles, odoDate: v.date });
    })) return 'That could not be saved.';
    if (log) $('dialog').close(); else openItem(item.id);
  }, { photo: log?.photo || null, extra: log ? [el('div', { className: 'row' }, button('Delete this record', () => {
    if (confirm('Delete this record?') && change(d => {
      const it = d.items.find(i => i.id === log.itemId);
      if (log.newDue && it?.due === log.newDue) it.due = log.oldDue; // undo the renewal too
      d.logs = d.logs.filter(l => l.id !== log.id);
    })) $('dialog').close();
  }, 'danger'))] : [] });
}

function describe(item, info) {
  if (item.kind === 'expiry') return info.due ? `${info.days < 0 ? 'Expired' : 'Expires'} ${fmt(info.due)}` : 'No expiration date yet';
  if (info.state === 'unset') return 'No record yet';
  const parts = [];
  if (info.milesReached) parts.push(`Was due at ${num(info.dueMiles)} miles`);
  else {
    if (info.due) parts.push(`${info.estimated ? 'Around ' : ''}${fmt(info.due)}`);
    if (info.dueMiles != null) parts.push(`${num(info.dueMiles)} miles`);
  }
  return parts.join(' or ') + (info.estimated && info.days < 0 ? '. Update your mileage to check.' : '');
}
async function shareFile(file) {
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] });
  const a = el('a', { href: URL.createObjectURL(file), download: file.name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const tryShare = async (file, done) => { try { await shareFile(file); done?.(); } catch (e) { if (e.name !== 'AbortError') alert('That didn’t work. Please try again.'); } };

function openItem(id) {
  const item = data.items.find(i => i.id === id), car = data.cars.find(c => c.id === item.carId), info = dueInfo(item, data.logs, car, today());
  if (info.state === 'unset' && !info.last) return item.kind === 'expiry' ? scheduleForm(item, car) : firstForm(item, car);
  const box = [el('h2', { textContent: item.name }), el('p', { className: 'muted', textContent: describe(item, info) })];
  if (info.last) box.push(el('p', { className: 'muted', textContent: `Last ${item.kind === 'expiry' ? 'renewed' : 'done'} ${fmt(info.last.date)}${info.last.miles != null ? ` at ${num(info.last.miles)} miles` : ''}` }));
  if (item.kind !== 'expiry') box.push(el('p', { className: 'muted', textContent: `Repeats ${repeatText(item)}` }));
  if (item.photo) box.push(thumb(item.photo, `${car.name}: ${item.name}`));
  box.push(el('div', { className: 'row' }, button(item.kind === 'expiry' ? 'I renewed it' : 'I did this', () => logForm(item, car), 'primary')));
  if (info.due) {
    const plan = reminderPlan(item, car, info, today(), fmt), set = item.remindedFor;
    const stale = set && Math.abs(daysBetween(set, info.due)) > (info.estimated ? 14 : 0);
    const mark = () => change(d => { d.items.find(i => i.id === id).remindedFor = info.due; });
    const note = el('p', { className: 'muted', textContent: !set ? 'No reminder added yet.' : stale ? `The due date has changed since you added a reminder for ${fmt(set)}. Add a new one and delete the old one from your calendar.` : `You added a reminder for ${fmt(set)}.` });
    box.push(el('h3', { textContent: 'Phone reminder' }), note,
      el('div', { className: 'row' },
        el('a', { className: 'button', href: googleURL(plan), target: '_blank', rel: 'noopener', textContent: 'Google Calendar', onclick: mark }),
        button('Calendar file', () => tryShare(new File([makeICS(plan, item, `${id}-${info.due}`)], 'reminder.ics', { type: 'text/calendar' }), mark))),
      el('p', { className: 'muted', textContent: `Google Calendar reminds you on ${fmt(plan.first)}. The calendar file is for Apple Calendar, Samsung Calendar and similar apps.` }));
  }
  box.push(el('div', { className: 'row' }, button(item.kind === 'expiry' ? 'Change date or name' : 'Change schedule or name', () => scheduleForm(item, car)), button('Close', () => $('dialog').close())));
  $('dialog').oncancel = null; $('dialog').replaceChildren(...box);
  if (!$('dialog').open) $('dialog').showModal();
  $('dialog').scrollTop = 0;
}
function firstForm(item, car) {
  logForm(item, car);
  $('dialog').querySelector('h2').textContent = item.name;
  $('dialog').querySelector('h2').after(el('p', { className: 'muted', textContent: `When was this last done? A close guess is fine. It’s set to repeat ${repeatText(item)}.` }));
  $('dialog').querySelector('form').append(el('div', { className: 'row' }, button('Change schedule or name', () => scheduleForm(item, car))));
}

// Everything overdue or due soon, in every category, most urgent first.
function needsAttention() {
  const t = today(), rank = { overdue: 0, soon: 1 };
  return data.items.map(item => { const car = data.cars.find(c => c.id === item.carId); return { item, car, info: dueInfo(item, data.logs, car, t) }; })
    .filter(x => x.info.state in rank).sort((a, b) => rank[a.info.state] - rank[b.info.state] || a.info.due.localeCompare(b.info.due));
}
function countText(list) {
  const late = list.filter(x => x.info.state === 'overdue').length, soon = list.length - late;
  return [late && `${late} overdue`, soon && `${soon} due soon`].filter(Boolean).join(', ');
}
const stateTag = (item, info) => el('span', { className: `tag ${info.state}`, textContent: item.kind === 'expiry' && info.state === 'overdue' ? 'Expired' : LABEL[info.state] });
function showAlert() {
  const list = needsAttention();
  if (!list.length) return;
  $('dialog').oncancel = null;
  $('dialog').replaceChildren(el('h2', { textContent: countText(list) }), el('p', { className: 'muted', textContent: 'Tap one to mark it done or add a reminder.' }),
    el('div', {}, ...list.map(({ item, car, info }) => el('button', { type: 'button', className: 'item', onclick: () => openItem(item.id) },
      el('span', {}, el('b', { textContent: item.name }), el('small', { textContent: car.name }), el('small', { textContent: describe(item, info) })), stateTag(item, info)))),
    el('div', { className: 'row' }, button('OK', () => $('dialog').close(), 'primary')));
  if (!$('dialog').open) $('dialog').showModal();
  $('dialog').scrollTop = 0;
}
// Pops up the first time the app is opened each day. The bar at the top stays until everything is done.
function dailyAlert() {
  if ($('dialog').open || $('viewer').open || !needsAttention().length) return;
  try {
    if (localStorage.getItem(ALERTED) === today()) return;
    localStorage.setItem(ALERTED, today());
  } catch { return; }
  showAlert();
}
$('alert').onclick = showAlert;

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
// Tasks that aren't set up yet. Choosing one opens it, then the list goes back to its first line.
function taskPicker(items) {
  const list = el('select', { onchange: () => { const id = list.value; list.value = ''; if (id) openItem(id); } },
    el('option', { value: '', textContent: 'Choose a task…' }), ...items.map(i => el('option', { value: i.id, textContent: i.name })));
  return el('label', {}, 'Task', list);
}

function draw() {
  const urgent = needsAttention();
  $('alert').hidden = !urgent.length;
  $('alert').className = `alert-bar ${urgent.some(x => x.info.state === 'overdue') ? 'overdue' : 'soon'}`;
  $('alert').replaceChildren(el('span', { textContent: countText(urgent) }), el('span', { textContent: 'See list' }));
  const car = data.cars.find(c => c.id === carId) || null, today_ = today(); // null means the All view
  const tab = (id, name, on) => { const b = button(name, () => pickCar(id), on ? 'primary' : ''); b.setAttribute('aria-pressed', on); return b; };
  $('cars').replaceChildren(tab('all', data.allName || 'All', !car), ...data.cars.map(c => tab(c.id, c.name, c === car)), button('+ Add', chooseNew, 'add'));
  const owner = id => data.cars.find(c => c.id === id);
  const all = data.items.filter(i => !car || i.carId === car.id).map(item => ({ item, info: dueInfo(item, data.logs, owner(item.carId), today_) }));
  const rank = { overdue: 0, soon: 1, ok: 2 }, set = all.filter(x => x.info.state !== 'unset')
    .sort((a, b) => rank[a.info.state] - rank[b.info.state] || (a.info.due || '9999').localeCompare(b.info.due || '9999'));

  if (!car) {
    $('car').replaceChildren(el('h1', { textContent: data.allName || 'Care Log' }),
      el('p', { className: 'muted', textContent: !set.length ? 'Tap a name above to set up its tasks, or tap + Add for a car or your own category.' : urgent.length ? 'Everything you track, most urgent first.' : 'Nothing is due soon.' }),
      el('div', { className: 'row' }, button(`Rename “${data.allName || 'All'}”`, renameAll)));
  } else {
    $('car').replaceChildren(el('h1', { textContent: car.name }),
      !hasMiles(car) ? '' : el('div', { className: 'odo' }, el('div', {}, el('b', { textContent: `${num(car.odo)} mi` }), el('div', { className: 'muted', textContent: `Updated ${fmt(car.odoDate)}` })), button('Update mileage', () => mileageForm(car))),
      el('div', { className: 'row' }, button(!hasMiles(car) ? 'Rename or delete' : 'Rename or edit', () => carForm(car))));
  }
  $('due').replaceChildren(...(set.length ? set.map(({ item, info }) => el('button', { type: 'button', className: 'item', onclick: () => openItem(item.id) },
    el('span', {}, el('b', { textContent: item.name }), !car && el('small', { textContent: owner(item.carId).name }), el('small', { textContent: describe(item, info) })),
    stateTag(item, info)))
    : [el('p', { className: 'empty', textContent: car ? 'Nothing here yet. Set up a task below.' : 'Nothing here yet.' })]));
  $('unset-card').hidden = !car;
  const unset = all.filter(x => x.info.state === 'unset');
  $('unset').replaceChildren(...(unset.length ? [taskPicker(unset.map(x => x.item).sort(byName))] : [el('p', { className: 'empty', textContent: car && !all.length ? 'No tasks yet. Add your first one below.' : 'Everything is set up.' })]));
  const logs = data.logs.filter(l => !car || l.carId === car.id).sort(newest), miles = car && hasMiles(car);
  $('history').replaceChildren(logs.length ? el('table', { className: miles ? 'miles' : '' }, el('thead', {}, el('tr', {}, ...['Date', 'Task', ...(miles ? ['Miles'] : []), 'Cost and notes'].map(t => el('th', { scope: 'col', textContent: t })))),
    el('tbody', {}, ...logs.map(l => el('tr', { onclick: () => logForm(data.items.find(i => i.id === l.itemId), owner(l.carId), l) },
      el('td', { textContent: fmt(l.date) }), el('td', {}, el('button', { type: 'button', textContent: l.name }), !car && el('small', { textContent: owner(l.carId).name })), miles && el('td', { textContent: l.miles != null ? num(l.miles) : '–' }),
      el('td', {}, l.cost != null ? `$${l.cost.toFixed(2)}` : '', l.note ? el('small', { textContent: l.note }) : null, l.photo && thumb(l.photo, `${l.name}, ${fmt(l.date)}${l.cost != null ? `, $${l.cost.toFixed(2)}` : ''}${l.note ? '\n' + l.note : ''}`))))))
    : el('p', { className: 'empty', textContent: 'Completed tasks will be listed here. Tap a record to edit it.' }));
}
$('add-item').onclick = () => scheduleForm(null, data.cars.find(c => c.id === carId));
// Phones only open the share menu right after a tap. If preparing took too long, a second tap saves the file.
async function makeBackup() {
  const parts = [JSON.stringify({ format: 'car-care-backup', ...data }).slice(0, -1), ',"pictures":{']; let n = 0, missing = 0;
  for (const id of photoIds(data)) {
    const p = await photoGet(id);
    if (!p) { missing++; continue; }
    parts.push(new Blob([(n++ ? ',' : '') + JSON.stringify(id) + ':' + JSON.stringify({ full: await toBase64(p.full), thumb: await toBase64(p.thumb) })]));
  }
  return { missing, file: new File([...parts, '}}'], `care-log-backup-${today()}.txt`, { type: 'text/plain' }) };
}
$('backup').onclick = async () => {
  const b = $('backup');
  try {
    if (!ready) { b.disabled = true; b.textContent = 'Preparing…'; ready = await makeBackup(); }
    b.disabled = false; b.textContent = 'Save backup file';
    const { file, missing } = ready;
    await shareFile(file);
    ready = null; b.textContent = 'Save backup';
    if (missing) alert(`${missing} picture(s) couldn’t be found and aren’t in this backup.`);
  } catch (e) {
    b.disabled = false;
    if (e.name === 'NotAllowedError' && ready) return alert('Your backup is ready. Tap “Save backup file” to save it.');
    ready = null; b.textContent = 'Save backup';
    if (e.name !== 'AbortError') alert('The backup didn’t work. Please try again.');
  }
};
async function restore(text) {
  const next = upgrade(readBackup(text), newId), pictures = JSON.parse(text).pictures || {}, had = photoIds(data), added = [];
  if (data.cars.length && !confirm('Replace everything in the app with this backup?')) return;
  const undo = () => added.forEach(id => { if (!had.has(id)) photoDelete(id); });
  try {
    for (const id of photoIds(next)) {
      if (Object.hasOwn(pictures, id)) { await photoPut(id, { full: fromBase64(pictures[id].full), thumb: fromBase64(pictures[id].thumb) }); added.push(id); thumbs.delete(id); }
      else if (!await photoGet(id)) for (const x of [...next.items, ...next.logs]) if (x.photo === id) delete x.photo;
    }
  } catch { undo(); throw new Error('The pictures couldn’t be restored, so your records were not changed.'); }
  if (!change(d => Object.assign(d, next))) { undo(); return; }
  return `Backup restored with ${next.logs.length} record(s) and ${photoIds(next).size} picture(s).`;
}
$('csv').onclick = () => tryShare(new File([toCSV(data)], `care-log-history-${today()}.csv`, { type: 'text/csv' }));
$('restore').onclick = () => $('file').click();
$('file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { const msg = await restore(await f.text()); if (msg) alert(msg); } catch (err) { alert(err.message); }
};
load();
if (!locked && !(data.version >= 2)) change(d => upgrade(d, newId));
draw(); dailyAlert();
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('dialog').open) { draw(); dailyAlert(); } });
addEventListener('storage', () => { load(); draw(); });
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
