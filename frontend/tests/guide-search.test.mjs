import test from 'node:test'
import assert from 'node:assert/strict'
import { guideIndex, searchGuides, fieldCard } from '../src/lib/guideSearch.js'
import { speciesGuides } from '../src/content/species.generated.js'

const all = guideIndex(speciesGuides)
const find = value => searchGuides(all, value).map(guide => guide.slug)
test('common names, plurals, punctuation and partial Latin names survive search', () => {
  for (const name of ['lions mane', 'lion’s mane', "Lion's Mane", 'mane lion', 'HERIcium erina']) {
    assert.ok(find(name).includes('lions-mane'), name)
  }
  assert.equal(find('morels')[0], 'morel')
  assert.ok(find('morels').includes('false-morel'))
  assert.equal(find('spring   cottonwood')[0], 'morel')
  assert.ok(find('chanterelles').includes('golden-chanterelle'))
  assert.equal(find('  ').length, speciesGuides.length)
  assert.deepEqual(find('unmatchedword'), [])
  assert.deepEqual(find('!!!'), [])
})
test('alternate names and accents are searchable', () => {
  const guides = [{common_name:"King Bolete",aliases:"Cèpe, porcini"}]
  for (const term of ['cepe','porcini']) assert.deepEqual(searchGuides(guideIndex(guides),term), guides)
})
test('every field card keeps identification limits, warnings, comparisons and attribution offline', () => {
  for (const species of speciesGuides) {
    const card = fieldCard(species)
    assert.ok(card.includes(species.warning))
    assert.match(card, /Never eat a wild mushroom/)
    for (const other of species.lookalikes) assert.ok(card.includes(other.check))
    assert.ok(card.includes('/learn/species/' + species.slug))
    assert.doesNotMatch(card,/undefined|\[object Object\]/)
  }
})
