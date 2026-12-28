import DataFreshness from './components/DataFreshness'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, CheckCircle2, Filter, List, MailCheck, MapPin, NotebookPen, SearchX, Sparkles, Sprout } from 'lucide-react'
import ObservationList from './components/ObservationList'
import './field-planning.css'
import { getApiError } from './hooks/useAuth'
import AppHeader from './components/AppHeader'
import AuthDialog from './components/AuthDialog'
import CommunityPanel from './components/CommunityPanel'
import GuestPrompt from './components/GuestPrompt'
import OccurrenceLegend from './components/OccurrenceLegend'
import ObservationRecord from './components/ObservationRecord'
import PlaceSearch from './components/PlaceSearch'
import Sidebar from './components/Sidebar'
import SubmitDrawer from './components/SubmitDrawer'
import { useCurrentUser, useLogout, useVerifyEmail } from './hooks/useAuth'
import { useSavedLocations, useSaveLocation } from './hooks/useAccount'
import { useCreateAlert, useObservationRecord } from './hooks/useCompanion'
import { useCommunityPortal, useCreateSighting, useSightings, useSpecies } from './hooks/useSightings'
import { useGrowingZone, useOccurrence } from './hooks/useOccurrence'
import { useUnitSystem } from './hooks/useUnits'
import { useVisitorCountry } from './hooks/useVisitorCountry'
import { viewportForTarget } from './lib/fieldPlanning'
import { countActiveFilters, DEFAULT_FILTERS } from './lib/filters'
import { regionBySlug, regions } from './data/regions'
import { canLoadSightings } from './lib/mapSearch'
import { observationPhase, openObservationList } from './lib/mapNavigation'
import { hemisphereFor } from './data/occurrence'
import { speciesIndexBySlug, speciesIndexByTaxon } from './content/species-index.generated'
import { applyPageMetadata, pathForView, viewFromPathname } from './lib/seo'
import { trackPageView, trackFieldEvent } from './lib/googleTag'
import './mycelial.css'
import './occurrence.css'

const AccountWorkspace = lazy(() => import('./components/AccountWorkspace'))
const MapView = lazy(() => import('./components/MapView'))
const IdentifyPanel = lazy(() => import('./components/IdentifyPanel'))
const hasMap = Boolean(import.meta.env.VITE_MAPBOX_TOKEN)
function listForRoute(params) {
  return openObservationList(params, {
    hasMap,
    compact: typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches,
  })
}

