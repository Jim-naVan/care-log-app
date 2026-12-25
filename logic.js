// Pure date, schedule and file logic. Dates are "YYYY-MM-DD" text in local time.
const p2 = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const validDate = s => typeof s === 'string' && /^(19|20)\d\d-\d\d-\d\d$/.test(s) && iso(toDate(s)) === s;
const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); };
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number), last = new Date(y, m + n, 0).getDate();
  return iso(new Date(y, m - 1 + n, Math.min(d, last), 12));
}

const STARTERS = [
  ['Oil and filter change', 5000, 6], ['Tire rotation', 5000, 6], ['Engine air filter', 15000, 12], ['Cabin air filter', 15000, 12],
  ['Brake inspection', 12000, 12], ['Brake pads', 40000, 0], ['Brake fluid', 0, 36], ['Wiper blades', 0, 12], ['Battery', 0, 48],
  ['Coolant', 60000, 60], ['Transmission fluid', 60000, 0], ['Spark plugs', 60000, 0],
].map(([name, miles, months]) => ({ name, kind: 'service', miles, months, lead: 14 }))
  .concat(['Registration', 'State inspection', 'Insurance'].map(name => ({ name, kind: 'expiry', miles: 0, months: 12, lead: 30, due: '' })));

const HOME_STARTERS = [
  ['Water filter', 6], ['Refrigerator water filter', 6], ['Septic or sewer cleaning', 36], ['Heating and AC filter', 3], ['Heating service', 12], ['AC service', 12],
  ['Water heater flush', 12], ['Smoke and CO alarm batteries', 12], ['Gutter cleaning', 6], ['Dryer vent cleaning', 12], ['Chimney cleaning', 12], ['Pest control', 3],
].map(([name, months]) => ({ name, kind: 'service', miles: 0, months, lead: 14 }))
  .concat([{ name: 'Home insurance', kind: 'expiry', miles: 0, months: 12, lead: 30, due: '' }]);
const isHome = c => c.type === 'home';
const hasMiles = c => !c.type || c.type === 'car'; // homes and custom categories (type "other") have no mileage
function addHome(d, name, newId) {
  const id = newId();
  d.cars.push({ id, type: 'home', name });
  d.items.push(...HOME_STARTERS.map(s => ({ ...s, id: newId(), carId: id })));
  return id;
}
// Data from before household tasks existed gets a Home section once. Nothing else is touched.
function upgrade(d, newId) {
  if (!(d.version >= 2)) { if (!d.cars.some(isHome)) addHome(d, 'Home', newId); d.version = 2; }
  return d;
}
// A task repeated every few days must not count as "due soon" the moment it is done.
const leadOf = item => {
  const every = item.kind === 'service' ? Math.min(item.days || Infinity, item.months ? item.months * 30 : Infinity) : Infinity;
  return Math.min(item.lead, Math.floor(every / 2));
};
// Repeat periods are stored as months or days, and shown as a number with the largest unit that fits.
const UNITS = { days: ['days', 1], weeks: ['days', 7], months: ['months', 1], years: ['months', 12] };
function periodOf(item) {
  const { days = 0, months = 0 } = item;
  if (days && (!months || days <= months * 30)) return days % 7 ? [days, 'days'] : [days / 7, 'weeks'];
  if (months) return months % 12 ? [months, 'months'] : [months / 12, 'years'];
  return ['', 'months'];
}
const toPeriod = (n, unit) => { const [key, size] = UNITS[unit]; return { months: 0, days: 0, [key]: (n || 0) * size }; };
function repeatText(item) {
  const [n, unit] = periodOf(item), parts = [];
  if (n) parts.push(n === 1 ? unit.slice(0, -1) : `${n} ${unit}`);
  if (item.miles) parts.push(`${item.miles.toLocaleString('en-US')} miles`);
  return parts.length ? `every ${parts.join(' or ')}` : '';
}

const newest = (a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.miles || 0) - (a.miles || 0);

// Works out when an item is due. Mileage limits become an estimated date from the miles driven per month.
function dueInfo(item, logs, car, today) {
  const last = logs.filter(l => l.itemId === item.id).sort(newest)[0] || null;
  let due = null, dueMiles = null, estimated = false, milesReached = false;
  if (item.kind === 'expiry') due = item.due || null;
  else if (last) {
    if (item.months) due = addMonths(last.date, item.months);
    if (item.days) { const d = addDays(last.date, item.days); if (!due || d < due) due = d; }
    if (item.miles && last.miles != null) {
      dueMiles = last.miles + item.miles;
      if (car.odo != null) {
        milesReached = car.odo >= dueMiles;
        if (milesReached) { due = due && due < today ? due : today; }
        else if (car.perMonth > 0) {
          const days = Math.min(36500, Math.floor((dueMiles - car.odo) / car.perMonth * 30.44)), est = addDays(car.odoDate, days);
          if (!due || est < due) { due = est; estimated = true; }
        }
      }
    }
  }
  if (!due) return { state: last && dueMiles != null ? 'ok' : 'unset', due, dueMiles, estimated, last, days: null };
  const days = daysBetween(today, due);
  // An estimate that has passed is a prompt to check the mileage, not proof that it is overdue.
  const state = milesReached || (days < 0 && !estimated) ? 'overdue' : days <= leadOf(item) ? 'soon' : 'ok';
  return { state, due, dueMiles, estimated, milesReached, last, days };
}

