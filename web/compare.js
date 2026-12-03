const STATES = {smooth:'順',busy:'小塞',jam:'塞'};
const AREAS = {TAO:'中壢',HSZ:'竹北',TXG:'烏日',CHA:'田中',CYI:'太保',TNN:'歸仁',KHH:'左營'};
const CITIES = {TAO:'桃園',HSZ:'新竹',TXG:'台中',CHA:'彰化',CYI:'嘉義',TNN:'台南',KHH:'左營'};

function clock(time, depart) {
  if (!time) return '—';
  return (time.slice(0,10) > depart.slice(0,10) ? '翌日 ' : '') + time.slice(11,16);
}

export function comparisonRows(rows, filter='all') {
  const predicted = rows.filter(r => r.kind==='bus' && r.arrive_p50);
  const smoothest = [...predicted].sort((a,b)=>(a.road_ratio ?? Infinity)-(b.road_ratio ?? Infinity) || a.depart.localeCompare(b.depart))[0];
  const fastest = [...predicted].sort((a,b)=>a.duration_min-b.duration_min || a.depart.localeCompare(b.depart))[0];
  return rows.filter(r => filter==='all' || r.kind===filter).sort((a,b)=>a.depart.localeCompare(b.depart)).map(r => {
    const predictedBus = r.kind==='bus' && r.arrive_p50;
    const badges = [];
    if (r===smoothest) badges.push('最順客運');
    if (r===fastest) badges.push('車程最短');
    const late = r.late_min>0 ? `・晚 ${r.late_min} 分` : r.late_min<0 ? `・早 ${-r.late_min} 分` : '・符合表定';
    return {...r, departText:r.depart.slice(11,16), service:`${r.operator} ${r.name}`,
      stops:`${r.from_stop} → ${r.to_stop}`, arrival:clock(r.arrive_p50 || r.arrive_sched,r.depart),
      range:predictedBus ? `P10–P90 ${clock(r.arrive_p10,r.depart)}–${clock(r.arrive_p90,r.depart)}` : '',
      scheduled:predictedBus ? `表定 ${clock(r.arrive_sched,r.depart)}` : '',
      duration:`${Math.round(r.duration_min)} 分`, badges,
      status:r.kind!=='bus' ? '表定' : predictedBus ? `${STATES[r.state] || '未知'}${late}` : '表定・無國道預測'};
  });
}

export function timetableNotes(data,origin,dest) {
  const notes = [];
  if (data.warning) notes.push(data.warning);
  else if (data.mode==='calendar') notes.push('依往年同類日子推估，請參考 P10–P90 範圍。');
  for (const [mode,label] of [['tra','台鐵'],['thsr','高鐵']]) {
    const used = data.rail_timetable_date?.[mode];
    if (used && used!==data.date) notes.push(`${label}時刻表以 ${Number(used.slice(5,7))}/${Number(used.slice(8,10))}（同星期）為參考`);
  }
  for (const code of new Set([origin,dest])) if (AREAS[code]) notes.push(`高鐵${CITIES[code]}站在${AREAS[code]}，請另計接駁時間。`);
  return notes;
}

export function renderCompare(table,rows,filter='all') {
  const views = comparisonRows(rows,filter);
  table.replaceChildren();
  const doc = table.ownerDocument;
  const head = table.createTHead().insertRow();
  for (const label of ['出發','交通方式','上車→下車站','抵達','車程','狀態']) {
    const th=doc.createElement('th'); th.scope='col'; th.textContent=label; head.append(th);
  }
  const body=table.createTBody();
  for (const r of views) {
    const tr=body.insertRow(); tr.dataset.kind=r.kind;
    for (const value of [r.departText,r.service,r.stops,r.arrival,r.duration,r.status]) tr.insertCell().textContent=value;
    for (const note of [r.range,r.scheduled].filter(Boolean)) {
      const small=doc.createElement('small'); small.textContent=note; tr.cells[3].append(small);
    }
    for (const label of r.badges) {
      const badge=doc.createElement('small'); badge.className='compare-badge'; badge.textContent=label; tr.cells[1].append(badge);
    }
  }
  return views.length;
}
