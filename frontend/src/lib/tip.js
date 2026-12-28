// Convert decimal input exactly, including a decimal comma on phone keyboards.
export function tipCents(input) {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(input.trim())
  if (!match) return null
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return cents >= 100 && cents <= 50000 ? cents : null
}

export function supportMode(params, membership, selected) {
  if (params.get('tip') === 'returned') return 'once'
  if (params.get('tip') === 'canceled') return selected || 'once'
  if (params.has('billing') || params.has('checkout') || membership?.active || membership?.can_manage) return selected || 'annual'
  return selected || 'once'
}
