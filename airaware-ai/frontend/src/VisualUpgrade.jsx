import { useCallback, useEffect, useRef, useState } from 'react'
import axios from 'axios'
import {
  Activity,
  Bot,
  ChevronRight,
  CloudSun,
  Droplets,
  Gauge,
  MapPin,
  RefreshCw,
  Search,
  Send,
  Shuffle,
  Sparkles,
  Thermometer,
  Wind,
  X,
} from 'lucide-react'

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000'

const assistantQuestionGroups = [
  [
    'What is the current India AQI?',
    'Which AQI category is this location in?',
    'Summarize the current air quality.',
    'What is the India AQI right now?',
  ],
  [
    'What is the current PM2.5 estimate?',
    'Show the PM2.5 reading right now.',
    'Is PM2.5 available for this location?',
    'Tell me the current PM2.5 level.',
  ],
  [
    'What is the six-hour AQI outlook?',
    'What AQI is forecast in six hours?',
    'Show the six-hour air-quality forecast.',
    'Is a six-hour outlook available?',
  ],
]

function randomAssistantQuestions() {
  return assistantQuestionGroups.flatMap((group) => {
    const shuffled = [...group]
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1))
      const current = shuffled[index]
      shuffled[index] = shuffled[swapIndex]
      shuffled[swapIndex] = current
    }
    return shuffled.slice(0, 2)
  })
}

function formatTime(value) {
  if (!value) return 'Unavailable'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString()
}

function formatComparisonMetric(value, unit = '', decimals = 1) {
  if (value == null || !Number.isFinite(Number(value))) return 'Unavailable'
  return `${Number(value).toFixed(decimals)}${unit ? ` ${unit}` : ''}`
}

function cityComparisonKey(location) {
  return location.id || `${location.name}:${location.lat}:${location.lon}`
}

function aqiTone(aqi) {
  if (aqi == null) return 'unknown'
  if (aqi <= 50) return 'good'
  if (aqi <= 100) return 'satisfactory'
  if (aqi <= 200) return 'moderate'
  if (aqi <= 300) return 'poor'
  if (aqi <= 400) return 'very-poor'
  return 'severe'
}

function usAqiCategory(aqi) {
  const value = Number(aqi)
  if (aqi == null || !Number.isFinite(value)) return 'Unavailable'
  if (value <= 50) return 'Good'
  if (value <= 100) return 'Moderate'
  if (value <= 150) return 'Poor'
  if (value <= 200) return 'Unhealthy'
  if (value <= 300) return 'Severe'
  return 'Hazardous'
}

function usAqiTone(aqi) {
  const value = Number(aqi)
  if (aqi == null || !Number.isFinite(value)) return 'unknown'
  if (value <= 50) return 'good'
  if (value <= 100) return 'moderate'
  if (value <= 150) return 'poor'
  if (value <= 200) return 'very-poor'
  if (value <= 300) return 'severe'
  return 'severe'
}

function aqiAlertSeverity(aqi) {
  const value = Number(aqi)
  if (aqi == null || !Number.isFinite(value) || value <= 50) return 0
  if (value <= 100) return 1
  if (value <= 200) return 2
  if (value <= 300) return 3
  if (value <= 400) return 4
  return 5
}

function PageHeader({ eyebrow, title, description, aside }) {
  return (
    <header className="premium-page-header">
      <div>
        <p>{eyebrow}</p>
        <h1>{title}</h1>
        {description && <span className="premium-page-description">{description}</span>}
      </div>
      {aside}
    </header>
  )
}

function DataUnavailable({ compact = false }) {
  return (
    <span className={compact ? 'metric-unavailable compact' : 'metric-unavailable'}>
      Not available
    </span>
  )
}

function playAqiAlert(context, severity) {
  if (severity <= 0) return
  const start = context.currentTime
  const beepCount = Math.min(5, Math.max(1, severity))
  const interval = severity >= 4 ? 0.15 : 0.22
  const duration = severity >= 4 ? 0.085 : 0.12
  const volume = 0.12 + severity * 0.045
  const frequency = 1040 - severity * 90
  for (let index = 0; index < beepCount; index += 1) {
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    const toneStart = start + index * interval
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(frequency, toneStart)
    gain.gain.setValueAtTime(0.0001, toneStart)
    gain.gain.exponentialRampToValueAtTime(volume, toneStart + 0.015)
    gain.gain.setValueAtTime(volume, toneStart + duration * 0.7)
    gain.gain.exponentialRampToValueAtTime(0.0001, toneStart + duration)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(toneStart)
    oscillator.stop(toneStart + duration)
  }
}

