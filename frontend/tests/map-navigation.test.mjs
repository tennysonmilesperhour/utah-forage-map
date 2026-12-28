import test from 'node:test'
import assert from 'node:assert/strict'
import { observationPhase, openObservationList } from '../src/lib/mapNavigation.js'

const opensList = (search, compact = true, hasMap = true) =>
  openObservationList(new URLSearchParams(search), { compact, hasMap })

test('mobile guide links open the map while an ordinary visit starts in the list', () => {
  assert.equal(opensList(''), true)
  assert.equal(opensList('?utm_source=newsletter'), true)
  assert.equal(opensList('', false), false)
  for (const search of ['?taxon=123', '?region=rocky-mountains', '?observation=abc', '?identify=1', '?view=map']) {
    assert.equal(opensList(search), false, search)
    assert.equal(opensList(search + '&view=list', false, false), true)
  }
})

test('the requested list and a missing map token take priority over a guide target', () => {
  assert.equal(opensList('?region=alps&view=list'), true)
  assert.equal(opensList('?taxon=1&view=list', false), true)
  assert.equal(opensList('?region=alps&view=map', false, false), true)
})

test('empty results only appear after the selected area finishes loading successfully', () => {
  const settled = { areaSelected: true, ready: true, error: false, pending: false, count: 0 }
  assert.equal(observationPhase({ ...settled, areaSelected: false, ready: false }), 'waiting')
  assert.equal(observationPhase({ ...settled, ready: false }), 'loading')
  assert.equal(observationPhase({ ...settled, ready: false, error: true, count: 8 }), 'loading')
  assert.equal(observationPhase({ ...settled, pending: true }), 'loading')
  assert.equal(observationPhase({ ...settled, error: true }), 'error')
  assert.equal(observationPhase(settled), 'empty')
  assert.equal(observationPhase({ ...settled, count: 1 }), 'results')
})
