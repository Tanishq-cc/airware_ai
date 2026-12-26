import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BrowserRouter, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import axios from 'axios'
import { MapContainer, TileLayer, CircleMarker, Popup, Polyline, Tooltip as MapTooltip, useMap } from 'react-leaflet'
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend, Filler } from 'chart.js'
import { Line } from 'react-chartjs-2'
import {
  AirAssistant,
  ExposureTracker,
  PollutionIntelligence,
  ScenarioBuilder,
  ReportsAnalytics,
  EnvironmentalAlerts,
} from './IntelligencePages.jsx'
import {
  PremiumDashboard,
  AirQualityPulse,
  CityComparison,
  FloatingAssistant,
  SettingsPage,
} from './VisualUpgrade.jsx'
import 'leaflet/dist/leaflet.css'
import './App.css'
import './AirAwareVisual.css'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend, Filler)

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000'

const navGroups = [
  ['OVERVIEW', [
    ['Overview', '/dashboard', 'grid'],
    ['Live Air Quality', '/map', 'air'],
    ['Air Quality Pulse', '/pulse', 'heart'],
  ]],
  ['INTELLIGENCE', [
    ['AI Forecasting', '/predictions', 'chart'],
    ['What-if Simulator', '/simulator', 'chart'],
    ['Pollution Intelligence', '/pollution-intelligence', 'air'],
    ['City Comparison', '/comparison', 'grid'],
  ]],
  ['PERSONAL', [
    ['Health Intelligence', '/health', 'heart'],
    ['Personal Exposure Tracker', '/exposure', 'clock'],
    ['Smart Route Planner', '/routes', 'route'],
  ]],
  ['COMMUNITY', [
    ['Community Reports', '/report', 'flag'],
    ['Alerts and Notifications', '/alerts', 'bell'],
    ['Reports and Analytics', '/analytics', 'chart'],
  ]],
  ['ADDITIONAL', [
    ['Profile and Settings', '/profile', 'grid'],
  ]],
]

const HEALTH_GROUP_OPTIONS = [
  ['general', 'General public'],
  ['children', 'Children'],
  ['older_adults', 'Older adults'],
  ['respiratory_sensitivities', 'Respiratory sensitivities'],
  ['outdoor_workers', 'Outdoor workers'],
  ['fitness_outdoors', 'Fitness and outdoor activities'],
]

const ROUTE_TRAVEL_MODES = [
  { value: 'driving', label: 'Driving', hint: 'By car', icon: 'car' },
  { value: 'cycling', label: 'Cycling', hint: 'By bike', icon: 'bike' },
  { value: 'walking', label: 'Walking', hint: 'On foot', icon: 'walk' },
]

function Icon({ name, size = 20 }) {
  const paths = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></>,
    map: <><path d="M9 18l-6 3V6l6-3 6 3 6-3v15l-6 3-6-3z"/><path d="M9 3v15M15 6v15"/></>,
    chart: <><path d="M3 3v18h18"/><path d="M7 16l4-5 4 3 5-7"/></>,
    heart: <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8z"/>,
    route: <><circle cx="6" cy="19" r="3"/><circle cx="18" cy="5" r="3"/><path d="M6 16V8a3 3 0 0 1 3-3h6M18 8v8a3 3 0 0 1-3 3H9"/></>,
    alert: <><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h16.9a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></>,
    pin: <><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.5"/></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></>,
    search: <><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></>,
    car: <><path d="M5 11l1.5-4.5A2 2 0 0 1 8.4 5h7.2a2 2 0 0 1 1.9 1.5L19 11"/><path d="M3 11h18v7H3z"/><path d="M6 18v2M18 18v2M6 14h.01M18 14h.01"/></>,
    bike: <><circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M6 17l4-7 4 7H6zM10 10h4M14 10l4 7M12 7h2"/></>,
    walk: <><circle cx="13" cy="5" r="2"/><path d="M11 21l2-6-3-3 2-4 4 3 3 1M10 12l-4 4-2 4M13 15l4 2 2 4"/></>,
    flag: <><path d="M5 21V5"/><path d="M5 5c5-4 9 4 14 0v10c-5 4-9-4-14 0"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    air: <><path d="M3 8h12a3 3 0 1 0-3-3M2 12h17a3 3 0 1 1-3 3M4 16h7"/></>,
    refresh: <><path d="M20 7v5h-5"/><path d="M4.9 9A7.5 7.5 0 0 1 18 5l2 2M4 17l2 2a7.5 7.5 0 0 0 13.1-4"/></>,
    sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42"/></>,
    moon: <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>,
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

function EmptyValue({ value, digits = 1 }) {
  return value == null ? <span>Not available</span> : <strong>{typeof value === 'number' ? value.toFixed(digits) : value}</strong>
}

function PageHeader({ eyebrow, title, action }) {
  return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1></div>{action}</div>
}

function Layout() {
  const navigate = useNavigate()
  const [locations, setLocations] = useState([])
  const [location, setLocation] = useState(localStorage.getItem('preferredLocation') || 'delhi')
  const [manualSearchLocation, setManualSearchLocation] = useState(() => {
    try { return JSON.parse(localStorage.getItem('manualSearchLocation') || 'null') } catch { return null }
  })
  const savedLocationExists = Boolean(localStorage.getItem('preferredLocation') || manualSearchLocation)
  const hasSavedLocation = useRef(savedLocationExists)
  const shouldAutoLocate = useRef(!savedLocationExists && Boolean(navigator.geolocation))
  const initialLocationFetch = useRef(true)
  const locationChoiceVersion = useRef(0)
  const dataRequestVersion = useRef(0)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [locationMode, setLocationMode] = useState('manual')
  const [popup, setPopup] = useState('')
  const [alertPanelOpen, setAlertPanelOpen] = useState(false)
  const [environmentAlerts, setEnvironmentAlerts] = useState([])
  const [alertsLoading, setAlertsLoading] = useState(false)
  const [alertsError, setAlertsError] = useState('')
  const [alertsForecastWarning, setAlertsForecastWarning] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [tracking, setTracking] = useState(false)
  const lastReverseLookup = useRef(0)
  const lastKnownPlace = useRef({ name: 'Current location' })
  const [profile, setProfile] = useState(() => {
    try { return JSON.parse(localStorage.getItem('airawareUser') || 'null') } catch { return null }
  })
  const [theme, setTheme] = useState(() => localStorage.getItem('airawareThemeV2') || 'light')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('airawareThemeV2', theme)
    const palette = theme === 'dark'
      ? { text: '#edf7f3', border: 'rgba(154, 196, 177, .12)' }
      : { text: '#18372b', border: 'rgba(52, 100, 77, .13)' }
    ChartJS.defaults.color = palette.text
    ChartJS.defaults.borderColor = palette.border
    ChartJS.defaults.plugins.legend.labels.color = palette.text
  }, [theme])

  async function fetchCurrent(options = {}) {
    const requestVersion = ++dataRequestVersion.current
    const choiceVersion = options.choiceVersion ?? locationChoiceVersion.current
    setError('')
    try {
      const params = options.lat != null && options.lon != null
        ? {
            lat: options.lat,
            lon: options.lon,
            name: options.name,
            state: options.state,
            country: options.country,
          }
        : manualSearchLocation
          ? {
              lat: manualSearchLocation.latitude,
              lon: manualSearchLocation.longitude,
              name: manualSearchLocation.city || manualSearchLocation.name,
              state: manualSearchLocation.state,
              country: manualSearchLocation.country,
            }
          : { location }
      const response = await axios.get(`${API}/air/current`, { params })
      if (requestVersion !== dataRequestVersion.current || choiceVersion !== locationChoiceVersion.current) return
      setData(response.data)
      setLocationMode(response.data.location_mode)
      const { name, state, country } = response.data.location || {}
      if (options.name || params.name || params.location) {
        setSearchQuery([name, state, country].filter(Boolean).join(', '))
        setSearchOpen(false)
        setSearchResults([])
      }
      if (options.name) {
        lastKnownPlace.current = { name, state, country }
        setManualSearchLocation(null)
        localStorage.removeItem('manualSearchLocation')
      }
    } catch (err) {
      if (requestVersion !== dataRequestVersion.current || choiceVersion !== locationChoiceVersion.current) return
      setError(err.response?.data?.detail || 'Environmental data could not be loaded.')
      setData(null)
    }
  }

  useEffect(() => {
    axios.get(`${API}/locations`).then((response) => setLocations(response.data.locations)).catch(() => setLocations([]))
  }, [])

  useEffect(() => {
    if (initialLocationFetch.current) {
      initialLocationFetch.current = false
      if (shouldAutoLocate.current) return
    }
    void fetchCurrent()
  }, [location])

  useEffect(() => {
    if (hasSavedLocation.current) return
    if (!navigator.geolocation) {
      setPopup('Current location is unavailable. Choose a city manually.')
      return
    }
    const choiceVersion = locationChoiceVersion.current
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (choiceVersion !== locationChoiceVersion.current || hasSavedLocation.current) return
        void fetchCurrentCoordinates(coords, true, choiceVersion)
      },
      () => {
        if (choiceVersion !== locationChoiceVersion.current || hasSavedLocation.current) return
        setPopup('Location permission was denied or unavailable. You can select a city manually.')
        void fetchCurrent({ choiceVersion })
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
    )
  }, [])

  function logout() {
    localStorage.removeItem('airawareToken')
    localStorage.removeItem('airawareUser')
    navigate('/login')
  }

  function selectLocation(id) {
    hasSavedLocation.current = true
    locationChoiceVersion.current += 1
    dataRequestVersion.current += 1
    setLocation(id)
    setTracking(false)
    setManualSearchLocation(null)
    localStorage.removeItem('manualSearchLocation')
    localStorage.setItem('preferredLocation', id)
    setSearchOpen(false)
    const selected = locations.find((item) => item.id === id)
    setSearchQuery(selected ? [selected.name, selected.state, selected.country].filter(Boolean).join(', ') : '')
  }

  async function fetchCurrentCoordinates(
    coords,
    forceReverse = false,
    choiceVersion = locationChoiceVersion.current,
  ) {
    let place = lastKnownPlace.current
    if (forceReverse || Date.now() - lastReverseLookup.current > 60000) {
      try {
        const reverse = await axios.get(`${API}/locations/reverse`, {
          params: { lat: coords.latitude, lon: coords.longitude },
        })
        place = reverse.data
        lastReverseLookup.current = Date.now()
      } catch {
        place = { name: 'Current location' }
      }
    }
    if (choiceVersion !== locationChoiceVersion.current) return
    await fetchCurrent({ lat: coords.latitude, lon: coords.longitude, ...place, choiceVersion })
  }

  function refreshLatest() {
    if (manualSearchLocation || locationMode === 'manual') {
      void fetchCurrent()
      return
    }
    if (!navigator.geolocation) {
      void fetchCurrent()
      setPopup('Current location is unavailable. Refreshed the selected city instead.')
      return
    }
    setSearchOpen(false)
    const choiceVersion = locationChoiceVersion.current
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (choiceVersion === locationChoiceVersion.current) {
          void fetchCurrentCoordinates(coords, true, choiceVersion)
        }
      },
      () => {
        if (choiceVersion !== locationChoiceVersion.current) return
        void fetchCurrent({ choiceVersion })
        setPopup('Could not access current location. Refreshed the selected city instead.')
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    )
  }

  async function toggleEnvironmentalAlerts() {
    if (alertPanelOpen) {
      setAlertPanelOpen(false)
      return
    }

    setAlertPanelOpen(true)
    setAlertsLoading(true)
    setEnvironmentAlerts([])
    setAlertsError('')
    setAlertsForecastWarning('')
    setPopup('')
    if (!data?.coordinates || data.provider_status === 'unavailable') {
      setEnvironmentAlerts([])
      setAlertsError('Current environmental readings are unavailable, so alerts cannot be checked.')
      setAlertsLoading(false)
      return
    }

    try {
      const { latitude, longitude } = data.coordinates
      let forecast = []
      try {
        const forecastResponse = await axios.get(`${API}/health-insights/forecast`, {
          params: { station_id: location, lat: latitude, lon: longitude },
          timeout: 15_000,
        })
        forecast = forecastResponse.data.forecast || []
      } catch {
        setAlertsForecastWarning('Forecast unavailable; checking alerts from current readings only.')
      }
      const forecastValue = (hours) => {
        const item = forecast.find((entry) => entry.hours === hours)
        return item?.status === 'available' && item.aqi != null ? item.aqi : undefined
      }
      const averages = data.aqi_details?.averages || {}
      const params = {
        aqi: data.aqi ?? undefined,
        pm2_5: data.pollutants?.pm2_5 ?? undefined,
        pm10: data.pollutants?.pm10 ?? undefined,
        no2: data.pollutants?.no2 ?? undefined,
        o3: data.pollutants?.o3 ?? undefined,
        co: data.pollutants?.co ?? undefined,
        pm2_5_24h: averages.pm2_5 ?? undefined,
        pm10_24h: averages.pm10 ?? undefined,
        no2_24h: averages.no2 ?? undefined,
        o3_8h: averages.o3 ?? undefined,
        co_8h_mg_m3: averages.co ?? undefined,
        forecast_1h: forecastValue(1),
        forecast_6h: forecastValue(6),
        forecast_24h: forecastValue(24),
        groups: profile?.health_groups?.length ? profile.health_groups.join(',') : 'general',
        location_name: data.location?.name || 'Selected location',
        data_source: data.source || 'Not available',
        observation_time: data.observation_time || undefined,
      }
      const response = await axios.get(`${API}/health-insights/alerts`, {
        params,
        timeout: 10_000,
      })
      setEnvironmentAlerts(
        [...new Map((response.data.alerts || []).map((item) => [item.id, item])).values()],
      )
    } catch (error) {
      setEnvironmentAlerts([])
      setAlertsError(
        error.response?.data?.detail || 'Environmental alerts could not be loaded. Try again.',
      )
    } finally {
      setAlertsLoading(false)
    }
  }

  function trackCurrentLocation() {
    if (!navigator.geolocation) {
      setPopup('Current location is unavailable in this browser.')
      return
    }
    hasSavedLocation.current = false
    const choiceVersion = ++locationChoiceVersion.current
    dataRequestVersion.current += 1
    setTracking(true)
    setSearchOpen(false)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (choiceVersion !== locationChoiceVersion.current) return
        void fetchCurrentCoordinates(coords, false, choiceVersion)
        setPopup('Tracking started. Your current location is now displayed.')
      },
      () => {
        if (choiceVersion !== locationChoiceVersion.current) return
        setTracking(false)
        setPopup('Location permission was denied or unavailable. You can search for a city manually.')
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  }

  useEffect(() => {
    if (!tracking || !navigator.geolocation) return
    const choiceVersion = locationChoiceVersion.current
    const watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (choiceVersion === locationChoiceVersion.current) {
          void fetchCurrentCoordinates(coords, false, choiceVersion)
        }
      },
      () => setPopup('Live location updates stopped. Check browser location permissions.'),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    )
    return () => navigator.geolocation.clearWatch(watchId)
  }, [tracking])

  useEffect(() => {
    if (searchQuery.trim().length < 2) {
      setSearchResults([])
      return
    }
    const timer = window.setTimeout(() => {
      axios.get(`${API}/locations/search`, { params: { q: searchQuery.trim() } })
        .then((response) => setSearchResults(response.data.results || []))
        .catch(() => setSearchResults([]))
    }, 350)
    return () => window.clearTimeout(timer)
  }, [searchQuery])

  async function selectSearchedLocation(result) {
    hasSavedLocation.current = true
    const choiceVersion = ++locationChoiceVersion.current
    const requestVersion = ++dataRequestVersion.current
    setSearchOpen(false)
    setSearchQuery(result.city || result.name)
    setLocationMode('current')
    setTracking(false)
    const selectedLocation = {
      ...result,
      city: result.city || result.name,
    }
    setManualSearchLocation(selectedLocation)
    localStorage.setItem('manualSearchLocation', JSON.stringify(selectedLocation))
    try {
      const response = await axios.get(`${API}/air/current`, {
        params: {
          lat: result.latitude,
          lon: result.longitude,
          name: selectedLocation.city,
          state: result.state,
          country: result.country,
        },
      })
      if (choiceVersion !== locationChoiceVersion.current || requestVersion !== dataRequestVersion.current) return
      setData(response.data)
      setLocationMode('manual')
      localStorage.setItem('preferredLocationName', result.name)
      setPopup(`Location changed to ${selectedLocation.city}.`)
    } catch (err) {
      if (choiceVersion !== locationChoiceVersion.current || requestVersion !== dataRequestVersion.current) return
      setError(err.response?.data?.detail || 'Environmental data could not be loaded for this location.')
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavLink to="/dashboard" className="brand" aria-label="AirAware AI dashboard">
          <div className="brand-mark"><span/><span/><span/></div>
          <div><strong>AIR AWARE</strong><small>AI</small></div>
        </NavLink>
        <nav className="main-nav" aria-label="Main navigation">
          {navGroups.map(([group, items]) => (
            <section className="nav-group" key={group} aria-label={group}>
              <p className="nav-group-label">{group}</p>
              {items.map(([label, path, icon]) => (
                <NavLink key={label} to={path} className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
                  <Icon name={icon}/><span>{label}</span>
                </NavLink>
              ))}
            </section>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="profile-avatar">{(profile?.name || 'User').slice(0, 2).toUpperCase()}</div>
          <div><strong>{profile?.name || 'Guest'}</strong><small>{profile ? 'Member' : 'Not signed in'}</small></div>
          <button className="more-button" aria-label="Profile menu" onClick={() => navigate('/profile')}>•••</button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="mobile-brand">AIR AWARE <b>AI</b></div>
          <div className="location-search">
            <Icon name="search" size={17}/>
            <input
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value)
                setSearchOpen(true)
              }}
              onFocus={() => setSearchOpen(true)}
              placeholder={data?.location?.name ? `Search near ${data.location.name}` : 'Search city or location'}
              aria-label="Search city or location"
            />
            {searchOpen && (
              <div className="location-results">
                {searchQuery.trim().length < 2 ? (
                  locations.map((item) => (
                    <button type="button" key={item.id} onClick={() => selectLocation(item.id)}>
                      <Icon name="pin" size={15}/><span>{item.name}, {item.state}</span>
                    </button>
                  ))
                ) : searchResults.length ? searchResults.map((result) => (
                  <button type="button" key={`${result.latitude}-${result.longitude}`} onClick={() => selectSearchedLocation(result)}>
                    <Icon name="pin" size={15}/><span>{result.city || result.name}<small>{result.state ? `${result.state}, ` : ''}{result.country}</small></span>
                  </button>
                )) : <div className="location-empty">No matching locations found</div>}
              </div>
            )}
          </div>
          <button className={tracking ? 'track-location active' : 'track-location'} type="button" onClick={tracking ? () => setTracking(false) : trackCurrentLocation}>
            <Icon name="pin" size={16}/>{tracking ? 'Stop tracking' : 'Track my location'}
          </button>
          <div className="top-actions">
            <button
              type="button"
              className="theme-button"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18}/>
            </button>
            <button
              className="bell-button"
              type="button"
              aria-label={environmentAlerts.length ? `Environmental alerts: ${environmentAlerts.length}` : 'Environmental alerts'}
              aria-expanded={alertPanelOpen}
              aria-controls="environment-alert-panel"
              onClick={toggleEnvironmentalAlerts}
            >
              <Icon name="bell" size={18}/>
              {environmentAlerts.length > 0 && <span/>}
            </button>
            {alertPanelOpen && (
              <section className="alert-popover" id="environment-alert-panel" aria-label="Environmental alerts">
                <div className="alert-popover-heading">
                  <div><small>LOCATION MONITORING</small><strong>Environmental alerts</strong></div>
                  <button type="button" className="alert-close" aria-label="Close alerts" onClick={() => setAlertPanelOpen(false)}>×</button>
                </div>
                {alertsLoading && <p className="alert-popover-state" role="status">Checking current conditions and reliable forecasts…</p>}
                {alertsError && <p className="alert-popover-error" role="alert">{alertsError}</p>}
                {alertsForecastWarning && <p className="alert-popover-state" role="status">{alertsForecastWarning}</p>}
                {!alertsLoading && !alertsError && environmentAlerts.length === 0 && (
                  <p className="alert-popover-state">No active alerts for {data?.location?.name || 'this location'} based on {alertsForecastWarning ? 'current readings' : 'available readings and reliable forecasts'}.</p>
                )}
                {environmentAlerts.map((item) => (
                  <article className={`alert-popover-item priority-${item.priority}`} key={item.id}>
                    <span>{item.priority} priority · {item.location}</span>
                    <strong>{item.title}</strong>
                    <p>{item.message}</p>
                  </article>
                ))}
                <button type="button" className="alert-view-all" onClick={() => {
                  setAlertPanelOpen(false)
                  navigate('/health')
                }}>View all health insights</button>
              </section>
            )}
          </div>
        </header>

        {popup && <div className="toast" role="status"><span>{popup}</span><button onClick={() => setPopup('')}>×</button></div>}

        <Routes>
          <Route path="/dashboard" element={
            <PremiumDashboard
              data={data}
              error={error}
              locationMode={locationMode}
              refresh={refreshLatest}
              navigate={navigate}
            />
          }/>
          <Route path="/map" element={<PollutionMap data={data} locations={locations}/>}/>
          <Route path="/pulse" element={<AirQualityPulse data={data} refresh={refreshLatest}/>}/>
          <Route path="/digital-twin" element={<PollutionMap data={data} locations={locations} digitalTwin/>}/>
          <Route path="/predictions" element={<Predictions location={location} data={data}/>}/>
          <Route path="/simulator" element={<ScenarioBuilder key={`${data?.coordinates?.latitude ?? ''}:${data?.coordinates?.longitude ?? ''}`} data={data}/>}/>
          <Route path="/pollution-intelligence" element={<PollutionIntelligence data={data}/>}/>
          <Route path="/comparison" element={<CityComparison/>}/>
          <Route path="/health" element={<Health data={data} location={location} profile={profile}/>}/>
          <Route path="/exposure" element={<ExposureTracker data={data}/>}/>
          <Route path="/routes" element={<RoutesPage data={data} locationMode={locationMode}/>}/>
          <Route path="/report" element={<ReportPage/>}/>
          <Route path="/alerts" element={<EnvironmentalAlerts data={data} profile={profile}/>}/>
          <Route path="/analytics" element={<ReportsAnalytics data={data} location={location}/>}/>
          <Route path="/assistant" element={<AirAssistant data={data}/>}/>
          <Route path="/profile" element={<ProfilePage profile={profile} setProfile={setProfile} logout={logout} location={location} locations={locations} currentLocation={data?.location} manualSearchLocation={manualSearchLocation} selectLocation={selectLocation} selectSearchedLocation={selectSearchedLocation}/>}/>
          <Route path="/settings" element={<SettingsPage profile={profile}/>}/>
          <Route path="*" element={<Navigate to="/dashboard" replace/>}/>
        </Routes>
      </main>
      <FloatingAssistant data={data}/>
    </div>
  )
}

