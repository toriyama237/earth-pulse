import * as Cesium from 'cesium'

const POLL_MS = 12_000
const MAX_PLANES = 900
const PLANE_ICON = '/plane.svg'

function parseState(row) {
  // OpenSky state vector layout:
  // 0 icao24, 1 callsign, 2 origin_country, 5 lon, 6 lat, 7 baro_altitude,
  // 8 on_ground, 9 velocity, 10 true_track, 11 vertical_rate, 13 geo_altitude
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
    altitude: row[13] ?? row[7] ?? 0,
    velocity: row[9] ?? 0,
    heading: row[10] ?? 0,
    verticalRate: row[11] ?? 0,
  }
}

function formatDetails(plane) {
  const altM = Math.round(plane.altitude || 0)
  const altFt = Math.round(altM * 3.28084)
  const speedKmh = Math.round((plane.velocity || 0) * 3.6)
  const speedKt = Math.round((plane.velocity || 0) * 1.94384)
  const heading = Math.round(((plane.heading % 360) + 360) % 360)
  const climb = Math.round(plane.verticalRate || 0)

  return {
    title: plane.callsign,
    rows: [
      ['Country', plane.country],
      ['Altitude', `${altM} m / ${altFt} ft`],
      ['Speed', `${speedKmh} km/h / ${speedKt} kt`],
      ['Heading', `${heading}°`],
      ['Climb', `${climb} m/s`],
      ['ICAO24', plane.icao24],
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

/**
 * Live flights from OpenSky via Vite proxy `/api/opensky`.
 * Airplane billboard icons + hover tooltip with details.
 */
export function createFlightLayer(viewer) {
  const byIcao = new Map()
  const planeData = new Map()
  let visible = true
  let timer = null
  let lastCount = 0
  let status = 'Flights idle'
  let hoveredId = null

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
    const details = formatDetails(plane)
    tooltip.innerHTML = renderTooltipHtml(details)
    tooltip.hidden = false
    tooltip.style.left = `${screenX}px`
    tooltip.style.top = `${screenY}px`
    viewer.canvas.style.cursor = 'pointer'
  }

  function upsertPlane(plane) {
    const position = Cesium.Cartesian3.fromDegrees(plane.lon, plane.lat, plane.altitude || 9000)
    // SVG nose points up (north). OpenSky heading is clockwise from north.
    const rotation = -Cesium.Math.toRadians(plane.heading || 0)

    let entity = byIcao.get(plane.icao24)
    if (!entity) {
      entity = viewer.entities.add({
        id: `flight-${plane.icao24}`,
        name: plane.callsign,
        position,
        billboard: {
          image: PLANE_ICON,
          width: 26,
          height: 26,
          rotation,
          alignedAxis: Cesium.Cartesian3.UNIT_Z,
          verticalOrigin: Cesium.VerticalOrigin.CENTER,
          horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
          color: Cesium.Color.WHITE,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          scaleByDistance: new Cesium.NearFarScalar(5.0e4, 1.25, 8.0e6, 0.45),
        },
        label: {
          text: plane.callsign,
          font: 'bold 11px sans-serif',
          fillColor: Cesium.Color.fromCssColorString('#5cffb0'),
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -16),
          show: false,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        show: visible,
      })
      byIcao.set(plane.icao24, entity)
    }

    entity.position = position
    entity.billboard.rotation = rotation
    entity.name = plane.callsign
    entity.label.text = plane.callsign
    entity.show = visible
    planeData.set(plane.icao24, plane)

    if (hoveredId === plane.icao24 && tooltip && !tooltip.hidden) {
      const details = formatDetails(plane)
      tooltip.innerHTML = renderTooltipHtml(details)
    }
  }

  function pruneMissing(seen) {
    for (const [icao, entity] of byIcao) {
      if (!seen.has(icao)) {
        if (hoveredId === icao) hideTooltip()
        viewer.entities.remove(entity)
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
    if (!entity || !entity.id || typeof entity.id !== 'string' || !entity.id.startsWith('flight-')) {
      hideTooltip()
      return
    }

    const icao = entity.id.replace(/^flight-/, '')
    const plane = planeData.get(icao)
    if (!plane) {
      hideTooltip()
      return
    }

    hoveredId = icao
    entity.label.show = true
    showTooltip(plane, movement.endPosition.x, movement.endPosition.y)

    // Hide labels on other planes
    for (const [otherIcao, other] of byIcao) {
      if (otherIcao !== icao && other.label) other.label.show = false
    }
  }, Cesium.ScreenSpaceEventType.MOUSE_MOVE)

  async function refresh() {
    if (!visible) return
    status = 'Fetching flights…'
    try {
      const res = await fetch('/api/opensky/states/all', {
        headers: { Accept: 'application/json' },
      })
      if (!res.ok) {
        status = `OpenSky ${res.status}`
        return
      }
      const data = await res.json()
      const states = Array.isArray(data.states) ? data.states : []
      const seen = new Set()
      let added = 0

      for (let i = states.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[states[i], states[j]] = [states[j], states[i]]
      }

      for (const row of states) {
        if (added >= MAX_PLANES) break
        const plane = parseState(row)
        if (!plane) continue
        seen.add(plane.icao24)
        upsertPlane(plane)
        added += 1
      }

      pruneMissing(seen)
      lastCount = byIcao.size
      status = `Flights OK · ${lastCount}`
    } catch (err) {
      console.warn(err)
      status = 'OpenSky unreachable'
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
      handler.destroy()
      hideTooltip()
      for (const entity of byIcao.values()) viewer.entities.remove(entity)
      byIcao.clear()
      planeData.clear()
    },
  }
}
