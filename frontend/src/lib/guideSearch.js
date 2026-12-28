// Keep alternate names and punctuation in the guide itself. Normalize only the index.
function words(text) {
  return String(text ?? '').toLowerCase().normalize('NFKD')
    .replace(/\p{M}/gu, '').replace(/['’‘]/g, '').match(/[\p{L}\p{N}]+/gu) ?? []
}

export function guideIndex(guides) {
  return guides.map(guide => {
    const name = words(guide.common_name)
    const names = [...name, ...words(guide.latin_name), ...words(guide.aliases)]
    return { guide, name: name.join(' '), names, terms: [...names, ...words(guide.habitat), ...words(guide.season)] }
  })
}

function matches(tokens, term) {
  return tokens.some(token => token.startsWith(term) ||
    (term.length > 3 && term.endsWith('s') && token === term.slice(0, -1)))
}

export function searchGuides(index, query) {
  const terms = words(query)
  if (!terms.length) return query.trim() ? [] : index.map(entry => entry.guide)
  const ranked = []
  for (const { guide, name, names, terms: tokens } of index) {
    if (!terms.every(term => matches(tokens, term))) continue
    const rank = name === terms.join(' ') ? 0 : terms.every(term => matches(names, term)) ? 1 : 2
    ranked.push({ guide, rank })
  }
  return ranked.sort((a, b) => a.rank - b.rank).map(entry => entry.guide)
}

export function fieldCard(species) {
  return [
    species.common_name, species.latin_name, '',
    'FIELD NOTES • WORLD MUSHROOM FORAGING',
    'Never eat a wild mushroom based on this card. Confirm identification with a qualified local expert.',
    species.warning, '',
    'Season: ' + species.season, 'Habitat: ' + species.habitat,
    'Underside: ' + species.underside, 'Spore evidence: ' + species.spore_print, '',
    'LOOKALIKES TO RULE OUT',
    'Each label describes the worst outcome of confusing the two species in either direction.',
    ...species.lookalikes.map(item => '\n' + item.name + ' (' + item.severity + ')\n' + item.check),
    '', 'Guide checked ' + species.last_reviewed + ' • ' + species.reviewer,
    'Full guide and sources: https://worldmushroomforaging.org/learn/species/' + species.slug,
  ].join('\n')
}