export default function App({ path = '/map' }) {
  const initialParams = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
  const initialTaxonId = Number(initialParams.get('taxon')) || undefined
  const initialRegion = regionBySlug[initialParams.get('region')]
  const initialObservationId = initialParams.get('observation')
  const initialListOpen = listForRoute(initialParams)
  const [filters, setFilters] = useState(() => ({ ...DEFAULT_FILTERS, taxon_id: initialTaxonId }))
  const [placeText, setPlaceText] = useState('')
  const [viewport, setViewport] = useState(() => initialRegion ? viewportForTarget({ bbox: initialRegion.bounds }) : null)
  const [selectedRegionSlug, setSelectedRegionSlug] = useState(() => initialRegion?.slug ?? '')
  const [mapAreaSelected, setMapAreaSelected] = useState(() => Boolean(initialRegion))
  const [mapSettled, setMapSettled] = useState(() => Boolean(initialRegion && initialListOpen))
  const viewportTimerRef = useRef(null)
  const [flyTarget, setFlyTarget] = useState(() => initialRegion ? { bbox: initialRegion.bounds } : null)
  const [lastCamera, setLastCamera] = useState(null)
  const [selected, setSelected] = useState(null)
  const [draftLocation, setDraftLocation] = useState(null)
  const [visitDraft, setVisitDraft] = useState(null)
  const [mapError, setMapError] = useState(false)
  const [mapAttempt, setMapAttempt] = useState(0)
  const [authMode, setAuthMode] = useState(initialParams.get('reset') ? 'reset' : null)
  const [resetToken] = useState(initialParams.get('reset'))
  const [pendingAction, setPendingAction] = useState(null)
  const [pendingSaveTarget, setPendingSaveTarget] = useState(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [activeView, setActiveView] = useState(() => viewFromPathname(typeof window === 'undefined' ? path : window.location.pathname))
  const [submissionOpen, setSubmissionOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [accountInitialTab, setAccountInitialTab] = useState(() => initialParams.get('tab') || 'overview')
  const [followTarget] = useState(initialParams.get('follow'))
  const [followHandled, setFollowHandled] = useState(false)
  const [followPromptShown, setFollowPromptShown] = useState(false)
  const [accountLinkHandled, setAccountLinkHandled] = useState(null)
  const [observationHandled, setObservationHandled] = useState(false)
  const [toast, setToast] = useState('')
  const [userZoneFitKey, setZoneFitKey] = useState(null)
  const [listOpen, setListOpen] = useState(() => initialListOpen)
  const [hotspots, setHotspots] = useState(false)
  const [identifyOpen, setIdentifyOpen] = useState(() => initialParams.get('identify') === '1')
  const stageRef = useRef(null)
  const [guestPromptVisible, setGuestPromptVisible] = useState(
    () => { try { return typeof window === 'undefined' || window.localStorage.getItem('ufm:onboarding:guest-message:v1') !== 'true' } catch { return true } },
  )

  const { system: unitSystem } = useUnitSystem()
  const shouldLocateCountry = !initialRegion && !initialObservationId && !flyTarget
  const countryCamera = useVisitorCountry(shouldLocateCountry)
  const { data: user = null, isLoading: authLoading } = useCurrentUser()
  const logout = useLogout()
  const verifyEmail = useVerifyEmail()
  const saveLocation = useSaveLocation()
  const savedLocations = useSavedLocations(Boolean(user))
  const savedIds = useMemo(() => new Set((savedLocations.data ?? []).map(item => item.sighting_id)), [savedLocations.data])
  const createAlert = useCreateAlert()
  const sharedRecord = useObservationRecord(initialObservationId)
  const ready = Boolean(viewport) && canLoadSightings({ areaSelected: mapAreaSelected, mapSettled })
  const { data: sightings = [], isPending, isError, refetch: retrySightings } = useSightings(filters, viewport, ready)
  const phase = observationPhase({ areaSelected: mapAreaSelected, ready, pending: isPending, error: isError, count: sightings.length })
  const showMapStatus = !listOpen && !mapError && !submissionOpen && !selected && !identifyOpen
  const { data: species = [] } = useSpecies()
  const { data: portal = {}, isLoading: portalLoading } = useCommunityPortal(activeView !== 'map')
  const createSighting = useCreateSighting()
  const displayedSpeciesCount = new Set(sightings.map(item => item.species_id)).size
  const activeFilterCount = countActiveFilters(filters)
  const filterTaxonId = species.find(item => item.id === filters.species_id)?.inaturalist_taxon_id ?? filters.taxon_id
  // An open record focuses its own species; otherwise the species filter decides.
  const focusGuide = speciesIndexByTaxon[selected?.species?.inaturalist_taxon_id] ?? speciesIndexByTaxon[filterTaxonId] ?? null
  const focus = focusGuide ? { slug: focusGuide.slug, name: focusGuide.common_name, latin: focusGuide.latin_name } : null
  const occurrence = useOccurrence('fungi', focus?.slug, hotspots)
  const growingZone = useGrowingZone('fungi', focus?.slug)
  const zone = focus ? growingZone.data ?? null : null
  const hemisphere = hemisphereFor(viewport ? (viewport.north + viewport.south) / 2 : NaN)
  // A guide's "Show on map" link opens on the species' whole growing zone.
  const arrivalSlug = speciesIndexByTaxon[initialTaxonId]?.slug
  const zoneFitKey = userZoneFitKey ?? (!flyTarget && arrivalSlug && zone && focus?.slug === arrivalSlug ? `arrival:${arrivalSlug}` : null)
  const mapCentre = viewport ? {
    latitude: (viewport.north + viewport.south) / 2,
    longitude: viewport.west <= viewport.east ? (viewport.west + viewport.east) / 2 : ((viewport.west + viewport.east + 360) / 2 + 180) % 360 - 180,
  } : null

  // A taxon from the URL becomes a species filter as soon as the species list loads. This is
  // adjusted during render (not in an effect) and only while the filter still holds that taxon.
  const taxonMatch = initialTaxonId && filters.taxon_id === initialTaxonId
    ? species.find(item => item.inaturalist_taxon_id === initialTaxonId)
    : undefined
  if (taxonMatch) {
    setFilters(current => ({ ...current, taxon_id: undefined, species_id: taxonMatch.id }))
  }

  // A shared record can sit outside the loaded map window, so wait for the record itself
  // before deciding where to fly. This runs once, during render, when the record is known.
  if (initialObservationId && !observationHandled) {
    const match = sightings.find(item => item.id === initialObservationId) ?? sharedRecord.data
    // Open a missing record's panel after its first failed load rather than waiting out the retries.
    if (match || !sharedRecord.isPending || sharedRecord.failureCount) {
      setSelected(match ?? { id: initialObservationId })
      setObservationHandled(true)
      if (Number.isFinite(match?.latitude) && Number.isFinite(match?.longitude)) {
        setMapAreaSelected(true)
        const target = { center: [match.longitude, match.latitude] }
        setMapSettled(listOpen)
        setViewport(listOpen ? viewportForTarget(target) : null)
        // A new object each time is what moves the map; MapView compares by identity.
        setFlyTarget(target)
      }
    }
  }

  // A follow link asks a guest to register once, after the sign-in check finishes.
  if (!authLoading && !followHandled && followTarget && !user && !followPromptShown) {
    setFollowPromptShown(true)
    setPendingAction('follow')
    setAuthMode('register')
  }

  // An /account link opens the account for a member, or the sign-in form for a guest.
  const accountLinkState = authLoading || typeof window === 'undefined' || window.location.pathname !== '/account'
    ? null
    : user ? 'member' : 'guest'
  if (accountLinkState && accountLinkState !== accountLinkHandled) {
    setAccountLinkHandled(accountLinkState)
    if (accountLinkState === 'member') {
      setAccountInitialTab(initialParams.get('tab') || 'overview')
      setAccountOpen(true)
    } else {
      setAuthMode('login')
    }
  }

  useEffect(() => {
    // One draft for both sidebars. The hidden desktop panel must never undo
    // a locality entered on mobile or bring it back after a reset.
    const place = placeText.trim() || undefined
    if (place === filters.place) return undefined
    const timer = window.setTimeout(() => setFilters(current => ({ ...current, place })), 400)
    return () => window.clearTimeout(timer)
  }, [placeText, filters.place])

  function clearFilters() {
    setPlaceText('')
    setFilters({ ...DEFAULT_FILTERS })
  }

  useEffect(() => {
    // The toolbar wraps onto a second row on narrower screens; panels below it read its height.
    const stage = stageRef.current
    const toolbar = stage?.querySelector('.map-toolbar')
    if (!toolbar) return undefined
    const update = () => stage.style.setProperty('--map-toolbar-bottom', `${Math.round(toolbar.offsetTop + toolbar.offsetHeight)}px`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(toolbar)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!toast) return undefined
    const timeout = window.setTimeout(() => setToast(''), 3500)
    return () => window.clearTimeout(timeout)
  }, [toast])

  useEffect(() => {
    if (authLoading || followHandled || !followTarget || !user) return
    const [kind, value] = followTarget.split(':')
    const payload = kind === 'species'
      ? { kind, species_taxon_id: Number(value) }
      : { kind, region_slug: value }
    createAlert.mutateAsync(payload)
      .then(() => setToast('Weekly field bulletins are on.'))
      .catch(() => setToast('That field bulletin could not be created.'))
      .finally(() => {
        setFollowHandled(true)
        window.history.replaceState({}, '', '/map')
      })
    // The handoff is consumed once after authentication resolves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, followHandled, followTarget, user])

  useEffect(() => {
    applyPageMetadata(activeView)
    trackPageView(window.location.pathname)
  }, [activeView])

  useEffect(() => {
    function syncRoute() {
      window.clearTimeout(viewportTimerRef.current)
      setActiveView(viewFromPathname(window.location.pathname))
      const params = new URLSearchParams(window.location.search)
      const slug = regionBySlug[params.get('region')]?.slug ?? ''
      const region = regionBySlug[slug]
      const nextListOpen = listForRoute(params)
      setListOpen(nextListOpen)
      setSelected(null)
      setSelectedRegionSlug(slug)
      setMapAreaSelected(Boolean(region))
      setMapSettled(Boolean(region && nextListOpen))
      setViewport(region ? viewportForTarget({ bbox: region.bounds }) : null)
      setFlyTarget(region ? { bbox: region.bounds, selectedAt: Date.now() } : null)
    }
    window.addEventListener('popstate', syncRoute)
    return () => window.removeEventListener('popstate', syncRoute)
  }, [])

  useEffect(() => () => window.clearTimeout(viewportTimerRef.current), [])

  useEffect(() => {
    const token = initialParams.get('verify')
    if (!token) return
    verifyEmail.mutateAsync(token)
      .then(() => setToast('Email verified. Your field account is ready.'))
      .catch(() => setToast('That verification link is invalid or expired.'))
      .finally(() => window.history.replaceState({}, '', window.location.pathname))
    // The link is consumed once when the app starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function dismissGuestPrompt() {
    setGuestPromptVisible(false)
    try { window.localStorage.setItem('ufm:onboarding:guest-message:v1', 'true') } catch { /* Storage may be unavailable in private browsers. */ }
  }

  function openAuth(mode, action = null) {
    setPendingAction(action)
    setAuthMode(mode)
  }

  function openAccount(tab = 'overview') {
    setAccountInitialTab(tab)
    setAccountOpen(true)
  }

  function navigate(view, { replace = false } = {}) {
    const path = pathForView(view)
    if (window.location.pathname !== path) {
      window.history[replace ? 'replaceState' : 'pushState']({}, '', path)
    }
    setActiveView(view)
  }

  function openSubmission() {
    if (!user) {
      openAuth('register', 'submit')
      return
    }
    setVisitDraft(null)
    setDraftLocation(null)
    setSelected(null)
    setListOpen(false)
    setSubmissionOpen(true)
  }

  function focusSpecies(slug) {
    const taxonId = speciesIndexBySlug[slug]?.taxon_id
    const match = species.find(item => item.inaturalist_taxon_id === taxonId)
    setSelected(null)
    setFilters(current => ({ ...current, species_id: match?.id, taxon_id: match ? undefined : taxonId }))
    trackFieldEvent('id_helper_focus', 'fungi')
  }

  function goToPlace(target) {
    window.clearTimeout(viewportTimerRef.current)
    const params = new URLSearchParams(window.location.search)
    params.delete('region')
    const query = params.toString()
    window.history.pushState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
    setSelectedRegionSlug('')
    setSelected(null)
    setMapAreaSelected(true)
    setMapSettled(listOpen)
    setViewport(listOpen ? viewportForTarget(target) : null)
    setFlyTarget({ ...target, selectedAt: Date.now() })
  }

  function selectRegion(slug) {
    const region = regionBySlug[slug]
    window.clearTimeout(viewportTimerRef.current)
    setSelectedRegionSlug(region?.slug ?? '')
    setMapAreaSelected(Boolean(region))
    setMapSettled(Boolean(region && listOpen))
    setViewport(region && listOpen ? viewportForTarget({ bbox: region.bounds }) : null)
    setSelected(null)
    setFlyTarget(region ? { bbox: region.bounds, selectedAt: Date.now() } : null)
    const params = new URLSearchParams(window.location.search)
    if (region) params.set('region', region.slug)
    else params.delete('region')
    const query = params.toString()
    window.history.pushState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
  }

  function updateMapBounds(bounds, { initial = false, moving = false, camera } = {}) {
    if (moving) {
      window.clearTimeout(viewportTimerRef.current)
      setMapSettled(false)
      return
    }
    if (!initial) {
      setMapAreaSelected(true)
      setMapSettled(false)
    } else if (mapAreaSelected) {
      setMapSettled(false)
    }
    window.clearTimeout(viewportTimerRef.current)
    viewportTimerRef.current = window.setTimeout(() => {
      setLastCamera({ camera, target: flyTarget })
      setViewport(bounds)
      setMapSettled(true)
    }, 300)
  }

  function toggleListView() {
    const next = !listOpen
    if (next) {
      // WebGL can fail or be closed mid-flight. A list can use the bounds
      // directly without waiting for a moveend from an unmounted map.
      window.clearTimeout(viewportTimerRef.current)
      const bounds = viewport ?? viewportForTarget(flyTarget)
      setViewport(bounds)
      setMapAreaSelected(Boolean(bounds && mapAreaSelected))
      setMapSettled(Boolean(bounds))
    } else {
      setMapError(false)
    }
    setListOpen(next)
    setSelected(null)
    const params = new URLSearchParams(window.location.search)
    params.set('view', next ? 'list' : 'map')
    window.history.pushState({}, '', `${window.location.pathname}?${params.toString()}`)
  }

  function viewSightingOnMap(sighting) {
    navigate('map')
    setListOpen(false)
    setSelected(sighting)
    setFlyTarget({ center: [sighting.longitude, sighting.latitude], selectedAt: Date.now() })
  }

  function addFindFromCommunity() {
    navigate('map')
    openSubmission()
  }

  function createAccountFromCommunity() {
    navigate('map')
    openAuth('register')
  }

  function handleAuthenticated() {
    setAuthMode(null)
    if (pendingAction === 'submit') { setListOpen(false); setSubmissionOpen(true) }
    if (pendingAction === 'desk' || !pendingAction) openAccount('overview')
    if (pendingAction === 'save' && pendingSaveTarget) saveSelected(true, pendingSaveTarget)
    setPendingAction(null)
    setPendingSaveTarget(null)
  }

  async function saveSelected(skipAuthCheck = false, target = selected) {
    if (!target) return
    if (!user && !skipAuthCheck) {
      setPendingSaveTarget(target)
      openAuth('register', 'save')
      return
    }
    if (saveLocation.isPending) return
    if (savedIds.has(target.id)) { openAccount('saved'); return }
    try {
      await saveLocation.mutateAsync({
        sighting_id: target.id,
        title: target.species?.common_name ?? 'Saved observation',
        latitude: target.latitude,
        longitude: target.longitude,
      })
      trackFieldEvent('place_saved', 'fungi')
      setToast('Place saved. Plan your return in My field desk.')
    } catch (error) { trackFieldEvent('place_save_failed', 'fungi'); setToast(getApiError(error, 'This place could not be saved. Please try again.')) }
  }

  function closeSubmission() {
    setSubmissionOpen(false)
    setDraftLocation(null)
  }

  async function submitSighting(payload) {
    await createSighting.mutateAsync(payload)
    closeSubmission()
    setToast('Observation submitted for community review.')
  }

  async function signOut() {
    try { await logout.mutateAsync() } catch { setToast('Sign out failed. Please try again.'); return }
    closeSubmission()
    setAccountOpen(false)
    setToast('You are signed out. The public map is still available.')
  }

  return (
    <div className="app-shell mycelial-theme">
      <AppHeader
        user={user}
        authLoading={authLoading}
        activeView={activeView}
        onCreateAccount={() => openAuth('register')}
        onSignIn={() => openAuth('login')}
        onSubmitFind={openSubmission}
        onNavigate={navigate}
        onOpenAccount={() => openAccount()}
        onLogout={signOut}
      />

      <main className="workspace"><h1 className="sr-only">Fungi field map and community</h1>
        <Sidebar
          filters={filters}
          onChange={setFilters}
          placeText={placeText}
          onPlaceChange={setPlaceText}
          onClear={clearFilters}
          sightingCount={sightings.length}
          phase={phase}
          species={species}
        />

        <section ref={stageRef} className={`map-stage ${listOpen ? 'is-list' : ''} ${submissionOpen ? 'is-picking' : ''}`} aria-label="Worldwide mushroom observations map">
          {!listOpen && <Suspense fallback={<div className="map-loading" role="status"><span>Loading map...</span></div>}>
            {shouldLocateCountry && countryCamera.isLoading ? <div className="map-loading" role="status"><span>Loading map...</span></div> : <MapView key={mapAttempt} onMapError={setMapError}
              countryCamera={countryCamera.data}
              sightings={sightings}
              onSightingClick={setSelected}
              onBoundsChange={updateMapBounds}
              flyTarget={flyTarget}
              restoreCamera={lastCamera?.target === flyTarget ? lastCamera.camera : null}
              draftLocation={draftLocation}
              onMapClick={submissionOpen ? setDraftLocation : undefined}
              isPickingLocation={submissionOpen}
              density={hotspots ? occurrence.data ?? null : null}
              zone={zone}
              zoneFitKey={zoneFitKey}
            />}
          </Suspense>}

          <details className="map-data-status"><summary>Observation updates</summary><DataFreshness /></details>
          {mapError && !listOpen && <div className="map-failure" role="alert">
            <h2>The map could not load</h2>
            <p>You can browse observations by region without loading the map.</p>
            <button className="button button-primary" type="button" onClick={toggleListView}>Browse observations</button>
            <button className="button button-secondary" type="button" onClick={() => { trackFieldEvent('map_retry', 'fungi'); setMapError(false); setMapAttempt(value => value + 1) }}>Retry map</button>
            <a href="/regions">Regional guides</a>
          </div>}
          <div className="map-toolbar">
            {hasMap && <PlaceSearch onSelect={goToPlace} />}
            <label className="sr-only" htmlFor="map-region-select">Choose a region</label>
            <select id="map-region-select" className="map-filter-button map-region-select" value={selectedRegionSlug} onChange={event => selectRegion(event.target.value)}>
              <option value="">Choose a region</option>
              {regions.map(region => <option key={region.slug} value={region.slug}>{region.name}</option>)}
            </select>
            <button className="map-filter-button" type="button" onClick={() => setFiltersOpen(true)}>
              <Filter size={17} aria-hidden="true" /> Filters
              {activeFilterCount > 0 && <span className="filter-count" aria-label={`${activeFilterCount} active filters`}>{activeFilterCount}</span>}
            </button>
            <button className={`map-filter-button map-identify-button ${identifyOpen ? 'active' : ''}`} type="button" aria-expanded={identifyOpen} onClick={() => { setListOpen(false); setIdentifyOpen(open => !open) }}>
              <Sparkles size={17} aria-hidden="true" /> Suggest an ID
            </button>
            {hasMap && <button className="map-filter-button field-list-toggle" type="button" aria-pressed={listOpen} onClick={toggleListView}><List size={17} /> {listOpen ? 'Show map' : 'Browse list'}</button>}
            <button className="map-filter-button field-desk-toggle" type="button" onClick={() => user ? openAccount() : openAuth('register', 'desk')}><Bookmark size={17} /> My field desk</button>
            {phase === 'results' && <div className="map-results" aria-live="polite">
              <MapPin size={17} aria-hidden="true" />
              <strong>{sightings.length.toLocaleString()}</strong>
              <span>{sightings.length >= 1000 ? 'shown (limit)' : 'locations'}</span>
              <i aria-hidden="true" />
              <Sprout size={17} aria-hidden="true" />
              <strong>{displayedSpeciesCount}</strong>
              <span>species</span>
            </div>}
            {phase === 'loading' && !mapError && !listOpen && <div className="map-results" role="status">Loading observations…</div>}
            <button className="button button-primary map-submit-button" type="button" onClick={openSubmission}>
              <NotebookPen size={17} aria-hidden="true" /> Add a find
            </button>
            {user && !user.email_verified && !submissionOpen && !selected && (
              <button className="verification-notice" type="button" onClick={() => setAccountOpen(true)}>
                <MailCheck size={18} aria-hidden="true" /> Verify your email to secure account recovery
              </button>
            )}
          </div>

          <OccurrenceLegend
            className={`${listOpen || mapError ? 'field-hidden ' : ''}map-occurrence-legend ${selected ? 'is-compact' : ''}`}
            collection="fungi"
            focus={focus}
            hemisphere={hemisphere}
            zone={zone}
            zoneLoading={growingZone.isLoading}
            hotspots={hotspots}
            hotspotsStatus={occurrence.isError ? 'error' : occurrence.data ? 'ready' : 'loading'}
            onToggleHotspots={setHotspots}
            onFitZone={() => setZoneFitKey(Date.now())}
            onClear={selected ? () => setSelected(null) : () => setFilters(current => ({ ...current, species_id: undefined, taxon_id: undefined }))}
            clearLabel={selected ? 'Close this record' : 'Show all species'}
            guideHref={focus ? `/learn/species/${focus.slug}` : undefined}
          />

          {showMapStatus && phase === 'error' && <div className="map-empty-state" role="alert"><div><strong>Observations could not be loaded</strong><p>Your filters are still here.</p></div><button className="button button-secondary" onClick={() => { trackFieldEvent('map_retry', 'fungi'); retrySightings() }}>Retry records</button><a href="/">Open library</a></div>}
          {showMapStatus && phase === 'waiting' && <div className="map-empty-state map-region-prompt" role="status"><div><strong>Explore observations</strong><p>Move the map, search for a place or choose a region.</p></div></div>}
          {showMapStatus && phase === 'empty' && (
            <div className="map-empty-state" role="status">
              <SearchX size={22} aria-hidden="true" />
              <div>
                <strong>No observations match here</strong>
                <p>{activeFilterCount > 0 ? 'Clear filters or zoom out to widen the search.' : 'Zoom out or search another place.'}</p>
              </div>
              {activeFilterCount > 0 && (
                <button className="button button-secondary" type="button" onClick={() => { trackFieldEvent('map_empty_recovery', 'fungi'); clearFilters() }}>Clear filters</button>
              )}
            </div>
          )}

          {identifyOpen && !listOpen && (
            <Suspense fallback={null}>
              <IdentifyPanel className="map-identify-panel" collection="fungi" location={mapCentre} onClose={() => setIdentifyOpen(false)} onShowOnMap={focusSpecies} />
            </Suspense>
          )}

          {!authLoading && !user && guestPromptVisible && showMapStatus && phase === 'results' && (
            <GuestPrompt
              onDismiss={dismissGuestPrompt}
              onCreateAccount={() => openAuth('register')}
            />
          )}


          {listOpen && <ObservationList
            scope={regionBySlug[selectedRegionSlug]?.name ?? 'Selected map area'}
            speciesName={speciesIndexByTaxon[filterTaxonId]?.common_name}
            onBroaden={filters.recent_days ? () => setFilters(current => ({ ...current, recent_days: null })) : null}
            sightings={sightings}
            loading={phase === 'loading'}
            error={phase === 'error'}
            onRetry={retrySightings}
            onSelect={setSelected}
            onSave={item => saveSelected(false, item)}
            savedIds={savedIds}
            saving={saveLocation.isPending}
            user={user}
            onAccount={() => user ? openAccount('saved') : openAuth('register', 'desk')}
            onClear={clearFilters}
            waitingForArea={phase === 'waiting'}
          />}

          {selected && <ObservationRecord key={selected.id} saved={savedIds.has(selected.id)}
            sighting={selected}
            user={user}
            unitSystem={unitSystem}
            onClose={() => setSelected(null)}
            onSave={target => saveSelected(false, target)}
            saving={saveLocation.isPending}
            onCreateAccount={action => openAuth('register', action)}
            onOpenAccount={() => openAccount('settings')}
            onToast={setToast}
          />}
        </section>
      </main>

      {filtersOpen && (
        <div className="drawer-layer filter-drawer-layer">
          <button className="drawer-backdrop" type="button" onClick={() => setFiltersOpen(false)} aria-label="Close filters" />
          <Sidebar
            filters={filters}
            onChange={setFilters}
            placeText={placeText}
            onPlaceChange={setPlaceText}
            onClear={clearFilters}
            sightingCount={sightings.length}
            phase={phase}
            species={species}
            variant="mobile"
            onClose={() => setFiltersOpen(false)}
          />
        </div>
      )}

      {activeView !== 'map' && (
        <CommunityPanel
          key={activeView}
          portal={portal}
          loading={portalLoading}
          initialView={activeView}
          user={user}
          onClose={() => navigate('map')}
          onNavigate={navigate}
          onViewSighting={viewSightingOnMap}
          onAddFind={addFindFromCommunity}
          onCreateAccount={createAccountFromCommunity}
        />
      )}

      {submissionOpen && (
        <SubmitDrawer
          key={visitDraft?.id ?? 'new-find'}
          initialVisit={visitDraft}
          species={species}
          location={draftLocation}
          onSubmit={submitSighting}
          onClose={closeSubmission}
          creating={createSighting.isPending}
        />
      )}

      {accountOpen && user && (
        <Suspense fallback={<div className="toast" role="status">Opening your field desk…</div>}><AccountWorkspace
          key={`${user.id}:${accountInitialTab}`}
          user={user}
          species={species}
          initialTab={accountInitialTab}
          onClose={() => setAccountOpen(false)}
          onDeleted={() => { setAccountOpen(false); setToast('Your account has been deleted.') }}
          onToast={setToast}
          onExplore={() => { setAccountOpen(false); navigate('map'); setListOpen(true) }}
          onAddFind={() => { setAccountOpen(false); openSubmission() }}
          onRecordVisit={item => { setAccountOpen(false); navigate('map'); setSelected(null); setListOpen(false); setVisitDraft(item); setDraftLocation({ latitude: item.latitude, longitude: item.longitude }); setFlyTarget({ center: [item.longitude, item.latitude], selectedAt: Date.now() }); setSubmissionOpen(true); trackFieldEvent('visit_notebook_started', 'fungi') }}
          onOpenPlace={item => { setAccountOpen(false); setListOpen(false); navigate('map'); setFlyTarget({ center: [item.longitude, item.latitude], selectedAt: Date.now() }); setSelected(item.sighting_id ? { id: item.sighting_id } : null) }}
        /></Suspense>
      )}

      {authMode && (
        <AuthDialog
          mode={authMode}
          intent={pendingAction}
          resetToken={resetToken}
          onClose={() => { setAuthMode(null); setPendingAction(null) }}
          onAuthenticated={handleAuthenticated}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={19} aria-hidden="true" /> {toast}
        </div>
      )}
    </div>
  )
}