function Dashboard({ data, error, locationMode, forecastRange, setForecastRange, refresh, navigate }) {
  const pollutants = [
    ['PM2.5', data?.pollutants?.pm2_5, 'µg/m³', '#ec6b58'],
    ['PM10', data?.pollutants?.pm10, 'µg/m³', '#e3a05d'],
    ['Ozone', data?.pollutants?.o3, 'µg/m³', '#62a88c'],
    ['NO₂', data?.pollutants?.no2, 'µg/m³', '#6d91a8'],
  ]
  const aqi = data?.aqi
  const horizonHours = Number(forecastRange)
  const referenceTime = parseProviderTime(data?.observation_time, data?.utc_offset_seconds)
  const hourlyTimes = data?.hourly?.time || []
  const hourlyValues = data?.hourly?.india_aqi || []
  const futurePoints = Number.isFinite(referenceTime)
    ? hourlyTimes.flatMap((time, index) => {
        const timestamp = parseProviderTime(time, data?.utc_offset_seconds)
        const value = Number(hourlyValues[index])
        return Number.isFinite(timestamp) && timestamp > referenceTime &&
          timestamp <= referenceTime + horizonHours * 60 * 60 * 1000 && Number.isFinite(value)
          ? [{ timestamp, value }]
          : []
      })
    : []
  const chartRows = [
    ...(Number.isFinite(referenceTime) && aqi != null && Number.isFinite(Number(aqi)) ? [{ timestamp: referenceTime, value: Number(aqi) }] : []),
    ...futurePoints,
  ]
  const chartValues = chartRows.map((point) => point.value)
  const chartMaximum = chartValues.length ? Math.max(...chartValues) : 0
  const chartAxisMaximum = Math.max(100, Math.ceil(chartMaximum / 100) * 100)
  const width = 680
  const height = 180
  const points = chartRows.map(({ value }, index) => [
    54 + (index / Math.max(chartRows.length - 1, 1)) * 590,
    132 - (value / chartAxisMaximum) * 105,
  ])
  const chartMidpoint = chartRows[Math.floor((chartRows.length - 1) / 2)]
  const midpointHours = chartMidpoint && chartRows.length > 1 && Number.isFinite(referenceTime)
    ? Math.max(1, Math.round((chartMidpoint.timestamp - referenceTime) / (60 * 60 * 1000)))
    : Math.max(1, Math.floor(horizonHours / 2))
  const chartEndHours = chartRows.length > 1 && Number.isFinite(referenceTime)
    ? Math.max(1, Math.round((chartRows[chartRows.length - 1].timestamp - referenceTime) / (60 * 60 * 1000)))
    : 0
  const guidanceLocation = data?.location?.name || 'your selected location'

  return (
    <div className="dashboard">
      <div className="page-heading">
        <div><p className="eyebrow">ENVIRONMENT OVERVIEW</p><h1>Good morning</h1></div>
        <button className="refresh-button" onClick={refresh}>Refresh latest <span>↻</span></button>
      </div>
      {error && <div className="error-banner">{error}</div>}
      {data?.provider_status === 'unavailable' && <div className="error-banner">Live environmental provider unavailable. No estimated or demo readings are shown.</div>}
      <div className="location-mode"><Icon name="pin" size={14}/>{locationMode === 'current' ? 'Using current location' : 'Using manually selected location'} · {data?.location?.name || 'Location unavailable'}</div>

      <section className="hero-grid">
        <article className="aqi-card">
          <div className="card-heading"><div><span className="status-dot"/><p>CURRENT AIR QUALITY</p></div><button aria-label="Dashboard settings" onClick={() => navigate('/profile')}>•••</button></div>
          <div className="aqi-main">
            <div className="aqi-value"><strong>{aqi == null ? '—' : Math.round(aqi)}</strong><span>India AQI</span></div>
            <div className="aqi-state"><span className="state-pill">{data?.category || 'Not available'}</span><p>{data?.guidance || 'No current guidance available.'}</p></div>
          </div>
          <div className="aqi-scale" aria-label="CPCB India AQI scale from 0 to 500">
            <div className="scale-track"/>
            {aqi != null && <span className="scale-marker" style={{left: `${Math.min(500, Math.max(0, Number(aqi))) / 5}%`}}/>}
            <div className="scale-labels">{[0, 50, 100, 200, 300, 400, 500].map((value) => <span key={value} style={{left: `${value / 5}%`}}>{value}</span>)}</div>
          </div>
          <small className="timestamp">India AQI is estimated from Open-Meteo grid pollutants using CPCB breakpoints; it is not a nearby monitor reading. Observation: {data?.observation_time || 'Not available'}</small>
          <div className="aqi-standard-comparison"><span><strong>US AQI comparison</strong><b>{data?.us_aqi == null ? 'Not available' : Math.round(data.us_aqi)}</b></span><small>Open-Meteo estimate using the US EPA AQI scale. Google may use a different station, provider, or update time, so readings can differ.</small></div>
        </article>
        <article className="weather-card">
          <div className="weather-top"><p>WEATHER</p><span>Current</span></div>
          <div className="weather-main"><div className="weather-icon"><span/></div><div>{data?.weather?.temperature == null ? <strong>—</strong> : <strong>{Math.round(data.weather.temperature)}°C</strong>}<p>{data ? 'Local conditions' : 'Not available'}</p></div></div>
          <div className="weather-stats"><div><span><small>Wind</small><b>{data?.weather?.wind_speed == null ? 'Not available' : `${data.weather.wind_speed} km/h`}</b></span></div><div><span><small>Humidity</small><b>{data?.weather?.humidity == null ? 'Not available' : `${data.weather.humidity}%`}</b></span></div></div>
        </article>
      </section>

      <section className="pollutant-grid">
        {pollutants.map(([name, value, unit, color]) => <article className="pollutant-card" key={name}><div><span className="pollutant-dot" style={{background: color}}/><p>{name}</p></div><EmptyValue value={value}/>{value != null && <small>{unit}</small>}<div className="mini-progress"><span style={{width: value == null ? '0%' : '60%', background: color}}/></div></article>)}
      </section>

      <section className="lower-grid">
        <article className="forecast-card">
          <div className="section-heading">
            <div><p>LOCAL AIR-QUALITY OUTLOOK</p><h2>AQI trend</h2></div>
            <select value={forecastRange} onChange={(event) => setForecastRange(event.target.value)} aria-label="Forecast time range"><option value="6">6 hours</option><option value="12">12 hours</option><option value="24">24 hours</option></select>
          </div>
          {points.length ? <>
            <div className="dashboard-chart-summary">
              <span><i/>Hourly India AQI estimate · {data?.source || 'provider'}</span>
              <span><strong>{Math.round(chartMaximum)}</strong><small>peak in range</small></span>
            </div>
            <svg className="line-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Provider hourly India AQI estimates for the next ${horizonHours} hours`}>
              <defs>
                <linearGradient id="dashboardAqiFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#78a892" stopOpacity=".24"/>
                  <stop offset="100%" stopColor="#78a892" stopOpacity=".015"/>
                </linearGradient>
              </defs>
              {[chartAxisMaximum, chartAxisMaximum / 2, 0].map((tick) => {
                const y = 132 - (tick / chartAxisMaximum) * 105
                return <g key={tick}><line x1="48" x2="654" y1={y} y2={y} className="chart-grid"/><text x="0" y={y + 3} className="chart-label">{Math.round(tick)}</text></g>
              })}
              {points.length > 1 && <polygon points={`54,132 ${points.map((point) => point.join(',')).join(' ')} 644,132`} className="chart-area"/>}
              {points.length > 1 && <polyline points={points.map((point) => point.join(',')).join(' ')} className="chart-line"/>}
              {points.length === 1 && <circle cx={points[0][0]} cy={points[0][1]} r="5" className="chart-dot"/>}
              {points.length > 1 && <><circle cx={points[0][0]} cy={points[0][1]} r="4" className="chart-dot"/><circle cx={points[points.length - 1][0]} cy={points[points.length - 1][1]} r="4" className="chart-dot"/></>}
            </svg>
            <div className="chart-times"><span>Now</span><span>{chartEndHours ? `+${midpointHours}h` : 'No outlook'}</span><span>{chartEndHours ? `+${chartEndHours}h` : '—'}</span></div>
          </> : <div className="dashboard-chart-empty"><span><Icon name="chart" size={20}/></span><strong>Hourly outlook unavailable</strong><p>There are no timestamped provider readings for this time range.</p></div>}
        </article>
        <article className="health-card">
          <div className="section-heading"><div><p>HEALTH INSIGHTS</p><h2>Today’s guidance</h2></div><Icon name="heart" size={19}/></div>
          <div className={`health-guidance-status${aqi == null ? ' is-unavailable' : ''}`}>
            <span className="health-guidance-pulse"/>
            <strong>{data?.category || 'AQI unavailable'}</strong>
            <small>{aqi == null ? 'Waiting for a reading' : `${Math.round(aqi)} India AQI`}</small>
          </div>
          <h3>{data?.guidance || 'Health guidance unavailable'}</h3>
          <p>{aqi == null
            ? 'Guidance will appear when current air-quality data is available.'
            : `Based on the current provider reading for ${guidanceLocation}. General awareness only, not medical advice.`}</p>
          <button onClick={() => navigate('/health')}><Icon name="chart" size={15}/>Explore health insights<span aria-hidden="true">→</span></button>
        </article>
      </section>
    </div>
  )
}