export function PremiumDashboard({ data, error, locationMode, refresh, navigate }) {
  const aqi = data?.aqi
  const tone = aqiTone(aqi)
  const circumference = 2 * Math.PI * 92
  const progress = aqi == null ? 0 : Math.min(aqi / 500, 1)
  const hourly = data?.hourly?.india_aqi || []
  const hourlyTimes = data?.hourly?.time || []
  const observationTime = data?.observation_time
  const currentIndex = observationTime
    ? hourlyTimes.findLastIndex((time) => time <= observationTime)
    : -1
  const outlookRows = [
    { hour: 0, label: 'Now', value: aqi },
    ...Array.from({ length: 12 }, (_, index) => {
      const forecastIndex = currentIndex + index + 1
      const value = currentIndex >= 0 ? hourly[forecastIndex] : null
      return {
        hour: index + 1,
        label: `+${index + 1}h`,
        value: value == null || !Number.isFinite(Number(value)) ? null : Number(value),
      }
    }),
  ]
  const chartValues = outlookRows.flatMap((row) => row.value == null ? [] : [row.value])
  const chartMaximum = chartValues.length ? Math.max(100, ...chartValues.map((value) => Number(value) || 0)) : 100
  const chartAxisMaximum = Math.ceil(chartMaximum / 100) * 100
  const plotPoints = outlookRows.map((row) => row.value == null
    ? null
    : {
        x: 52 + (row.hour / 12) * 520,
        y: 145 - (row.value / chartAxisMaximum) * 105,
        value: row.value,
        label: row.label,
        hour: row.hour,
      })
  const segments = []
  let segment = []
  plotPoints.forEach((point) => {
    if (point) segment.push(point)
    else if (segment.length) {
      segments.push(segment)
      segment = []
    }
  })
  if (segment.length) segments.push(segment)

  const pm25 = data?.pollutants?.pm2_5
  const pm10 = data?.pollutants?.pm10
  const dominant = pm25 != null && pm10 != null
    ? (pm25 >= pm10 ? 'PM2.5 is the higher measured particle concentration' : 'PM10 is the higher measured particle concentration')
    : 'Dominant pollutant unavailable'

  const story = [
    {
      icon: Activity,
      eyebrow: 'AIR QUALITY SIGNAL',
      headline: aqi == null ? 'Current condition unavailable' : `${data.category || 'Air quality'} conditions`,
      text: aqi == null
        ? 'A current provider reading was not returned.'
        : `${Math.round(aqi)} India AQI was reported for ${data.location?.name || 'the selected location'}.`,
      confidence: 'Provider estimate',
    },
    {
      icon: Wind,
      eyebrow: 'DISPERSION CONTEXT',
      headline: data?.weather?.wind_speed == null ? 'Wind context unavailable' : `${data.weather.wind_speed} km/h wind`,
      text: 'Wind can influence pollutant dispersion, but this does not establish a verified source.',
      confidence: 'Context only',
    },
    {
      icon: Gauge,
      eyebrow: 'POLLUTANT BREAKDOWN',
      headline: dominant,
      text: pm25 == null && pm10 == null
        ? 'Particle concentration data was not available.'
        : `PM2.5 ${pm25 == null ? 'unavailable' : `${pm25.toFixed(1)} µg/m³`} · PM10 ${pm10 == null ? 'unavailable' : `${pm10.toFixed(1)} µg/m³`}`,
      confidence: 'Observed grid values',
    },
  ]

  return (
    <div className="dashboard premium-dashboard">
      <nav className="city-breadcrumb" aria-label="Breadcrumb">
        <span>Dashboard</span>
        <ChevronRight size={14}/>
        <span>India</span>
        <ChevronRight size={14}/>
        <strong>{data?.location?.name || 'Selected location'}</strong>
      </nav>
      <PageHeader
        eyebrow="AIR QUALITY · INDIA"
        title={`${data?.location?.name || 'City'} Air Quality Index`}
        description="Current AQI, pollutant levels and local weather"
        aside={
          <div className="dashboard-header-actions">
            <button className="premium-map-link" type="button" onClick={() => navigate('/map')}>
              <MapPin size={15}/>
              Explore map
            </button>
            <button className="premium-refresh" type="button" onClick={refresh}>
              <RefreshCw size={15}/>
              Refresh
            </button>
          </div>
        }
      />

      {error && <div className="premium-error">{error}</div>}

      <section className="command-grid">
        <article className={`aqi-hero tone-${tone}`}>
          <div className="aqi-hero-head">
            <div>
              <span className="live-status"><i/> Current provider estimate</span>
              <p>{locationMode === 'current' ? 'Current location' : 'Selected location'}</p>
            </div>
            <span className="data-freshness">Updated {formatTime(data?.observation_time)}</span>
          </div>
          <div className="aqi-hero-body">
            <div className="aqi-ring" aria-label={aqi == null ? 'AQI unavailable' : `India AQI ${Math.round(aqi)}`}>
              <svg viewBox="0 0 220 220" role="img">
                <defs>
                  <linearGradient id="aqiGradient" x1="0" y1="1" x2="1" y2="0">
                    <stop offset="0%" stopColor="#55F6B2"/>
                    <stop offset="100%" stopColor="#48DDF5"/>
                  </linearGradient>
                </defs>
                <circle cx="110" cy="110" r="92" className="ring-track"/>
                {aqi != null && <circle
                  cx="110"
                  cy="110"
                  r="92"
                  className="ring-progress"
                  style={{
                    strokeDasharray: circumference,
                    strokeDashoffset: circumference * (1 - progress),
                  }}
                />}
              </svg>
              <div className="aqi-ring-label">
                {aqi == null ? <strong>—</strong> : <strong>{Math.round(aqi)}</strong>}
                <span>INDIA AQI</span>
              </div>
            </div>
            <div className="aqi-hero-copy">
              <span className="category-label">{data?.category || 'Data unavailable'}</span>
              <h2>{aqi == null ? 'Current conditions unavailable' : 'Air quality right now'}</h2>
              <p>{aqi == null
                ? 'The provider grid estimate is unavailable. No AQI value is being shown.'
                : `${data?.guidance || 'Check current local conditions'} This is a model estimate, not a nearby station measurement.`
              }</p>
              <div className="aqi-source">
                <span>Source</span>
                <strong>{data?.source || 'Unavailable'}</strong>
                <small>Model estimate · not a ground-station reading</small>
              </div>
              <div className="premium-aqi-standards" aria-label="AQI values by standard">
                <article>
                  <span>India AQI</span>
                  <strong>{aqi == null ? 'Unavailable' : Math.round(aqi)}</strong>
                  <small>CPCB method · Open-Meteo grid estimate</small>
                </article>
                <article>
                  <span>US AQI</span>
                  <strong>{data?.us_aqi == null ? 'Unavailable' : Math.round(data.us_aqi)}</strong>
                  <small>US EPA scale · Open-Meteo estimate</small>
                </article>
                <p>Both values are Open-Meteo estimates, not aqi.in readings or measurements from a nearby station.</p>
              </div>
            </div>
          </div>
          <div className="dashboard-aqi-scale" role="img" aria-label={`India AQI scale. Current estimate: ${aqi == null ? 'unavailable' : Math.round(aqi)}`}>
            <div className="dashboard-aqi-scale-track">
              {aqi != null && <span className="dashboard-aqi-scale-marker" style={{ left: `${progress * 100}%` }}/>}
            </div>
            <div className="dashboard-aqi-scale-labels">
              <span>Good <small>0–50</small></span>
              <span>Satisfactory <small>51–100</small></span>
              <span>Moderate <small>101–200</small></span>
              <span>Poor <small>201–300</small></span>
              <span>Very poor <small>301–400</small></span>
              <span>Severe <small>401+</small></span>
            </div>
          </div>
        </article>

        <aside className="weather-panel">
          <div className="panel-heading">
            <div>
              <p>LOCAL WEATHER</p>
              <h3>Weather today</h3>
            </div>
            <CloudSun size={20}/>
          </div>
          <div className="temperature">
            {data?.weather?.temperature == null ? <strong>—</strong> : <strong>{Math.round(data.weather.temperature)}°</strong>}
            <span>C</span>
          </div>
          <div className="weather-detail-grid">
            <div><Droplets size={16}/><span>Humidity</span><strong>{data?.weather?.humidity == null ? '—' : `${data.weather.humidity}%`}</strong></div>
            <div><Wind size={16}/><span>Wind</span><strong>{data?.weather?.wind_speed == null ? '—' : `${data.weather.wind_speed} km/h`}</strong></div>
          </div>
        </aside>
      </section>

      <div className="pollutant-strip-heading">
        <div><p>POLLUTANT LEVELS</p><h3>What’s in the air</h3></div>
        <span>Provider grid estimate</span>
      </div>
      <section className="pollutant-strip" aria-label="Current pollutant levels">
        {[
          ['PM2.5', pm25, 'µg/m³', '#55F6B2'],
          ['PM10', pm10, 'µg/m³', '#48DDF5'],
          ['NO₂', data?.pollutants?.no2, 'µg/m³', '#9C8CFF'],
          ['O₃', data?.pollutants?.o3, 'µg/m³', '#FFBE55'],
        ].map(([label, value, unit, color]) => (
          <article key={label}>
            <div><i style={{ background: color }}/><span>{label}</span></div>
            {value == null ? <DataUnavailable/> : <strong>{Number(value).toFixed(1)} <small>{unit}</small></strong>}
          </article>
        ))}
      </section>

      <section className="story-grid">
        <article className="outlook-panel">
          <div className="panel-heading">
            <div><p>THE NEXT AVAILABLE PERIOD</p><h3>Air quality outlook</h3></div>
            <span className="source-chip">{data?.source || 'Provider unavailable'}</span>
          </div>
          {chartValues.length ? (
            <div className="outlook-chart">
              <svg viewBox="0 0 600 180" preserveAspectRatio="none" role="img" aria-label="Current India AQI and available provider outlook for the next 12 hours">
                <defs>
                  <linearGradient id="outlookArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#55F6B2" stopOpacity=".28"/>
                    <stop offset="100%" stopColor="#55F6B2" stopOpacity="0"/>
                  </linearGradient>
                </defs>
                {[0, chartAxisMaximum / 2, chartAxisMaximum].map((tick) => {
                  const y = 145 - (tick / chartAxisMaximum) * 105
                  return <g key={tick}>
                    <line x1="48" x2="580" y1={y} y2={y} className="premium-grid-line"/>
                    <text x="2" y={y + 3} className="outlook-axis-label">{Math.round(tick)}</text>
                  </g>
                })}
                {segments.map((points, index) => points.length > 1 && (
                  <g key={`segment-${index}`}>
                    {index === 0 && points[0].hour === 0 && points.at(-1).hour === 12 && (
                      <polygon points={`52,145 ${points.map((point) => `${point.x},${point.y}`).join(' ')} 572,145`} fill="url(#outlookArea)"/>
                    )}
                    <polyline points={points.map((point) => `${point.x},${point.y}`).join(' ')} fill="none" className="outlook-line"/>
                  </g>
                ))}
                {plotPoints.map((point, index) => point && (
                  <circle
                    key={`point-${index}`}
                    cx={point.x}
                    cy={point.y}
                    r={point.hour === 0 ? 4.5 : 2.5}
                    className={point.hour === 0 ? 'outlook-current-point' : 'outlook-forecast-point'}
                  >
                    <title>{point.label}: India AQI {Math.round(point.value)}</title>
                  </circle>
                ))}
              </svg>
              <div className="chart-axis"><span>Now</span><span>+6 hours</span><span>+12 hours</span></div>
            </div>
          ) : <div className="premium-empty">No timestamped provider outlook is available.</div>}
        </article>

        <article className="story-panel">
          <div className="panel-heading">
            <div><p>AIR QUALITY STORY</p><h3>What changed</h3></div>
            <Sparkles size={18}/>
          </div>
          <div className="story-list">
            {story.map((item) => {
              const Icon = item.icon
              return (
                <div className="story-item" key={item.eyebrow}>
                  <span className="story-icon"><Icon size={17}/></span>
                  <div>
                    <small>{item.eyebrow}</small>
                    <strong>{item.headline}</strong>
                    <p>{item.text}</p>
                    <span className="confidence-chip">{item.confidence}</span>
                  </div>
                </div>
              )
            })}
          </div>
          <button className="story-action" type="button" onClick={() => navigate('/health')}>
            Open health intelligence <ChevronRight size={15}/>
          </button>
        </article>
      </section>
    </div>
  )
}

