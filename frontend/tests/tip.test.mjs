import test from 'node:test'
import assert from 'node:assert/strict'
import { supportMode, tipCents } from '../src/lib/tip.js'

test('one-time support uses integer cents and accepts decimal commas', () => {
  for (const [value, cents] of [['1',100],['5',500],['7.29',729],['12,5',1250],['500.00',50000]]) {
    assert.equal(tipCents(value), cents)
  }
  for (const value of ['', ' ', '-12', '1.456', '3e2', '500.01', '0', '0.99', '12.', '1,000', 'Infinity']) {
    assert.equal(tipCents(value), null)
  }
})
test('default to once, keep annual management and both Stripe returns clear', () => {
  const mode = (query, status, selected) => supportMode(new URLSearchParams(query), status, selected)
  assert.equal(mode(''), 'once')
  assert.equal(mode('', {active: true}), 'annual')
  assert.equal(mode('', {can_manage: true}), 'annual')
  assert.equal(mode('billing=returned'), 'annual')
  assert.equal(mode('checkout=success'), 'annual')
  assert.equal(mode('tip=canceled', {active:true}), 'once')
  assert.equal(mode('tip=canceled', {active:true}, 'annual'), 'annual')
  assert.equal(mode('tip=returned', {active:true}), 'once')
  assert.equal(mode('', null, 'annual'), 'annual')
})
