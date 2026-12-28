import { GuideNeighbors } from './components/GuideNeighbors'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, Download, Heart, Binoculars, BookOpen, CalendarDays, CheckCircle2,
  ExternalLink, Globe2, MapPin, Scale, Search, ShieldAlert, ShieldCheck, Sprout,
  TrendingDown, TrendingUp, Vote,
} from 'lucide-react'
import FieldPhoto from './components/FieldPhoto'
import FollowButton from './components/FollowButton'
import GuideHeader from './components/GuideHeader'
import MakerCredit from './components/MakerCredit'
import SeasonalChart from './components/SeasonalChart'
import DataFreshness from './components/DataFreshness'
import SpeciesDistribution from './components/SpeciesDistribution'
import { EditorialReview, ReviewQueue } from './components/EditorialReview'
import { speciesBySlug, speciesGuides, speciesPathForTaxon } from './content/species.generated'
import { regionBySlug, regions } from './data/regions'
import { useCurrentUser } from './hooks/useAuth'
import { useRegion, useRegions } from './hooks/useCompanion'
import { shouldFetchGuideSummaries, useGuideRequests, useGuideSummaries } from './hooks/useGuide'
import { FUNGI_HOME } from './lib/navigation'
import { applyGuideMetadata } from './lib/guideSeo'
import { fieldCard, guideIndex, searchGuides } from './lib/guideSearch'
import { trackFieldEvent, trackPageView } from './lib/googleTag'
import { foragingBySlug } from './content/foraging.generated'
import counts from './data/catalogue-counts.json'
import { openDatasets } from './content/open-data.generated'
import { ForagingIndex, ForagingArticle, ForagingCards, GuideContents } from './components/ForagingGuides'
import './mycelial.css'
import './occurrence.css'
import './guide-tools.css'

const library = guideIndex(speciesGuides)
const EDIBLE_GROUP = new Set(['choice', 'edible'])
const HAZARD_GROUP = new Set(['poisonous', 'deadly'])
const CAUTION_GROUP = new Set(['caution'])
const REGION_SPECIMEN_SLUGS = {
  'pacific-northwest': 'western-matsutake',
  'rocky-mountains': 'rocky-mountain-porcini',
  'northeastern-north-america': 'hen-of-the-woods',
  'southeastern-north-america': 'chicken-of-the-woods',
  'western-europe': 'golden-chanterelle',
  'northern-europe': 'fly-agaric',
  'east-asia': 'oyster-mushroom',
  'southern-australia': 'saffron-milk-cap',
  'new-zealand': 'turkey-tail',
  'southern-south-america': 'black-trumpet',
}

function PublicDataDate({ updatedAt }) {
  if (!updatedAt) return null
  const date = new Date(updatedAt).toISOString().slice(0, 10)
  return <p className="public-data-date">Public record snapshot retrieved <time dateTime={date}>{date}</time>. Record counts describe observed submissions, not abundance or identification certainty.</p>
}

function formatDate(value) {
  if (!value) return 'No dated observation'
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric',
  })
}

