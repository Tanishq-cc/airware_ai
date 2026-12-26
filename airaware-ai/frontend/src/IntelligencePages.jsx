import { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { Line } from 'react-chartjs-2'
import { Activity, SlidersHorizontal } from 'lucide-react'

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000'
const EMPTY_AVERAGES = Object.freeze({})

function PageHeader({ eyebrow, title }) {
  return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1></div></div>
}

function DataNote({ children }) {
  return <p className="data-caption">{children}</p>
}

function unavailable(value, unit = '') {
  return value == null || !Number.isFinite(Number(value))
    ? 'Not available'
    : `${Number(value).toFixed(1)}${unit}`
}

function actualSource(data) {
  if (!data || data.provider_status === 'unavailable') return 'Live environmental data is unavailable.'
  return `${data.source || 'Provider'} gridded estimate · ${data.observation_time || 'observation time unavailable'}`
}

const pollutantSeries = [
  { label: 'PM2.5', key: 'pm2_5', color: '#d28a5d', unit: 'µg/m³' },
  { label: 'PM10', key: 'pm10', color: '#719d88', unit: 'µg/m³' },
  { label: 'NO₂', key: 'nitrogen_dioxide', color: '#7398ac', unit: 'µg/m³' },
  { label: 'O₃', key: 'ozone', color: '#9a82a7', unit: 'µg/m³' },
]

export function PollutionIntelligence({ data }) {
  const times = data?.hourly?.time || []
  const rows = pollutantSeries.flatMap((item) => {
    const values = data?.hourly?.[item.key] || []
    const available = values.flatMap((value, index) => {
      if (value == null) return []
      const number = Number(value)
      return Number.isFinite(number) ? [{ index, value: number }] : []
    })
    if (available.length < 2) return []
    const first = available[0]
    const last = available.at(-1)
    return [{
      ...item,
      first,
      last,
      firstTime: times[first.index],
      lastTime: times[last.index],
      change: last.value - first.value,
      count: available.length,
    }]
  })

  const chartData = useMemo(() => {
    const hourlyTimes = data?.hourly?.time || []
    return {
      labels: hourlyTimes.slice(-24).map((value) => value?.replace('T', ' ') || ''),
      datasets: pollutantSeries.map((series) => ({
        label: `${series.label} · ${series.unit}`,
        data: (data?.hourly?.[series.key] || []).slice(-24).map((value) => {
          if (value == null) return null
          const number = Number(value)
          return Number.isFinite(number) ? number : null
        }),
        borderColor: series.color,
        pointRadius: 0,
        borderWidth: 2,
        spanGaps: false,
      })),
    }
  }, [data])

  return (
    <div className="dashboard intelligence-page">
      <PageHeader eyebrow="MEASUREMENTS, NOT SOURCE ATTRIBUTION" title="Pollution Intelligence"/>
      <div className="intelligence-data-state"><span className={data?.provider_status === 'unavailable' ? 'data-state-dot is-unavailable' : 'data-state-dot'}/>{actualSource(data)}</div>
      <section className="intelligence-grid">
        <article className="content-card intelligence-card">
          <p className="eyebrow">CURRENT INDICATORS</p>
          <h2>Available pollutant readings</h2>
          <div className="intelligence-readings">
            {pollutantSeries.map((item) => (
              <div key={item.key}><span>{item.label}</span><strong>{unavailable(data?.pollutants?.[item.key === 'nitrogen_dioxide' ? 'no2' : item.key === 'ozone' ? 'o3' : item.key], ` ${item.unit}`)}</strong></div>
            ))}
            <div><span>Wind speed</span><strong>{unavailable(data?.weather?.wind_speed, ' km/h')}</strong></div>
            <div><span>Humidity</span><strong>{unavailable(data?.weather?.humidity, '%')}</strong></div>
          </div>
          <DataNote>Wind and humidity are contextual meteorological observations. They do not identify a pollution source or establish causation.</DataNote>
        </article>
        <article className="content-card intelligence-card">
          <p className="eyebrow">OBSERVED CHANGE IN PROVIDER SERIES</p>
          <h2>Pollutant trends</h2>
          {rows.length ? <div className="intelligence-trend-list">{rows.map((row) => (
            <div key={row.key}>
              <span><i style={{ background: row.color }}/>{row.label}</span>
              <strong>{row.change > 0 ? '+' : ''}{row.change.toFixed(1)} {row.unit}</strong>
              <small>{row.firstTime || 'Time unavailable'} → {row.lastTime || 'Time unavailable'} · {row.count} readings</small>
            </div>
          ))}</div> : <div className="empty-state">Not enough timestamped pollutant readings to describe a trend.</div>}
        </article>
      </section>
      <article className="content-card">
        <div className="section-heading"><div><p>PROVIDER SERIES</p><h2>Recent available pollutant readings</h2></div></div>
        {times.length ? <div className="history-chart"><Line data={chartData} options={{
          responsive: true,
          maintainAspectRatio: false,
          interaction: { intersect: false, mode: 'index' },
          plugins: { legend: { position: 'bottom' } },
          scales: { y: { beginAtZero: true, title: { display: true, text: 'Concentration · µg/m³' } } },
        }}/></div> : <div className="empty-state">No timestamped provider series is available.</div>}
        <DataNote>Only pollutant values returned by the selected provider are charted. Changes in these readings alone cannot establish traffic, industrial, construction, or other source contributions.</DataNote>
      </article>
      <article className="content-card source-limit-card">
        <p className="eyebrow">INTERPRETATION LIMIT</p>
        <h2>Possible contributors are not source findings</h2>
        <p>Source attribution needs appropriate emissions inventories, source-apportionment measurements, or validated dispersion analysis. This page presents provider pollutant and weather indicators only; it does not rank or scientifically identify sources.</p>
      </article>
    </div>
  )
}

export function ScenarioBuilder({ data }) {
  const locationKey = `${data?.coordinates?.latitude ?? ''}:${data?.coordinates?.longitude ?? ''}`
  const [scenario, setScenario] = useState({
    traffic: 0,
    industrial: 0,
    construction: 0,
    wind: 0,
  })
  const [preparedScenario, setPreparedScenario] = useState(null)
  const controls = [
    ['traffic', 'Traffic intensity assumption', -50, 50, '%'],
    ['industrial', 'Industrial emissions assumption', -50, 50, '%'],
    ['construction', 'Construction dust assumption', -50, 50, '%'],
    ['wind', 'Wind-speed assumption', -20, 20, ' km/h'],
  ]
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const backendResult = preparedScenario?.locationKey === locationKey
    ? preparedScenario.result
    : null
  const baseline = backendResult ? backendResult.baseline : data
  const displayedAqi = backendResult ? baseline?.aqi : data?.aqi
  const assumptionKeys = {
    traffic: 'traffic_change_pct',
    industrial: 'industrial_change_pct',
    construction: 'construction_change_pct',
    wind: 'wind_change_kmh',
  }
  const assumptionChange = (key) => Number(backendResult?.assumptions?.[assumptionKeys[key]] ?? scenario[key])
  const summaryInputs = [
    ['traffic', 'Traffic intensity', '%'],
    ['industrial', 'Industrial emissions', '%'],
    ['construction', 'Construction dust', '%'],
    ['wind', 'Wind speed', ' km/h'],
  ].flatMap(([key, label, unit]) => {
    const value = assumptionChange(key)
    return value === 0 ? [] : [{ key, label, unit, value }]
  })
  const relativeIndices = [
    ['traffic', 'Traffic index'],
    ['industrial', 'Industrial index'],
    ['construction', 'Construction index'],
  ].map(([key, label]) => ({ key, label, value: 100 + assumptionChange(key) }))
  const baselineWindSpeed = baseline?.weather?.wind_speed
  const baselineWindValue = baselineWindSpeed == null ? null : Number(baselineWindSpeed)
  const windChange = assumptionChange('wind')
  const scenarioWindSpeed = baselineWindValue == null || !Number.isFinite(baselineWindValue)
    ? null
    : baselineWindValue + windChange
  const baselineMetrics = [
    ['India AQI', displayedAqi, ''],
    ['PM2.5', baseline?.pollutants?.pm2_5, ' µg/m³'],
    ['PM10', baseline?.pollutants?.pm10, ' µg/m³'],
    ['NO₂', baseline?.pollutants?.no2, ' µg/m³'],
  ]

  async function runScenario() {
    if (data?.coordinates == null) {
      setError('Location coordinates are unavailable. Select a location before creating an assumption set.')
      return
    }
    if (data?.weather?.wind_speed != null && Number(data.weather.wind_speed) + scenario.wind < 0) {
      setError('That wind-speed change would result in a negative speed. Choose a smaller reduction.')
      return
    }
    setLoading(true)
    setError('')
    setPreparedScenario(null)
    try {
      const response = await axios.post(`${API}/intelligence/scenario`, {
        latitude: data.coordinates.latitude,
        longitude: data.coordinates.longitude,
        traffic_change_pct: scenario.traffic,
        industrial_change_pct: scenario.industrial,
        construction_change_pct: scenario.construction,
        wind_change_kmh: scenario.wind,
      })
      setPreparedScenario({ locationKey, result: response.data })
    } catch (err) {
      setError(err.response?.data?.detail || 'Scenario assumptions could not be prepared for the selected location.')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className="dashboard intelligence-page">
      <PageHeader eyebrow="EXPERIMENTAL SCENARIO INPUTS" title="What-if Simulator"/>
      <div className="notice scenario-notice"><Activity size={16}/>Assumption indexes and adjusted wind calculate live. AQI and pollutant impacts are not modeled.</div>
      <section className="scenario-layout">
        <article className="content-card scenario-controls">
          <p className="eyebrow">DEFINE ASSUMPTIONS</p>
          <h2>Adjust scenario inputs</h2>
          {controls.map(([key, label, min, max, unit]) => (
            <label className="scenario-control" key={key}>
              <span><strong>{label}</strong><b>{scenario[key] > 0 ? '+' : ''}{scenario[key]}{unit}</b></span>
              <input
                type="range"
                min={min}
                max={max}
                step="1"
                value={scenario[key]}
                disabled={loading}
                onChange={(event) => {
                  setScenario((current) => ({ ...current, [key]: Number(event.target.value) }))
                  setPreparedScenario(null)
                  setError('')
                }}
                aria-label={label}
              />
              <small>{min}{unit} to +{max}{unit}</small>
            </label>
          ))}
          <div className="scenario-method-card">
            <Activity size={17}/>
            <div>
              <strong>What gets calculated?</strong>
              <p>Source indexes use 100 + your percentage change. Wind uses the provider baseline + your entered change. These assumptions do not predict pollution levels.</p>
            </div>
          </div>
          <div className="scenario-actions">
            <button type="button" className="secondary-button" onClick={() => { setScenario({ traffic: 0, industrial: 0, construction: 0, wind: 0 }); setPreparedScenario(null); setError('') }} disabled={loading}>Reset assumptions</button>
            <button type="button" className="scenario-run-button" onClick={runScenario} disabled={loading}><SlidersHorizontal size={15}/>{loading ? 'Refreshing baseline…' : 'Refresh baseline'}</button>
          </div>
          {error && <div className="error-banner" role="alert">{error}</div>}
          {backendResult && <div className="success-banner" role="status">Baseline refreshed. Input calculations update live; no pollution impact is modeled.</div>}
        </article>
        <article className="content-card scenario-results">
          <p className="eyebrow">BASELINE CONDITIONS</p>
          <h2>{data?.location?.name || 'Selected location'}</h2>
          <div className="scenario-baseline">
            <span>{backendResult ? 'Refreshed India AQI baseline' : 'Current India AQI'}</span><strong>{displayedAqi == null ? 'Not available' : Math.round(displayedAqi)}</strong>
            <small>{actualSource(baseline)}</small>
          </div>
          <div className="scenario-outcome">
            <div className="scenario-outcome-heading">
              <strong>Live calculation</strong>
              <span>{backendResult ? 'Baseline refreshed' : 'Live inputs'}</span>
            </div>
            {summaryInputs.length ? <>
              <p>Assumptions currently changed:</p>
              <div className="scenario-change-list">
                {summaryInputs.map(({ key, label, unit, value }) => (
                  <div key={key}><span>{label}</span><strong>{value > 0 ? '+' : ''}{value}{unit}</strong></div>
                ))}
              </div>
            </> : <p>No changes selected. This scenario matches the current baseline assumptions.</p>}
            <div className="scenario-calculator">
              <div className="scenario-calculator-heading">
                <div><span>ASSUMPTION MATH</span><strong>Calculated from your inputs</strong></div>
                <small>Updates as sliders move</small>
              </div>
              <div className="scenario-calculation-grid">
                {relativeIndices.map(({ key, label, value }) => (
                  <div key={key}>
                    <span>{label}</span>
                    <strong>{value}%</strong>
                    <small>{assumptionChange(key) > 0 ? '+' : ''}{assumptionChange(key)}% from baseline</small>
                  </div>
                ))}
                <div className="scenario-wind-calculation">
                  <span>Wind speed after entered change</span>
                  <strong>
                    {scenarioWindSpeed == null
                      ? 'Unavailable'
                      : scenarioWindSpeed < 0
                        ? 'Invalid · below 0'
                        : `${scenarioWindSpeed.toFixed(1)} km/h`}
                  </strong>
                  <small>{baselineWindValue == null || !Number.isFinite(baselineWindValue)
                    ? 'Baseline wind speed unavailable'
                    : `${baselineWindValue.toFixed(1)} ${windChange >= 0 ? '+' : '−'} ${Math.abs(windChange).toFixed(1)} = ${scenarioWindSpeed.toFixed(1)} km/h`}</small>
                </div>
              </div>
              <p className="scenario-calculation-note">Indexes use 100 + entered change. Wind uses provider speed + entered change. These inputs do not estimate emissions, pollutant concentrations, or AQI.</p>
              <div className="scenario-baseline-heading">
                <div><span>PROVIDER BASELINE</span><strong>Current pollutant readings</strong></div>
                <small>{baseline?.source || 'Provider'} grid estimate</small>
              </div>
              <div className="scenario-impact-grid">
                {baselineMetrics.slice(1).map(([label, value, unit]) => (
                  <div key={`baseline-${label}`}>
                    <span>Baseline {label}</span>
                    <strong>{value == null || !Number.isFinite(Number(value))
                      ? 'Unavailable'
                      : `${Number(value).toFixed(1)}${unit}`}</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </article>
      </section>
      <DataNote>Refreshing updates the provider baseline. Input indexes and adjusted wind are direct arithmetic only; estimating scenario AQI or pollutant concentrations requires a calibrated emissions and atmospheric-dispersion model.</DataNote>
    </div>
  )
}

export function ExposureTracker({ data }) {
  const [outdoorHours, setOutdoorHours] = useState(1)
  const [backendResult, setBackendResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const readings = [
    ['PM2.5', data?.pollutants?.pm2_5, 'µg·h/m³'],
    ['PM10', data?.pollutants?.pm10, 'µg·h/m³'],
    ['NO₂', data?.pollutants?.no2, 'µg·h/m³'],
    ['O₃', data?.pollutants?.o3, 'µg·h/m³'],
  ]

  async function calculateExposure() {
    if (data?.coordinates == null) {
      setError('Location coordinates are unavailable.')
      return
    }
    setLoading(true)
    setError('')
    try {
      const response = await axios.post(`${API}/intelligence/exposure`, {
        latitude: data.coordinates.latitude,
        longitude: data.coordinates.longitude,
        outdoor_hours: outdoorHours,
      })
      setBackendResult(response.data)
    } catch (err) {
      setError(err.response?.data?.detail || 'Exposure estimate could not be calculated.')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className="dashboard intelligence-page">
      <PageHeader eyebrow="PERSONAL EXPOSURE ESTIMATE" title="Personal Exposure Tracker"/>
      <div className="notice">This concentration-time proxy is not a medical measurement, inhaled dose, or health-risk assessment.</div>
      <section className="exposure-layout">
        <article className="content-card">
          <p className="eyebrow">YOUR ACTIVITY INPUT</p>
          <h2>Outdoor duration today</h2>
          <label className="exposure-duration">Hours outdoors
            <input type="number" min="0" max="24" step="0.25" value={outdoorHours} onChange={(event) => setOutdoorHours(Math.min(24, Math.max(0, Number(event.target.value))))}/>
          </label>
          <button type="button" className="scenario-run-button" onClick={calculateExposure} disabled={loading}><Activity size={15}/>{loading ? 'Calculating…' : 'Calculate concentration-time'}</button>
          {error && <div className="error-banner" role="alert">{error}</div>}
          <p className="data-caption">The calculation assumes the current provider grid concentration remains constant for the duration you enter. Your activity, route, indoor time, and breathing rate are not measured.</p>
          <div className="intelligence-data-state"><span className={data?.provider_status === 'unavailable' ? 'data-state-dot is-unavailable' : 'data-state-dot'}/>{actualSource(data)}</div>
        </article>
        <article className="content-card">
          <p className="eyebrow">CONCENTRATION × USER-ENTERED TIME</p>
          <h2>Estimated concentration-time</h2>
          <div className="exposure-estimates">
            {readings.map(([label, concentration, unit]) => (
              <div key={label}>
                <span>{label} · current {unavailable(concentration, ' µg/m³')}</span>
                <strong>{backendResult?.estimates?.[label === 'PM2.5' ? 'pm2_5' : label === 'PM10' ? 'pm10' : label === 'NO₂' ? 'no2' : 'o3'] == null
                  ? (concentration == null ? 'Not available' : 'Calculate to quantify')
                  : `${backendResult.estimates[label === 'PM2.5' ? 'pm2_5' : label === 'PM10' ? 'pm10' : label === 'NO₂' ? 'no2' : 'o3'].toFixed(1)} ${unit}`}</strong>
              </div>
            ))}
          </div>
        </article>
      </section>
      <DataNote>Historical personal activity and location logs are not stored by this feature. Weekly or activity-specific exposure trends are therefore unavailable; no past values are inferred or fabricated.</DataNote>
    </div>
  )
}

export function AirAssistant({ data }) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState(null)
  const [loading, setLoading] = useState(false)
  const prompts = [
    'What is the current AQI?',
    'Explain the PM2.5 reading',
    'What is the next six-hour AQI outlook?',
  ]

  async function answerQuestion(event) {
    event.preventDefault()
    if (data?.coordinates == null) {
      setAnswer({ text: 'Location coordinates are unavailable, so the question could not be answered with live data.', source: 'No provider location selected.' })
      return
    }
    setLoading(true)
    try {
      const response = await axios.post(`${API}/intelligence/assistant`, {
        question,
        latitude: data.coordinates.latitude,
        longitude: data.coordinates.longitude,
      })
      setAnswer({
        text: response.data.answer,
        source: `${response.data.source || 'Provider'} · ${response.data.observation_time || 'observation time unavailable'}`
      })
    } catch (err) {
      setAnswer({
        text: err.response?.data?.detail || 'The data-grounded assistant could not reach the backend.',
        source: 'AirAware backend',
      })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="dashboard intelligence-page">
      <PageHeader eyebrow="DATA-GROUNDED ENVIRONMENTAL Q&A" title="Ask AirAware AI"/>
      <div className="notice">This build provides bounded answers from available AirAware data only; no generative AI model is connected.</div>
      <section className="assistant-panel content-card">
        <p className="eyebrow">ASK ABOUT THIS LOCATION</p>
        <div className="assistant-prompts">{prompts.map((prompt) => <button type="button" key={prompt} onClick={() => setQuestion(prompt)}>{prompt}</button>)}</div>
        <form className="assistant-form" onSubmit={answerQuestion}>
          <label htmlFor="airaware-question">Your question</label>
          <div><input id="airaware-question" value={question} onChange={(event) => setQuestion(event.target.value)} required maxLength={300} placeholder="Ask about current readings or the six-hour outlook"/><button type="submit" disabled={loading}>{loading ? 'Checking data…' : 'Get data summary'}</button></div>
        </form>
        {answer && <article className="assistant-answer" aria-live="polite"><strong>AirAware data summary</strong><p>{answer.text}</p><small>Source and timestamp: {answer.source}</small></article>}
      </section>
    </div>
  )
}

export function EnvironmentalAlerts({ data, profile }) {
  const [result, setResult] = useState(null)
  const averages = data?.aqi_details?.averages || EMPTY_AVERAGES
  const groups = profile?.health_groups?.length ? profile.health_groups.join(',') : 'general'
  const params = useMemo(() => ({
    aqi: data?.aqi ?? undefined,
    pm2_5: data?.pollutants?.pm2_5 ?? undefined,
    pm10: data?.pollutants?.pm10 ?? undefined,
    no2: data?.pollutants?.no2 ?? undefined,
    o3: data?.pollutants?.o3 ?? undefined,
    co: data?.pollutants?.co ?? undefined,
    pm2_5_24h: averages.pm2_5 ?? undefined,
    pm10_24h: averages.pm10 ?? undefined,
    no2_24h: averages.no2 ?? undefined,
    o3_8h: averages.o3 ?? undefined,
    co_8h_mg_m3: averages.co ?? undefined,
    groups,
    location_name: data?.location?.name || 'Selected location',
    data_source: data?.source || 'Not available',
    observation_time: data?.observation_time,
  }), [data, averages, groups])
  const queryKey = JSON.stringify(params)

  useEffect(() => {
    let active = true
    if (!data?.coordinates || data?.provider_status === 'unavailable') {
      return () => { active = false }
    }
    axios.get(`${API}/health-insights/alerts`, { params, timeout: 10_000 })
      .then((response) => {
        if (active) {
          setResult({ key: queryKey, alerts: response.data.alerts || [], error: '' })
        }
      })
      .catch((err) => {
        if (active) {
          setResult({
            key: queryKey,
            alerts: [],
            error: err.response?.data?.detail || 'Environmental alerts could not be loaded.',
          })
        }
      })
    return () => { active = false }
  }, [data, params, queryKey])

  const unavailableMessage = !data?.coordinates || data.provider_status === 'unavailable'
    ? 'Alerts cannot be checked because current environmental data or coordinates are unavailable.'
    : ''
  const currentResult = result?.key === queryKey ? result : null
  const loading = !unavailableMessage && !currentResult
  const error = currentResult?.error || ''
  const alerts = currentResult?.alerts || []

  return (
    <div className="dashboard intelligence-page">
      <PageHeader eyebrow="AVAILABLE-READING THRESHOLDS" title="Alerts and Notifications"/>
      <div className="intelligence-data-state"><span className={data?.provider_status === 'unavailable' ? 'data-state-dot is-unavailable' : 'data-state-dot'}/>{actualSource(data)}</div>
      {(error || unavailableMessage) && <div className="error-banner" role="alert">{error || unavailableMessage}</div>}
      {loading && <div className="notice" role="status">Checking current readings for alerts…</div>}
      {!loading && !error && !unavailableMessage && !alerts.length && <div className="content-card empty-state">No active alerts were identified from the available readings.</div>}
      {!unavailableMessage && !!alerts.length && <section className="alert-page-list">{alerts.map((alert) => (
        <article className={`content-card alert-page-item priority-${alert.priority}`} key={alert.id}>
          <span>{alert.priority} priority · {alert.location}</span><h2>{alert.title}</h2><p>{alert.message}</p><small>{alert.condition}</small>
        </article>
      ))}</section>}
      <DataNote>Alerts use the configured health-insight thresholds and available current readings. Forecast deterioration and saved-location monitoring are not represented unless returned by the existing forecast integration.</DataNote>
    </div>
  )
}

export function ReportsAnalytics({ data, location }) {
  const [forecast, setForecast] = useState(null)
  const [history, setHistory] = useState([])
  const [reports, setReports] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const latitude = data?.coordinates?.latitude
  const longitude = data?.coordinates?.longitude

  useEffect(() => {
    let active = true
    const params = latitude != null && longitude != null
      ? { lat: latitude, lon: longitude }
      : {}
    Promise.allSettled([
      axios.get(`${API}/forecast/${encodeURIComponent(location)}`, { params, timeout: 15_000 }),
      axios.get(`${API}/forecast/${encodeURIComponent(location)}/history`, { params, timeout: 15_000 }),
      axios.get(`${API}/reports`, { timeout: 15_000 }),
    ]).then(([forecastResult, historyResult, reportsResult]) => {
      if (!active) return
      if (forecastResult.status === 'fulfilled') setForecast(forecastResult.value.data)
      if (historyResult.status === 'fulfilled') setHistory(historyResult.value.data.series || [])
      if (reportsResult.status === 'fulfilled') setReports(reportsResult.value.data.reports || [])
      const failed = [forecastResult, historyResult, reportsResult].filter((result) => result.status === 'rejected')
      if (failed.length) setError(`${failed.length} analytics data source${failed.length === 1 ? '' : 's'} could not be loaded. Available results are shown without filling gaps.`)
      else setError('')
    }).finally(() => active && setLoading(false))
    return () => { active = false }
  }, [latitude, longitude, location])

  const categories = reports.reduce((counts, report) => {
    const category = report.category || 'Uncategorized'
    counts[category] = (counts[category] || 0) + 1
    return counts
  }, {})
  const chartData = {
    labels: history.slice(-72).map((row) => row.timestamp || row.time || ''),
    datasets: [{
      label: 'Historical India AQI · provider data',
      data: history.slice(-72).map((row) => row.actual_aqi ?? row.aqi ?? null),
      borderColor: '#719d88',
      pointRadius: 0,
      borderWidth: 2,
      spanGaps: false,
    }],
  }

  return (
    <div className="dashboard intelligence-page">
      <PageHeader eyebrow="OBSERVATIONS · MODEL EVALUATION · COMMUNITY" title="Reports and Analytics"/>
      {error && <div className="notice" role="status">{error}</div>}
      {loading && <div className="notice" role="status">Loading available analytics…</div>}
      <section className="analytics-summary-grid">
        <article className="content-card analytics-stat"><span>Selected location</span><strong>{data?.location?.name || 'Not available'}</strong><small>{data?.source || 'No current provider source'}</small></article>
        <article className="content-card analytics-stat"><span>Historical AQI rows</span><strong>{history.length || 'Not available'}</strong><small>{history.length ? 'Provider series rows returned' : 'No rows returned'}</small></article>
        <article className="content-card analytics-stat"><span>Community submissions</span><strong>{reports.length}</strong><small>Community observations; not monitor readings</small></article>
        <article className="content-card analytics-stat"><span>Forecast method</span><strong>{forecast?.model || 'Not available'}</strong><small>{forecast?.confidence || forecast?.message || 'Model status not returned'}</small></article>
      </section>
      <article className="content-card">
        <div className="section-heading"><div><p>HISTORICAL PROVIDER SERIES</p><h2>India AQI trend</h2></div></div>
        {history.length ? <div className="history-chart"><Line data={chartData} options={{
          responsive: true,
          maintainAspectRatio: false,
          interaction: { intersect: false, mode: 'index' },
          plugins: { legend: { position: 'bottom' } },
          scales: { y: { beginAtZero: true, title: { display: true, text: 'India AQI' } } },
        }}/></div> : <div className="empty-state">Historical AQI series is unavailable.</div>}
        <DataNote>Historical data is shown as returned by the existing API. Provider grid estimates are not ground-station observations.</DataNote>
      </article>
      <article className="content-card">
        <div className="section-heading"><div><p>COMMUNITY REPORT CATEGORIES</p><h2>Submitted observations</h2></div></div>
        {Object.keys(categories).length
          ? <div className="community-analytics-list">{Object.entries(categories).map(([category, count]) => <div key={category}><span>{category}</span><strong>{count}</strong></div>)}</div>
          : <div className="empty-state">No community reports are available for this summary.</div>}
        <DataNote>Community submissions are user observations and are kept distinct from official monitoring data, provider grid estimates, and model forecasts.</DataNote>
      </article>
      {!!forecast?.forecast?.length && <article className="content-card">
        <div className="section-heading"><div><p>CHRONOLOGICAL MODEL EVALUATION</p><h2>Forecast performance</h2></div></div>
        <div className="forecast-metric-list">{forecast.forecast.map((item) => (
          <div key={item.hours}>
            <strong>{item.hours}-hour</strong><span>{item.model || 'Method unavailable'} · {item.status || 'status unavailable'}</span>
            <small>MAE {unavailable(item.test_metrics?.mae)} · RMSE {unavailable(item.test_metrics?.rmse)} · R² {unavailable(item.test_metrics?.r2)}</small>
          </div>
        ))}</div>
        <DataNote>Metrics are displayed only when supplied by the existing chronological evaluation pipeline. They describe held-out evaluation, not confidence intervals.</DataNote>
      </article>}
    </div>
  )
}
