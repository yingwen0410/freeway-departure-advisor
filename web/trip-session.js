// A request owns the form values at submission; edits retire all earlier results.
export function createTripSession(getJSON) {
  let version=0, segmentSequence=0, comparison=null;
  const current=ticket=>ticket.version===version;
  return {
    capture:values=>Object.freeze({...values,version}),
    current,
    invalidate() {version++;segmentSequence++;comparison=null;},
    clearComparison() {comparison=null;},
    get comparison() {return comparison;},
    async loadCompare(ticket) {
      if (!current(ticket)) return null;
      comparison=null;
      const query=new URLSearchParams({from:ticket.origin,to:ticket.dest,date:ticket.date});
      const result=await getJSON(`/api/compare?${query}`);
      if (!current(ticket)) return null;
      comparison=result;
      return result;
    },
    async loadSegments(ticket,depart,p50) {
      if (!current(ticket)) return null;
      const sequence=++segmentSequence;
      const query=new URLSearchParams({route:ticket.route,depart,p50});
      const result=await getJSON(`/api/segments?${query}`);
      return current(ticket) && sequence===segmentSequence ? result : null;
    },
  };
}