function edibilityLabel(value) {
  if (value === 'choice') return 'Choice edible'
  if (value === 'caution') return 'Edible with caution'
  if (value === 'inedible') return 'Not a food mushroom'
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function GuideFooter() {
  return (
    <footer className="learn-footer">
      <div><strong>The Living Fungi Library</strong><span>A Mushroom Forage Map collection. Observation is not identification.</span><MakerCredit /></div>
      <nav aria-label="Guide information">
        <a href="/learn/foraging">Field skills</a>
        <a href="/supporters">Support the guide</a>
        <a href="/herbs/atlas">Wild plant atlas</a>
        <a href="/learn/safety">Safety</a>
        <a href="/about">Editorial standards</a>
        <a href="/data">Open data</a>
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
        <a href="/disclaimer">Disclaimer</a>
        <a href="/field-guide">How the map works</a>
      </nav>
    </footer>
  )
}

function GuideLayout({ children, section = 'library' }) {
  return (
    <div className="learn-shell mycelial-theme">
      <a className="skip-link" href="#guide-content">Skip to content</a>
      <GuideHeader section={section} />
      <div id="guide-content" tabIndex="-1" />
      {children}
      <div data-privacy-invite="" />
      <DataFreshness />
      <GuideFooter />
    </div>
  )
}

function SpeciesCard({ species, summary }) {
  return (
    <article className="guide-species-card">
      <a className="species-card-image" href={`/learn/species/${species.slug}`} tabIndex="-1" aria-hidden="true">
        <FieldPhoto url={species.image.url} alt="" variant="card" sizes="(max-width: 800px) 100vw, 420px" />
      </a>
      <div className="species-card-copy">
        <div className="species-card-badges">
          <span className={`edibility-badge ${species.edibility}`}>{edibilityLabel(species.edibility)}</span>
          {summary && <span className="observation-badge"><MapPin size={12} aria-hidden="true" /> {summary.recent_observations} recent</span>}
        </div>
        <h2><a href={`/learn/species/${species.slug}`}>{species.common_name}</a></h2>
        <p className="latin-name">{species.latin_name}</p>
        <p>{species.summary}</p>
        <a className="species-card-link" href={`/learn/species/${species.slug}`}>Study field marks <ArrowRight size={15} aria-hidden="true" /></a>
      </div>
    </article>
  )
}

function GuideRequestPoll() {
  const { data, isError, refetch, vote } = useGuideRequests()
  const [choice, setChoice] = useState('')
  const selectedChoice = choice || data?.selection || ''
  const highestVotes = Math.max(1, ...(data?.options.map(option => option.votes) ?? [1]))

  function submitVote(event) {
    event.preventDefault()
    if (selectedChoice) vote.mutate(selectedChoice)
  }

  return (
    <section className="guide-request-poll" aria-labelledby="guide-request-title">
      <div className="guide-request-inner">
        <div className="guide-request-intro">
          <Vote size={24} aria-hidden="true" />
          <p className="eyebrow">Shape the next release</p>
          <h2 id="guide-request-title">Choose the next mushroom guide</h2>
          <p>Vote without an account. Your browser gets one anonymous vote, and you can change it whenever another species matters more.</p>
          <div className="guide-vote-total" aria-live="polite">
            <strong>{data?.total_votes ?? 0}</strong>
            <span>community {data?.total_votes === 1 ? 'vote' : 'votes'}</span>
          </div>
        </div>

        <div className="guide-request-ballot">
          {!data && !isError && (
            <div className="poll-skeleton" aria-label="Loading guide requests">
              {Array.from({ length: 6 }, (_, index) => <span key={index} />)}
            </div>
          )}
          {isError && (
            <div className="poll-error" role="alert">
              <p>Voting is temporarily unavailable.</p>
              <button className="button button-secondary" type="button" onClick={() => refetch()}>Try voting again</button>
            </div>
          )}
          {data && (
            <form onSubmit={submitVote}>
              <fieldset disabled={vote.isPending}>
                <legend className="sr-only">Mushroom guide candidates</legend>
                <div className="poll-options">
                  {data.options.map(option => (
                    <label key={option.slug} className={`poll-option ${selectedChoice === option.slug ? 'selected' : ''}`}>
                      <input
                        type="radio"
                        name="guide-request"
                        value={option.slug}
                        checked={selectedChoice === option.slug}
                        onChange={() => setChoice(option.slug)}
                      />
                      <span className="poll-option-copy">
                        <strong>{option.common_name}</strong>
                        <em>{option.latin_name}</em>
                        <small>{option.reason}</small>
                      </span>
                      <span className="poll-option-count">{option.votes}</span>
                      <span className="poll-option-bar" style={{ '--vote-share': `${(option.votes / highestVotes) * 100}%` }} aria-hidden="true" />
                    </label>
                  ))}
                </div>
              </fieldset>
              {vote.isError && <p className="form-error" role="alert">Your vote could not be saved. Please try again.</p>}
              <div className="poll-submit-row">
                <button className="button button-primary" type="submit" disabled={!selectedChoice || vote.isPending}>
                  <Vote size={16} aria-hidden="true" />
                  {vote.isPending ? 'Saving vote...' : data.selection ? 'Update vote' : 'Cast vote'}
                </button>
                {data.selection && !vote.isPending && <p>Your vote is recorded. Results update immediately.</p>}
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  )
}

function GuideHome({ summaries, updatedAt }) {
  const [filters, setFilters] = useState({ query: '', group: 'all' })
  const { query, group } = filters
  const results = useRef(null)
  const input = useRef(null)
  const matches = useMemo(() => searchGuides(library, query), [query])
  useEffect(() => {
    // Restore only this history entry. No query strings or persistent search log.
    const saved = window.history.state?.fungiLibrary
    if (typeof saved?.query === 'string' && ['all', 'edible', 'hazard'].includes(saved.group)) {
      queueMicrotask(() => setFilters(saved))
    }
  }, [])
  function update(next) {
    setFilters(next)
    try { window.history.replaceState({ ...window.history.state, fungiLibrary: next }, '') }
    catch { /* Private browsing can restrict history updates. */ }
  }
  function setQuery(value) { update({ query: value, group }) }
  function setGroup(value) { update({ query, group: value }) }
  function showResults(event) {
    event.preventDefault()
    results.current?.focus({ preventScroll: true })
    results.current?.scrollIntoView({ block: 'start' })
  }
  useEffect(() => {
    if (!query.trim() || matches.length) return
    const timer = setTimeout(() => trackFieldEvent('guide_search_empty', 'fungi'), 1200)
    return () => clearTimeout(timer)
  }, [query, matches.length])
  const summaryByTaxon = useMemo(
    () => Object.fromEntries(summaries.map(item => [item.inaturalist_taxon_id, item])),
    [summaries],
  )
  const visibleSpecies = matches.filter(species => {
    if (group === 'edible') return EDIBLE_GROUP.has(species.edibility)
    if (group === 'hazard') return HAZARD_GROUP.has(species.edibility)
    return true
  })

  return (
    <GuideLayout>
      <main className="learn-main">
        <section className="learn-hero">
          <img src="/images/fungi/forest-floor-extended.webp" alt="" fetchPriority="high" />
          <div className="learn-hero-overlay" />
          <div className="learn-hero-content">
            <p className="eyebrow">The living fungi library · {speciesGuides.length} species</p>
            <h1>fungi<span>.</span></h1>
            <p>Compare lookalikes, check the season and see where people have reported a find.</p>
            <form role="search" className="library-lookup" onSubmit={showResults}>
              <Search size={19} aria-hidden="true" />
              <input type="search" maxLength={100} enterKeyHint="search" autoComplete="off" aria-label="Find a mushroom guide" placeholder="Try morels or pine" value={query} onChange={event => setQuery(event.target.value)} />
              <button type="submit">{query.trim() ? 'Results' : 'Browse'} <ArrowRight size={17} aria-hidden="true" /></button>
            </form>
            <div className="library-shortcuts">
              <a href="/map?view=map"><MapPin size={16} aria-hidden="true" /> View recent finds</a>
              <a href="/learn/foraging/beginners"><BookOpen size={16} aria-hidden="true" /> Beginner’s guide</a>
            </div>
          </div>
          <div className="mycelial-hero-foot"><span>Photo: <a className="mycelial-photo-credit" href="https://unsplash.com/photos/mushrooms-grow-on-a-dark-weathered-log-dcnWLYD4IFA" target="_blank" rel="noreferrer">Matt Richmond</a> · AI-extended background</span><a href="#browse-species">Explore the library <ArrowRight size={16} aria-hidden="true" /></a></div>
        </section>

        <section className="guide-principles" aria-label="Guide standards">
          <div><CheckCircle2 size={19} aria-hidden="true" /><span><strong>Multiple field marks</strong>Never one photo alone</span></div>
          <div><ShieldCheck size={19} aria-hidden="true" /><span><strong>Lookalikes first</strong>Danger is shown in context</span></div>
          <div><Sprout size={19} aria-hidden="true" /><span><strong>Live evidence</strong>Recent reviewed observations</span></div>
        </section>

        <div data-privacy-invite="" />
        <section className="species-browser" id="browse-species" ref={results} tabIndex={-1} aria-label="Mushroom guide results">
          <div className="species-browser-heading">
            <div><p className="eyebrow">Current catalogue</p><h2>Browse mushroom guides</h2></div>
            <p>These pages teach what to examine. They cannot confirm edibility.</p>
          </div>
          <div className="guide-search-row">
            <label className="guide-search">
              <Search size={18} aria-hidden="true" />
              <span className="sr-only">Search mushroom guides</span>
              <input ref={input} type="search" maxLength={100} placeholder="Name, habitat or season" value={query} onChange={event => setQuery(event.target.value)} />
            </label>
            <div className="guide-group-filter" role="group" aria-label="Guide species group">
              <button className={group === 'all' ? 'active' : ''} type="button" aria-pressed={group === 'all'} onClick={() => setGroup('all')}>All</button>
              <button className={group === 'edible' ? 'active' : ''} type="button" aria-pressed={group === 'edible'} onClick={() => setGroup('edible')}>Edible-listed</button>
              <button className={group === 'hazard' ? 'active hazard' : ''} type="button" aria-pressed={group === 'hazard'} onClick={() => setGroup('hazard')}>Toxic</button>
            </div>
          </div>
          <div className="guide-results-line">
            <span role="status" aria-atomic="true">{visibleSpecies.length} of {speciesGuides.length} guides</span>
            {(query || group !== 'all') && <button type="button" onClick={() => { update({ query: '', group: 'all' }); input.current?.focus() }}>Clear search and filters</button>}
          </div>
          <div className={`guide-species-grid${query.trim() ? ' guide-matches' : ''}`}>
            {visibleSpecies.map(species => <SpeciesCard key={species.slug} species={species} summary={summaryByTaxon[species.taxon_id]} />)}
          </div>
          {visibleSpecies.length === 0 && <div className="guide-empty guide-recover">
            {matches.length > 0 ? <>
              <p>{matches.length} {matches.length === 1 ? 'guide matches' : 'guides match'} outside the selected filter.</p>
              <button onClick={() => setGroup('all')}>Show all matches</button>
            </> : <>
              <p>No matching guides. Try a shorter name, a habitat or a season.</p>
              {['Morels', 'Lion’s mane', 'Chanterelles'].map(name => <button key={name} onClick={() => update({ query: name, group: 'all' })}>{name}</button>)}
            </>}
          </div>}
        </section>

        <section className="guide-safety-band">
          <ShieldAlert size={26} aria-hidden="true" />
          <div><h2>Identification is a process, not a picture match</h2><p>Confirm cap, underside, stem, base, interior, spore print, substrate, and habitat. Use multiple reputable sources and a qualified local expert before considering consumption.</p></div>
          <a className="button button-secondary" href="/learn/safety">Read safety rules <ArrowRight size={16} aria-hidden="true" /></a>
        </section>
        <PublicDataDate updatedAt={updatedAt} />
        <section className="field-skills-feature"><div className="region-section-heading"><h2>Build your field skills</h2><a href="/learn/foraging">All practical guides <ArrowRight size={15} /></a></div><ForagingCards compact /></section>
        <GuideRequestPoll />
      </main>
    </GuideLayout>
  )
}

function LookalikeCards({ lookalikes }) {
  return (
    <section className="lookalike-section" aria-labelledby="lookalike-title">
      <div className="section-kicker"><ShieldAlert size={18} aria-hidden="true" /><span>Compare before concluding</span></div>
      <h2 id="lookalike-title">Lookalikes to rule out</h2>
      <p className="lookalike-scale">Each label is the worst outcome if the two are mixed up, in either direction: harmless, caution, toxic or deadly.</p>
      <div className="lookalike-grid">
        {lookalikes.map(item => (
          <article key={item.name} className={`lookalike-card severity-${item.severity}`}>
            <div><h3>{item.slug ? <a href={`/learn/species/${item.slug}`}>{item.name}</a> : item.name}</h3><span>{item.severity}</span></div>
            <p>{item.check}</p>
          </article>
        ))}
      </div>
    </section>
  )
}

function LiveFieldSignal({ species, summary, user, activity }) {
  return (
    <aside className="live-field-signal" aria-labelledby="live-signal-title">
      <div className="live-signal-heading"><MapPin size={18} aria-hidden="true" /><div><h2 id="live-signal-title">Live field signal</h2><p>Reviewed observations from the past 90 days</p></div></div>
      {summary ? (
        <>
          {summary.latest_photo_url && (
            <figure>
              <FieldPhoto url={summary.latest_photo_url} alt={`Recent ${species.common_name} observation`} variant="card" sizes="320px" />
              <figcaption>
                {summary.latest_photo_attribution || 'Recent public observation'}
                {summary.latest_source_url && <> / <a href={summary.latest_source_url} target="_blank" rel="noreferrer">source <ExternalLink size={11} aria-hidden="true" /></a></>}
              </figcaption>
            </figure>
          )}
          <dl>
            <div><dt>Recent finds</dt><dd>{summary.recent_observations.toLocaleString()}</dd></div>
            <div><dt>Last observed</dt><dd>{formatDate(summary.latest_observed_on)}</dd></div>
          </dl>
        </>
      ) : activity.isError ? <p className="live-signal-loading">Recent records couldn’t load. <button type="button" onClick={() => activity.refetch()}>Try again</button></p>
        : <p className="live-signal-loading">{activity.isPending ? 'Loading recent observations…' : 'Recent records aren’t available for this species yet. Check the range map for historical records.'}</p>}
      <a className="button button-primary" href={`/map?taxon=${species.taxon_id}`}><MapPin size={16} aria-hidden="true" /> Show on map</a>
      <FollowButton user={user} kind="species" taxonId={species.taxon_id} label={species.common_name} />
      <p className="live-signal-note">Location pins are approximate where privacy protection applies.</p>
    </aside>
  )
}

function SpeciesPage({ species, summary, user, updatedAt, activity }) {
  const [downloaded, setDownloaded] = useState(false)
  return (
    <GuideLayout>
      <main className="species-guide-main">
        <nav className="guide-breadcrumbs" aria-label="Breadcrumb">
          <a href={FUNGI_HOME}>Fungi library</a><span>/</span><span aria-current="page">{species.common_name}</span>
        </nav>

        <header className="species-hero">
          <FieldPhoto url={species.image.url} alt={species.image.alt} variant="detail" priority sizes="100vw" />
          <div className="species-hero-overlay" />
          <div className="species-hero-copy">
            <div className="species-hero-badges"><span className={`edibility-badge ${species.edibility}`}>{edibilityLabel(species.edibility)}</span><span className="difficulty-badge">{species.difficulty}</span></div>
            <h1>{species.common_name}</h1>
            <p className="species-latin">{species.latin_name}{species.aliases ? ` / ${species.aliases}` : ''}</p>
            <p>{species.summary}</p>
          </div>
          <a className="hero-photo-credit" href={species.image.source} target="_blank" rel="noreferrer">Photo: {species.image.credit}</a>
        </header>

        <div className="species-review-line">
          <span>Compiled by <strong>{species.author}</strong></span>
          <span>{species.reviewer}</span>
          {species.last_updated && <span>Updated <time dateTime={species.last_updated}>{formatDate(species.last_updated)}</time></span>}
          <span>Content checked <time dateTime={species.last_reviewed}>{formatDate(species.last_reviewed)}</time></span>
        </div>

        <section className={`species-warning ${HAZARD_GROUP.has(species.edibility) ? 'danger' : ''}`}>
          <ShieldAlert size={22} aria-hidden="true" /><div><strong>{HAZARD_GROUP.has(species.edibility) || CAUTION_GROUP.has(species.edibility) ? 'Toxicity warning' : 'Identification warning'}</strong><p>{species.warning}</p></div>
        </section>

        <nav className="field-tools" aria-label="Field guide shortcuts">
          <a href="#lookalike-title"><Binoculars size={17} /> Compare lookalikes</a>
          <a href={`/map?taxon=${species.taxon_id}`}><MapPin size={17} /> View map</a>
          <a href={'data:text/plain;charset=utf-8,' + encodeURIComponent(fieldCard(species))} download={species.slug + '-field-card.txt'} onClick={() => {
            setDownloaded(true)
            trackFieldEvent('field_card_download', 'fungi')
          }}><Download size={17} /> Save offline card (.txt)</a>
        </nav>
        {downloaded && <p className="card-feedback" role="status">Open the text file from Downloads to read it offline.{!user?.is_supporter && <> <a href="/supporters">Help keep field cards free</a></>}</p>}
        <dl className="species-quick-facts">
          <div><dt><CalendarDays size={16} aria-hidden="true" /> Season</dt><dd>{species.season}</dd></div>
          <div><dt><Sprout size={16} aria-hidden="true" /> Habitat</dt><dd>{species.habitat}</dd></div>
          <div><dt><Binoculars size={16} aria-hidden="true" /> Underside</dt><dd>{species.underside}</dd></div>
          <div><dt><ShieldCheck size={16} aria-hidden="true" /> Spore evidence</dt><dd>{species.spore_print}</dd></div>
        </dl>

        <EditorialReview collection="fungi" slug={species.slug} />
        <SpeciesDistribution collection="fungi" slug={species.slug} name={species.common_name} mapHref={`/map?taxon=${species.taxon_id}`} />
        <PublicDataDate updatedAt={updatedAt} />
        <SeasonalChart taxonId={species.taxon_id} />

        <div className="species-guide-layout">
          <article className="species-guide-content">
            <GuideContents headings={species.headings} />
            <LookalikeCards lookalikes={species.lookalikes} />
            <div className="guide-markdown" dangerouslySetInnerHTML={{ __html: species.content_html }} />
          </article>
          <LiveFieldSignal species={species} summary={summary} user={user} activity={activity} />
        </div>

        <section className="species-safety-footer">
          <ShieldAlert size={24} aria-hidden="true" />
          <div><h2>Never eat a mushroom from this page alone</h2><p>Confirm identity using the whole specimen, multiple reputable sources, and a qualified local expert. Identified edible species still require appropriate preparation. Cooking does not make a poisonous mushroom safe.</p></div>
          <a href="/learn/safety">Safety and poison response <ArrowRight size={16} aria-hidden="true" /></a>
        </section>

        {!user?.is_supporter && !downloaded && <aside className="guide-support-note">
          <Heart size={20} aria-hidden="true" />
          <p>Did this guide help you rule out a lookalike? A tip helps cover the map and the work of checking sources.</p>
          <a href="/supporters">Support the guide <ArrowRight size={16} /></a>
        </aside>}
        <GuideNeighbors entries={speciesGuides} current={species} label={item => item.common_name} href={item => `/learn/species/${item.slug}`} />
        <a className="back-to-guide" href={FUNGI_HOME}><ArrowLeft size={16} aria-hidden="true" /> Back to the fungi library</a>
      </main>
    </GuideLayout>
  )
}

function RegionIndexPage() {
  const { data = [] } = useRegions()
  const summaryBySlug = Object.fromEntries(data.map(item => [item.slug, item]))

  return (
    <GuideLayout section="regions">
      <main className="regions-main">
        <header className="regions-header">
          <p className="eyebrow"><Globe2 size={16} aria-hidden="true" /> Regional collections</p>
          <h1>Field evidence, organized by habitat region</h1>
          <p>Compare recent public activity with the library's long seasonal pattern. Counts reflect observations, not abundance or guaranteed fruiting.</p>
        </header>
        <section className="region-index" aria-label="Regional mushroom collections">
          {regions.map((region, index) => {
            const summary = summaryBySlug[region.slug]
            const specimen = speciesBySlug[REGION_SPECIMEN_SLUGS[region.slug]]
            return (
              <article className="region-label" key={region.slug}>
                <a className="region-label-image" href={`/regions/${region.slug}`} tabIndex="-1" aria-hidden="true">
                  <FieldPhoto url={specimen.image.url} alt="" variant="card" priority={index === 0} sizes="(max-width: 800px) 100vw, 640px" />
                  <span>{region.hemisphere === 'north' ? 'Northern calendar' : 'Southern calendar'}</span>
                </a>
                <div className="region-label-copy">
                  <p className="region-number">Habitat collection</p>
                  <h2><a href={`/regions/${region.slug}`}>{region.name}</a></h2>
                  <p>{region.description}</p>
                  <dl><div><dt>Past 14 days</dt><dd>{summary?.observations_14d ?? '...'}</dd></div><div><dt>90-day species</dt><dd>{summary?.species_count ?? '...'}</dd></div></dl>
                  <a className="region-label-link" href={`/regions/${region.slug}`}>Open field collection <ArrowRight size={15} /></a>
                </div>
              </article>
            )
          })}
        </section>
      </main>
    </GuideLayout>
  )
}

function OutlookIcon({ status }) {
  if (status === 'ending') return <TrendingDown size={16} aria-hidden="true" />
  if (status === 'starting') return <TrendingUp size={16} aria-hidden="true" />
  return <Sprout size={16} aria-hidden="true" />
}

function RegionPage({ region, user }) {
  const { data, isLoading, dataUpdatedAt } = useRegion(region.slug)
  const specimen = speciesBySlug[REGION_SPECIMEN_SLUGS[region.slug]]

  return (
    <GuideLayout section="regions">
      <main className="region-page">
        <nav className="guide-breadcrumbs" aria-label="Breadcrumb"><a href="/regions">Regions</a><span>/</span><span aria-current="page">{region.name}</span></nav>
        <header className="region-page-header">
          <figure className="region-page-figure">
            <FieldPhoto url={specimen.image.url} alt={`${specimen.common_name} field specimen`} variant="detail" priority sizes="(max-width: 800px) 100vw, 720px" />
            <figcaption>{specimen.common_name} / {specimen.latin_name}</figcaption>
          </figure>
          <div className="region-page-intro"><p className="eyebrow"><Globe2 size={16} aria-hidden="true" /> Regional field collection</p><h1>{region.name}</h1><p>{region.description}</p></div>
          <div className="region-header-actions"><a className="button button-primary" href={`/map?region=${region.slug}`}><MapPin size={16} /> Open this region on the map</a><FollowButton user={user} kind="region" regionSlug={region.slug} label={region.name} /></div>
        </header>

        <dl className="region-metrics">
          <div><dt>Public records, 14 days</dt><dd>{data?.observations_14d ?? '...'}</dd></div>
          <div><dt>Public records, 90 days</dt><dd>{data?.observations_90d ?? '...'}</dd></div>
          <div><dt>Species observed, 90 days</dt><dd>{data?.species_count ?? '...'}</dd></div>
          <div><dt>Latest dated record</dt><dd>{data ? formatDate(data.latest_observed_on) : '...'}</dd></div>
        </dl>

        <SeasonalChart regionSlug={region.slug} hemisphere={region.hemisphere} />

        <section className="regional-outlook" aria-labelledby="outlook-title">
          <div className="region-section-heading"><div><p className="eyebrow">Current field signal</p><h2 id="outlook-title">What recent records suggest</h2></div><span>Past 60 days</span></div>
          {isLoading && <p className="empty-state">Reading recent regional records...</p>}
          {data && !data.outlook.length && <p className="empty-state">No recent public records are available for this collection.</p>}
          <div className="outlook-table">
            {data?.outlook.map(item => (
              <a href={speciesPathForTaxon(item.species.inaturalist_taxon_id) ?? `/map?taxon=${item.species.inaturalist_taxon_id}`} className="outlook-row" key={item.species.id}>
                <span className={`outlook-status ${item.status}`}><OutlookIcon status={item.status} /> {item.status}</span>
                <span><strong>{item.species.common_name}</strong><em>{item.species.latin_name}</em></span>
                <span><strong>{item.observations_14d}</strong><small>past 14 days</small></span>
                <span><strong>{item.confidence}</strong><small>signal confidence</small></span>
                <ArrowRight size={16} aria-hidden="true" />
              </a>
            ))}
          </div>
          <p className="outlook-method">Starting, likely, and ending compare the past 14 and 30 days with the preceding 30-day period. Sparse records are marked low confidence.</p>
        </section>

        <PublicDataDate updatedAt={dataUpdatedAt} />
        <section className="region-recent" aria-labelledby="recent-region-title">
          <div className="region-section-heading"><div><p className="eyebrow">Recent accessions</p><h2 id="recent-region-title">Latest public records</h2></div><a href={`/map?region=${region.slug}`}>View all on map <ArrowRight size={15} /></a></div>
          {data && !data.recent_observations.length && <p className="empty-state">No public records have been published for this collection yet.</p>}
          <div className="region-recent-grid">
            {data?.recent_observations.slice(0, 6).map(item => <article key={item.id}>{item.photo_url && <FieldPhoto url={item.photo_url} alt="" variant="card" sizes="(max-width: 700px) 100vw, 280px" />}<div><span>{formatDate(item.found_on)}</span><h3>{item.species.common_name}</h3><p>{item.place_name || region.name}</p></div></article>)}
          </div>
        </section>
        <GuideNeighbors entries={regions} current={region} label={item => item.name} href={item => `/regions/${item.slug}`} />
      </main>
    </GuideLayout>
  )
}

function SafetyPage() {
  const rules = [
    ['Use the whole specimen', 'Check the cap, underside, stem, base, interior, spore print, substrate, habitat, and local range.'],
    ['Learn deadly patterns first', 'White gills, a white spore print, a ring, and a sack-like volva are an Amanita warning. Skip little brown mushrooms as a beginner.'],
    ['Cooking is not detoxification', 'Cook known edible mushrooms, but remember that heat does not neutralize amatoxins and may not remove other toxins.'],
    ['One new species at a time', 'Try a small cooked amount, avoid alcohol with a first trial, and keep an uncooked specimen refrigerated in a paper bag.'],
    ['Folklore tests do not work', 'Animals, silver spoons, smell, peeling skin, and photo-ID apps cannot establish edibility.'],
  ]
  return (
    <GuideLayout>
      <main className="trust-page safety-page">
        <p className="eyebrow"><ShieldAlert size={16} aria-hidden="true" /> Field safety</p>
        <h1>Wild mushroom safety and poison response</h1>
        <p className="trust-lede">A delayed reaction can still be life threatening. When a dangerous ingestion is possible, call for help before symptoms begin.</p>
        <section className="poison-response">
          <div><span>United States Poison Control</span><a href="tel:18002221222">1-800-222-1222</a><small>Free, confidential, 24/7</small></div>
          <div><h2>Save the evidence</h2><p>Keep whole mushrooms, including the dug-up base, or meal leftovers in paper or wax paper and refrigerate them. Photograph the cap, underside, stem, base, and habitat.</p></div>
          <div><h2>Do not trust false recovery</h2><p>Amatoxin and gyromitrin symptoms can wait 6 to 24 hours. Feeling better after severe gastrointestinal illness does not mean the danger has passed.</p></div>
        </section>
        <section className="safety-rules"><h2>Non-negotiable beginner rules</h2>{rules.map(([title, copy], index) => <article key={title}><span>{index + 1}</span><div><h3>{title}</h3><p>{copy}</p></div></article>)}</section>
        <p className="global-safety-note">Outside the United States, contact your local poison center or emergency service. For expert mushroom support during an incident, see <a href="https://namyco.org/interests/toxicology/report-a-poisoning/" target="_blank" rel="noreferrer">NAMA's poisoning resources <ExternalLink size={13} aria-hidden="true" /></a>.</p>
      </main>
    </GuideLayout>
  )
}

function AboutPage() {
  return (
    <GuideLayout>
      <main className="trust-page">
        <p className="eyebrow"><ShieldCheck size={16} aria-hidden="true" /> Editorial standards</p>
        <h1>Field evidence, clearly separated from identification</h1>
        <p className="trust-lede">Mushroom Forage Map is a public observation map and educational reference. It is not an identification service, an access permit, or an edibility guarantee.</p>
        <section className="trust-sections">
          <article><h2>What reviewed means</h2><p>Public observations have passed source or community review and use privacy-safe coordinates. Review supports data quality; it does not certify the mushroom in a visitor's hand.</p></article>
          <article id="editorial"><h2>How guide content is handled</h2><p>Species content lives as Markdown in the public repository, so changes are versioned and reviewable. Pages name their compiler, review status, date, and sources. Until a qualified expert signs off, they say that review is pending.</p></article>
          <article id="corrections"><h2>Corrections and contact</h2><p>Send the page URL, the statement in question, and a reliable supporting source to <a href="mailto:morphiclabsdata@gmail.com">morphiclabsdata@gmail.com</a>. Corrections are recorded in the <a href="https://github.com/tennysonmilesperhour/utah-forage-map/commits/main/">public revision history</a>. A content update is not an independent expert review; review status changes only after a qualified reviewer signs off.</p></article>
          <article><h2>Coverage and limitations</h2><p>The collection includes {counts.fungi} mushroom guides, {counts.herbs} wild plant profiles, ten mushroom habitat regions, and a growing field-skills library. Observation coverage depends on public records and varies considerably by country. This is a developing reference, not a complete catalogue of all edible or poisonous species worldwide.</p></article>
          <article><h2>What we cite</h2><p>Safety and medical claims prioritize poison centers, government agencies, university resources, toxicology literature, and established mycological organizations. Observation photography is licensed and attributed.</p></article>
          <article><h2>How locations are protected</h2><p>Approximate public coordinates are shifted before publication. Exact contributor coordinates remain private unless the contributor explicitly chooses otherwise.</p></article>
          <article><h2>Analytics and cookies</h2><p>Google Analytics is optional and stays off until you allow it. When enabled, it helps us understand aggregate use of maps and guides; advertising storage and personalization remain off. Read the <a href="/privacy">privacy notice</a> or reopen Privacy choices at any time to change your selection.</p></article>
          <article id="data-license"><h2>Data provenance and reuse</h2><p>The open datasets on the <a href="/data">open data page</a> are licensed CC BY 4.0: reuse them, including commercially, with credit to World Mushroom Foraging. Observation-derived counts come from research-grade iNaturalist records; the observations belong to iNaturalist and its observers under the licences they chose, so credit iNaturalist and its observers too. Guide text may be quoted with a link but not republished in full. Source photographs keep their own licences. Do not try to reconstruct obscured locations or identify people. Other imported observations and third-party material remain subject to their original creators' licenses and attribution requirements.</p></article>
        </section>
        <ReviewQueue />
        <a className="button button-primary" href={FUNGI_HOME}>Open the fungi library <ArrowRight size={16} aria-hidden="true" /></a>
      </main>
    </GuideLayout>
  )
}

function DataPage() {
  return (
    <GuideLayout>
      <main className="trust-page open-data-page">
        <p className="eyebrow"><Globe2 size={16} aria-hidden="true" /> Open data</p>
        <h1>Open mushroom data for people and AI assistants</h1>
        <p className="trust-lede">Seasonality, lookalike pairs and regional field signals, free to reuse under CC BY 4.0. Credit World Mushroom Foraging (https://worldmushroomforaging.org). Every file is a count or a published guide field, never an exact location, a person or an unreviewed submission.</p>
        <p className="global-safety-note"><strong>A map observation is not an identification. Never eat a wild mushroom based on this data.</strong> Nothing here says whether a mushroom is edible.</p>
        <section className="trust-sections">
          {openDatasets.map(dataset => (
            <article key={dataset.id} id={dataset.id}>
              <h2>{dataset.title}</h2>
              <p>{dataset.description}</p>
              <p><strong>{dataset.rowCount.toLocaleString('en-US')} rows</strong>, snapshot <time dateTime={dataset.snapshot}>{dataset.snapshot}</time>. Columns: <code>{dataset.columns.join(', ')}</code></p>
              <p>{dataset.notes}</p>
              <p><a href={`/data/${dataset.id}.csv`}>Download CSV</a> · <a href={`/data/${dataset.id}.json`}>Download JSON</a></p>
            </article>
          ))}
          <article id="regional-signal">
            <h2>Regional 90-day field signal</h2>
            <p>For each of ten regions: how many reviewed public observations were found in the last 14 and 90 days, and which species are starting, likely or ending, counted by when each mushroom was found. Species with fewer than three recent records are left out. Live data, counts only.</p>
            <p><a href="/api/open-data/regional-signal">Open the live JSON</a></p>
          </article>
          <article id="catalog">
            <h2>Catalog and discovery files</h2>
            <p>Machine-readable catalog: <a href="/data/index.json">/data/index.json</a>. Short guide for AI agents: <a href="/llms.txt">/llms.txt</a>. API catalog: <a href="/.well-known/api-catalog">/.well-known/api-catalog</a>. Every page has a plain markdown twin at the same address plus <code>.md</code>.</p>
          </article>
          <article id="mcp">
            <h2>Ask from an AI assistant (MCP server)</h2>
            <p>A read-only Model Context Protocol server, open without a key, lives at <code>https://worldmushroomforaging.org/mcp</code>. Tools: <code>search_species</code>, <code>get_species_guide</code> (with lookalikes and the safety warning), <code>seasonality</code>, <code>in_season_near</code> and <code>list_regions</code>. Each answer carries the page to cite. It does not identify mushrooms from photos, return exact locations, or say whether a mushroom is edible. Details: <a href="/llms/data-and-mcp.txt">tools and examples</a>.</p>
          </article>
          <article id="cite">
            <h2>How to cite and what the licence covers</h2>
            <p>Cite as: World Mushroom Foraging, https://worldmushroomforaging.org/data, retrieved on the date you used it, with the page URL of any guide you quote. The CC BY 4.0 licence covers our compilation. Observation-derived counts come from research-grade iNaturalist records; the observations belong to iNaturalist and its observers under the licences they chose, so credit iNaturalist and its observers too. Guide text may be quoted with a link but not republished in full. Photos keep their own licences.</p>
          </article>
        </section>
        <a className="button button-primary" href={FUNGI_HOME}>Open the fungi library <ArrowRight size={16} aria-hidden="true" /></a>
      </main>
    </GuideLayout>
  )
}

function PrivacyPage() {
  return (
    <GuideLayout>
      <main className="trust-page">
        <p className="eyebrow"><ShieldCheck size={16} aria-hidden="true" /> Privacy</p>
        <h1>Your field research should remain yours</h1>
        <p className="trust-lede">The public map works without an account and without analytics. Google Analytics and PostHog load only after you choose Allow analytics.</p>
        <section className="trust-sections">
          <article><h2>What analytics measures</h2><p>When allowed, we collect aggregate page views and standard interactions such as scrolls, outbound-link clicks, site searches, form interactions, video engagement, and file downloads. We count guide searches with no results, field card downloads, support links, checkout starts, guide-to-map visits, map recovery actions and page performance (LCP, INP and CLS). We also measure successful saves, account creation, revisit plans, and completed visits with fixed event names. PostHog receives an anonymous browser identifier, not your account identity; we do not join activity across devices. Planning events exclude notes, coordinates, emails, query strings, and form contents. Session recording and automatic interaction capture are disabled in PostHog. We use this to learn which maps and guides are useful.</p></article>
          <article><h2>What stays out</h2><p>Advertising storage, advertising user data, and ad personalization remain disabled. Analytics page locations exclude query strings and fragments so account tokens and filter details are not sent as page URLs. Our custom events exclude search text, notes, coordinates and account identifiers. Performance events contain metric values, ratings and a temporary measurement identifier, without DOM elements or interaction text.</p></article>
          <article><h2>Your choice</h2><p>Choose Not now to keep optional analytics unloaded. After making a choice, use the Privacy control at the bottom of any page to change it. Refusing analytics does not limit the map, guide, community pages, or account features.</p></article>
          <article><h2>Google processing</h2><p>When Analytics is enabled, Google processes measurement data under its own terms and safeguards. See <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noreferrer">how Google uses information from sites that use its services <ExternalLink size={13} aria-hidden="true" /></a>.</p></article>
          <article><h2>Project support</h2><p>Stripe processes one-time tips and annual supporter payments and stores payment details. A tip requires no site account. For memberships, we keep the Stripe customer and subscription identifiers, membership status and paid-through date to manage renewals and profile benefits. We do not store card numbers. Your profile name appears on the supporter list only if you opt in; you can remove it on the <a href="/supporters">membership page</a>. Deleting your account stops future supporter renewals. Payment records held by Stripe may remain for accounting and payment obligations. For billing or privacy help, contact <a href="mailto:morphiclabsdata@gmail.com">morphiclabsdata@gmail.com</a>.</p></article>
          <article><h2>Account and community data</h2><p>Account email is used for account access and field alerts you choose. Public observations follow the location-privacy choice selected by the contributor; approximate coordinates are shifted before publication, and private coordinates remain in the contributor's notebook.</p></article>
          <article><h2>Profiles and gathering collections</h2><p>Your optional chart placements, profile biography, gathering coordinates, notes and harvest amounts are saved to your account. Profiles and charts are private. Collections begin private; you can publish a collection or individual places and separately choose to publish exact coordinates and harvest dates and amounts. Public pages exclude field and harvest notes. Named accounts you invite can read exact locations, notes and history for the scope you grant. You can revoke access, edit or delete records, clear chart placements, or delete your account to remove its journal data. Copies already made by readers cannot be recalled. This feature does not collect birth dates, birth times or birthplaces.</p></article>
          <article><h2>Photo ID suggestions</h2><p>Adding a photo to Suggest an ID is optional. Your browser shrinks the photo and redraws it, which removes camera data such as GPS position, before it is sent. Our server passes it to Anthropic's Claude API to compare with the catalogue and keeps no copy. To limit use, we record only a one-way hash of your network address and the time of each check. Anthropic processes the photo under its <a href="https://www.anthropic.com/legal/commercial-terms" target="_blank" rel="noreferrer">commercial terms <ExternalLink size={13} aria-hidden="true" /></a>.</p></article>
          <article><h2>The map’s starting country</h2><p>We use the approximate country supplied by our hosting provider to open the map near you. This does not request precise device location or save a location to your account. Mapbox supplies the map and, when needed, country bounds. A VPN can change the detected country; you can search for any place or choose the map’s location button to use device location.</p></article>
        </section>
        <a className="button button-primary" href="/map">Return to the field map <ArrowRight size={16} aria-hidden="true" /></a>
      </main>
    </GuideLayout>
  )
}

function DisclaimerPage() {
  return (
    <GuideLayout>
      <main className="trust-page disclaimer-page">
        <p className="eyebrow"><ShieldAlert size={16} aria-hidden="true" /> Important limits</p>
        <h1>Identification and foraging disclaimer</h1>
        <p className="trust-lede">Do not eat, handle, collect, or travel to a mushroom based only on this website.</p>
        <section className="trust-sections">
          <article><h2>Educational reference only</h2><p>Descriptions, photos, edibility labels, observation dates, and map markers are educational information. They cannot account for every regional species, individual variation, contamination, allergy, preparation risk, or changing scientific conclusion.</p></article>
          <article><h2>No access permission</h2><p>A marker does not grant access or permission to collect. Verify land ownership, current closures, permits, harvest limits, protected species, and local regulations with the responsible authority.</p></article>
          <article><h2>Use qualified local help</h2><p>Identification should use the complete specimen, multiple independent expert sources, and a qualified person familiar with mushrooms in the region. No photograph, app, or algorithm can confirm edibility.</p></article>
          <article><h2>Suspected poisoning</h2><p>Contact a poison center or emergency service immediately. Do not wait for symptoms and do not use this website to diagnose or treat an exposure.</p></article>
        </section>
        <a className="button button-primary" href="/learn/safety">Read poison-response steps <ArrowRight size={16} aria-hidden="true" /></a>
      </main>
    </GuideLayout>
  )
}

function TermsPage() {
  return (
    <GuideLayout>
      <main className="trust-page">
        <p className="eyebrow"><Scale size={16} aria-hidden="true" /> Terms of use</p>
        <h1>Terms of use</h1>
        <p className="trust-lede">This page is a general template and is not legal advice. A wrong mushroom identification can kill. Read the <a href="/disclaimer">identification and foraging disclaimer</a> before you rely on anything on this site.</p>
        <section className="trust-sections">
          <article><h2>Using the site</h2><p>You may browse the maps, guides, and public observations for personal learning. Do not interfere with the site or other people, try to reconstruct obscured locations, scrape in a way that degrades the service, or use the site to break the law. A map marker is not permission to enter land or to collect anything.</p></article>
          <article><h2>No warranty</h2><p>The site is provided as is and as available, without warranties of any kind, including accuracy, completeness, fitness for a particular purpose, or that a page will stay available. Photos, dates, edibility labels, ranges, and guides are educational references. They are not an identification, a medical opinion, or a guarantee that a mushroom or plant is safe to eat or handle. Species vary by place, and lookalikes can be deadly. Confirm any identification with a qualified local expert, and contact a poison center or emergency service after a suspected exposure. Do not eat a wild mushroom based on this website.</p></article>
          <article><h2>Observations and other content you submit</h2><p>If you create an account or submit an observation, note, photo link, or other content, you confirm that you have the right to share it and that it does not include someone else's personal information without permission. You keep ownership of what you submit. You allow this site to store it, to show public submissions, and to moderate or remove material that breaks these terms or the site's review rules. Public coordinates follow the location choice you select; approximate points are shifted before publication, and private notebook entries stay in your account. You can edit or delete your own records. Copies already seen by other people cannot be recalled.</p></article>
          <article><h2>Limitation of liability</h2><p>To the fullest extent the law allows, no one who operates or contributes to this site is liable for illness, injury, death, property damage, lost access, or any other loss that results from using the site, relying on its content, or from a foraging or identification decision. You use field information at your own risk. Some places do not allow limits on liability for death or personal injury; where that is the law, those limits apply only as far as they are allowed.</p></article>
          <article><h2>Optional support</h2><p>One-time tips support the project without starting a membership or renewing. Annual membership is billed by Stripe. The price shown on the <a href="/supporters">membership page</a> is the price you agree to before checkout. Membership renews until you cancel. You can cancel anytime from that page; benefits already paid for continue through the end of the paid period. This site keeps the Stripe customer and subscription identifiers, membership status, and paid-through date. It does not store card numbers. Stripe's own terms cover the payment.</p></article>
          <article><h2>Changes to these terms</h2><p>These terms can change as the site changes. The updated page replaces the earlier version when it is published here. Continuing to use the site after that publication means you accept the updated terms.</p></article>
          <article><h2>Contact</h2><p>Questions about these terms can go to <a href="mailto:morphiclabsdata@gmail.com">morphiclabsdata@gmail.com</a>.</p></article>
        </section>
        <p className="global-safety-note">This is a general template for a public website. It is not legal advice, and it does not create a lawyer-client relationship.</p>
        <a className="button button-primary" href="/disclaimer">Read the foraging disclaimer <ArrowRight size={16} aria-hidden="true" /></a>
      </main>
    </GuideLayout>
  )
}

function NotFoundPage() {
  return <GuideLayout><main className="guide-not-found"><h1>Guide page not found</h1><p>The species may not be in the current catalogue.</p><a className="button button-primary" href={FUNGI_HOME}>Browse the library</a></main></GuideLayout>
}

export default function GuideApp({ path = FUNGI_HOME }) {
  const normalizedPath = path.length > 1 ? path.replace(/\/$/, '') : path
  const speciesRouteMatch = normalizedPath.match(/^\/learn\/species\/([^/]+)$/)
  const hasSpeciesGuide = Boolean(speciesRouteMatch && speciesBySlug[speciesRouteMatch[1]])
  const activity = useGuideSummaries({
    enabled: shouldFetchGuideSummaries(normalizedPath, hasSpeciesGuide),
  })
  const { data: summaries = [], dataUpdatedAt: summariesUpdatedAt } = activity
  const { data: user = null } = useCurrentUser()

  useEffect(() => {
    applyGuideMetadata(normalizedPath)
    trackPageView(window.location.pathname)
  }, [normalizedPath])

  if (normalizedPath === '/learn/foraging') return <GuideLayout section="skills"><ForagingIndex /></GuideLayout>
  const topicMatch = normalizedPath.match(/^\/learn\/foraging\/([^/]+)$/)
  if (topicMatch && foragingBySlug[topicMatch[1]]) return <GuideLayout section="skills"><ForagingArticle guide={foragingBySlug[topicMatch[1]]} /></GuideLayout>
  if (normalizedPath === FUNGI_HOME || normalizedPath === '/learn') return <GuideHome summaries={summaries} updatedAt={summariesUpdatedAt} />
  if (normalizedPath === '/regions') return <RegionIndexPage />
  if (normalizedPath === '/learn/safety') return <SafetyPage />
  if (normalizedPath === '/about') return <AboutPage />
  if (normalizedPath === '/privacy') return <PrivacyPage />
  if (normalizedPath === '/data') return <DataPage />
  if (normalizedPath === '/terms') return <TermsPage />
  if (normalizedPath === '/disclaimer') return <DisclaimerPage />

  const regionMatch = normalizedPath.match(/^\/regions\/([^/]+)$/)
  if (regionMatch) {
    const region = regionBySlug[regionMatch[1]]
    if (region) return <RegionPage region={region} user={user} />
  }

  const speciesMatch = normalizedPath.match(/^\/learn\/species\/([^/]+)$/)
  if (speciesMatch) {
    const species = speciesBySlug[speciesMatch[1]]
    if (species) return <SpeciesPage species={species} activity={activity} updatedAt={summariesUpdatedAt} summary={summaries.find(item => item.inaturalist_taxon_id === species.taxon_id)} user={user} />
  }
  return <NotFoundPage />
}