export function AirQualityPulse({ data, refresh }) {
  const pollutants = [
    ['PM2.5', data?.pollutants?.pm2_5],
    ['PM10', data?.pollutants?.pm10],
    ['NO₂', data?.pollutants?.no2],
    ['O₃', data?.pollutants?.o3],
  ]
  const aqi = data?.aqi
  const tone = aqiTone(aqi)
  const alertSeverity = aqiAlertSeverity(aqi)
  const isAqiAlert = alertSeverity >= 3
  const [soundError, setSoundError] = useState('')
  const audioContextRef = useRef(null)
  const audioContextsRef = useRef([])
  const lastAutoPatternRef = useRef(null)
  const lastBeepAtRef = useRef(0)
  const circumference = 2 * Math.PI * 62
  const progress = aqi == null ? 0 : Math.min(Math.max(Number(aqi), 0) / 500, 1)
  const hourlyTimes = data?.hourly?.time || []
  const hourlyAqi = data?.hourly?.india_aqi || []
  const observationTime = data?.observation_time
  const alertPatternKey = `${observationTime || 'unknown'}:${tone}`
  const currentHourIndex = observationTime
    ? hourlyTimes.findLastIndex((time) => time <= observationTime)
    : -1
  const outlookSeries = Array.from({ length: 7 }, (_, index) => {
    const value = currentHourIndex >= 0 ? hourlyAqi[currentHourIndex + index] : null
    return value == null || !Number.isFinite(Number(value)) ? null : Number(value)
  })
  const forecastInSixHours = outlookSeries[6]
  const forecastDelta = forecastInSixHours == null || aqi == null
    ? null
    : Math.round(forecastInSixHours - Number(aqi))
  const hasOutlookSeries = outlookSeries.every((value) => value != null)
  const outlookMinimum = hasOutlookSeries ? Math.min(...outlookSeries) : 0
  const outlookRange = hasOutlookSeries
    ? Math.max(Math.max(...outlookSeries) - outlookMinimum, 1)
    : 1
  const outlookCoordinates = hasOutlookSeries
    ? outlookSeries.map((value, index) => ({
      x: 4 + index * 22,
      y: 38 - ((value - outlookMinimum) / outlookRange) * 28,
    }))
    : []
  const outlookPoints = outlookCoordinates.map(({ x, y }) => `${x},${y}`).join(' ')
  const subindices = Object.entries(data?.aqi_details?.subindices || {})
    .filter(([, value]) => value != null && Number.isFinite(Number(value)))
    .sort((first, second) => Number(second[1]) - Number(first[1]))
  const leadingSubindex = subindices[0]
  const pollutantNames = { pm2_5: 'PM2.5', pm10: 'PM10', no2: 'NO₂', o3: 'O₃', co: 'CO' }

  const playCurrentAqiAlert = useCallback(async (fromUserGesture = false) => {
    if (alertSeverity === 0) return
    try {
      const AudioContextConstructor = window.AudioContext || window.webkitAudioContext
      if (!AudioContextConstructor) {
        setSoundError('This browser does not support sound alerts.')
        return false
      }
      let context = audioContextRef.current
      if (!context || context.state === 'closed' || (fromUserGesture && context.state !== 'running')) {
      context = new AudioContextConstructor()
      audioContextRef.current = context
      audioContextsRef.current.push(context)
      }
      await context.resume()
      if (context.state !== 'running') {
        setSoundError('Automatic sound was blocked. Tap or touch the AQI panel to play it.')
        return false
      }
      if (Date.now() - lastBeepAtRef.current < 600) return true
      playAqiAlert(context, alertSeverity)
      lastBeepAtRef.current = Date.now()
      setSoundError('')
      return true
    } catch {
      setSoundError('Automatic sound was blocked. Tap or touch the AQI panel to play it.')
      return false
    }
  }, [alertSeverity])

  function handlePanelPointerEnter() {
    if (Date.now() - lastBeepAtRef.current > 900) void playCurrentAqiAlert()
  }

  async function handlePanelPointerDown(event) {
    if (event.button !== 0) return
    await playCurrentAqiAlert(true)
  }

  useEffect(() => {
    if (lastAutoPatternRef.current === alertPatternKey) return
    lastAutoPatternRef.current = alertPatternKey
    void playCurrentAqiAlert()
  }, [alertPatternKey, alertSeverity, playCurrentAqiAlert])

  useEffect(() => () => {
    audioContextsRef.current.forEach((context) => {
      if (context.state !== 'closed') context.close()
    })
  }, [])

  return (
    <div className="dashboard premium-dashboard">
      <PageHeader
        eyebrow="CURRENT CONDITIONS · PROVIDER ESTIMATES"
        title="Air Quality Pulse"
        aside={<button className="premium-refresh" type="button" onClick={refresh}><RefreshCw size={15}/>Refresh</button>}
      />
      {soundError && <p className="pulse-audio-error" role="status">{soundError}</p>}
      <section className="pulse-layout">
        <article
          className={`pulse-visual tone-${tone}${alertSeverity > 0 ? ' is-beeping' : ''}`}
          onPointerEnter={handlePanelPointerEnter}
          onPointerLeave={() => { panelVisitBeepedRef.current = false }}
          onPointerDown={handlePanelPointerDown}
        >
          <div className={`pulse-monitor-state tone-${tone}${isAqiAlert ? ' is-alert' : ''}`}>
            <span className="pulse-monitor-dot"/>
            <strong>{isAqiAlert ? 'AQI ESTIMATE ALERT' : tone === 'moderate' ? 'GRID AQI NOTICE' : 'LIVE GRID ESTIMATE'}</strong>
            <small aria-live="polite">{alertSeverity === 0
              ? tone === 'good' ? 'Good range · estimate · silent' : 'Waiting for a provider estimate'
              : `${alertSeverity} beep${alertSeverity === 1 ? '' : 's'} per estimate · tap or hover to replay`}</small>
          </div>
          <div className="pulse-hero">
            <div className="pulse-gauge" role="img" aria-label={aqi == null ? 'India AQI unavailable' : `India AQI ${Math.round(aqi)} out of 500`}>
              <svg viewBox="0 0 160 160" aria-hidden="true">
                <circle cx="80" cy="80" r="62" className="pulse-gauge-track"/>
                {aqi != null && <circle
                  cx="80"
                  cy="80"
                  r="62"
                  className="pulse-gauge-progress"
                  style={{ strokeDasharray: circumference, strokeDashoffset: circumference * (1 - progress) }}
                />}
              </svg>
              <div><strong>{aqi == null ? '—' : Math.round(aqi)}</strong><small>INDIA AQI</small></div>
            </div>
            <div className="pulse-summary">
              <span className={`pulse-category tone-${tone}`}>{data?.category || 'AQI unavailable'}</span>
              <h2>{aqi == null ? 'Current reading unavailable' : `Air quality is ${data?.category?.toLowerCase() || 'available'}`}</h2>
              <p>{data?.guidance || 'Health guidance will appear when a current AQI is available.'}</p>
            </div>
          </div>
          <div className="pulse-scale-wrap">
            <div className="pulse-scale" role="img" aria-label="India AQI scale from Good at 0 to Severe at 500">
              <div className="pulse-scale-gradient"/>
              {aqi != null && <span className="pulse-scale-marker" style={{ left: `${progress * 100}%` }}/>}
            </div>
            <div className="pulse-scale-labels"><span>0 · Good</span><span>100</span><span>200</span><span>300</span><span>400</span><span>500 · Severe</span></div>
          </div>
          <div className="pulse-location">
            <span><MapPin size={14}/>{data?.location?.name || 'Location unavailable'}</span>
            <small>Grid estimate updated {formatTime(data?.observation_time)}</small>
          </div>
        </article>
        <aside className="pulse-details">
          <div className="panel-heading"><div><p>CURRENT CONDITION</p><h3>{data?.category || 'Unavailable'}</h3></div><span className="source-chip">{data?.source || 'No source'}</span></div>
          <div className="pulse-stats">
            {pollutants.map(([label, value]) => (
              <div key={label}><span>{label}</span><strong>{value == null ? '—' : `${Number(value).toFixed(1)} µg/m³`}</strong></div>
            ))}
          </div>
          <div className="pulse-insight">
            <Activity size={17}/>
            <span><small>Largest available AQI sub-index</small><strong>{leadingSubindex ? `${pollutantNames[leadingSubindex[0]] || leadingSubindex[0]} · ${Math.round(Number(leadingSubindex[1]))}` : 'Not available'}</strong></span>
          </div>
          <div className="pulse-forecast">
            <div className="pulse-forecast-heading">
              <span>6-HOUR PROVIDER OUTLOOK</span>
              <small>Open-Meteo grid estimate</small>
            </div>
            <div className="pulse-forecast-content">
              {hasOutlookSeries ? (
                <div className="pulse-forecast-chart">
                  <svg viewBox="0 0 140 44" role="img" aria-label="Hourly India AQI provider outlook from now through six hours">
                    <line x1="4" x2="136" y1="40" y2="40" className="pulse-forecast-axis"/>
                    <polyline points={outlookPoints} className="pulse-forecast-line"/>
                    <circle cx="136" cy={outlookCoordinates.at(-1)?.y} r="3" className="pulse-forecast-dot"/>
                  </svg>
                  <div className="pulse-forecast-labels"><span>Now</span><span>+3h</span><span>+6h</span></div>
                </div>
              ) : (
                <p className="pulse-forecast-empty">Hourly trend unavailable</p>
              )}
              <div className="pulse-forecast-value">
                <strong>{forecastInSixHours == null ? '—' : Math.round(forecastInSixHours)}</strong>
                <span>India AQI</span>
                <small className={forecastDelta == null ? '' : forecastDelta > 0 ? 'is-higher' : forecastDelta < 0 ? 'is-lower' : 'is-steady'}>
                  {forecastDelta == null
                    ? 'Change unavailable'
                    : forecastDelta === 0
                      ? 'About the same'
                      : `${forecastDelta > 0 ? '+' : ''}${forecastDelta} vs now`}
                </small>
              </div>
            </div>
          </div>
          <div className="pulse-weather">
            <div><Thermometer size={16}/><span>Temperature</span><strong>{data?.weather?.temperature == null ? '—' : `${data.weather.temperature}°C`}</strong></div>
            <div><Droplets size={16}/><span>Humidity</span><strong>{data?.weather?.humidity == null ? '—' : `${data.weather.humidity}%`}</strong></div>
            <div><Wind size={16}/><span>Wind</span><strong>{data?.weather?.wind_speed == null ? '—' : `${data.weather.wind_speed} km/h`}</strong></div>
          </div>
          <p className="premium-caption">AQI uses CPCB breakpoints with available pollutant averages. Provider values are gridded estimates, not ground-station observations or medical measurements.</p>
        </aside>
      </section>
    </div>
  )
}