function MapCenter({ center, mapRef }) {
  const map = useMap()
  useEffect(() => {
    mapRef.current = map
    return () => { mapRef.current = null }
  }, [map, mapRef])
  useEffect(() => {
    if (center) map.setView(center, Math.max(map.getZoom(), 10))
  }, [center, map])
  return null
}

function aqiColor(aqi) {
  if (aqi == null) return '#8d9a94'
  if (aqi <= 50) return '#5b9b79'
  if (aqi <= 100) return '#a2a349'
  if (aqi <= 200) return '#d09a4c'
  if (aqi <= 300) return '#cf735b'
  if (aqi <= 400) return '#9b6475'
  return '#72505d'
}

function matchesAqiFilter(aqi, filter) {
  if (filter === 'all') return true
  if (aqi == null) return filter === 'unavailable'
  if (filter === 'good') return aqi <= 50
  if (filter === 'satisfactory') return aqi > 50 && aqi <= 100
  if (filter === 'moderate') return aqi > 100 && aqi <= 200
  if (filter === 'poor') return aqi > 200 && aqi <= 300
  if (filter === 'very-poor') return aqi > 300 && aqi <= 400
  if (filter === 'severe') return aqi > 400
  return false
}

function PollutionMap({ data, digitalTwin = false }) {
  const [center, setCenter] = useState(data?.coordinates ? [data.coordinates.latitude, data.coordinates.longitude] : [28.6139, 77.209])
  const [pointData, setPointData] = useState(data)
  const [search, setSearch] = useState('')
  const [suggestions, setSuggestions] = useState([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [mapSearchOpen, setMapSearchOpen] = useState(false)
  const [filter, setFilter] = useState('all')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [nearbyPlaces, setNearbyPlaces] = useState([])
  const [nearbyLoading, setNearbyLoading] = useState(false)
  const [nearbyError, setNearbyError] = useState('')
  const [nearbyMessage, setNearbyMessage] = useState('')
  const [nearbyRetry, setNearbyRetry] = useState(0)
  const [nearbyRadius, setNearbyRadius] = useState(25)
  const [showNearbyMarkers, setShowNearbyMarkers] = useState(true)
  const [mapBasemap, setMapBasemap] = useState('dark')
  const mapRef = useRef(null)
  const pointRequestVersion = useRef(0)

  useEffect(() => {
    if (!data?.coordinates) return
    pointRequestVersion.current += 1
    const next = [data.coordinates.latitude, data.coordinates.longitude]
    setCenter((current) => current[0] === next[0] && current[1] === next[1] ? current : next)
    setPointData(data)
    setLoading(false)
    setMessage('')
    setSearch([data.location?.name, data.location?.state, data.location?.country].filter(Boolean).join(', '))
  }, [data])

  const latitude = pointData?.coordinates?.latitude
  const longitude = pointData?.coordinates?.longitude
  useEffect(() => {
    if (latitude == null || longitude == null) {
      setNearbyPlaces([])
      setNearbyLoading(false)
      setNearbyMessage('')
      return
    }

    let active = true
    setNearbyLoading(true)
    setNearbyError('')
    setNearbyMessage('')
    setNearbyPlaces([])
    axios.get(`${API}/air/nearby`, {
      params: { lat: latitude, lon: longitude, radius_km: nearbyRadius },
      timeout: 30_000,
    }).then(({ data: response }) => {
      if (active) {
        setNearbyPlaces(response.places || [])
        setNearbyMessage(response.message || '')
      }
    }).catch((error) => {
      if (active) {
        setNearbyPlaces([])
        setNearbyMessage('')
        setNearbyError(error.response?.data?.detail || 'Nearby place AQI estimates are unavailable.')
      }
    }).finally(() => active && setNearbyLoading(false))
    return () => { active = false }
  }, [latitude, longitude, nearbyRadius, nearbyRetry])

  useEffect(() => {
    const query = search.trim()
    if (!mapSearchOpen || query.length < 2) return undefined

    let active = true
    const timer = window.setTimeout(async () => {
      setSearchLoading(true)
      setSearchError('')
      try {
        const response = await axios.get(`${API}/locations/search`, { params: { q: query } })
        if (!active) return
        if (response.data.error) {
          setSearchError(response.data.error)
          setSuggestions([])
        } else {
          setSuggestions(Array.isArray(response.data.results) ? response.data.results : [])
        }
      } catch (error) {
        if (active) {
          setSearchError(error.response?.data?.detail || 'Location search is temporarily unavailable. Try again.')
          setSuggestions([])
        }
      } finally {
        if (active) setSearchLoading(false)
      }
    }, 350)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [mapSearchOpen, search])

  async function loadPoint(lat, lon, name, state, country) {
    const requestVersion = ++pointRequestVersion.current
    setLoading(true)
    setMessage('')
    setNearbyPlaces([])
    setNearbyError('')
    setNearbyMessage('')
    setMapSearchOpen(false)
    setSuggestions([])
    try {
      const response = await axios.get(`${API}/air/current`, { params: { lat, lon, name, state, country } })
      if (requestVersion !== pointRequestVersion.current) return
      setPointData(response.data)
      setCenter([lat, lon])
      setSearch([name, state, country].filter(Boolean).join(', '))
      setNearbyRetry((retry) => retry + 1)
    } catch (error) {
      if (requestVersion !== pointRequestVersion.current) return
      setMessage(error.response?.data?.detail || 'No current air-quality data is available for this location.')
      setPointData(null)
    } finally {
      if (requestVersion === pointRequestVersion.current) setLoading(false)
    }
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setMessage('This browser does not support geolocation.')
      return
    }
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        const response = await axios.get(`${API}/locations/reverse`, { params: { lat: coords.latitude, lon: coords.longitude } })
        await loadPoint(coords.latitude, coords.longitude, response.data.name, response.data.state, response.data.country)
      } catch {
        await loadPoint(coords.latitude, coords.longitude, 'Current location')
      }
    }, () => setMessage('Location permission was denied. Search for a location instead.'))
  }

  function recenterMap() {
    const coordinates = pointData?.coordinates
    if (coordinates) {
      mapRef.current?.setView([coordinates.latitude, coordinates.longitude], 11, { animate: true })
    }
  }

  function searchMapArea() {
    const mapCenter = mapRef.current?.getCenter()
    if (!mapCenter) {
      setMessage('The map is still loading. Try again in a moment.')
      return
    }
    loadPoint(mapCenter.lat, mapCenter.lng, 'Map center')
  }

  const selectedArea = pointData?.location?.name || 'selected map area'
  const hasCurrentPoint = Boolean(pointData?.coordinates)
  const selectedLocationVisible = Boolean(
    hasCurrentPoint && matchesAqiFilter(pointData.aqi, filter),
  )
  const visibleNearbyPlaces = nearbyPlaces.filter((place) => matchesAqiFilter(place.grid_aqi, filter))

  return (
    <div className="dashboard">
      <PageHeader eyebrow={digitalTwin ? 'SPATIAL ESTIMATES · OPEN-METEO' : 'GEOGRAPHICAL COVERAGE'} title={digitalTwin ? 'City Digital Twin' : 'Pollution Map'}/>
      <div className="map-toolbar">
        <form className="map-search" onSubmit={(event) => {
          event.preventDefault()
          if (suggestions[0]) {
            loadPoint(suggestions[0].latitude, suggestions[0].longitude, suggestions[0].city || suggestions[0].name, suggestions[0].state, suggestions[0].country)
          } else {
            setMapSearchOpen(true)
          }
        }}>
          <input
            value={search}
            onFocus={() => setMapSearchOpen(true)}
            onChange={(event) => {
              setSearch(event.target.value)
              setMapSearchOpen(true)
              setSuggestions([])
              setSearchLoading(false)
              setSearchError('')
            }}
            placeholder="Search any city or area in India"
            aria-label="Search map location"
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={mapSearchOpen && search.trim().length >= 2}
            aria-controls="pollution-map-suggestions"
          />
          <button type="submit"><Icon name="search" size={14}/> Search</button>
          {mapSearchOpen && search.trim().length >= 2 && <div className="map-suggestions" id="pollution-map-suggestions" role="listbox" aria-label="Location search results">
            {searchLoading ? <div className="map-search-status" role="status">Searching locations…</div>
              : searchError ? <div className="map-search-status error" role="alert">{searchError}</div>
                : suggestions.length ? suggestions.map((item) => <button type="button" role="option" aria-selected="false" key={`${item.latitude}-${item.longitude}`} onClick={() => {
                    loadPoint(item.latitude, item.longitude, item.city || item.name, item.state, item.country)
                  }}>{item.city || item.name}<small>{[item.state, item.country].filter(Boolean).join(', ')}</small></button>)
                  : <div className="map-search-status">No matching places found. Try another city or spelling.</div>}
          </div>}
        </form>
        <button type="button" className="map-current-button" onClick={useCurrentLocation}><Icon name="pin" size={16}/> Current location</button>
        <label className="map-filter">India AQI filter<select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All estimates</option><option value="good">Good</option><option value="satisfactory">Satisfactory</option><option value="moderate">Moderate</option><option value="poor">Poor</option><option value="very-poor">Very Poor</option><option value="severe">Severe</option><option value="unavailable">AQI unavailable</option></select></label>
        <div className="map-toolbar-actions">
          <div className="map-map-style" role="group" aria-label="Map appearance">
            <button type="button" aria-pressed={mapBasemap === 'light'} className={mapBasemap === 'light' ? 'active' : ''} onClick={() => setMapBasemap('light')}>Light map</button>
            <button type="button" aria-pressed={mapBasemap === 'dark'} className={mapBasemap === 'dark' ? 'active' : ''} onClick={() => setMapBasemap('dark')}>Dark map</button>
          </div>
          <div className="map-camera-controls" role="group" aria-label="Map zoom controls">
            <button type="button" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}>+</button>
            <button type="button" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}>−</button>
            <button type="button" className="map-recenter-button" onClick={recenterMap} disabled={!hasCurrentPoint}><Icon name="pin" size={14}/> Recenter</button>
          </div>
          <button type="button" className="map-marker-toggle" aria-pressed={showNearbyMarkers} onClick={() => setShowNearbyMarkers((visible) => !visible)}>
            <Icon name="pin" size={14}/>{showNearbyMarkers ? 'Nearby pins on' : 'Nearby pins off'}
          </button>
          <button type="button" className="map-area-search" onClick={searchMapArea} disabled={loading} title="Load an AQI estimate for the map's current center">
            <Icon name="search" size={14}/> Search this area
          </button>
        </div>
      </div>
      {message && <div className="notice">{message}</div>}
      <div className="map-layout">
        <MapContainer center={center} zoom={11} scrollWheelZoom zoomControl={false} className="leaflet-map pollution-leaflet-map">
          <MapCenter center={center} mapRef={mapRef}/>
          <TileLayer
            className={`aqi-map-tiles-${mapBasemap}`}
            attribution={mapBasemap === 'dark'
              ? 'Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors, and the GIS user community'
              : '&copy; OpenStreetMap contributors'}
            maxNativeZoom={mapBasemap === 'dark' ? 16 : 19}
            url={mapBasemap === 'dark'
              ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
              : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'}
          />
          {selectedLocationVisible && (
            <Fragment>
              <CircleMarker
                center={[pointData.coordinates.latitude, pointData.coordinates.longitude]}
                radius={30}
                interactive={false}
                pathOptions={{ stroke: false, fillColor: aqiColor(pointData.aqi), fillOpacity: 0.16 }}
              />
              <CircleMarker
                center={[pointData.coordinates.latitude, pointData.coordinates.longitude]}
                radius={9}
                pathOptions={{ color: '#f3fbf7', weight: 2, fillColor: aqiColor(pointData.aqi), fillOpacity: 1 }}
              >
                <MapTooltip permanent direction="top" offset={[0, -7]} className="aqi-map-tooltip">
                  <span className="map-aqi-badge" style={{ backgroundColor: aqiColor(pointData.aqi) }}>
                    {pointData.aqi == null ? '—' : Math.round(pointData.aqi)}
                  </span>
                </MapTooltip>
                <Popup><strong>{pointData.location?.name || 'Selected location'}</strong><br/>
                  India AQI: {pointData.aqi == null ? 'Not available' : `${pointData.aqi} (${pointData.category})`}<br/>
                  US AQI comparison (Open-Meteo): {pointData.us_aqi == null ? 'Not available' : Math.round(pointData.us_aqi)}<br/>
                  Source: {pointData.source} grid estimate · CPCB method<br/>Updated: {pointData.observation_time || 'Not available'}
                </Popup>
              </CircleMarker>
            </Fragment>
          )}
          {showNearbyMarkers && visibleNearbyPlaces.map((place) => (
            <Fragment key={place.id}>
              <CircleMarker
                center={[place.latitude, place.longitude]}
                radius={24}
                interactive={false}
                pathOptions={{ stroke: false, fillColor: aqiColor(place.grid_aqi), fillOpacity: 0.14 }}
              />
              <CircleMarker
                center={[place.latitude, place.longitude]}
                radius={7}
                pathOptions={{ color: '#f3fbf7', weight: 1.5, fillColor: aqiColor(place.grid_aqi), fillOpacity: 1 }}
                eventHandlers={{ click: () => loadPoint(place.latitude, place.longitude, place.name, '', 'India') }}
              >
                <MapTooltip permanent direction="top" offset={[0, -7]} className="aqi-map-tooltip">
                  <span className="map-aqi-badge" style={{ backgroundColor: aqiColor(place.grid_aqi) }}>
                    {place.grid_aqi == null ? '—' : Math.round(place.grid_aqi)}
                  </span>
                </MapTooltip>
                <Popup>
                  <strong>{place.name}</strong><br/>
                  {place.distance_km} km from {selectedArea}<br/>
                  Open-Meteo grid India AQI: {place.grid_aqi ?? 'Not available'}{place.grid_aqi_category ? ` (${place.grid_aqi_category})` : ''}<br/>
                  Updated: {place.grid_aqi_time || 'Not available'}
                </Popup>
              </CircleMarker>
            </Fragment>
          ))}
        </MapContainer>
        <aside className="map-side">
          <div className="map-side-heading"><span className="map-panel-kicker">SELECTED AREA</span><h2>{pointData?.location?.name || 'Explore the map'}</h2></div>
          {loading && <p className="map-search-status" role="status">Loading air-quality estimate…</p>}
          {!loading && !hasCurrentPoint && <div className="map-panel-empty">Search or select your location to see its AQI and pollutant details.</div>}
          {hasCurrentPoint && (
            <>
              <article className="map-selected-reading">
                <div className="map-selected-reading-top">
                  <div><span>INDIA AIR QUALITY INDEX</span><small>{digitalTwin ? 'Available grid estimate' : pointData.source || 'Open-Meteo grid estimate'}</small></div>
                  <strong style={{ '--map-aqi-color': aqiColor(pointData.aqi) }}>{pointData.aqi == null ? '—' : Math.round(pointData.aqi)}</strong>
                </div>
                <div className="map-selected-category">
                  <span className="station-dot" style={{ background: aqiColor(pointData.aqi) }}/>
                  <b>{pointData.category || 'AQI unavailable'}</b>
                  <span>{pointData.us_aqi == null ? 'US AQI unavailable' : `US AQI ${Math.round(pointData.us_aqi)} · estimate`}</span>
                </div>
                <small className="map-selected-source">Updated {pointData.observation_time || 'time unavailable'} · Not a nearby station reading</small>
              </article>
              <section className="map-pollutant-section" aria-label="Selected area pollutant levels">
                <div className="map-panel-subheading"><h3>Pollutant levels</h3><span>Provider estimate</span></div>
                <div className="map-pollutant-grid">
                  {[
                    ['PM2.5', pointData.pollutants?.pm2_5],
                    ['PM10', pointData.pollutants?.pm10],
                    ['NO₂', pointData.pollutants?.no2],
                    ['O₃', pointData.pollutants?.o3],
                  ].map(([label, value]) => (
                    <div className="map-pollutant-value" key={label}>
                      <span>{label}</span>
                      <strong>{value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toFixed(1)}</strong>
                      <small>µg/m³</small>
                    </div>
                  ))}
                </div>
              </section>
              {!selectedLocationVisible && <p className="map-filter-note">The selected point is hidden on the map by your AQI filter; its readings remain available here.</p>}
            </>
          )}
          <div className="map-panel-subheading nearby-heading">
            <h3>Nearby places</h3>
            <label className="map-radius-select">Radius<select value={nearbyRadius} onChange={(event) => {
              setNearbyPlaces([])
              setNearbyError('')
              setNearbyMessage('')
              setNearbyLoading(true)
              setNearbyRadius(Number(event.target.value))
            }}><option value={10}>10 km</option><option value={25}>25 km</option><option value={50}>50 km</option></select></label>
          </div>
          <p>{nearbyLoading
            ? 'Loading nearby grid estimates…'
            : nearbyError || (nearbyPlaces.length > 0 && nearbyMessage) || `${visibleNearbyPlaces.length} of ${nearbyPlaces.length} nearby places match this AQI filter.`}</p>
          {nearbyError && <button type="button" onClick={() => {
            setNearbyPlaces([])
            setNearbyError('')
            setNearbyMessage('')
            setNearbyLoading(true)
            setNearbyRetry((retry) => retry + 1)
          }}>Retry nearby places</button>}
          {visibleNearbyPlaces.map((place) => (
            <button type="button" className="current-map-reading nearby-place-reading" key={place.id} onClick={() => loadPoint(place.latitude, place.longitude, place.name, '', 'India')}>
              <span className="station-dot" style={{background: aqiColor(place.grid_aqi)}}/>
              <span className="nearby-place-copy"><b>{place.name}</b><small>{place.distance_km} km · {place.place_type || 'place'}</small></span>
              <strong className="nearby-place-aqi" style={{ color: aqiColor(place.grid_aqi) }}>{place.grid_aqi == null ? '—' : Math.round(place.grid_aqi)}</strong>
            </button>
          ))}
          {!nearbyLoading && !nearbyError && visibleNearbyPlaces.length === 0 && <div className="empty-state">
            {nearbyPlaces.length ? 'No nearby places match the selected AQI filter.' : nearbyMessage || `No named places found within ${nearbyRadius} km.`}
          </div>}
          <details className="legend map-legend"><summary>Map legend</summary><div><span><i className="good"/>Good (0–50)</span><span><i className="moderate"/>Satisfactory (51–100)</span><span><i className="sensitive"/>Moderate (101–200)</span><span><i className="unhealthy"/>Poor (201–300)</span><span><i className="very-poor"/>Very Poor (301–400)</span><span><i className="severe"/>Severe (401+)</span><span><i className="no-aqi"/>AQI unavailable</span></div></details>
          {digitalTwin && <p className="map-attribution">This is a map of available gridded estimates, not a fully validated city digital twin. No spatial interpolation, pollutant heatmap, or calibrated scenario layer is provided.</p>}
          <p className="map-attribution">India AQI uses CPCB breakpoints; US AQI uses the US EPA scale. Both Open-Meteo values are grid estimates, not official station readings. Colored halos highlight sample locations only; they are not a heatmap or an estimate between points. Google can differ because it may use other monitors, providers, or update times.</p>
        </aside>
      </div>
    </div>
  )
}

