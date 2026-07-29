import * as Cesium from 'cesium'

const POLL_MS = 10_000
const STALE_MS = 90_000
const PLANE_ICON = '/plane.svg'
const MAX_PER_REGION = 500

// Dedicated OpenSky bboxes so Africa is always queried (not lost in a random world sample).
const REGIONS = [
  { name: 'africa', lamin: -35, lomin: -18, lamax: 38, lomax: 52 },
  { name: 'europe', lamin: 36, lomin: -12, lamax: 71, lomax: 40 },
  { name: 'middle-east', lamin: 12, lomin: 32, lamax: 42, lomax: 62 },
  { name: 'asia', lamin: -10, lomin: 60, lamax: 55, lomax: 150 },
  { name: 'oceania', lamin: -48, lomin: 110, lamax: 0, lomax: 180 },
  { name: 'north-america', lamin: 15, lomin: -170, lamax: 72, lomax: -50 },
  { name: 'south-america', lamin: -56, lomin: -82, lamax: 15, lomax: -34 },
]

function parseState(row) {
  const lon = row[5]
  const lat = row[6]
  if (lon == null || lat == null) return null
  if (row[8] === true) return null

  return {
    icao24: row[0],
    callsign: (row[1] || '').trim() || row[0],
    country: row[2] || 'Unknown',
    lon,
    lat,
    altitude: row[13] ?? row[7] ?? 8000,
    velocity: row[9] ?? 0,
    heading: row[10] ?? 0,
    verticalRate: row[11] ?? 0,
    updatedAt: Date.now(),
  }
}

/** Dead-reckon lat/lon from last ADS-B sample so planes keep moving between polls. */
function extrapolate(plane, now = Date.now()) {
  const ageSec = Math.max(0, (now - plane.updatedAt) / 1000)
  const speed = plane.velocity || 0
  if (speed < 1 || ageSec <= 0) {
    return {
      lon: plane.lon,
      lat: plane.lat,
      alt: Math.max(plane.altitude || 8000, 500),
    }
  }

  const headingRad = Cesium.Math.toRadians(plane.heading || 0)
  const dist = speed * Math.min(ageSec, 120)
  const latRad = Cesium.Math.toRadians(plane.lat)
  const dLat = (dist * Math.cos(headingRad)) / 111_320
  const cosLat = Math.cos(latRad)
  const dLon = cosLat > 0.05 ? (dist * Math.sin(headingRad)) / (111_320 * cosLat) : 0
  const climb = (plane.verticalRate || 0) * Math.min(ageSec, 120)

  return {
    lon: plane.lon + dLon,
    lat: Math.max(-85, Math.min(85, plane.lat + dLat)),
    alt: Math.max(plane.altitude + climb, 500),
  }
}

function formatDetails(plane) {
  const live = extrapolate(plane)
  const altM = Math.round(live.alt)
  const altFt = Math.round(altM * 3.28084)
  const speedKmh = Math.round((plane.velocity || 0) * 3.6)
  const speedKt = Math.round((plane.velocity || 0) * 1.94384)
  const heading = Math.round((((plane.heading % 360) + 360) % 360))
  const climb = Math.round(plane.verticalRate || 0)
  const age = Math.round((Date.now() - plane.updatedAt) / 1000)

  return {
    title: plane.callsign,
    rows: [
      ['Country', plane.country],
      ['Altitude', `${altM} m / ${altFt} ft`],
      ['Speed', `${speedKmh} km/h / ${speedKt} kt`],
      ['Heading', `${heading}°`],
      ['Climb', `${climb} m/s`],
      ['ICAO24', plane.icao24],
      ['ADS-B age', `${age}s`],
    ],
  }
}

function renderTooltipHtml(details) {
  const rows = details.rows
    .map(
      ([label, value]) =>
        `<div class="tt-row"><span>${label}</span><strong>${value}</strong></div>`,
    )
    .join('')
  return `<div class="tt-title">${details.title}</div>${rows}`
}

async function fetchRegion(region) {
  const qs = new URLSearchParams({
    lamin: String(region.lamin),
    lomin: String(region.lomin),
    lamax: String(region.lamax),
    lomax: String(region.lomax),
  })
  const res = await fetch(`/api/opensky/states/all?${qs}`, {
    headers: { Accept: 'application/json' },
  })
  if (!res.ok) {
    return { region: region.name, ok: false, status: res.status, planes: [] }
  }
  const data = await res.json()
  const states = Array.isArray(data.states) ? data.states : []
  const planes = []
  for (const row of states) {
    if (planes.length >= MAX_PER_REGION) break
    const plane = parseState(row)
    if (plane) planes.push(plane)
  }
  return { region: region.name, ok: true, status: 200, planes }
}

/**
 * Live flights from OpenSky via Vite proxy.
 * Regional queries (Africa included), dead-reckoning between polls,
 * geographic billboards so icons stay fixed on Earth when you rotate the camera.
 */
