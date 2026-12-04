// Plain-language model for the "搭車" page: which trip to open, which days to offer, and how to word each ride.
const KEY = 'fda-trip';
const DEFAULT = {origin:'KHH', dest:'TNN'};
export const MODE = {bus:'客運', tra:'台鐵', thsr:'高鐵'};
const WORDS = {smooth:'路上順', busy:'車有點多', jam:'會塞車'};

const valid = (t, routes) => !!t && routes.some(r => r.id === `${t.origin}-${t.dest}`);

// A shared link (?from=&to=&date=) wins, then the last trip on this device, then 高雄→台南.
export function initialTrip(storage, routes, search) {
  const q = new URLSearchParams(search);
  const linked = {origin:q.get('from'), dest:q.get('to')};
  if (valid(linked, routes)) return {...linked, date:q.get('date')};
  let saved = null;
  try { saved = JSON.parse(storage.getItem(KEY)); } catch { saved = null; }
  return valid(saved, routes) ? {origin:saved.origin, dest:saved.dest, date:null} : {...DEFAULT, date:null};
}

export function saveTrip(storage, {origin, dest}) {
  try { storage.setItem(KEY, JSON.stringify({origin, dest})); } catch { /* private mode: just don't remember */ }
}

const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

// Today, tomorrow, the coming Friday and Sunday (the usual trips home and back). Late at night, tomorrow is preselected.
export function dayChoices(now) {
  const [y, m, d] = now.slice(0,10).split('-').map(Number);
  const today = new Date(y, m-1, d);
  const plus = n => new Date(y, m-1, d+n);
  const ahead = dow => plus(((dow - today.getDay()) + 7) % 7);
  const list = [];
  for (const [label, date] of [['今天', today], ['明天', plus(1)], ['週五', ahead(5)], ['週日', ahead(0)]]) {
    if (!list.some(x => x.date === ymd(date))) list.push({label, date:ymd(date)});
  }
  const pick = Number(now.slice(11,13)) >= 21 ? 1 : 0;
  return list.map((x, i) => ({...x, selected:i === pick}));
}

// 「自強(3000)(EMU3000 型電車) 164」→「自強 164 次」;「高鐵 0624」→「624 次」(the pill already says 高鐵).
function trainName(name) {
  const plain = name.replace(/[(（][^)）]*[)）]/g, '').replace(/^(高鐵|台鐵|臺鐵)\s*/, '').replace(/\s+/g, ' ').trim();
  return plain.replace(/0*(\d+)$/, '$1') + ' 次';
}

function clock(time, depart) {
  if (!time) return null;
  return (time.slice(0,10) > depart.slice(0,10) ? '翌日 ' : '') + time.slice(11,16);
}

// Rides still to come, in departure order, each worded for someone who has never heard of a quantile.
export function rideCards(rows, {now, filter='all'}) {
  return rows
    .filter(r => r.depart >= now.slice(0,16) && (filter === 'all' || r.kind === filter))
    .sort((a, b) => a.depart.localeCompare(b.depart))
    .map(r => {
      const predicted = r.kind === 'bus' && !!r.arrive_p50 && !!r.state;
      const late = predicted && r.late_min >= 5 ? `，約晚 ${r.late_min} 分` : '';
      const latest = predicted && r.arrive_p90 && r.arrive_p90 > r.arrive_p50 ? clock(r.arrive_p90, r.depart) : null;
      return {
        kind:r.kind, mode:MODE[r.kind] || r.kind, ratio:predicted ? r.road_ratio : null,
        depart:r.depart.slice(11,16), arrive:clock(r.arrive_p50 || r.arrive_sched, r.depart), latest,
        service:r.kind === 'bus' ? `${r.operator} ${r.name}`.trim() : trainName(r.name), stops:`${r.from_stop} → ${r.to_stop}`,
        minutes:Math.round(r.duration_min),
        tone:predicted ? r.state : 'plain', word:predicted ? WORDS[r.state] + late : '照時刻表',
      };
    });
}

// The bus least likely to sit in traffic; ties go to the earlier one.
export function calmestBus(cards) {
  return cards.filter(c => c.ratio != null).reduce((best, c) => (!best || c.ratio < best.ratio ? c : best), null);
}