function reminderPlan(item, car, info, today, dateText) {
  const tomorrow = addDays(today, 1), lead = leadOf(item), early = addDays(info.due, -lead);
  const verb = item.kind === 'expiry' ? 'expires' : info.estimated ? 'due around' : 'due';
  return {
    title: `${car.name}: ${item.name} ${verb} ${dateText(info.due)}`,
    details: (info.dueMiles != null ? `Due at ${info.dueMiles.toLocaleString('en-US')} miles. ` : '') + 'From your Care Log app.',
    first: early >= tomorrow ? early : tomorrow, event: info.due >= tomorrow ? info.due : tomorrow, early: early >= tomorrow && lead > 0, lead,
  };
}
const compact = s => s.replace(/-/g, '');
function googleURL(p) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: p.title, details: p.details, dates: `${compact(p.first)}T090000/${compact(p.first)}T093000` });
  return 'https://calendar.google.com/calendar/render?' + q;
}
function makeICS(p, item, uid, now = new Date()) {
  const esc = s => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
  const alarm = t => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(p.title)}`, `TRIGGER:${t}`, 'END:VALARM'];
  const fold = line => { let out = '', size = 0; for (const c of line) { const n = new TextEncoder().encode(c).length; if (size + n > 74) { out += '\r\n '; size = 1; } out += c; size += n; } return out; };
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Care Log//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${uid}@car-care`,
    `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d+/g, '')}`, `DTSTART:${compact(p.event)}T090000`, `DTEND:${compact(p.event)}T093000`,
    `SUMMARY:${esc(p.title)}`, `DESCRIPTION:${esc(p.details)}`, ...alarm('PT0S'), ...(p.early ? alarm(`-P${p.lead}D`) : []), 'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
function toCSV(data) {
  const q = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const name = (list, id) => list.find(x => x.id === id)?.name;
  return '\uFEFF' + [['Date', 'For', 'Item', 'Miles', 'Cost', 'Notes'], ...[...data.logs].sort(newest).map(l =>
    [l.date, name(data.cars, l.carId), l.name, l.miles, l.cost, l.note])].map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
}
function readBackup(text) {
  const bad = () => { throw new Error('That file isn’t a backup from this app.'); };
  let d; try { d = JSON.parse(text); } catch { bad(); }
  if (d?.format !== 'car-care-backup' || ![d.cars, d.items, d.logs].every(Array.isArray)) bad();
  const num = n => n == null || (Number.isFinite(n) && n >= 0), str = s => typeof s === 'string', pic = x => x.photo == null || str(x.photo);
  const cars = new Set(d.cars.map(c => c.id)), items = new Set(d.items.map(i => i.id));
  const good = d.cars.length && d.cars.every(c => str(c.id) && str(c.name) && [undefined, 'car', 'home', 'other'].includes(c.type) && (!hasMiles(c) || (c.odo != null && c.perMonth != null)) && num(c.odo) && num(c.perMonth) && (c.odo == null || validDate(c.odoDate)))
    && d.items.every(i => str(i.id) && str(i.name) && cars.has(i.carId) && ['service', 'expiry'].includes(i.kind) && [i.miles, i.months, i.lead].every(n => Number.isInteger(n) && n >= 0) && (!i.due || validDate(i.due)) && pic(i) && (i.days == null || (Number.isInteger(i.days) && i.days >= 0)))
    && d.logs.every(l => str(l.id) && str(l.name) && cars.has(l.carId) && items.has(l.itemId) && validDate(l.date) && num(l.miles) && num(l.cost) && pic(l));
  if (!good) throw new Error('That backup is damaged, so nothing was changed.');
  return { version: d.version, cars: d.cars, items: d.items, logs: d.logs, ...(str(d.allName) ? { allName: d.allName.slice(0, 30) } : {}) };
}
if (typeof module !== 'undefined') module.exports = { iso, validDate, addDays, addMonths, daysBetween, STARTERS, dueInfo, reminderPlan, googleURL, makeICS, toCSV, readBackup, upgrade, addHome, HOME_STARTERS, isHome, hasMiles, periodOf, toPeriod, repeatText };
