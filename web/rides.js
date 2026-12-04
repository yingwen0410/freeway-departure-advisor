import {getJSON} from './shared.js';
import {selection, destinationOptions} from './route-picker.js';
import {initialTrip, saveTrip, dayChoices, rideCards, calmestBus} from './rides-model.js';

const $ = id => document.getElementById(id);
const HSR_AREA = {TAO:'中壢', HSZ:'竹北', TXG:'烏日', CHA:'田中', CYI:'太保', TNN:'歸仁'};
let meta = null, data = null, filter = 'all', version = 0;

init().catch(e => say(`現在連不上，請稍後再試（${e.message}）`));

async function init() {
  say('載入中…');
  meta = await getJSON('/api/meta');
  for (const id of ['origin', 'dest']) {
    for (const c of meta.cities) $(id).append(new Option(c.name, c.code));
    $(id).addEventListener('change', load);
  }
  const trip = initialTrip(localStorage, meta.routes, location.search);
  [$('origin').value, $('dest').value] = [trip.origin, trip.dest];
  const days = dayChoices(meta.now);
  $('day').min = meta.now.slice(0, 10);
  $('day').value = trip.date && trip.date >= $('day').min ? trip.date : days.find(d => d.selected).date;
  for (const d of days) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.date = d.date;
    b.innerHTML = `<span>${d.label}</span><small class="num">${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8))}</small>`;
    b.addEventListener('click', () => { $('day').value = d.date; load(); });
    $('day-chips').append(b);
  }
  $('day').addEventListener('change', load);
  $('swap').addEventListener('click', () => {
    [$('origin').value, $('dest').value] = [$('dest').value, $('origin').value];
    load();
  });
  for (const b of $('filters').querySelectorAll('button')) b.addEventListener('click', () => { filter = b.dataset.filter; draw(); });
  await load();
}

async function load() {
  const origin = $('origin').value, dest = $('dest').value, date = $('day').value;
  for (const o of $('dest').options) o.disabled = destinationOptions(origin, meta.cities, meta.routes).find(c => c.code === o.value).disabled;
  for (const b of $('day-chips').children) b.setAttribute('aria-pressed', String(b.dataset.date === date));
  const pick = selection(origin, dest, meta.routes);
  showError(pick.valid ? '' : pick.error);
  const mine = ++version;
  data = null; $('pick').hidden = true; $('list').hidden = true;
  if (!pick.valid || !date) return say('');
  saveTrip(localStorage, {origin, dest});
  history.replaceState(null, '', `?${new URLSearchParams({from:origin, to:dest, date})}`);
  say('查詢中…');
  try {
    const result = await getJSON(`/api/compare?${new URLSearchParams({from:origin, to:dest, date})}`);
    if (mine !== version) return;
    data = result;
    say(result.mode === 'calendar' ? '這天還太遠，依往年同一種日子估計。' : result.warning && result.mode === 'forecast' ? result.warning : '');
    draw();
  } catch (e) {
    if (mine === version) say(`查不到班次：${e.message}`);
  }
}

function draw() {
  if (!data) return;
  for (const b of $('filters').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
  const now = $('day').value === meta.now.slice(0, 10) ? meta.now : `${$('day').value}T00:00`;
  const all = rideCards(data.rows, {now, filter:'all'});
  const best = calmestBus(all);
  $('pick').hidden = !best;
  if (best) {
    $('pick-depart').textContent = best.depart;
    $('pick-arrive').textContent = best.arrive.replace('翌日 ', '');
    $('pick-what').textContent = `${best.service}・${best.stops}`;
    $('pick-word').textContent = best.word;
    $('pick').className = `pick tone-${best.tone}`;
  }
  const cards = rideCards(data.rows, {now, filter});
  const list = $('rides');
  list.replaceChildren(...cards.map(c => card(c, c.depart === best?.depart && c.service === best?.service)));
  $('list').hidden = false;
  $('list-empty').hidden = cards.length > 0;
  $('list-empty').textContent = data.rows.length === 0 ? '這段路線沒有客運或火車班次。'
    : filter === 'all' ? '這天已經沒有還沒出發的班次了，換明天看看。' : '這天沒有這種車的班次。';
}

function card(c, isPick) {
  const li = document.createElement('li');
  li.className = `ride tone-${c.tone}${isPick ? ' is-pick' : ''}`;
  const area = c.kind === 'thsr' ? stationNote() : '';
  li.innerHTML = `
    <span class="ride-depart num"></span>
    <span class="ride-main"><span class="ride-mode"></span><span class="ride-service"></span><span class="ride-stops"></span></span>
    <span class="ride-end"><span class="ride-arrive"><span class="num"></span> 到</span><span class="ride-word"></span></span>`;
  li.querySelector('.ride-depart').textContent = c.depart;
  li.querySelector('.ride-mode').textContent = c.mode;
  li.querySelector('.ride-service').textContent = c.service;
  if (isPick) {
    const flag = document.createElement('span');
    flag.className = 'ride-flag'; flag.textContent = '最不會塞';
    li.querySelector('.ride-service').after(flag);
  }
  li.querySelector('.ride-stops').textContent = c.stops + area;
  li.querySelector('.ride-arrive .num').textContent = c.arrive;
  li.querySelector('.ride-word').textContent = c.latest ? `${c.word}（最晚 ${c.latest}）` : c.word;
  return li;
}

function stationNote() {
  const places = [$('origin').value, $('dest').value].filter(code => HSR_AREA[code]).map(code => `高鐵站在${HSR_AREA[code]}`);
  return places.length ? `（${places.join('、')}）` : '';
}

function say(text) { $('status').textContent = text; $('status').hidden = !text; }
function showError(text) { $('form-error').textContent = text; $('form-error').hidden = !text; }