function Predictions({ location, data }) {
  const [result, setResult] = useState(null)
  const [history, setHistory] = useState([])
  const [historySource, setHistorySource] = useState('')
  const [evaluation, setEvaluation] = useState([])
  const [error, setError] = useState('')
  const [range, setRange] = useState('72')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    const params = data?.coordinates
      ? { lat: data.coordinates.latitude, lon: data.coordinates.longitude }
      : {}
    setLoading(true)
    Promise.all([
      axios.get(`${API}/forecast/${location}`, { params }),
      axios.get(`${API}/forecast/${location}/history`, { params }),
    ]).then(([forecastResponse, historyResponse]) => {
      if (!active) return
      setResult(forecastResponse.data)
      setHistory(historyResponse.data.series || [])
      setHistorySource(historyResponse.data.source || '')
      setEvaluation(historyResponse.data.evaluation_series || [])
      setError('')
    }).catch((err) => {
      if (active) setError(err.response?.data?.detail || 'Forecast or historical data is unavailable.')
    }).finally(() => active && setLoading(false))
    return () => { active = false }
  }, [location, data?.coordinates?.latitude, data?.coordinates?.longitude])

  const visibleHistory = history.slice(-Number(range))
  const forecastRows = result?.forecast || []
  const historyLabel = historySource.includes('Open-Meteo')
    ? 'Open-Meteo grid India AQI estimate'
    : 'Historical India AQI'
  const gridTrainingTarget = result?.training_target_source?.toLowerCase().includes('gridded')
  const formatDateTime = (value) => {
    if (!value) return 'Not available'
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? 'Not available' : date.toLocaleString()
  }
  const formatMetric = (value, digits = 2) => (
    typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : 'Not available'
  )
  const chartData = {
    labels: visibleHistory.map((item) => new Date(item.timestamp).toLocaleString()),
    datasets: [{
      label: historyLabel,
      data: visibleHistory.map((item) => item.actual_aqi),
      borderColor: '#719d88',
      backgroundColor: 'rgba(113, 157, 136, 0.12)',
      pointRadius: 0,
      borderWidth: 2,
      fill: true,
      tension: 0.28,
    }],
  }
  const primaryStrategy = forecastRows[0]?.model
  const evaluationData = {
    labels: evaluation.map((item) => new Date(item.timestamp).toLocaleString()),
    datasets: [
      { label: gridTrainingTarget ? 'Held-out grid India AQI estimate' : 'Held-out India AQI', data: evaluation.map((item) => item.actual_aqi), borderColor: '#719d88', pointRadius: 0, borderWidth: 2 },
      { label: primaryStrategy === 'Persistence baseline' ? 'Selected persistence baseline' : 'India AQI model forecast', data: evaluation.map((item) => item.predicted_aqi), borderColor: '#d28a5d', pointRadius: 0, borderWidth: 2, borderDash: [5, 4] },
      { label: 'India AQI persistence baseline', data: evaluation.map((item) => item.persistence_aqi), borderColor: '#92a0b0', pointRadius: 0, borderWidth: 1, borderDash: [2, 4] },
    ],
  }

  return (
    <div className="dashboard">
      <PageHeader eyebrow="AI PREDICTION CENTRE" title="Pollution Forecast"/>
      {error && <div className="error-banner">{error}</div>}
      {loading && <div className="notice">Loading verified historical data and model status…</div>}
      {result?.provider_status !== 'available' && result?.message && <div className="notice">{result.message}</div>}
      <div className="feature-grid forecast-horizon-grid">
        {forecastRows.map((item) => {
          const lowSkill = item.test_metrics?.r2 != null && item.test_metrics.r2 <= 0
          const unreliable = lowSkill || item.status === 'unreliable'
          const providerFallback = item.status !== 'available' && item.provider_forecast?.aqi != null
          return (
            <article className={`feature-card forecast-horizon-card${unreliable ? ' low-skill' : ''}`} key={item.hours}>
              <div className="forecast-card-heading">
                <p>{item.hours}-hour forecast</p>
                <span className={`forecast-status${unreliable || item.status === 'unavailable' ? ' warning' : ''}`}>{providerFallback ? 'Open-Meteo forecast' : lowSkill ? 'Low test skill' : unreliable ? 'Not reliable' : item.status === 'unavailable' ? 'Unavailable' : 'Evaluated'}</span>
              </div>
              <strong>{providerFallback ? item.provider_forecast.aqi : unreliable ? 'Not reliable' : item.aqi == null ? 'Not available' : item.aqi}</strong>
              <span>{providerFallback ? `${item.provider_forecast.category} · provider grid India AQI` : lowSkill ? 'Held-out R² ≤ 0' : item.aqi == null ? item.category : `${item.category} · India AQI`}</span>
              <small>{providerFallback ? `${item.provider_forecast.source} · local ML estimate withheld` : item.model || 'Model not available'}</small>
              {item.prediction_time && !unreliable && <small>Forecast time: {formatDateTime(item.prediction_time)}</small>}
            </article>
          )
        })}
        {!loading && !forecastRows.length && <div className="empty-state wide">No trained model predictions are available. Historical provider data is shown separately below.</div>}
      </div>
      <article className="content-card">
        <div className="section-heading"><div><p>HISTORICAL PROVIDER DATA</p><h2>Historical India AQI</h2></div><select aria-label="Historical time range" value={range} onChange={(event) => setRange(event.target.value)}><option value="24">Last 24 hours</option><option value="72">Last 72 hours</option><option value="120">Last 5 days</option></select></div>
        {visibleHistory.length ? <div className="history-chart"><Line data={chartData} options={{ responsive: true, maintainAspectRatio: false, interaction: { intersect: false, mode: 'index' }, plugins: { legend: { display: true } }, scales: { y: { beginAtZero: true, title: { display: true, text: 'India AQI' } } } }}/></div> : <div className="empty-state">No historical provider India AQI data is available.</div>}
        <p className="data-caption">{historyLabel} from {historySource || 'the configured provider'}; provider grid estimates are not ground-station observations.</p>
      </article>
      <article className="content-card">
        <p className="eyebrow">MODEL EVALUATION · 1-HOUR HORIZON</p><h2>{gridTrainingTarget ? 'Held-out grid estimate vs forecast' : 'Held-out actual vs forecast'}</h2>
        {evaluation.length ? <>
          <div className="history-chart"><Line data={evaluationData} options={{ responsive: true, maintainAspectRatio: false, interaction: { intersect: false, mode: 'index' }, plugins: { legend: { display: true } }, scales: { y: { beginAtZero: true, title: { display: true, text: 'India AQI' } } } }}/></div>
          <p className="data-caption">Chronological held-out test rows from the training dataset, not the current provider time series.</p>
        </> : <div className="empty-state">No trained model evaluation is available. Train and install a model to compare held-out actual and predicted values.</div>}
      </article>
      <article className="content-card">
        <h2>Model and evaluation</h2>
        <div className="model-summary-grid">
          <div className="model-summary-item"><span>Selection strategy</span><strong>{result?.model || 'No trained model installed'}</strong></div>
          <div className="model-summary-item"><span>Training source</span><strong>{gridTrainingTarget ? 'Open-Meteo CAMS Global · New Delhi' : result?.training_target_source || 'Not available'}</strong><small>{gridTrainingTarget ? 'Gridded AQI estimate; not a ground-station observation.' : 'Source recorded by the training pipeline.'}</small></div>
          <div className="model-summary-item"><span>Model trained</span><strong>{formatDateTime(result?.trained_at)}</strong></div>
          {result?.generated_at && <div className="model-summary-item"><span>Forecast generated</span><strong>{formatDateTime(result.generated_at)}</strong></div>}
          <div className="model-summary-item"><span>Prediction confidence</span><strong>{result?.confidence || 'Not estimated'}</strong></div>
        </div>
        <p className="model-source-detail">Training target: {result?.training_target_source || 'Not available; no trained model is installed.'}</p>
        <h3 className="horizon-metrics-title">Held-out test metrics by forecast horizon</h3>
        {forecastRows.some((item) => item.test_metrics) ? (
          <div className="horizon-metrics-grid">
            {forecastRows.filter((item) => item.test_metrics).map((item) => {
              const metrics = item.test_metrics
              const lowSkill = typeof metrics.r2 === 'number' && metrics.r2 <= 0
              const metricRows = [
                ['MAE', metrics.mae],
                ['RMSE', metrics.rmse],
                ['R²', metrics.r2],
                ['Persistence RMSE', item.persistence_baseline?.rmse],
              ]
              return (
                <article className={`horizon-metric-card${lowSkill ? ' low-skill' : ''}`} key={item.hours}>
                  <div className="horizon-metric-heading">
                    <div><h4>{item.hours}-hour</h4><span>{item.model || 'Method unavailable'}</span></div>
                    <span className={`forecast-status${lowSkill ? ' warning' : ''}`}>{lowSkill ? 'Low test skill' : 'Evaluated'}</span>
                  </div>
                  <div className="horizon-metric-values">
                    {metricRows.map(([label, value]) => <div key={label}><span>{label}</span><strong>{formatMetric(value, label === 'R²' ? 3 : 2)}</strong></div>)}
                  </div>
                  <p className={lowSkill ? 'metric-warning' : 'metric-note'}>
                    {lowSkill
                      ? 'Negative held-out R²: this local ML horizon did not beat the test-set mean, so its estimate is withheld. An Open-Meteo forecast may be available separately.'
                      : item.model === 'Persistence baseline'
                        ? 'Persistence was selected because the machine-learning candidates did not improve validation RMSE.'
                        : item.persistence_baseline?.rmse != null
                          ? `Held-out RMSE ${formatMetric(metrics.rmse)} vs persistence RMSE ${formatMetric(item.persistence_baseline.rmse)}.`
                          : 'Held-out evaluation is available; persistence comparison was not reported.'}
                  </p>
                </article>
              )
            })}
          </div>
        ) : <div className="empty-state">Evaluation metrics are not available for this model.</div>}
        <p className="data-caption">Metrics describe held-out model evaluation; they are not prediction confidence intervals. Training requires at least 400 complete chronological hourly rows with AQI, pollutants and aligned weather data. Synthetic/demo data is rejected.</p>
      </article>
    </div>
  )
}

function parseProviderTime(value, utcOffsetSeconds = 0) {
  if (typeof value !== 'string') return Number.NaN
  const includesTimezone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
  const timestamp = Date.parse(includesTimezone ? value : `${value}Z`)
  return Number.isFinite(timestamp)
    ? timestamp - (includesTimezone ? 0 : Number(utcOffsetSeconds || 0) * 1000)
    : Number.NaN
}