export function createFlightLayer(viewer) {
  const byIcao = new Map()
  const planeData = new Map()
  let visible = true
  let timer = null
  let fetching = false
  let lastCount = 0
  let status = 'Flights idle'
  let hoveredId = null
  let regionStats = ''

  const tooltip = document.getElementById('flight-tooltip')

  function hideTooltip() {
    if (hoveredId) {
      const prev = byIcao.get(hoveredId)
      if (prev?.label) prev.label.show = false
    }
    hoveredId = null
    if (tooltip) {
      tooltip.hidden = true
      tooltip.innerHTML = ''
    }
    viewer.canvas.style.cursor = ''
  }

  function showTooltip(plane, screenX, screenY) {
    if (!tooltip || !plane) return
    tooltip.innerHTML = renderTooltipHtml(formatDetails(plane))
    tooltip.hidden = false
    tooltip.style.left = `${screenX}px`
    tooltip.style.top = `${screenY}px`
    viewer.canvas.style.cursor = 'pointer'
  }

  function upsertPlane(plane) {
    planeData.set(plane.icao24, plane)
    let entity = byIcao.get(plane.icao24)

    if (!entity) {
      const icao = plane.icao24

      // Position is recomputed each frame from last ADS-B + velocity.
      // Coordinates are Earth-fixed, so rotating the camera does not drag the planes.
      const positionProperty = new Cesium.CallbackProperty(() => {
        const p = planeData.get(icao)
        if (!p) return undefined
        const live = extrapolate(p)
        return Cesium.Cartesian3.fromDegrees(live.lon, live.lat, live.alt)
      }, false)

      const rotationProperty = new Cesium.CallbackProperty(() => {
        const p = planeData.get(icao)
        if (!p) return 0
        return -Cesium.Math.toRadians(p.heading || 0)
      }, false)

      entity = viewer.entities.add({
        id: `flight-${icao}`,
        name: plane.callsign,
        position: positionProperty,
        billboard: {
          image: PLANE_ICON,
          width: 28,
          height: 28,
          rotation: rotationProperty,
          // Keep icon locked to geographic north, not the screen.
          alignedAxis: Cesium.Cartesian3.UNIT_Z,
          verticalOrigin: Cesium.VerticalOrigin.CENTER,
          horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
          color: Cesium.Color.WHITE,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          scaleByDistance: new Cesium.NearFarScalar(2.0e5, 1.2, 1.2e7, 0.35),
        },
        label: {
          text: plane.callsign,
          font: 'bold 11px sans-serif',
          fillColor: Cesium.Color.fromCssColorString('#5cffb0'),
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -18),
          show: false,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        show: visible,
      })
      byIcao.set(icao, entity)
    }

    entity.name = plane.callsign
    if (entity.label) entity.label.text = plane.callsign
    entity.show = visible

    if (hoveredId === plane.icao24 && tooltip && !tooltip.hidden) {
      tooltip.innerHTML = renderTooltipHtml(formatDetails(plane))
    }
  }

  function pruneStale() {
    const now = Date.now()
    for (const [icao, plane] of planeData) {
      if (now - plane.updatedAt > STALE_MS) {
        if (hoveredId === icao) hideTooltip()
        const entity = byIcao.get(icao)
        if (entity) viewer.entities.remove(entity)
        byIcao.delete(icao)
        planeData.delete(icao)
      }
    }
  }

  const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas)
  handler.setInputAction((movement) => {
    if (!visible) {
      hideTooltip()
      return
    }

    const picked = viewer.scene.pick(movement.endPosition)
    const entity = picked?.id
    if (!entity || typeof entity.id !== 'string' || !entity.id.startsWith('flight-')) {
      hideTooltip()
      return
    }

    const icao = entity.id.slice('flight-'.length)
    const plane = planeData.get(icao)
    if (!plane) {
      hideTooltip()
      return
    }

    if (hoveredId && hoveredId !== icao) {
      const prev = byIcao.get(hoveredId)
      if (prev?.label) prev.label.show = false
    }

    hoveredId = icao
    entity.label.show = true
    showTooltip(plane, movement.endPosition.x, movement.endPosition.y)
  }, Cesium.ScreenSpaceEventType.MOUSE_MOVE)

  // Refresh tooltip content while hovering (age / extrapolated alt).
  const tipTimer = window.setInterval(() => {
    if (!hoveredId || !tooltip || tooltip.hidden) return
    const plane = planeData.get(hoveredId)
    if (plane) tooltip.innerHTML = renderTooltipHtml(formatDetails(plane))
  }, 500)

  async function refresh() {
    if (!visible || fetching) return
    fetching = true
    status = 'Fetching flights…'

    try {
      // Sequential region calls to reduce OpenSky 429s; Africa first.
      const summaries = []
      for (const region of REGIONS) {
        try {
          const result = await fetchRegion(region)
          summaries.push(result)
          for (const plane of result.planes) upsertPlane(plane)
        } catch (err) {
          console.warn(`OpenSky region ${region.name} failed`, err)
          summaries.push({ region: region.name, ok: false, status: 0, planes: [] })
        }
        // Small gap between region calls
        await new Promise((r) => setTimeout(r, 250))
      }

      pruneStale()
      lastCount = byIcao.size
      const africa = summaries.find((s) => s.region === 'africa')
      const okCount = summaries.filter((s) => s.ok).length
      regionStats = `${okCount}/${REGIONS.length} regions`
      const africaN = africa?.planes?.length ?? 0
      status = `Live · ${lastCount} flights · Africa ${africaN} · ${regionStats}`
    } catch (err) {
      console.warn(err)
      status = 'OpenSky unreachable'
    } finally {
      fetching = false
    }
  }

  function start() {
    refresh()
    timer = window.setInterval(refresh, POLL_MS)
  }

  start()

  return {
    getCount: () => lastCount,
    getStatus: () => status,
    setVisible(value) {
      visible = value
      for (const entity of byIcao.values()) entity.show = value
      if (!value) hideTooltip()
      if (value) refresh()
    },
    destroy() {
      if (timer) window.clearInterval(timer)
      window.clearInterval(tipTimer)
      handler.destroy()
      hideTooltip()
      for (const entity of byIcao.values()) viewer.entities.remove(entity)
      byIcao.clear()
      planeData.clear()
    },
  }
}
