import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowUpRight, CheckCircle2 } from 'lucide-react'
import axios from 'axios'
import { trackFieldEvent } from '../lib/googleTag'
import { tipCents } from '../lib/tip'

export default function OneTimeSupport({ params, collection, available, goToStripe }) {
  const [choice, setChoice] = useState('5')
  const [custom, setCustom] = useState('')
  const attempt = useRef(null)
  const amount = tipCents(choice === 'Other' ? custom : choice)
  const session = params.get('session_id')
  const returned = params.get('tip') === 'returned'
  const confirmation = useQuery({
    queryKey: ['tip-confirmation', session], meta: { private: true },
    enabled: Boolean(returned && session), retry: 1, staleTime: Infinity,
    queryFn: async ({ signal }) => (await axios.post('/api/billing/tip/confirm', { session_id: session }, { signal, timeout: 20000 })).data,
  })
  const tip = useMutation({
    mutationKey: ['one-time-tip'],
    mutationFn: async () => {
      if (attempt.current?.amount_cents !== amount) {
        attempt.current = { amount_cents: amount, attempt_id: crypto.randomUUID(), collection }
      }
      const { data } = await axios.post('/api/billing/tip', attempt.current, { timeout: 25000 })
      trackFieldEvent('support_once_checkout', collection)
      goToStripe(data.url)
    },
  })

  if (returned) {
    return <section className="tip-result" role="status">
      {confirmation.data?.paid ? <>
        <CheckCircle2 size={30} aria-hidden="true" />
        <h2>Thank you for pitching in.</h2>
        <p>Stripe confirmed your one-time tip. There’s no renewal.</p>
      </> : confirmation.isFetching ? <p>Checking your payment with Stripe…</p> : <>
        <h2>Payment unconfirmed</h2>
        <p>Please check your Stripe receipt before trying another payment. <a href="mailto:morphiclabsdata@gmail.com">Get help</a></p>
        {session && <button type="button" className="supporter-secondary" onClick={() => confirmation.refetch()}>Check again</button>}
      </>}
      <a className="supporter-cta" href={collection === 'herbs' ? '/herbs/atlas' : '/#browse-species'}>Back to the guides</a>
    </section>
  }
  const label = amount && (amount / 100).toFixed(amount % 100 ? 2 : 0)
  return <form className="tip-form" onSubmit={event => {
    event.preventDefault()
    if (amount && available && !tip.isPending) tip.mutate()
  }}>
    {params.get('tip') === 'canceled' && <p className="supporter-notice" role="status">Checkout closed. You can pick a different amount or head back to the guides.</p>}
    <fieldset disabled={tip.isPending}>
      <legend>Choose a one-time tip in USD</legend>
      <div className="tip-choices">
        {['3', '5', '10', 'Other'].map(value => <button key={value} type="button" aria-pressed={choice === value}
          onClick={() => { setChoice(value); tip.reset() }}>{value === 'Other' ? value : '$' + value}</button>)}
      </div>
      {choice === 'Other' && <label className="tip-custom">Amount in USD ($1 to $500)
        <input type="text" inputMode="decimal" maxLength={6} value={custom} placeholder="7.50"
          aria-invalid={Boolean(custom && !amount)} onChange={e => { setCustom(e.target.value); tip.reset() }} />
        {custom && !amount && <span role="alert">Enter $1 to $500 with up to two decimal places.</span>}
      </label>}
    </fieldset>
    <p>Pay once via Stripe. No login needed.</p>
    {tip.isError && <p className="supporter-notice" role="alert">{tip.error.response?.status === 429
      ? 'Too many attempts. Please wait ten minutes before trying again.'
      : 'We couldn’t open Stripe. Check your connection and try again, or contact us below.'}</p>}
    <button className="supporter-cta" type="submit" disabled={!amount || !available || tip.isPending}>
      {tip.isPending ? 'Opening Stripe…' : label ? 'Give $' + label + ' once' : 'Enter an amount'}<ArrowUpRight size={18} aria-hidden="true" />
    </button>
    <p className="supporter-smallprint">This supports World Mushroom Foraging. It doesn’t start a subscription or include membership perks.</p>
  </form>
}