function Health({ data, location, profile }) {
  const [insights, setInsights] = useState(null)
  const [forecastResult, setForecastResult] = useState(null)
  const [history, setHistory] = useState([])
  const [recommendations, setRecommendations] = useState([])
  const [alerts, setAlerts] = useState([])
  const [saved, setSaved] = useState([])
  const [savedLoading, setSavedLoading] = useState(() => Boolean(localStorage.getItem('airawareToken')))
  const [savedLoadAttempt, setSavedLoadAttempt] = useState(0)
  const [savedLoadFailed, setSavedLoadFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [forecastError, setForecastError] = useState('')
  const [recommendationError, setRecommendationError] = useState('')
  const [savedError, setSavedError] = useState(() => localStorage.getItem('airawareToken')
    ? ''
    : 'Sign in to save recommendations to your account.')
  const [savedSuccess, setSavedSuccess] = useState('')
  const [failedSave, setFailedSave] = useState(null)
  const [pendingSave, setPendingSave] = useState('')
  const [pendingDelete, setPendingDelete] = useState('')
  const groupKey = (profile?.health_groups?.length ? profile.health_groups : ['general']).join(',')
  const latitude = data?.coordinates?.latitude
  const longitude = data?.coordinates?.longitude
  const observedAt = data?.observation_time
  const parsedObservedAt = parseProviderTime(observedAt, data?.utc_offset_seconds)
  const referenceTime = Number.isFinite(parsedObservedAt) ? parsedObservedAt : null
  const pm25Average = data?.aqi_details?.averages?.pm2_5
  const pm10Average = data?.aqi_details?.averages?.pm10
  const pollutantAverages = data?.aqi_details?.averages || {}

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    setForecastError('')
    if (latitude == null || longitude == null) {
      setForecastResult(null)
      setHistory([])
      setForecastError(data ? 'Location coordinates are not available for forecasts.' : 'Current location air-quality data is unavailable.')
      setLoading(false)
      return () => { active = false }
    }

    const params = { station_id: location, lat: latitude, lon: longitude }
    Promise.allSettled([
      axios.get(`${API}/health-insights/forecast`, { params, timeout: 15_000 }),
      axios.get(`${API}/air/history`, { params: { lat: latitude, lon: longitude }, timeout: 15_000 }),
    ]).then(([forecastResponse, historyResponse]) => {
      if (!active) return
      if (forecastResponse.status === 'fulfilled') {
        setForecastResult(forecastResponse.value.data)
        if (forecastResponse.value.data.provider_status !== 'available') {
          setForecastError(forecastResponse.value.data.message || 'AI predictions are unavailable for this location.')
        }
      } else {
        setForecastResult(null)
        setForecastError(forecastResponse.reason?.response?.data?.detail || 'The existing prediction service could not be reached.')
      }
      if (historyResponse.status === 'fulfilled') {
        setHistory(historyResponse.value.data.series || [])
      } else {
        setHistory([])
      }
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [location, data, latitude, longitude])

  const forecastValues = useMemo(
    () => Object.fromEntries(
      (forecastResult?.forecast || []).map((item) => [
        item.hours,
        item.status === 'available' && item.aqi != null ? item.aqi : null,
      ]),
    ),
    [forecastResult?.forecast],
  )

  useEffect(() => {
    let active = true
    if (latitude == null || longitude == null) {
      setInsights(null)
      setRecommendations([])
      setAlerts([])
      return () => { active = false }
    }
    const params = {
      aqi: data?.aqi ?? undefined,
      pm2_5: data?.pollutants?.pm2_5 ?? undefined,
      pm10: data?.pollutants?.pm10 ?? undefined,
      no2: data?.pollutants?.no2 ?? undefined,
      o3: data?.pollutants?.o3 ?? undefined,
      co: data?.pollutants?.co ?? undefined,
      pm2_5_24h: pm25Average ?? undefined,
      pm10_24h: pm10Average ?? undefined,
      no2_24h: pollutantAverages.no2 ?? undefined,
      o3_8h: pollutantAverages.o3 ?? undefined,
      co_8h_mg_m3: pollutantAverages.co ?? undefined,
      temperature: data?.weather?.temperature ?? undefined,
      humidity: data?.weather?.humidity ?? undefined,
      wind_speed: data?.weather?.wind_speed ?? undefined,
      forecast_1h: forecastValues[1] ?? undefined,
      forecast_6h: forecastValues[6] ?? undefined,
      forecast_24h: forecastValues[24] ?? undefined,
      groups: groupKey,
      location_name: data?.location?.name || 'Selected location',
      data_source: data?.source || 'Not available',
      observation_time: observedAt,
    }
    setRecommendationError('')
    Promise.allSettled([
      axios.get(`${API}/health-insights`, { params, timeout: 10_000 }),
      axios.get(`${API}/health-insights/recommendations`, { params, timeout: 10_000 }),
      axios.get(`${API}/health-insights/alerts`, { params, timeout: 10_000 }),
    ]).then(([insightResponse, recommendationResponse, alertResponse]) => {
      if (!active) return
      if (insightResponse.status === 'fulfilled') {
        setInsights(insightResponse.value.data)
        setError('')
      } else {
        setInsights(null)
        setError(insightResponse.reason?.response?.data?.detail || 'Health guidance could not be generated from the current readings.')
      }
      if (recommendationResponse.status === 'fulfilled') {
        setRecommendations(recommendationResponse.value.data.recommendations || [])
      } else {
        setRecommendations([])
        setRecommendationError(recommendationResponse.reason?.response?.data?.detail || 'Personalized recommendations are unavailable.')
      }
      if (alertResponse.status === 'fulfilled') {
        const uniqueAlerts = new Map((alertResponse.value.data.alerts || []).map((item) => [item.id, item]))
        setAlerts([...uniqueAlerts.values()])
      } else {
        setAlerts([])
      }
    })
    return () => { active = false }
  }, [data, groupKey, forecastValues, latitude, longitude, observedAt, pm25Average, pm10Average, pollutantAverages.no2, pollutantAverages.o3, pollutantAverages.co])

  useEffect(() => {
    const token = localStorage.getItem('airawareToken')
    if (!token) return
    let active = true
    axios.get(`${API}/health-insights/saved`, { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => {
        if (!active) return
        setSaved(response.data.recommendations || [])
        setSavedError('')
        setSavedLoadFailed(false)
      })
      .catch((err) => {
        if (active) {
          setSavedError(err.response?.status === 401
            ? 'Your session expired or is no longer valid. Sign out in Profile & Settings, then sign in again to access saved recommendations.'
            : err.response?.data?.detail || 'Saved recommendations could not be loaded. Check the backend connection and retry.')
          setSavedLoadFailed(err.response?.status !== 401)
        }
      })
      .finally(() => {
        if (active) setSavedLoading(false)
      })
    return () => { active = false }
  }, [savedLoadAttempt])

  function retrySavedRecommendations() {
    setSavedLoading(true)
    setSavedError('')
    setSavedLoadFailed(false)
    setSavedLoadAttempt((attempt) => attempt + 1)
  }

  async function saveRecommendation(recommendation) {
    const token = localStorage.getItem('airawareToken')
    if (!token) {
      setSavedError('Sign in to save recommendations to your account.')
      return
    }
    setPendingSave(recommendation.id)
    setSavedError('')
    setSavedSuccess('')
    setFailedSave(null)
    try {
      const response = await axios.post(`${API}/health-insights/save`, recommendation, {
        headers: { Authorization: `Bearer ${token}` },
      })
      setSaved((current) => [
        response.data.recommendation,
        ...current.filter((item) => item.id !== recommendation.id),
      ])
      setSavedSuccess('Recommendation saved to your account.')
    } catch (err) {
      setSavedError(err.response?.status === 401
        ? 'Your session expired or is no longer valid. Sign in again to save recommendations.'
        : err.response?.data?.detail || 'Recommendation could not be saved.')
      if (err.response?.status !== 401) setFailedSave(recommendation)
    } finally {
      setPendingSave('')
    }
  }

  async function removeSavedRecommendation(recommendationId) {
    const token = localStorage.getItem('airawareToken')
    if (!token) {
      setSavedError('Sign in to manage saved recommendations.')
      return
    }
    setPendingDelete(recommendationId)
    setSavedError('')
    setSavedSuccess('')
    try {
      await axios.delete(`${API}/health-insights/saved/${encodeURIComponent(recommendationId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      setSaved((current) => current.filter((item) => item.id !== recommendationId))
      setSavedSuccess('Saved recommendation removed.')
    } catch (err) {
      setSavedError(err.response?.status === 401
        ? 'Your session expired or is no longer valid. Sign in again to manage saved recommendations.'
        : err.response?.data?.detail || 'Saved recommendation could not be removed.')
    } finally {
      setPendingDelete('')
    }
  }

  const historicalAqiRows = history.length
    ? history.map((item) => ({ timestamp: item.time, aqi: item.aqi }))
    : (data?.hourly?.time || []).map((timestamp, index) => ({
        timestamp,
        aqi: data?.hourly?.india_aqi?.[index],
      }))
  const currentTime = referenceTime
  const lowerTime = currentTime == null ? Number.NaN : currentTime - 24 * 60 * 60 * 1000
  const upperTime = currentTime == null ? Number.NaN : currentTime + 24 * 60 * 60 * 1000
  const pastAqi = new Map()
  const providerForecastAqi = new Map()
  historicalAqiRows.forEach((item) => {
    const timestamp = parseProviderTime(item.timestamp, data?.utc_offset_seconds)
    const value = Number(item.aqi)
    if (!Number.isFinite(timestamp) || !Number.isFinite(value)) return
    const hour = Math.floor(timestamp / 3_600_000) * 3_600_000
    if (timestamp <= currentTime && timestamp >= lowerTime) pastAqi.set(hour, value)
    if (timestamp > currentTime && timestamp <= upperTime) providerForecastAqi.set(hour, value)
  })
  if (data?.aqi != null && currentTime != null) pastAqi.set(Math.floor(currentTime / 3_600_000) * 3_600_000, data.aqi)
  const mlForecastAqi = new Map()
  ;(forecastResult?.forecast || []).forEach((item) => {
    if (item.status !== 'available' || item.aqi == null || !item.prediction_time) return
    const timestamp = Date.parse(item.prediction_time)
    if (Number.isFinite(timestamp) && timestamp <= upperTime) {
      mlForecastAqi.set(Math.floor(timestamp / 3_600_000) * 3_600_000, item.aqi)
    }
  })
  const aqiHours = [...new Set([...pastAqi.keys(), ...providerForecastAqi.keys(), ...mlForecastAqi.keys()])].sort((a, b) => a - b)
  const aqiChartData = {
    labels: aqiHours.map((hour) => new Date(hour).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric' })),
    datasets: [
      { label: 'Historical India AQI · provider grid estimate', data: aqiHours.map((hour) => pastAqi.get(hour) ?? null), borderColor: '#719d88', backgroundColor: 'rgba(113,157,136,.1)', pointRadius: 0, borderWidth: 2, spanGaps: false },
      { label: 'Open-Meteo India AQI outlook', data: aqiHours.map((hour) => providerForecastAqi.get(hour) ?? null), borderColor: '#9bab9f', pointRadius: 0, borderWidth: 2, borderDash: [4, 4], spanGaps: false },
      { label: 'AirAware India AQI model forecast', data: aqiHours.map((hour) => mlForecastAqi.get(hour) ?? null), borderColor: '#d28a5d', backgroundColor: '#d28a5d', pointRadius: 5, pointHoverRadius: 7, showLine: false },
    ],
  }

  const pollutantTimes = data?.hourly?.time || []
  const pm25Values = data?.hourly?.pm2_5 || []
  const pm10Values = data?.hourly?.pm10 || []
  const pollutantRows = pollutantTimes.flatMap((timestamp, index) => {
    const time = parseProviderTime(timestamp, data?.utc_offset_seconds)
    if (!Number.isFinite(time) || time > currentTime || time < lowerTime) return []
    return [{ time, pm25: Number(pm25Values[index]), pm10: Number(pm10Values[index]) }]
  }).sort((a, b) => a.time - b.time)
  const pollutantChartData = {
    labels: pollutantRows.map((item) => new Date(item.time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric' })),
    datasets: [
      { label: 'PM2.5 · provider grid (µg/m³)', data: pollutantRows.map((item) => Number.isFinite(item.pm25) ? item.pm25 : null), borderColor: '#d28a5d', pointRadius: 0, borderWidth: 2, spanGaps: false },
      { label: 'PM10 · provider grid (µg/m³)', data: pollutantRows.map((item) => Number.isFinite(item.pm10) ? item.pm10 : null), borderColor: '#719d88', pointRadius: 0, borderWidth: 2, spanGaps: false },
    ],
  }
  const forecastRows = [1, 6, 24].map((hours) => (
    forecastResult?.forecast?.find((item) => item.hours === hours) || {
      hours,
      status: 'unavailable',
      category: 'Not available',
      message: forecastResult?.message || 'Prediction unavailable because current model inputs are not available.',
    }
  ))
  const pollutantMeasurements = [
    ['PM2.5', data?.pollutants?.pm2_5],
    ['PM10', data?.pollutants?.pm10],
    ['NO₂', data?.pollutants?.no2],
    ['O₃', data?.pollutants?.o3],
    ['CO', data?.pollutants?.co],
  ]

  return (
    <div className="dashboard health-dashboard">
      <PageHeader eyebrow="LOCATION-AWARE ENVIRONMENTAL GUIDANCE" title="Health Insights"/>
      {loading && <div className="notice" role="status">Loading current conditions, model forecasts and history…</div>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {forecastError && <div className="notice" role="status">{forecastError}</div>}
      {data && (
        <div className="health-location-line">
          <Icon name="pin" size={15}/>
          <span>{data.location?.name || 'Selected location'}{data.location?.state ? `, ${data.location.state}` : ''}</span>
          <span>·</span><span>{data.location_mode === 'current' ? 'Current location' : 'Selected location'}</span>
        </div>
      )}

      <section className="health-overview-grid">
        <article className="content-card health-risk-card">
          <div className="section-heading"><div><p>CURRENT HEALTH RISK OVERVIEW</p><h2>{insights?.risk_level ? `${insights.risk_level.replace('-', ' ')} environmental risk` : 'Current risk unavailable'}</h2></div><span className="category-badge">{insights?.category || 'Not available'}</span></div>
          <div className="health-current-aqi">
            <strong>{data?.aqi == null ? '—' : Math.round(data.aqi)}</strong>
            <span>{insights?.aqi_standard || 'Provider AQI'}</span>
          </div>
          <p className="health-guidance">{insights?.guidance || 'Current air-quality guidance is unavailable until a provider reading is available.'}</p>
          <div className="health-data-meta">
            <span>Updated: {referenceTime == null ? 'Not available' : new Date(referenceTime).toLocaleString()}</span>
            <span>Source: {data?.source || 'Not available'} · provider grid estimate, not a station measurement</span>
            <span>{insights?.aqi_standard_note || 'AQI standard not reported.'}</span>
          </div>
        </article>
        <article className="content-card health-weather-card">
          <div className="section-heading"><div><p>LOCAL WEATHER CONTEXT</p><h2>Conditions now</h2></div></div>
          <div className="health-weather-grid">
            <div><span>Temperature</span><strong>{data?.weather?.temperature == null ? 'Not available' : `${data.weather.temperature}°C`}</strong></div>
            <div><span>Humidity</span><strong>{data?.weather?.humidity == null ? 'Not available' : `${data.weather.humidity}%`}</strong></div>
            <div><span>Wind speed</span><strong>{data?.weather?.wind_speed == null ? 'Not available' : `${data.weather.wind_speed} km/h`}</strong></div>
          </div>
          <p className="data-caption">Weather is shown as context and is not used to infer an individual health outcome.</p>
        </article>
      </section>

      <section className="content-card">
        <div className="section-heading"><div><p>AI PREDICTED HEALTH RISK</p><h2>Forecast guidance</h2></div><span className="category-badge">{forecastResult?.model || 'Existing prediction engine'}</span></div>
        {forecastRows.length ? (
          <div className="health-forecast-grid">
            {forecastRows.map((item) => {
              const reliable = item.status === 'available' && item.aqi != null
              const providerFallback = !reliable && item.provider_forecast?.aqi != null
              const displayedAqi = reliable ? item.aqi : providerFallback ? item.provider_forecast.aqi : null
              const displayedCategory = reliable ? item.category : providerFallback ? item.provider_forecast.category : null
              const change = displayedAqi != null && data?.aqi != null ? displayedAqi - data.aqi : null
              const belowSkill = item.status === 'unreliable' || (item.test_metrics?.r2 != null && item.test_metrics.r2 <= 0)
              return (
                <article className={`health-forecast-card${belowSkill ? ' low-reliability' : ''}`} key={item.hours}>
                  <div className="health-forecast-top"><p>Next {item.hours} {item.hours === 1 ? 'hour' : 'hours'}</p><span className={`forecast-status${belowSkill ? ' warning' : ''}`}>{providerFallback ? 'Open-Meteo forecast' : belowSkill ? 'Local ML withheld' : reliable ? 'Model-evaluated' : 'Unavailable'}</span></div>
                  {displayedAqi != null ? <>
                    <strong>{Math.round(displayedAqi)} <small>India AQI</small></strong>
                    <span className="category-badge">{displayedCategory}</span>
                    <p className="forecast-change">{change == null ? 'Change unavailable' : `${change > 0 ? '+' : ''}${change.toFixed(1)} AQI points vs current`}</p>
                    <p>{providerFallback
                      ? `${displayedCategory}: Open-Meteo's forecast pollutants converted to India AQI; this is a grid estimate, not a station measurement.`
                      : displayedCategory ? `${displayedCategory}: ${item.guidance || insights?.guidance || 'Recheck local conditions before outdoor plans.'}` : 'Recheck local conditions before outdoor plans.'}</p>
                    <small>{providerFallback
                      ? `${item.provider_forecast.source} · the local ML estimate remains withheld${item.test_metrics?.r2 == null ? '' : ` (held-out R² ${item.test_metrics.r2.toFixed(2)})`}.`
                      : `${item.model || 'Model method not reported'} · held-out RMSE ${item.test_metrics?.rmse == null ? 'not reported' : item.test_metrics.rmse.toFixed(2)}; confidence interval not estimated`}</small>
                  </> : <div className="health-forecast-unavailable">
                    <div className="forecast-unavailable-heading">
                      <span className="forecast-unavailable-icon"><Icon name="alert" size={18}/></span>
                      <div><small>MODEL QUALITY CHECK</small><strong>{belowSkill ? 'Estimate withheld' : 'Forecast unavailable'}</strong></div>
                    </div>
                    <p>{item.status === 'unreliable'
                      ? 'Held-out evaluation does not support a dependable forecast for this horizon. We are withholding the AQI value rather than presenting a weak estimate as fact.'
                      : item.message || 'Required model inputs are not available, so no AQI value is shown.'}</p>
                    <div className="forecast-unavailable-footer">
                      {item.test_metrics?.r2 != null && <span>Held-out R² <strong>{item.test_metrics.r2.toFixed(2)}</strong></span>}
                      <span>No AQI value shown</span>
                    </div>
                  </div>}
                </article>
              )
            })}
          </div>
        ) : <div className="empty-state">No reliable predictions are available for this location.</div>}
        <p className="data-caption">{forecastResult?.training_target_source || 'Forecast training source is not available.'} Predictions target India AQI derived from pollutant concentrations using CPCB-method breakpoints; the provider source may be a grid estimate, not an official CPCB station reading. Confidence intervals are not estimated.</p>
      </section>

      <section className="health-charts-grid">
        <article className="content-card">
          <div className="section-heading"><div><p>HISTORICAL VS PREDICTED</p><h2>AQI trend · 24 hours each side</h2></div></div>
          {aqiHours.length ? <div className="health-chart"><Line data={aqiChartData} options={{ responsive: true, maintainAspectRatio: false, interaction: { intersect: false, mode: 'index' }, plugins: { legend: { position: 'bottom' } }, scales: { y: { beginAtZero: true, title: { display: true, text: 'India AQI' } } } }}/></div> : <div className="empty-state">No provider India AQI time series is available.</div>}
          <p className="data-caption">Past provider grid estimates, Open-Meteo outlook and reliable AirAware ML forecast points use separate chart series. None are ground-station measurements.</p>
        </article>
        <article className="content-card">
          <div className="section-heading"><div><p>POLLUTANT TREND</p><h2>PM2.5 and PM10 · past 24 hours</h2></div></div>
          {pollutantRows.length ? <div className="health-chart"><Line data={pollutantChartData} options={{ responsive: true, maintainAspectRatio: false, interaction: { intersect: false, mode: 'index' }, plugins: { legend: { position: 'bottom' } }, scales: { y: { beginAtZero: true, title: { display: true, text: 'µg/m³' } } } }}/></div> : <div className="empty-state">No hourly PM2.5/PM10 series is available.</div>}
          <p className="data-caption">Only available provider values are plotted; gaps are not interpolated.</p>
        </article>
      </section>

      <section className="content-card">
        <div className="section-heading"><div><p>HEALTH RISK CATEGORY TIMELINE</p><h2>Category outlook</h2></div></div>
        <div className="health-risk-timeline">
          <article><span>Now</span><strong>{insights?.category || 'Unavailable'}</strong><small>Current India AQI</small></article>
          {forecastRows.map((item) => {
            const providerFallback = item.status !== 'available' && item.provider_forecast?.aqi != null
            const category = item.status === 'available' ? item.category : providerFallback ? item.provider_forecast.category : 'Unavailable'
            return <article key={item.hours}><span>+{item.hours}h</span><strong>{category}</strong><small>{providerFallback ? `${item.provider_forecast.source} · grid estimate` : item.status === 'available' ? `${item.model} · India AQI` : 'Low reliability or missing inputs'}</small></article>
          })}
        </div>
      </section>

      <section className="content-card">
        <div className="section-heading"><div><p>ACTIVE LOCATION ALERTS</p><h2>Environmental alerts</h2></div></div>
        {alerts.length ? <div className="health-alert-list">{alerts.map((alert) => <article className={`health-alert priority-${alert.priority}`} key={alert.id}><span>{alert.priority} priority</span><div><h3>{alert.title}</h3><p>{alert.message}</p><small>{alert.condition} · {alert.location}</small></div></article>)}</div> : <div className="empty-state">{loading ? 'Checking current and predicted conditions…' : 'No active alerts from the available measurements and reliable forecasts.'}</div>}
      </section>

      <section className="content-card">
        <div className="section-heading"><div><p>PERSONALIZED GUIDANCE</p><h2>Recommendations for your groups</h2></div><NavLink to="/profile" className="secondary-button">Edit groups</NavLink></div>
        <p className="data-caption">Selected profile groups: {(profile?.health_groups?.length ? profile.health_groups : ['general']).map((id) => HEALTH_GROUP_OPTIONS.find(([groupId]) => groupId === id)?.[1] || id).join(', ')}.</p>
        {recommendationError && <div className="error-banner" role="alert">{recommendationError}</div>}
        {recommendations.length ? <div className="recommendation-list">{recommendations.map((item) => {
          const isSaved = saved.some((savedItem) => savedItem.id === item.id)
          return <article className="health-recommendation-card" key={item.id}>
            <div className="health-recommendation-header"><span className="category-badge">{item.group}</span><span className={`priority-badge priority-${item.priority}`}>{item.priority} priority</span></div>
            <h3>{item.title}</h3><p>{item.text}</p>
            <dl><div><dt>Why</dt><dd>{item.reason}</dd></div><div><dt>Condition</dt><dd>{item.condition}</dd></div></dl>
            <button type="button" className="save-recommendation-button" disabled={pendingSave === item.id || isSaved} onClick={() => saveRecommendation(item)}>{pendingSave === item.id ? 'Saving…' : isSaved ? 'Saved to account' : 'Save recommendation'}</button>
          </article>
        })}</div> : <div className="empty-state">{loading ? 'Preparing guidance from available conditions…' : 'No recommendations can be generated without current AQI inputs.'}</div>}
        <p className="disclaimer">{insights?.disclaimer || 'General environmental awareness only; not a medical diagnosis or substitute for professional advice.'}</p>
      </section>

      <section className="content-card">
        <div className="section-heading"><div><p>AVAILABLE MEASUREMENTS</p><h2>Pollutants and 24-hour screening averages</h2></div></div>
        <div className="health-pollutant-grid">
          {pollutantMeasurements.map(([label, value]) => <article key={label}><span>{label}</span><strong>{value == null ? 'Not available' : `${Number(value).toFixed(1)} µg/m³`}</strong></article>)}
          <article><span>PM2.5 · trailing 24h average</span><strong>{pm25Average == null ? 'Not enough hourly data' : `${pm25Average.toFixed(1)} µg/m³`}</strong></article>
          <article><span>PM10 · trailing 24h average</span><strong>{pm10Average == null ? 'Not enough hourly data' : `${pm10Average.toFixed(1)} µg/m³`}</strong></article>
        </div>
        <p className="data-caption">Trailing averages require at least 18 hourly provider values. Values are screening context, not official CPCB observations.</p>
      </section>

      <section className="content-card">
        <div className="section-heading"><div><p>YOUR ACCOUNT</p><h2>Saved recommendations</h2></div><span className="category-badge">{savedLoading ? 'Loading…' : savedError ? 'Unavailable' : `${saved.length} saved`}</span></div>
        {savedError && <div className="error-banner" role="alert">
          {savedError}
          {savedLoadFailed && <button type="button" onClick={retrySavedRecommendations}>Retry loading</button>}
          {failedSave && <button type="button" onClick={() => saveRecommendation(failedSave)}>Retry save</button>}
        </div>}
        {savedSuccess && <div className="success-banner" role="status">{savedSuccess}</div>}
        {savedLoading
          ? <div className="empty-state" role="status">Loading saved recommendations…</div>
          : saved.length
            ? <div className="recommendation-list">{saved.map((item) => <article className="recommendation-card" key={item.id}><div><small>{item.group} · {item.priority} priority</small><h3>{item.title}</h3><p>{item.text}</p><p>{item.reason}</p></div><button type="button" disabled={pendingDelete === item.id} onClick={() => removeSavedRecommendation(item.id)}>{pendingDelete === item.id ? 'Removing…' : 'Remove'}</button></article>)}</div>
            : !savedError && <div className="empty-state">You have no saved recommendations yet.</div>}
      </section>
    </div>
  )
}

