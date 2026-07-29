import * as Cesium from 'cesium'

const HUBS = [
  { name: 'New York', lon: -74.006, lat: 40.7128 },
  { name: 'London', lon: -0.1276, lat: 51.5074 },
  { name: 'Moscow', lon: 37.6173, lat: 55.7558 },
  { name: 'Beijing', lon: 116.4074, lat: 39.9042 },
  { name: 'Tokyo', lon: 139.6917, lat: 35.6895 },
  { name: 'Sao Paulo', lon: -46.6333, lat: -23.5505 },
  { name: 'Lagos', lon: 3.3792, lat: 6.5244 },
  { name: 'Douala', lon: 9.7679, lat: 4.0511 },
  { name: 'Sydney', lon: 151.2093, lat: -33.8688 },
  { name: 'Mumbai', lon: 72.8777, lat: 19.076 },
  { name: 'Berlin', lon: 13.405, lat: 52.52 },
  { name: 'Singapore', lon: 103.8198, lat: 1.3521 },
  { name: 'Seoul', lon: 126.978, lat: 37.5665 },
  { name: 'Toronto', lon: -79.3832, lat: 43.6532 },
  { name: 'Dubai', lon: 55.2708, lat: 25.2048 },
  { name: 'Johannesburg', lon: 28.0473, lat: -26.2041 },
]

const THREAT_COLORS = [
  Cesium.Color.fromCssColorString('#ff4d6d'),
  Cesium.Color.fromCssColorString('#ff8a3d'),
  Cesium.Color.fromCssColorString('#3dd6ff'),
  Cesium.Color.fromCssColorString('#c084fc'),
]

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)]
}

function greatCirclePositions(from, to, samples = 64) {
  const start = Cesium.Cartographic.fromDegrees(from.lon, from.lat)
  const end = Cesium.Cartographic.fromDegrees(to.lon, to.lat)
  const geodesic = new Cesium.EllipsoidGeodesic(start, end)
  const distance = geodesic.surfaceDistance
  const positions = []
  for (let i = 0; i <= samples; i++) {
    const t = i / samples
    const carto = geodesic.interpolateUsingFraction(t)
    // Arc height peaks in the middle
    const alt = Math.sin(Math.PI * t) * Math.min(distance * 0.18, 1_800_000)
    positions.push(Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, alt))
  }
  return positions
}

/**
 * Simulated cyber threat arcs (Kaspersky cybermap vibe).
 * Not a real malware feed. Visual demo only.
 */
export function createThreatLayer(viewer) {
  const entities = []
  let active = true
  let liveCount = 0
  let spawnTimer = null

  function spawnArc() {
    if (!active) return

    let from = pick(HUBS)
    let to = pick(HUBS)
    let guard = 0
    while (to.name === from.name && guard < 8) {
      to = pick(HUBS)
      guard += 1
    }

    const color = pick(THREAT_COLORS)
    const positions = greatCirclePositions(from, to)
    const id = `threat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

    const arc = viewer.entities.add({
      id,
      name: `${from.name} → ${to.name}`,
      description: `<div>Simulated threat pulse<br/>${from.name} → ${to.name}</div>`,
      polyline: {
        positions,
        width: 1.6,
        material: new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.22,
          color: color.withAlpha(0.9),
        }),
        arcType: Cesium.ArcType.NONE,
      },
      position: positions[0],
      point: {
        pixelSize: 7,
        color,
        outlineColor: Cesium.Color.WHITE.withAlpha(0.5),
        outlineWidth: 1,
      },
    })

    const impact = viewer.entities.add({
      position: positions[positions.length - 1],
      point: {
        pixelSize: 10,
        color: color.withAlpha(0.95),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 1,
        scaleByDistance: new Cesium.NearFarScalar(1.5e6, 1.4, 2.0e7, 0.4),
      },
    })

    entities.push(arc, impact)
    liveCount += 1

    // Fade / remove after a few seconds
    window.setTimeout(() => {
      viewer.entities.remove(arc)
      viewer.entities.remove(impact)
      liveCount = Math.max(0, liveCount - 1)
      const idx = entities.indexOf(arc)
      if (idx >= 0) entities.splice(idx, 2)
    }, 4500 + Math.random() * 3500)
  }

  // Seed a few arcs immediately
  for (let i = 0; i < 8; i++) {
    window.setTimeout(spawnArc, i * 180)
  }

  spawnTimer = window.setInterval(() => {
    const burst = 1 + Math.floor(Math.random() * 3)
    for (let i = 0; i < burst; i++) spawnArc()
  }, 1200)

  return {
    getCount: () => liveCount,
    setVisible(visible) {
      active = visible
      for (const e of entities) e.show = visible
      if (!visible) {
        // clear existing when hidden
        for (const e of [...entities]) viewer.entities.remove(e)
        entities.length = 0
        liveCount = 0
      }
    },
    destroy() {
      if (spawnTimer) window.clearInterval(spawnTimer)
      for (const e of entities) viewer.entities.remove(e)
      entities.length = 0
    },
  }
}