function ComparisonCitySearch({ slot, location, onSelect }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [open, setOpen] = useState(false)
  const inputId = `comparison-city-${slot + 1}-search`
  const resultsId = `comparison-city-${slot + 1}-results`

  useEffect(() => {
    const searchTerm = query.trim()
    if (searchTerm.length < 2) {
      setResults([])
      setSearching(false)
      setSearchError('')
      return undefined
    }

    let active = true
    const timer = window.setTimeout(async () => {
      setSearching(true)
      setSearchError('')
      try {
        const response = await axios.get(`${API}/locations/search`, { params: { q: searchTerm } })
        if (!active) return
        if (response.data.error) {
          setSearchError(response.data.error)
          setResults([])
        } else {
          setResults(Array.isArray(response.data.results) ? response.data.results : [])
        }
      } catch (error) {
        if (active) {
          setSearchError(error.response?.data?.detail || 'City search is temporarily unavailable. Try again.')
          setResults([])
        }
      } finally {
        if (active) setSearching(false)
      }
    }, 350)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [query])

  function chooseCity(result) {
    const error = onSelect(slot, result)
    if (error) {
      setSearchError(error)
      return
    }
    setQuery('')
    setResults([])
    setSearchError('')
    setOpen(false)
  }

  return (
    <div className="comparison-slot">
      <label htmlFor={inputId}>City {slot + 1}</label>
      <div className="comparison-city-search">
        <div className="comparison-search-field">
          <Search size={17} aria-hidden="true"/>
          <input
            id={inputId}
            type="search"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value)
              setOpen(true)
            }}
            placeholder={location ? `Replace ${location.name}` : 'Search any city in India'}
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={open && query.trim().length >= 2}
            aria-controls={resultsId}
          />
          {searching && <span className="comparison-search-status" role="status">Searching…</span>}
        </div>
        {searchError && <p className="comparison-search-error" role="alert">{searchError}</p>}
        {open && query.trim().length >= 2 && !searching && !searchError && (
          <div className="comparison-search-results" id={resultsId} role="listbox" aria-label={`City ${slot + 1} search results`}>
            {results.length ? results.map((result) => {
              const name = result.city || result.name?.split(',')[0]?.trim() || 'City'
              const key = `${result.latitude}:${result.longitude}`
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected="false"
                  key={key}
                  onClick={() => chooseCity(result)}
                >
                  <MapPin size={15}/>
                  <span><strong>{name}</strong><small>{[result.state, result.country].filter(Boolean).join(', ')}</small></span>
                  <span className="comparison-add-label">Select</span>
                </button>
              )
            }) : <p>No matching places found in India. Try another city or spelling.</p>}
          </div>
        )}
      </div>
      <div className="comparison-slot-current">
        <MapPin size={15}/>
        <span>
          <small>{location ? 'Selected city' : 'Choose a city to compare'}</small>
          <strong>{location?.name || `City ${slot + 1}`}</strong>
          {location?.state && <small>{location.state}</small>}
        </span>
      </div>
    </div>
  )
}