function RoutesPage({ data, locationMode }) {
  const [origin, setOrigin] = useState('')
  const [destination, setDestination] = useState('')
  const [originCoordinates, setOriginCoordinates] = useState(null)
  const [routes, setRoutes] = useState([])
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [locatingOrigin, setLocatingOrigin] = useState(false)
  const [selectedRoute, setSelectedRoute] = useState(null)
  const [lowerExposureRouteId, setLowerExposureRouteId] = useState(null)
  const [mode, setMode] = useState('driving')

  function useCurrentOrigin() {
    setMessage('')
    setOriginCoordinates(null)
    if (locationMode === 'current' && data?.coordinates) {
      setOriginCoordinates({
        lat: data.coordinates.latitude,
        lon: data.coordinates.longitude,
      })
      setOrigin([data.location?.name, data.location?.state].filter(Boolean).join(', ') || 'Current location')
      setMessage('Using the app’s current location as the route start.')
      return
    }
    if (!navigator.geolocation) {
      setMessage('This browser does not support location access. Enter a starting city manually.')
      return
    }

    setLocatingOrigin(true)
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      setOriginCoordinates({ lat: coords.latitude, lon: coords.longitude })
      setOrigin('Current location')
      try {
        const response = await axios.get(`${API}/locations/reverse`, { params: { lat: coords.latitude, lon: coords.longitude } })
        setOrigin([response.data.name, response.data.state].filter(Boolean).join(', '))
      } catch (error) {
        setMessage(error.response?.data?.detail || 'Your location was found, but its place name could not be loaded.')
      } finally {
        setLocatingOrigin(false)
      }
    }, (error) => {
      const locationError = error.code === 1
        ? 'Location access is blocked. Allow location for this site in browser settings, then try again.'
        : error.code === 2
          ? 'Your current location could not be determined. Try again or enter a starting city.'
          : 'The location request timed out. Try again or enter a starting city.'
      setMessage(locationError)
      setLocatingOrigin(false)
    }, { enableHighAccuracy: false, timeout: 30_000, maximumAge: 300_000 })
  }

  async function compare(event) {
    event.preventDefault()
    setMessage('')
    setLoading(true)
    setRoutes([])
    try {
      const response = await axios.get(`${API}/routes/compare`, {
        params: {
          origin: originCoordinates ? undefined : origin,
          destination,
          origin_lat: originCoordinates?.lat,
          origin_lon: originCoordinates?.lon,
          mode,
        },
      })
      setRoutes(response.data.routes)
      setLowerExposureRouteId(response.data.lower_exposure_route_id)
      setSelectedRoute(response.data.lower_exposure_route_id)
      setMessage(response.data.message || response.data.pollution_coverage || 'Pollution coverage is unavailable.')
    } catch (err) {
      setMessage(err.response?.data?.detail || 'Route comparison failed.')
    } finally {
      setLoading(false)
    }
  }
  const firstPosition = routes[0]?.geometry?.[0] || [28.6139, 77.209]
  const modeLabel = { driving: 'Driving', cycling: 'Cycling', walking: 'Walking' }[mode]
  return (
    <div className="dashboard">
      <PageHeader eyebrow="TRAVEL EXPOSURE" title="Smart Routes"/>
      <form className="form-card route-form" onSubmit={compare}>
        <div className="route-form-heading">
          <span className="route-form-mark"><Icon name="route" size={20}/></span>
          <div className="route-form-copy">
            <p>LOWER-EXPOSURE JOURNEY PLANNER</p>
            <h2>Compare your route</h2>
            <span>Review route time, distance and modeled air-quality exposure.</span>
          </div>
          <span className="route-form-tag"><i/> GRID AQI ESTIMATES</span>
        </div>
        <div className="route-form-fields">
          <div className="route-location-grid">
            <div className="route-origin-field">
              <label>
                <span>Starting location</span>
                <span className="route-input-control"><Icon name="pin" size={17}/><input value={origin} onChange={(event) => { setOrigin(event.target.value); setOriginCoordinates(null) }} required placeholder="New Delhi"/></span>
              </label>
              <button type="button" className="route-current-button" onClick={useCurrentOrigin} disabled={locatingOrigin}><Icon name="pin" size={15}/>{locatingOrigin ? 'Finding location…' : 'Use current location'}</button>
            </div>
            <span className="route-connector" aria-hidden="true"><Icon name="route" size={18}/></span>
            <label className="route-destination-field">
              <span>Destination</span>
              <span className="route-input-control"><Icon name="flag" size={17}/><input value={destination} onChange={(event) => setDestination(event.target.value)} required placeholder="Gurugram"/></span>
            </label>
          </div>
          <div className="route-options-row">
            <fieldset className="route-mode-picker">
              <legend>Choose a travel mode</legend>
              <div className="route-mode-options">
                {ROUTE_TRAVEL_MODES.map((travelMode) => <label className={`route-mode-choice${mode === travelMode.value ? ' selected' : ''}`} key={travelMode.value}>
                  <input type="radio" name="route-mode" value={travelMode.value} checked={mode === travelMode.value} onChange={(event) => setMode(event.target.value)}/>
                  <span className="route-mode-visual">
                    <span className="route-mode-icon"><Icon name={travelMode.icon} size={19}/></span>
                    <span className="route-mode-copy"><strong>{travelMode.label}</strong><small>{travelMode.hint}</small></span>
                    <span className="route-mode-check" aria-hidden="true">✓</span>
                  </span>
                </label>)}
              </div>
            </fieldset>
            <button type="submit" className="route-compare-button" disabled={loading || locatingOrigin}>
              {loading ? 'Finding routes…' : <>Compare routes <span aria-hidden="true">→</span></>}
            </button>
          </div>
        </div>
        <div className="route-form-footnote"><Icon name="air" size={15}/><span>Routes use OpenStreetMap-based services; availability varies. Exposure uses Open-Meteo grid estimates, not monitoring-station readings.</span></div>
      </form>
      {message && <div className="notice">{message}</div>}
      {!routes.length && !loading && <section className="route-how-it-works" aria-label="How Smart Routes works">
        <div className="route-how-heading">
          <span className="route-how-mark"><Icon name="air" size={21}/></span>
          <div><p>YOUR JOURNEY, WITH MORE CONTEXT</p><h2>Plan with air quality in mind</h2><span>See the route, travel time and modeled air-quality readings together.</span></div>
        </div>
        <div className="route-how-steps">
          <article><span className="route-step-number">01</span><span className="route-step-icon"><Icon name="pin" size={18}/></span><div><strong>Set your places</strong><p>Choose where your trip begins and ends.</p></div></article>
          <article><span className="route-step-number">02</span><span className="route-step-icon"><Icon name="bike" size={18}/></span><div><strong>Pick how you travel</strong><p>Compare driving, cycling or walking routes.</p></div></article>
          <article><span className="route-step-number">03</span><span className="route-step-icon"><Icon name="map" size={18}/></span><div><strong>Explore your route</strong><p>Review its map, timing and AQI samples.</p></div></article>
        </div>
      </section>}
      {routes.length > 0 && <>
        <p className="data-caption">Route exposure uses sampled CPCB-method India AQI from Open-Meteo modeled grid points; it is not station coverage, official CPCB data or a medical-safety rating. {routes[0]?.pollution_coverage}</p>
        <div className="route-results">
          <div className="route-cards">{routes.map((route) => <article className={selectedRoute === route.id ? 'feature-card selected-route' : 'feature-card'} key={route.id} onClick={() => setSelectedRoute(route.id)}>
            <p>Route {route.id}{lowerExposureRouteId === route.id ? ' · Lower sampled exposure' : ''}</p>
            <strong>{route.distance_km} km</strong><span>Estimated {modeLabel.toLowerCase()} time: {route.duration_minutes} min</span>
            <div className="route-exposure">Estimated route India AQI: {route.pollution_exposure ?? 'Not available'} {route.exposure_category && `· ${route.exposure_category}`}</div>
            <small>Pollution coverage: {route.pollution_coverage}</small>
            {route.pollution_samples?.map((sample, index) => <small key={index}>Sample {index + 1}: India AQI {sample.aqi ?? 'Not available'} · {sample.observation_time || 'No timestamp'}</small>)}
          </article>)}</div>
          <MapContainer center={firstPosition} zoom={11} scrollWheelZoom className="route-map leaflet-map">
            <MapCenter center={firstPosition}/>
            <TileLayer attribution='&copy; OpenStreetMap contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>
            {routes[0]?.geometry?.length > 0 && <>
              <CircleMarker center={routes[0].geometry[0]} radius={8} pathOptions={{ color: '#4e8a68', fillColor: '#4e8a68', fillOpacity: 1 }}><Popup>Route start</Popup></CircleMarker>
              <CircleMarker center={routes[0].geometry.at(-1)} radius={8} pathOptions={{ color: '#b96846', fillColor: '#b96846', fillOpacity: 1 }}><Popup>Destination</Popup></CircleMarker>
            </>}
            {routes.map((route) => <Polyline key={route.id} positions={route.geometry} pathOptions={{ color: route.id === selectedRoute ? '#5f8f75' : '#93aaa0', weight: route.id === selectedRoute ? 6 : 4, opacity: .8 }} eventHandlers={{ click: () => setSelectedRoute(route.id) }}/>)}
          </MapContainer>
        </div>
      </>}
    </div>
  )
}

