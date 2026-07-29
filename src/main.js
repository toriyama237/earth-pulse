import './style.css'
import { createGlobe } from './globe.js'
import { createThreatLayer } from './threats.js'
import { createFlightLayer } from './flights.js'
import { createHud } from './hud.js'

const container = document.getElementById('cesiumContainer')

let hud = null

const globe = createGlobe(container, {
  ionToken: import.meta.env.VITE_CESIUM_ION_TOKEN,
  googleMapTilesKey: import.meta.env.VITE_GOOGLE_MAP_TILES_KEY,
  onModeChange(mode) {
    if (hud) hud.setViewMode(mode)
  },
})

const threats = createThreatLayer(globe.viewer)
const flights = createFlightLayer(globe.viewer)

hud = createHud({ threats, flights, globe })
hud.setViewMode('Globe')