function ComparisonCityCard({ location, data, error }) {
  const pollutants = [
    ['India AQI · CPCB method, grid', formatComparisonMetric(data?.aqi, '', 0)],
    ['PM2.5', formatComparisonMetric(data?.pollutants?.pm2_5, 'µg/m³')],
    ['PM10', formatComparisonMetric(data?.pollutants?.pm10, 'µg/m³')],
    ['NO₂', formatComparisonMetric(data?.pollutants?.no2, 'µg/m³')],
    ['O₃', formatComparisonMetric(data?.pollutants?.o3, 'µg/m³')],
    ['CO', formatComparisonMetric(data?.pollutants?.co, 'µg/m³')],
    ['Temperature', formatComparisonMetric(data?.weather?.temperature, '°C')],
    ['Humidity', formatComparisonMetric(data?.weather?.humidity, '%', 0)],
    ['Wind speed', formatComparisonMetric(data?.weather?.wind_speed, 'km/h')],
  ]

  return (
    <article className="comparison-card">
      <div className="comparison-head">
        <MapPin size={16}/>
        <div><p>{location.state}</p><h3>{location.name}</h3></div>
        <span className={`aqi-mini tone-${usAqiTone(data?.us_aqi)}`}>{data?.us_aqi == null ? '—' : Math.round(data.us_aqi)}</span>
      </div>
      {error && <p className="comparison-city-error" role="alert">{error}</p>}
      <div className="comparison-city-summary">
        <span>US AQI estimate · aqi.in scale</span>
        <strong>{usAqiCategory(data?.us_aqi)}</strong>
      </div>
      <div className={`comparison-cpcb-reading status-${data?.cpcb_station_aqi?.status || 'unavailable'}`}>
        <div>
          <span>Latest CPCB station India AQI</span>
          <strong>{formatComparisonMetric(data?.cpcb_station_aqi?.aqi, '', 0)}</strong>
          <small>
            {data?.cpcb_station_aqi?.station?.name || data?.cpcb_station_aqi?.message || 'Station data unavailable'}
            {data?.cpcb_station_aqi?.observation_time
              ? ` · ${formatTime(data.cpcb_station_aqi.observation_time)}`
              : ''}
          </small>
        </div>
        <span className="comparison-cpcb-status">
          {data?.cpcb_station_aqi?.status === 'available'
            ? 'CURRENT'
            : data?.cpcb_station_aqi?.status === 'stale'
              ? 'STALE'
              : data?.cpcb_station_aqi?.status === 'not_configured'
                ? 'NOT CONFIGURED'
                : 'UNAVAILABLE'}
        </span>
      </div>
      <dl>
        {pollutants.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <p className="premium-caption">US AQI, India AQI and pollutants are {data?.source || 'provider'} grid estimates · {formatTime(data?.observation_time)}. CPCB readings come from {data?.cpcb_station_aqi?.source || 'XKDR Forum'}; stale station readings are labeled and are not presented as current.</p>
    </article>
  )
}

export function CityComparison() {
  const [selectedCities, setSelectedCities] = useState([])
  const [rows, setRows] = useState([])
  const [reloadKey, setReloadKey] = useState(0)
  const [loading, setLoading] = useState(true)
  const [locationsReady, setLocationsReady] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    axios.get(`${API}/locations`)
      .then((response) => {
        const supportedLocations = response.data.locations
        if (!Array.isArray(supportedLocations) || supportedLocations.length === 0) {
          throw new Error('The supported city list is empty.')
        }
        if (!active) return
        const delhi = supportedLocations.find((location) => location.id === 'delhi' || location.name.toLowerCase().includes('delhi'))
        const mumbai = supportedLocations.find((location) => location.id === 'mumbai' || location.name.toLowerCase().includes('mumbai'))
        setSelectedCities([
          delhi || supportedLocations[0],
          mumbai || supportedLocations.find((location) => cityComparisonKey(location) !== cityComparisonKey(delhi || supportedLocations[0])) || null,
        ])
        setError('')
      })
      .catch((loadError) => {
        if (active) setError(loadError.response?.data?.detail || loadError.message || 'Supported cities could not be loaded.')
      })
      .finally(() => {
        if (active) setLocationsReady(true)
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!locationsReady) return undefined
    const selected = selectedCities.filter(Boolean)
    if (!selected.length) {
      setRows([])
      setLoading(false)
      return undefined
    }

    let active = true
    setLoading(true)
    setError('')
    Promise.all(selected.map(async (location) => {
      try {
        const response = await axios.get(`${API}/air/current`, {
          params: {
            lat: location.lat,
            lon: location.lon,
            name: location.name,
            state: location.state,
            country: location.country,
            include_cpcb_station: true,
          },
        })
        return { location, data: response.data, error: null }
      } catch (cityError) {
        return {
          location,
          data: null,
          error: cityError.response?.data?.detail || 'City data could not be loaded.',
        }
      }
    })).then((results) => {
      if (active) setRows(results)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [locationsReady, reloadKey, selectedCities])

  function selectCity(slot, result) {
    const name = result.city || result.name?.split(',')[0]?.trim()
    const latitude = Number(result.latitude)
    const longitude = Number(result.longitude)
    if (!name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return 'This search result does not have usable city coordinates.'
    }

    const location = {
      id: `search-${latitude.toFixed(4)}-${longitude.toFixed(4)}`,
      name,
      state: result.state || result.country || 'India',
      country: result.country || 'India',
      lat: latitude,
      lon: longitude,
    }
    const otherCity = selectedCities[slot === 0 ? 1 : 0]
    if (otherCity && (
      cityComparisonKey(otherCity) === cityComparisonKey(location)
      || (otherCity.name.toLowerCase() === location.name.toLowerCase()
        && Math.abs(otherCity.lat - latitude) < 0.05
        && Math.abs(otherCity.lon - longitude) < 0.05)
    )) {
      return 'Choose a different city in each search box.'
    }

    setSelectedCities((current) => {
      const next = [...current]
      next[slot] = location
      return next
    })
    return ''
  }

  return (
    <div className="dashboard premium-dashboard comparison-dashboard">
      <PageHeader
        eyebrow="SIDE-BY-SIDE AIR QUALITY"
        title="Compare two cities"
        description="Search any two cities in India to compare their current air quality and weather."
        aside={<button className="premium-refresh" type="button" onClick={() => setReloadKey((key) => key + 1)} disabled={loading}><RefreshCw size={15}/>{loading ? 'Refreshing…' : 'Refresh'}</button>}
      />
      <p className="comparison-intro">Compare provider-estimated US AQI on the scale used by aqi.in, CPCB-method India AQI, available CPCB station readings, pollutants and local weather. Values are provider estimates—not aqi.in readings—and station freshness is shown separately.</p>
      {error && <div className="premium-error" role="alert">{error}</div>}
      <section className="comparison-controls" aria-label="Choose two cities to compare">
        <ComparisonCitySearch slot={0} location={selectedCities[0]} onSelect={selectCity}/>
        <div className="comparison-vs" aria-hidden="true">VS</div>
        <ComparisonCitySearch slot={1} location={selectedCities[1]} onSelect={selectCity}/>
      </section>
      <div className="comparison-results-heading">
        <div><p>LIVE COMPARISON</p><h2>{selectedCities[0]?.name || 'City 1'} <span>vs</span> {selectedCities[1]?.name || 'City 2'}</h2></div>
        <span>{loading ? 'Updating selected cities…' : 'All available readings'}</span>
      </div>
      {loading && <div className="premium-skeleton comparison-skeleton"><i/><i/></div>}
      {!loading && rows.length > 0 && (
        <section className="comparison-grid" aria-label="Side-by-side city comparison">
          {rows.map((row) => <ComparisonCityCard key={cityComparisonKey(row.location)} {...row}/>)}
        </section>
      )}
      {!loading && rows.length === 0 && !error && <div className="premium-empty">Choose two cities above to compare their latest available readings.</div>}
    </div>
  )
}

export function FloatingAssistant({ data }) {
  const [open, setOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(false)
  const [suggestedQuestions, setSuggestedQuestions] = useState(randomAssistantQuestions)

  async function ask(value) {
    const text = value || question
    if (!text.trim()) return
    setQuestion('')
    setMessages((current) => [...current, { role: 'user', text }])
    if (data?.coordinates == null) {
      setMessages((current) => [...current, { role: 'assistant', text: 'Select a location first so I can answer using available environmental data.' }])
      return
    }
    setLoading(true)
    try {
      const response = await axios.post(`${API}/intelligence/assistant`, {
        question: text,
        latitude: data.coordinates.latitude,
        longitude: data.coordinates.longitude,
      })
      setMessages((current) => [...current, {
        role: 'assistant',
        text: response.data.answer,
        source: `${response.data.source || 'Provider'} · ${response.data.observation_time || 'timestamp unavailable'}`,
      }])
    } catch (err) {
      setMessages((current) => [...current, { role: 'assistant', text: err.response?.data?.detail || 'The assistant is temporarily unavailable.' }])
    } finally {
      setLoading(false)
    }
  }

  function toggleAssistant() {
    if (!open) setSuggestedQuestions(randomAssistantQuestions())
    setOpen(!open)
  }

  return (
    <>
      {open && (
        <section className="assistant-float" aria-label="AirAware Intelligence assistant">
          <header>
            <span className="assistant-avatar"><Bot size={18}/></span>
            <div><p>DATA-GROUNDED</p><h3>AirAware Intelligence</h3></div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close assistant"><X size={17}/></button>
          </header>
          <div className="assistant-messages">
            {messages.length === 0 && (
              <div className="assistant-welcome">
                <Sparkles size={18}/>
                <p>Ask about the selected location using current provider data.</p>
              </div>
            )}
            {messages.map((message, index) => (
              <article className={message.role} key={`${message.role}-${index}`}>
                <p>{message.text}</p>
                {message.source && <small>{message.source}</small>}
              </article>
            ))}
            {loading && <article className="assistant-loading"><i/><i/><i/></article>}
          </div>
          {!loading && <div className="assistant-suggestions">
            <div className="assistant-suggestion-heading">
              <span>QUICK QUESTIONS</span>
              <button type="button" className="assistant-shuffle" onClick={() => setSuggestedQuestions(randomAssistantQuestions())}>
                <Shuffle size={12}/> Shuffle
              </button>
            </div>
            {suggestedQuestions.map((prompt) => (
              <button type="button" key={prompt} onClick={() => ask(prompt)}>{prompt}</button>
            ))}
          </div>}
          <form onSubmit={(event) => { event.preventDefault(); ask() }}>
            <input value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={300} placeholder="Ask about environmental data"/>
            <button type="submit" disabled={loading} aria-label="Send question"><Send size={16}/></button>
          </form>
        </section>
      )}
      <button className="assistant-launcher" type="button" onClick={toggleAssistant} aria-label={open ? 'Close AirAware Intelligence' : 'Open AirAware Intelligence'}>
        {open ? <X size={20}/> : <><Sparkles size={18}/><span>AI</span></>}
      </button>
    </>
  )
}

export function SettingsPage({ profile }) {
  return (
    <div className="dashboard premium-dashboard">
      <PageHeader eyebrow="SYSTEM" title="Settings"/>
      <section className="settings-grid">
        <article><h3>Appearance</h3><p>Use the theme selector in the top navigation to switch between atmospheric dark and light modes.</p></article>
        <article><h3>Notification preferences</h3><p>{Object.keys(profile?.notification_preferences || {}).length ? 'Preferences are available in Profile & Settings.' : 'No notification preferences have been configured.'}</p></article>
        <article><h3>Data transparency</h3><p>Environment values come from Open-Meteo and existing station integrations. Gridded estimates are clearly labeled.</p></article>
      </section>
    </div>
  )
}