async function fetchPublicReports() {
  const response = await axios.get(`${API}/reports`)
  return response.data.reports || []
}

function ReportPage() {
  const [form, setForm] = useState({ category: 'Smoke', location: '', description: '', latitude: '', longitude: '' })
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [reports, setReports] = useState([])
  const [reportsLoading, setReportsLoading] = useState(true)
  const [reportsError, setReportsError] = useState('')
  const [visibleReportCount, setVisibleReportCount] = useState(6)
  const [locationSuggestions, setLocationSuggestions] = useState([])
  const [locationSuggestionsOpen, setLocationSuggestionsOpen] = useState(false)
  const [locationSearching, setLocationSearching] = useState(false)
  const [locationSearchError, setLocationSearchError] = useState('')
  const locationSearchTimer = useRef(null)
  const locationSearchRequest = useRef(0)
  const reportSubmissionVersion = useRef(0)

  const loadCommunityReports = useCallback(async () => {
    const submittedVersion = reportSubmissionVersion.current
    try {
      const reportList = await fetchPublicReports()
      if (submittedVersion === reportSubmissionVersion.current) {
        setReports(reportList)
        setVisibleReportCount(6)
      }
    } catch (err) {
      if (submittedVersion === reportSubmissionVersion.current) {
        setReportsError(err.response?.data?.detail || 'Community reports could not be loaded.')
      }
    } finally {
      setReportsLoading(false)
    }
  }, [])

  function refreshCommunityReports() {
    setReportsLoading(true)
    setReportsError('')
    loadCommunityReports()
  }

  useEffect(() => {
    let active = true
    const submittedVersion = reportSubmissionVersion.current
    fetchPublicReports()
      .then((reportList) => {
        if (active && submittedVersion === reportSubmissionVersion.current) {
          setReports(reportList)
          setVisibleReportCount(6)
        }
      })
      .catch((err) => {
        if (active && submittedVersion === reportSubmissionVersion.current) {
          setReportsError(err.response?.data?.detail || 'Community reports could not be loaded.')
        }
      })
      .finally(() => {
        if (active) setReportsLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    return () => {
      window.clearTimeout(locationSearchTimer.current)
      locationSearchRequest.current += 1
    }
  }, [])

  function updateReportLocation(value) {
    window.clearTimeout(locationSearchTimer.current)
    const requestId = ++locationSearchRequest.current
    const query = value.trim()
    setLocationSearchError('')
    setLocationSuggestions([])
    setLocationSuggestionsOpen(query.length >= 2)
    setLocationSearching(query.length >= 2)
    setForm((current) => ({ ...current, location: value, latitude: '', longitude: '' }))
    if (query.length < 2) return

    locationSearchTimer.current = window.setTimeout(async () => {
      try {
        const response = await axios.get(`${API}/locations/search`, { params: { q: query } })
        if (requestId !== locationSearchRequest.current) return
        setLocationSuggestions(response.data.results || [])
        setLocationSearchError(response.data.error || '')
      } catch {
        if (requestId === locationSearchRequest.current) {
          setLocationSuggestions([])
          setLocationSearchError('Could not search places right now. You can still enter coordinates manually.')
        }
      } finally {
        if (requestId === locationSearchRequest.current) setLocationSearching(false)
      }
    }, 350)
  }

  function selectReportLocation(place) {
    window.clearTimeout(locationSearchTimer.current)
    locationSearchRequest.current += 1
    setForm((current) => ({
      ...current,
      location: place.name,
      latitude: String(place.latitude),
      longitude: String(place.longitude),
    }))
    setLocationSuggestions([])
    setLocationSuggestionsOpen(false)
    setLocationSearching(false)
    setLocationSearchError('')
  }

  async function submitReport(event) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      const payload = {
        ...form,
        latitude: form.latitude === '' ? null : Number(form.latitude),
        longitude: form.longitude === '' ? null : Number(form.longitude),
      }
      const response = await axios.post(`${API}/reports`, payload)
      setResult(response.data)
      reportSubmissionVersion.current += 1
      setReports((current) => [response.data, ...current.filter((report) => report.id !== response.data.id)].slice(0, 50))
      setVisibleReportCount((current) => Math.max(current, 6))
      setForm({ category: 'Smoke', location: '', description: '', latitude: '', longitude: '' })
    } catch (err) {
      setError(err.response?.data?.detail || 'Report could not be submitted.')
    } finally {
      setIsSubmitting(false)
    }
  }
  return (
    <div className="dashboard report-dashboard">
      <PageHeader eyebrow="COMMUNITY REPORTING" title="Report Pollution"/>
      {result && <div className="success-banner report-feedback" role="status">Report submitted successfully.{(result.id || result._id) && ` Reference: ${result.id || result._id}`}</div>}
      {error && <div className="error-banner report-feedback" role="alert">{error}</div>}
      <div className="report-layout">
        <section className="report-intro">
          <div className="report-intro-top"><span><Icon name="air" size={15}/> COMMUNITY AIR WATCH</span><span className="report-intro-badge">YOUR VOICE MATTERS</span></div>
          <div className="report-intro-copy">
            <h2>See something in the air?<br/>Make it visible.</h2>
            <p>Share what you’re noticing in your neighborhood and help your community stay informed.</p>
          </div>
          <div className="report-illustration" aria-hidden="true">
            <span className="report-orbit report-orbit-outer"/>
            <span className="report-orbit report-orbit-inner"/>
            <span className="report-route-line"/>
            <span className="report-visual-pin"><Icon name="pin" size={22}/></span>
            <span className="report-visual-air"><Icon name="air" size={25}/></span>
            <span className="report-visual-dot"/>
          </div>
          <div className="report-intro-note"><Icon name="alert" size={16}/><span>Community observations add local context; they do not replace official air-quality monitoring.</span></div>
        </section>
        <form className="form-card report-form" onSubmit={submitReport}>
          <div className="report-form-heading">
            <span className="report-form-mark"><Icon name="map" size={19}/></span>
            <div><p>COMMUNITY SIGHTING</p><h2>Share what you noticed</h2><span>Tell us what’s happening and where.</span></div>
          </div>
          <div className="report-fields-pair">
            <label>Category<select value={form.category} onChange={(event) => setForm({...form, category: event.target.value})}><option>Smoke</option><option>Construction dust</option><option>Waste burning</option><option>Industrial emission</option><option>Other</option></select></label>
            <div className="report-location-control">
              <label>Location<input
                value={form.location}
                onChange={(event) => updateReportLocation(event.target.value)}
                onFocus={() => { if (form.location.trim().length >= 2) setLocationSuggestionsOpen(true) }}
                onBlur={(event) => {
                  const container = event.currentTarget.closest('.report-location-control')
                  if (!container?.contains(event.relatedTarget)) setLocationSuggestionsOpen(false)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && locationSuggestionsOpen && locationSuggestions.length) {
                    event.preventDefault()
                    selectReportLocation(locationSuggestions[0])
                  } else if (event.key === 'Escape') {
                    setLocationSuggestionsOpen(false)
                  }
                }}
                aria-autocomplete="list"
                aria-expanded={locationSuggestionsOpen}
                aria-controls="report-location-suggestions"
                required
                placeholder="Search area or landmark"
              /></label>
              {locationSuggestionsOpen && form.location.trim().length >= 2 && <div className="report-location-suggestions" id="report-location-suggestions" role="listbox" aria-label="Location suggestions">
                {locationSearching && <div className="report-location-search-state" role="status">Searching map locations…</div>}
                {locationSearchError && <div className="report-location-search-state error" role="status">{locationSearchError}</div>}
                {!locationSearching && !locationSearchError && !locationSuggestions.length && <div className="report-location-search-state">No places found. Try a nearby area or landmark.</div>}
                {locationSuggestions.map((place) => <button type="button" role="option" aria-selected="false" key={`${place.latitude}-${place.longitude}`} onMouseDown={(event) => event.preventDefault()} onClick={() => selectReportLocation(place)}>
                  <Icon name="pin" size={15}/>
                  <span><strong>{place.name}</strong><small>{[place.city, place.state].filter(Boolean).join(', ') || place.country}</small></span>
                </button>)}
              </div>}
            </div>
          </div>
          <label className="report-description-field">What did you observe?<textarea value={form.description} onChange={(event) => setForm({...form, description: event.target.value})} required minLength="10" maxLength="1000" placeholder="Describe what you noticed, when it happened, and any useful details."/></label>
          <div className="report-coordinate-block">
            <div className="report-coordinate-heading"><div><strong>Pinpoint the location</strong><span>{form.latitude && form.longitude ? 'Coordinates are set for this location' : 'Select a location match above to fill these automatically'}</span></div><Icon name="pin" size={17}/></div>
            <div className="coordinate-row">
              <label>Latitude<input type="number" min="-90" max="90" step="any" value={form.latitude} onChange={(event) => setForm({...form, latitude: event.target.value})} placeholder="e.g. 28.6139"/></label>
              <label>Longitude<input type="number" min="-180" max="180" step="any" value={form.longitude} onChange={(event) => setForm({...form, longitude: event.target.value})} placeholder="e.g. 77.2090"/></label>
            </div>
          </div>
          <button type="submit" className="report-submit" disabled={isSubmitting}><Icon name="alert" size={16}/>{isSubmitting ? 'Submitting report…' : 'Submit community report'}<span aria-hidden="true">→</span></button>
        </form>
      </div>
      <section className="reports-panel" aria-labelledby="community-reports-heading">
        <div className="reports-panel-heading">
          <div>
            <p>SHARED WITH THE COMMUNITY</p>
            <h2 id="community-reports-heading">Recent pollution reports</h2>
            <span>Community submissions are visible to everyone, including new members.</span>
          </div>
          <div className="reports-panel-actions">
            {!reportsLoading && <span className="reports-count">{reports.length} {reports.length === 1 ? 'report' : 'reports'}</span>}
            <button type="button" className="reports-refresh" onClick={refreshCommunityReports} disabled={reportsLoading}><Icon name="refresh" size={14}/>{reportsLoading ? 'Loading…' : 'Refresh'}</button>
          </div>
        </div>
        {reportsError && <div className="reports-feed-error" role="alert">{reportsError}<button type="button" onClick={refreshCommunityReports} disabled={reportsLoading}>Retry</button></div>}
        {reportsLoading && !reports.length
          ? <div className="reports-feed-state" role="status">Loading community reports…</div>
          : !reports.length && !reportsError
            ? <div className="reports-feed-empty"><span><Icon name="air" size={22}/></span><strong>No community reports yet</strong><p>Be the first to share a local pollution observation.</p></div>
            : <div className="community-report-grid">{reports.slice(0, visibleReportCount).map((report) => {
              const date = new Date(report.created_at)
              const dateLabel = Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString()
              return <article className="community-report-card" key={report.id}>
                <div className="community-report-card-heading"><span>{report.category || 'Pollution report'}</span><time dateTime={report.created_at}>{dateLabel}</time></div>
                <h3><Icon name="pin" size={15}/>{report.location || 'Location not provided'}</h3>
                <p>{report.description}</p>
                {report.latitude != null && report.longitude != null && <small><Icon name="map" size={13}/>{Number(report.latitude).toFixed(4)}, {Number(report.longitude).toFixed(4)}</small>}
              </article>
            })}</div>}
        {reports.length > visibleReportCount && <button type="button" className="reports-show-more" onClick={() => setVisibleReportCount((current) => current + 6)}>Show more reports <span aria-hidden="true">↓</span></button>}
      </section>
    </div>
  )
}

