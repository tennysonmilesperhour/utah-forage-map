// The unscoped mobile landing page is list-first. Map links in guides should
// still open a map, unless the visitor explicitly chose the list.
export function openObservationList(params, { hasMap, compact }) {
  if (!hasMap || params.get('view') === 'list') return true
  if (!compact || params.get('view') === 'map') return false
  return !['taxon', 'region', 'observation', 'identify'].some(key => params.get(key))
}

// A disabled request, a camera in motion and an empty response are distinct.
export function observationPhase({ areaSelected, ready, pending, error, count }) {
  if (!areaSelected) return 'waiting'
  if (!ready || pending) return 'loading'
  if (error) return 'error'
  return count ? 'results' : 'empty'
}
