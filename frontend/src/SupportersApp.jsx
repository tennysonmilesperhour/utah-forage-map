import { useEffect, useState } from 'react'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import axios from 'axios'
import { ArrowUpRight, Check, Crown, Gift, Heart, Share2, Users } from 'lucide-react'
import OneTimeSupport from './components/OneTimeSupport'
import { supportMode } from './lib/tip'
import { trackFieldEvent, trackPageView } from './lib/googleTag'
import counts from './data/catalogue-counts.json'
import AppHeader from './components/AppHeader'
import MakerCredit from './components/MakerCredit'
import HerbalHeader from './components/HerbalHeader'
import AuthDialog from './components/AuthDialog'
import BotanicalSpecimen from './components/BotanicalSpecimen'
import { getApiError, useCurrentUser, useLogout } from './hooks/useAuth'
import { herbHref } from './lib/navigation'
import { applyPageMetadata, pathForView } from './lib/seo'
import './mycelial.css'
import './herbal.css'
import './herbal-forest.css'
import './supporters-page.css'

function dateLabel(value) { return value ? new Date(value + (value.endsWith('Z') ? '' : 'Z')).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '' }
function goToStripe(url) {
  const target = new URL(url)
  if (target.protocol !== 'https:' || !['checkout.stripe.com', 'billing.stripe.com'].includes(target.hostname)) throw new Error('Invalid checkout address')
  window.location.assign(target.href)
}

async function publicSupporters(offset) {
  try { return (await axios.get('/api/supporters', { params: { offset } })).data }
  catch (error) {
    // A frontend preview can precede the backend release. No payment or member
    // status is inferred when the new route is not available yet.
    if (error.response?.status === 404) return { available: false, supporters: [], total: 0 }
    throw error
  }
}