function ProfilePage({ profile, setProfile, logout, location, locations, currentLocation, manualSearchLocation, selectLocation, selectSearchedLocation }) {
  const [name, setName] = useState(profile?.name || '')
  const storedPreferred = profile?.preferred_location
  const storedLocation = locations.find((item) => item.id === storedPreferred)
  const manualLocationMatchesPreference = manualSearchLocation && (
    !storedPreferred
    || [manualSearchLocation.city, manualSearchLocation.name, [manualSearchLocation.city, manualSearchLocation.state].filter(Boolean).join(', ')].includes(storedPreferred)
  )
  const [preferred, setPreferred] = useState(
    storedLocation?.name || storedPreferred || (manualLocationMatchesPreference && (manualSearchLocation.city || manualSearchLocation.name))
    || currentLocation?.name || locations.find((item) => item.id === location)?.name || location,
  )
  const [selectedPreferredLocation, setSelectedPreferredLocation] = useState(manualLocationMatchesPreference ? manualSearchLocation : null)
  const [preferredResults, setPreferredResults] = useState([])
  const [preferredSearching, setPreferredSearching] = useState(false)
  const [preferredSearchError, setPreferredSearchError] = useState('')
  const [preferredSelectionError, setPreferredSelectionError] = useState('')
  const [preferredSearchOpen, setPreferredSearchOpen] = useState(false)
  const [preferredEdited, setPreferredEdited] = useState(false)
  const [healthGroups, setHealthGroups] = useState(profile?.health_groups || ['general'])
  const [notificationPreferences, setNotificationPreferences] = useState(() => ({
    significant_aqi: profile?.notification_preferences?.significant_aqi ?? true,
    forecast_deterioration: profile?.notification_preferences?.forecast_deterioration ?? true,
    community_updates: profile?.notification_preferences?.community_updates ?? false,
  }))
  const [message, setMessage] = useState('')
  const profileName = name.trim() || 'Your profile'
  const preferredLabel = locations.find((item) => item.id === preferred)?.name || preferred

  useEffect(() => {
    const searchTerm = preferredLabel.trim()
    if (searchTerm.length < 2 || selectedPreferredLocation) return undefined

    let active = true
    const timer = window.setTimeout(async () => {
      setPreferredSearching(true)
      setPreferredSearchError('')
      try {
        const response = await axios.get(`${API}/locations/search`, { params: { q: searchTerm } })
        if (!active) return
        if (response.data.error) {
          setPreferredSearchError(response.data.error)
          setPreferredResults([])
        } else {
          setPreferredResults(Array.isArray(response.data.results) ? response.data.results : [])
        }
      } catch (error) {
        if (active) {
          setPreferredSearchError(error.response?.data?.detail || 'Location search is temporarily unavailable. Try again.')
          setPreferredResults([])
        }
      } finally {
        if (active) setPreferredSearching(false)
      }
    }, 350)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [preferredLabel, selectedPreferredLocation])

  function choosePreferredLocation(result) {
    const city = result.city || result.name?.split(',')[0]?.trim() || 'Location'
    setPreferred([city, result.state].filter(Boolean).join(', '))
    setSelectedPreferredLocation({ ...result, city })
    setPreferredEdited(true)
    setPreferredSelectionError('')
    setPreferredSearchError('')
    setPreferredResults([])
    setPreferredSearchOpen(false)
  }

  async function saveProfile(event) {
    event.preventDefault()
    const knownLocation = locations.find((item) => item.id === preferred || item.name === preferredLabel)
    if (preferredEdited && !selectedPreferredLocation && !knownLocation) {
      setPreferredSelectionError('Choose a location from the search suggestions before saving.')
      setPreferredSearchOpen(true)
      return
    }
    setPreferredSelectionError('')
    const token = localStorage.getItem('airawareToken')
    try {
      if (!token) throw new Error('Sign in to save profile preferences.')
      const response = await axios.put(`${API}/users/profile`, {
        name,
        preferred_location: selectedPreferredLocation
          ? [selectedPreferredLocation.city || selectedPreferredLocation.name, selectedPreferredLocation.state].filter(Boolean).join(', ')
          : knownLocation?.id || preferred,
        health_groups: healthGroups,
        notification_preferences: notificationPreferences,
      }, { headers: { Authorization: `Bearer ${token}` } })
      setProfile(response.data)
      localStorage.setItem('airawareUser', JSON.stringify(response.data))
      if (selectedPreferredLocation) {
        await selectSearchedLocation(selectedPreferredLocation)
      } else if (knownLocation) {
        selectLocation(knownLocation.id)
      }
      setMessage('Profile settings saved.')
    } catch (err) {
      setMessage(err.response?.data?.detail || err.message || 'Profile could not be saved.')
    }
  }
  return (
    <div className="dashboard profile-settings-page">
      <PageHeader eyebrow="ACCOUNT" title="Profile & Settings"/>
      {message && <div className="notice" role="status">{message}</div>}
      <div className="profile-settings-layout">
        <section className="profile-summary-card" aria-label="Account overview">
          <span className="profile-summary-eyebrow">ACCOUNT OVERVIEW</span>
          <div className="profile-summary-identity">
            <div className="profile-summary-avatar" aria-hidden="true">{profileName.charAt(0).toUpperCase()}</div>
            <div><h2>{profileName}</h2><p>{profile?.email || 'Guest account'}</p></div>
          </div>
          <p className="profile-summary-note">Personalize your air-quality experience, health guidance, and in-app alerts.</p>
          <div className="profile-summary-status"><span aria-hidden="true"/> Changes take effect after you save</div>
        </section>
        <form className="form-card profile-form" onSubmit={saveProfile}>
          <section className="profile-settings-section">
            <div className="profile-section-heading"><span>YOUR DETAILS</span><h2>Account information</h2><p>Update your name and the location used for your dashboard.</p></div>
            <div className="profile-fields">
              <label>Full name<input value={name} onChange={(event) => setName(event.target.value)} required/></label>
              <label>Email<input value={profile?.email || 'Guest account'} disabled/></label>
              <div className="profile-location-field profile-preferred-location">
                <label htmlFor="profile-preferred-location">Preferred location</label>
                <div className="profile-location-search">
                  <input
                    id="profile-preferred-location"
                    type="search"
                    value={preferredLabel}
                    onFocus={() => setPreferredSearchOpen(true)}
                    onChange={(event) => {
                      setPreferred(event.target.value)
                      setSelectedPreferredLocation(null)
                      setPreferredResults([])
                      setPreferredSearching(false)
                      setPreferredSearchError('')
                      setPreferredEdited(true)
                      setPreferredSelectionError('')
                      setPreferredSearchOpen(true)
                    }}
                    placeholder="Search any city or town in India"
                    autoComplete="off"
                    aria-autocomplete="list"
                    aria-expanded={preferredSearchOpen && preferred.trim().length >= 2}
                    aria-controls="profile-preferred-location-results"
                  />
                  {preferredSearchOpen && preferred.trim().length >= 2 && !preferredSearching && !preferredSearchError && (
                    <div className="profile-location-results" id="profile-preferred-location-results" role="listbox" aria-label="Location search results">
                      {preferredResults.length ? preferredResults.map((result) => {
                        const city = result.city || result.name?.split(',')[0]?.trim() || 'Location'
                        return (
                          <button type="button" role="option" aria-selected="false" key={`${result.latitude}:${result.longitude}`} onClick={() => choosePreferredLocation(result)}>
                            <span><strong>{city}</strong><small>{[result.state, result.country].filter(Boolean).join(', ')}</small></span>
                          </button>
                        )
                      }) : <div className="profile-location-search-state">No places found. Try another city or spelling.</div>}
                    </div>
                  )}
                </div>
                {preferredSearching && <span className="profile-location-search-state" role="status">Searching locations across India…</span>}
                {preferredSearchError && <span className="profile-location-search-state error" role="alert">{preferredSearchError}</span>}
                {preferredSelectionError && <span className="profile-location-search-state error" role="alert">{preferredSelectionError}</span>}
              </div>
            </div>
          </section>
          <fieldset className="health-group-preferences profile-settings-section">
            <legend>Personalized health guidance</legend>
            <p>Select the groups you want recommendations for.</p>
            <div>{HEALTH_GROUP_OPTIONS.map(([id, label]) => <label className="health-group-choice" key={id}><input type="checkbox" checked={healthGroups.includes(id)} onChange={(event) => setHealthGroups((current) => event.target.checked ? [...new Set([...current, id])] : current.filter((group) => group !== id))}/><span>{label}</span></label>)}</div>
          </fieldset>
          <fieldset className="health-group-preferences notification-preferences profile-settings-section">
            <legend>Notification preferences</legend>
            <p>Choose which categories should appear in your in-app alert center.</p>
            <div>
              {[
                ['significant_aqi', 'Significant AQI changes'],
                ['forecast_deterioration', 'Forecast deterioration'],
                ['community_updates', 'Community report updates'],
              ].map(([key, label]) => (
                <label className="health-group-choice" key={key}>
                  <input type="checkbox" checked={notificationPreferences[key]} onChange={(event) => setNotificationPreferences((current) => ({ ...current, [key]: event.target.checked }))}/>
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="profile-form-actions">
            <button type="submit">Save settings</button>
            {localStorage.getItem('airawareToken') && <button type="button" className="danger-button" onClick={logout}>Log out</button>}
          </div>
        </form>
      </div>
    </div>
  )
}

function AuthPage({ mode }) {
  const navigate = useNavigate()
  const [form, setForm] = useState({ full_name: '', email: '', password: '', confirm_password: '', terms: false, remember: false })
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    const savedTheme = localStorage.getItem('airawareThemeV2')
    document.documentElement.dataset.theme = savedTheme === 'dark' ? 'dark' : 'light'
  }, [])
  async function submit(event) {
    event.preventDefault()
    setError('')
    setMessage('')
    if (mode === 'signup' && form.password !== form.confirm_password) return setError('Passwords do not match.')
    if (mode === 'signup' && !form.terms) return setError('You must accept the terms and privacy notice.')
    try {
      if (mode === 'login') {
        const response = await axios.post(`${API}/auth/login`, { email: form.email, password: form.password })
        localStorage.setItem('airawareToken', response.data.token)
        localStorage.setItem('airawareUser', JSON.stringify(response.data.user))
        navigate('/dashboard')
      } else {
        const response = await axios.post(`${API}/auth/register`, { full_name: form.full_name, email: form.email, password: form.password, terms_accepted: form.terms })
        localStorage.setItem('airawareToken', response.data.token)
        localStorage.setItem('airawareUser', JSON.stringify(response.data.user))
        navigate('/dashboard')
      }
    } catch (err) {
      setError(err.response?.data?.detail || 'Authentication failed.')
    }
  }
  async function forgotPassword() {
    if (!form.email) return setError('Enter your email address first.')
    try {
      await axios.post(`${API}/auth/forgot-password`, { email: form.email })
      setMessage('If the account exists, password reset instructions may be sent.')
    } catch {
      setError('Password reset request failed.')
    }
  }
  const strength = form.password.length >= 12 ? 'Strong' : form.password.length >= 8 ? 'Good' : form.password ? 'Weak' : ''
  return (
    <div className="auth-shell">
      <div className="auth-layout">
        <section className="auth-showcase" aria-label="About AirAware AI">
          <NavLink to="/login" className="auth-showcase-brand" aria-label="AirAware AI home">
            <div className="brand-mark"><span/><span/><span/></div>
            <span>AIR AWARE <b>AI</b></span>
          </NavLink>
          <div className="auth-showcase-copy">
            <span className="auth-showcase-kicker"><i/> YOUR AIR, UNDERSTOOD</span>
            <h2>Know your air.<br/>Choose your next move.</h2>
            <p>Clear air-quality insights, personal health guidance, and smarter ways to move through your city.</p>
          </div>
          <div className="auth-feature-list">
            <div><Icon name="air" size={17}/><span><strong>Live AQI insights</strong><small>See current conditions and pollutant levels</small></span></div>
            <div><Icon name="chart" size={17}/><span><strong>Compare city air</strong><small>Explore how locations differ</small></span></div>
            <div><Icon name="route" size={17}/><span><strong>Healthier journeys</strong><small>Plan with air quality in mind</small></span></div>
          </div>
          <div className="auth-air-visual" aria-hidden="true">
            <div className="auth-orbit auth-orbit-outer"/>
            <div className="auth-orbit auth-orbit-inner"/>
            <div className="auth-visual-center"><Icon name="air" size={25}/><span>AIR SIGNAL</span><strong>India</strong></div>
            <div className="auth-visual-chip auth-visual-chip-top"><Icon name="pin" size={14}/> City insights</div>
            <div className="auth-visual-chip auth-visual-chip-bottom"><Icon name="heart" size={14}/> Health-aware</div>
          </div>
          <p className="auth-showcase-footnote">Built to make everyday air decisions feel a little clearer.</p>
        </section>
        <form className="auth-card" onSubmit={submit}>
          <span className="auth-form-kicker">{mode === 'login' ? 'YOUR AIR, AT A GLANCE' : 'START WITH A CLEARER PICTURE'}</span>
          <h1>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
          <p className="auth-form-intro">{mode === 'login' ? 'Sign in to continue to your personal air dashboard.' : 'Create an account to personalize your AirAware experience.'}</p>
          {error && <div className="error-banner" role="alert">{error}</div>}
          {message && <div className="success-banner" role="status">{message}</div>}
          {mode === 'signup' && <label>Full name<input value={form.full_name} onChange={(event) => setForm({...form, full_name: event.target.value})} required minLength="2"/></label>}
          <label>Email address<input type="email" value={form.email} onChange={(event) => setForm({...form, email: event.target.value})} required autoComplete="email"/></label>
          <label>Password<div className="password-row"><input type={showPassword ? 'text' : 'password'} value={form.password} onChange={(event) => setForm({...form, password: event.target.value})} required minLength="8" autoComplete={mode === 'login' ? 'current-password' : 'new-password'}/><button type="button" onClick={() => setShowPassword(!showPassword)}>{showPassword ? 'Hide' : 'Show'}</button></div></label>
          {mode === 'signup' && <><small className={`strength ${strength.toLowerCase()}`}>{strength && `Password strength: ${strength}`}</small><label>Confirm password<input type="password" value={form.confirm_password} onChange={(event) => setForm({...form, confirm_password: event.target.value})} required minLength="8" autoComplete="new-password"/></label><label className="checkbox"><input type="checkbox" checked={form.terms} onChange={(event) => setForm({...form, terms: event.target.checked})}/>I accept the terms and privacy notice</label></>}
          {mode === 'login' && <div className="auth-options"><label className="checkbox"><input type="checkbox" checked={form.remember} onChange={(event) => setForm({...form, remember: event.target.checked})}/>Remember me</label><button type="button" className="text-button" onClick={forgotPassword}>Forgot password?</button></div>}
          <button className="auth-submit" type="submit">{mode === 'login' ? 'Log in' : 'Sign up'}<span aria-hidden="true">→</span></button>
          <p className="auth-switch">{mode === 'login' ? 'New to AirAware?' : 'Already have an account?'} <button type="button" onClick={() => navigate(mode === 'login' ? '/signup' : '/login')}>{mode === 'login' ? 'Create account' : 'Log in'}</button></p>
          <div className="auth-security-note"><span aria-hidden="true"/> Your personal settings stay connected to your account.</div>
        </form>
      </div>
    </div>
  )
}

function ProtectedLayout() {
  const token = localStorage.getItem('airawareToken')
  return token ? <Layout/> : <Navigate to="/login" replace/>
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<AuthPage mode="login"/>}/>
        <Route path="/signup" element={<AuthPage mode="signup"/>}/>
        <Route path="/*" element={<ProtectedLayout/>}/>
      </Routes>
    </BrowserRouter>
  )
}
