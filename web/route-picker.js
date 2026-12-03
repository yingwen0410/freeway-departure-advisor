export function selection(origin, dest, routes) {
  const id = `${origin}-${dest}`;
  const error = origin === dest ? '起點和終點不能一樣' :
    !routes.some(r => r.id === id) ? '這段目前沒有可用的國道預測' : '';
  return {id, valid: !error, error};
}

export function destinationOptions(origin, cities, routes) {
  return cities.map(c => ({...c, disabled: c.code !== origin && !selection(origin,c.code,routes).valid}));
}

export function routeLoader(fetchJSON) {
  const cache = new Map();
  return async id => {
    if (!cache.has(id)) cache.set(id, fetchJSON(`/api/route/${encodeURIComponent(id)}`).catch(e => {cache.delete(id); throw e;}));
    return cache.get(id);
  };
}