export default function SupportersApp() {
  const [params] = useState(() => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search))
  const herbs = params.get('collection') === 'herbs'
  const [authMode, setAuthMode] = useState(null)
  const [listingChoice, setListingChoice] = useState(null)
  const [shareState, setShareState] = useState('')
  const [offset, setOffset] = useState(0)
  const currentUser = useCurrentUser()
  const user = currentUser.data
  const userId = user?.id
  const logout = useLogout()
  const cache = useQueryClient()
  const [selectedMode, setSelectedMode] = useState(null)
  const collection = herbs ? 'herbs' : 'fungi'
  const tipReturn = params.get('tip') === 'returned'
  const publicList = useQuery({ queryKey: ['supporters', offset], queryFn: () => publicSupporters(offset) })
  const membership = useQuery({ queryKey: ['membership', user?.id], meta: { private: true }, enabled: Boolean(user), queryFn: async ({ signal }) => {
    try { return (await axios.get('/api/billing/membership', { signal })).data }
    catch (error) { if (error.response?.status === 404) return { active: false, status: 'none', public_listing: false, can_manage: false }; throw error }
  } })
  const confirmation = useQuery({
    queryKey: ['supporter-confirmation', user?.id, params.get('session_id'), params.get('billing')],
    meta: { private: true },
    enabled: Boolean(!tipReturn && user && ((params.get('checkout') === 'success' && params.get('session_id')) || params.get('billing') === 'returned')),
    retry: 1,
    queryFn: async ({ signal }) => (await axios.post(params.has('session_id') ? '/api/billing/confirm' : '/api/billing/refresh', params.has('session_id') ? { session_id: params.get('session_id') } : undefined, { signal })).data,
  })
  const status = membership.data
  const mode = supportMode(params, status, selectedMode)
  const tipAvailable = publicList.data?.tip_available === true
  const once = tipReturn || (tipAvailable && mode === 'once')
  const publicListing = listingChoice && listingChoice.userId === userId ? listingChoice.value : status?.public_listing ?? false
  const checkout = useMutation({ mutationFn: async () => {
    const { data } = await axios.post('/api/billing/checkout', { public_listing: publicListing })
    trackFieldEvent('support_annual_checkout', collection)
    goToStripe(data.url)
  }, onError: error => { if (error.response?.status === 409) { cache.invalidateQueries({ queryKey: ['membership', userId] }); cache.invalidateQueries({ queryKey: ['current-user'] }) } } })
  const portal = useMutation({ mutationFn: async () => goToStripe((await axios.post('/api/billing/portal')).data.url) })
  const preference = useMutation({
    mutationFn: async value => (await axios.patch('/api/billing/membership', { public_listing: value })).data,
    onError: () => setListingChoice(null),
    onSuccess: data => { if (cache.getQueryData(['current-user'])?.id !== user.id) return; cache.setQueryData(['membership', user.id], data); cache.invalidateQueries({ queryKey: ['supporters'] }) },
  })
  useEffect(() => { applyPageMetadata('supporters'); trackPageView('/supporters') }, [])
  useEffect(() => {
    if (!confirmation.data || !userId) return
    cache.setQueryData(['membership', userId], confirmation.data)
    cache.invalidateQueries({ queryKey: ['current-user'] })
    cache.invalidateQueries({ queryKey: ['supporters'] })
  }, [confirmation.data, userId, cache])

  const openingTip = useIsMutating({ mutationKey: ['one-time-tip'] })
  const busy = checkout.isPending || portal.isPending || openingTip > 0
  const error = checkout.error || portal.error || preference.error || confirmation.error
  const navigateHerbs = view => window.location.assign(herbHref(view, true))
  const shareSupport = async () => {
    const share = { title: 'World Mushroom Foraging', text: 'A free field guide and community map for mushrooms and herbs.', url: 'https://worldmushroomforaging.org/' }
    try {
      if (navigator.share) await navigator.share(share)
      else { await navigator.clipboard.writeText(share.url); setShareState('Link copied') }
    } catch (shareError) {
      if (shareError?.name !== 'AbortError') setShareState('Share link: worldmushroomforaging.org')
    }
  }
  return <div className={`supporters-shell ${herbs ? 'herbal-shell herbal-shell--forest' : 'mycelial-theme'}`}>
    {herbs ? <HerbalHeader forest view="supporters" user={user} authLoading={currentUser.isLoading} onNavigate={navigateHerbs} onAuth={setAuthMode} onLogout={() => logout.mutate()} />
      : <AppHeader user={user} authLoading={currentUser.isLoading} activeView="supporters" onCreateAccount={() => setAuthMode('register')} onSignIn={() => setAuthMode('login')} onSubmitFind={() => window.location.assign('/map?submit=1')} onNavigate={view => window.location.assign(pathForView(view))} onOpenAccount={() => window.location.assign('/account')} onLogout={() => logout.mutate()} />}
    <main className="supporters-main">
      <section className="supporters-intro" aria-labelledby="supporter-title">
        <div className="supporters-story">
          <p className="supporter-eyebrow">World Mushroom Foraging</p>
          <h1 id="supporter-title">Keep the field guide free</h1>
          <p className="supporter-lede">A tip helps pay for map hosting and the time it takes to check sources, update lookalike notes and add species.</p>
          <div className="supporter-friend-scene">
            <BotanicalSpecimen collection={collection} />
            <p><a href="/#browse-species">{counts.fungi} mushroom guides</a><br /><a href="/herbs/atlas">{counts.herbs} plant profiles</a><br /><a href="/map">Free observation map</a></p>
          </div>
        </div>
        <div className="supporter-card">
          {tipAvailable && !tipReturn && <div role="group" className="support-switch" aria-label="How often to give">
            <button type="button" aria-pressed={once} disabled={busy} onClick={() => setSelectedMode('once')}>One time</button>
            <button type="button" aria-pressed={!once} disabled={busy} onClick={() => setSelectedMode('annual')}>{status?.can_manage ? 'Membership' : '$10 yearly'}</button>
          </div>}
          {!tipReturn && publicList.isLoading && <p role="status">Loading support options…</p>}
          {!tipReturn && publicList.isError && <p className="supporter-notice" role="alert">Support options couldn’t load. <button type="button" onClick={() => publicList.refetch()}>Try again</button></p>}
          {once ? <OneTimeSupport params={params} available={tipAvailable} goToStripe={goToStripe} collection={collection} />
            : (!publicList.isLoading && (!publicList.isError || status?.can_manage)) && <>
          <p className="supporter-eyebrow"><Heart size={14} /> {status?.active ? 'Thank you for helping us grow' : 'Annual membership'}</p>
          {status?.active ? <div className="supporter-welcome"><strong>You’re part of the circle.</strong><span>Your contribution helps keep this field guide open to every curious forager.</span></div> : <><div className="supporter-price"><strong>$10</strong><span>USD / year</span></div><p className="supporter-price-note">Renews annually until you cancel. All guides and maps stay free.</p></>}
          <ul className="supporter-perks">
            <li><Crown /><div><strong>Gold profile border</strong><span>A gilded outline around your profile in fungi and herbs.</span></div></li>
            <li><Users /><div><strong>Optional public credit</strong><span>Your profile name on our supporter list, if you’d like.</span></div></li>
            <li><Gift /><div><strong>Forty pocket poems</strong><span>Open the mushroom in the header to read a poem in the field.</span></div></li>
          </ul>
          {user && <div className={`supporter-profile-preview${status?.active ? ' supporter-gilded' : ''}`}><span className={`supporter-avatar${status?.active ? ' supporter-gilded' : ''}`} aria-hidden="true">{user.username.slice(0, 1).toUpperCase()}</span><div><strong>{user.username}</strong><small>{status?.active ? 'Project supporter' : 'Your profile'}</small></div>{status?.active && <Check size={18} />}</div>}
          {currentUser.isError && <p className="supporter-notice" role="alert">Your account could not be loaded. <button onClick={() => currentUser.refetch()}>Try again</button></p>}
          {user && membership.isError && <p className="supporter-notice" role="alert">Your membership could not be loaded. <button onClick={() => membership.refetch()}>Try again</button></p>}
          {params.get('checkout') === 'canceled' && <p className="supporter-notice">Checkout was closed. You’re welcome here, with or without a contribution.</p>}
          {confirmation.isFetching && <p className="supporter-notice" role="status">Checking your membership with Stripe…</p>}
          {confirmation.data && !confirmation.data.active && params.get('checkout') === 'success' && <p className="supporter-notice" role="status">Your payment is still being confirmed. <button onClick={() => confirmation.refetch()}>Check again</button></p>}
          {status?.active && <p className="supporter-notice supporter-thanks"><Check size={16} /> Thank you for helping this project grow.{status.paid_until && <span>{status.cancel_at_period_end || status.status === 'canceled' ? 'Your membership continues until' : status.status === 'past_due' ? 'Please update your payment method. Your paid membership ends' : 'Your next annual renewal is'} {dateLabel(status.paid_until)}.</span>}</p>}
          {status?.active && <div className="supporter-impact" aria-label="Your supporter benefits"><div><strong>40</strong><span>pocket poems unlocked</span></div><div><strong>1 year</strong><span>of supporter perks</span></div></div>}
          {user && status?.active && !membership.isError && <label className="supporter-listing-choice"><input type="checkbox" checked={publicListing} disabled={preference.isPending} onChange={event => { setListingChoice({ userId, value: event.target.checked }); preference.mutate(event.target.checked) }} /><span>Show <strong>{user.username}</strong> on the public supporter list.<small>Optional. You can change this here anytime.</small></span></label>}
          {error && <p className="supporter-notice" role="alert">{getApiError(error, 'We couldn’t open billing. Please try again.')}</p>}
          {publicList.data?.available === false && !status?.active ? <p className="supporter-notice">Annual membership is getting ready. Checkout will open soon.</p>
            : status?.can_manage && (status.active || ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused'].includes(status.status)) ? <button className="supporter-cta" disabled={busy} onClick={() => portal.mutate()}>{busy ? 'Opening Stripe…' : 'Manage membership'}<ArrowUpRight size={18} /></button>
              : <button className="supporter-cta" disabled={busy || confirmation.isFetching || currentUser.isLoading || currentUser.isError || (Boolean(user) && (membership.isLoading || membership.isError)) || !publicList.data?.available} onClick={() => user ? checkout.mutate() : setAuthMode('register')}>{busy ? 'Opening Stripe…' : user ? 'Join for $10 a year' : 'Create account to join'}<ArrowUpRight size={18} /></button>}
          {status?.can_manage && !status.active && status.status === 'canceled' && <button className="supporter-secondary" onClick={() => portal.mutate()} disabled={busy}>View past payments</button>}
          {status?.active && <><button className="supporter-share" type="button" onClick={shareSupport}><Share2 size={15} /> Share the free field guide</button>{shareState && <p className="supporter-share-state" role="status">{shareState}</p>}</>}
          {!user && !currentUser.isLoading && <p className="supporter-signin">Already have a profile? <button onClick={() => setAuthMode('login')}>Sign in</button></p>}
          <p className="supporter-terms">$10 USD, billed yearly and renewed automatically until canceled. Cancel anytime in Manage membership. Your perks last through your paid year.</p>
          </>}
          {!tipReturn && <p className="supporter-smallprint">Project support is voluntary and isn’t a charitable donation.</p>}
        </div>
      </section>
      {publicList.data?.total > 0 && <section className="supporter-wall" aria-labelledby="supporter-wall-title"><div className="supporter-wall-heading"><div><p className="supporter-eyebrow">Growing together</p><h2 id="supporter-wall-title">Thank you to our members</h2></div><span><Heart size={15} /> With our thanks</span></div><p>Only members who choose public credit appear here.</p>
        {publicList.isLoading ? <p role="status" className="supporter-wall-empty">Loading the supporter circle…</p> : publicList.isError ? <p className="supporter-wall-empty">The supporter list is taking a moment. <button onClick={() => publicList.refetch()}>Try again</button></p>
          : publicList.data?.supporters.length ? <ul className="supporter-names">{publicList.data.supporters.map(person => <li key={person.name}><span className="supporter-avatar supporter-gilded" aria-hidden="true">{person.name.slice(0, 1).toUpperCase()}</span><div><strong>{person.name}</strong><small>Supporter since {dateLabel(person.since)}</small></div></li>)}</ul> : <div className="supporter-wall-empty"><BotanicalSpecimen collection={herbs ? 'herbs' : 'fungi'} /><p>A new circle, with room to grow.<br /><span>Supporters who choose to be listed will appear here.</span></p></div>}
        {publicList.data?.total > 60 && <div className="supporter-pagination"><button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 60))}>Previous</button><span>{offset + 1}–{Math.min(offset + 60, publicList.data.total)} of {publicList.data.total}</span><button disabled={offset + 60 >= publicList.data.total} onClick={() => setOffset(offset + 60)}>Next</button></div>}
      </section>}
      <div data-privacy-invite="" />
      <footer className="supporter-footer"><div><MakerCredit /></div><nav aria-label="Supporter information"><a href="/privacy">Privacy</a><a href="mailto:morphiclabsdata@gmail.com">Payment help</a><a href={herbs ? '/herbs' : '/'}>Back to the collection <ArrowUpRight size={14} /></a></nav></footer>
    </main>
    {authMode && <AuthDialog mode={authMode} context={herbs ? 'herbs' : 'fungi'} onClose={() => setAuthMode(null)} onAuthenticated={() => setAuthMode(null)} />}
  </div>
}
