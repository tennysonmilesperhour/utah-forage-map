export function GuideNeighbors({ entries, current, label, href }) {
  const index = entries.findIndex(entry => entry.slug === current.slug)
  if (index < 0 || entries.length < 2) return null
  return <nav aria-label="Browse nearby guide entries">
    {[-1, 1].map(offset => {
      const entry = entries[(index + offset + entries.length) % entries.length]
      return <p key={offset}><a href={href(entry)}>{offset < 0 ? 'Previous' : 'Next'} guide · {label(entry)}</a></p>
    })}
  </nav>
}
