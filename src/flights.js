import * as Cesium from 'cesium'

const POLL_MS = 12_000
const MAX_PLANES = 1200

function parseState(row) {
  // OpenSky state vector layout:
  // 0 icao24, 1 callsign, 2 origin_country, 5 lon, 6 lat, 7baro_altitude,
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
  }
}

/**
 * Live flights from OpenSky via Vite proxy `/api/opensky`.
 */
export function createFlightLayer(viewer) {
  const byIcao = new Map()
  let visible = true
  let timer = null
  let lastCount = 0
  let status = 'Flights idle'

  function upsertPlane(plane) {
    const position = Cesium.Cartesian3.fromDegrees(plane.lon, plane.lat, plane.altitude || 9000)
    const heading = Cesium.Math.toRadians(plane.heading || 0)
    const hpr = new Cesium.HeadingPitchRoll(heading, 0, 0)
    const orientation = Cesium.Transforms.headingPitchRollQuaternion(position, hpr)

    let entity = byIcao.get(plane.icao24)
    if (!entity) {
      entity = viewer.entities.add({
        id: `flight-${plane.icao24}`,
        name: plane.callsign,
        description: '',
        position,
        orientation,
        point: {
          pixelSize: 5,
          color: Cesium.Color.fromCssColorString('#5cffb0'),
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 1,
          heightReference: Cesium.HeightReference.NONE,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: plane.callsign,
          font: '11px sans-serif',
          fillColor: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 2,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -10),
          scaleByDistance: new Cesium.NearFarScalar(1.0e5, 1.0, 4.0e6, 0.0),
          show: false,
        },
        show: visible,
      })
      byIcao.set(plane.icao24, entity)
    }

    entity.position = position
    entity.orientation = orientation
    entity.name = plane.callsign
    entity.description = `
      <table>
        <tr><th>Callsign</th><td>${plane.callsign}</td></tr>
        <tr><th>Country</th><td>${plane.country}</td></tr>
        <tr><th>Altitude</th><td>${Math.round(plane.altitude || 0)} m</td></tr>
        <tr><th>Speed</th><td>${Math.round((plane.velocity || 0) * 3.6)} km/h</td></tr>
        <tr><th>ICAO24</th><td>${plane.icao24}</td></tr>
      </table>
    `
    entity.label.text = plane.callsign
    entity.show = visible
  }

  function pruneMissing(seen) {
    for (const [icao, entity] of byIcao) {
      if (!seen.has(icao)) {
        viewer.entities.remove(entity)
        byIcao.delete(icao)
      }
    }
  }

  async function refresh() {
    if (!visible) return
    status = 'Fetching flights…'
    try {
      // Bounding box roughly world; OpenSky may throttle anonymous calls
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

      // Shuffle lightly then cap for performance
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
      if (value) refresh()
    },
    destroy() {
      if (timer) window.clearInterval(timer)
      for (const entity of byIcao.values()) viewer.entities.remove(entity)
      byIcao.clear()
    },
  }
}
