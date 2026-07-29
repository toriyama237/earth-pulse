import * as Cesium from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'

const SATELLITE_ALTITUDE = 2_500_000
const DARK_GLOBE_ALTITUDE = 12_000_000

/**
 * Create the Cesium viewer with a dark Kaspersky-like base look
 * and automatic satellite imagery when zooming in.
 */
export function createGlobe(container, options = {}) {
  const ionToken = options.ionToken || import.meta.env.VITE_CESIUM_ION_TOKEN || ''
  if (ionToken) {
    Cesium.Ion.defaultAccessToken = ionToken
  }

  const viewer = new Cesium.Viewer(container, {
    animation: false,
    timeline: false,
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    fullscreenButton: false,
    infoBox: true,
    selectionIndicator: true,
    baseLayer: false,
    terrain: undefined,
    skyBox: false,
    requestRenderMode: false,
  })

  viewer.scene.globe.enableLighting = true
  viewer.scene.globe.showGroundAtmosphere = true
  viewer.scene.fog.enabled = true
  viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#05080f')
  viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#0a1524')
  viewer.scene.screenSpaceCameraController.minimumZoomDistance = 800
  viewer.scene.screenSpaceCameraController.maximumZoomDistance = 45_000_000

  // Remove any leftover default imagery, then add dark cyber base
  viewer.imageryLayers.removeAll()

  const darkLayer = viewer.imageryLayers.addImageryProvider(
    new Cesium.UrlTemplateImageryProvider({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      maximumLevel: 16,
      credit: 'Esri Dark Gray',
    }),
  )
  darkLayer.alpha = 1.0
  darkLayer.brightness = 0.75
  darkLayer.contrast = 1.15

  // Satellite layer (starts hidden; auto-enabled on zoom)
  let satelliteLayer = null
  let satelliteReady = false
  let forceSatellite = false
  let usingGoogle = false

  async function setupSatelliteLayer() {
    const googleKey = options.googleMapTilesKey || import.meta.env.VITE_GOOGLE_MAP_TILES_KEY || ''

    try {
      if (googleKey) {
        // Google Map Tiles API (optional, closer to Google Earth)
        const session = await fetch(
          `https://tile.googleapis.com/v1/createSession?key=${googleKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mapType: 'satellite',
              language: 'en-US',
              region: 'US',
            }),
          },
        ).then((r) => r.json())

        if (session?.session) {
          satelliteLayer = viewer.imageryLayers.addImageryProvider(
            new Cesium.UrlTemplateImageryProvider({
              url: `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${session.session}&key=${googleKey}`,
              maximumLevel: 22,
              credit: 'Google Map Tiles',
            }),
          )
          usingGoogle = true
        }
      }

      if (!satelliteLayer && ionToken) {
        satelliteLayer = viewer.imageryLayers.addImageryProvider(
          await Cesium.IonImageryProvider.fromAssetId(2),
        )
      }

      if (!satelliteLayer) {
        // Free public satellite tiles fallback (Esri World Imagery)
        satelliteLayer = viewer.imageryLayers.addImageryProvider(
          new Cesium.UrlTemplateImageryProvider({
            url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            maximumLevel: 19,
            credit: 'Esri World Imagery',
          }),
        )
      }

      satelliteLayer.alpha = 0
      satelliteLayer.show = true
      satelliteReady = true
    } catch (err) {
      console.warn('Satellite imagery setup failed', err)
      satelliteLayer = viewer.imageryLayers.addImageryProvider(
        new Cesium.UrlTemplateImageryProvider({
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          maximumLevel: 19,
          credit: 'Esri World Imagery',
        }),
      )
      satelliteLayer.alpha = 0
      satelliteReady = true
    }
  }

  setupSatelliteLayer()

  // Optional terrain for Earth-like feel when zoomed
  if (ionToken && Cesium.Terrain?.fromWorldTerrain) {
    Cesium.Terrain.fromWorldTerrain()
      .then((terrain) => {
        viewer.scene.setTerrain(terrain)
      })
      .catch(() => {
        /* keep ellipsoid */
      })
  }

  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(10, 18, DARK_GLOBE_ALTITUDE),
    orientation: {
      heading: 0,
      pitch: Cesium.Math.toRadians(-90),
      roll: 0,
    },
  })

  let satelliteActive = false
  const onModeChange = options.onModeChange || (() => {})

  function setSatelliteVisible(visible) {
    if (!satelliteReady || !satelliteLayer) return
    satelliteActive = visible
    satelliteLayer.alpha = visible ? 1 : 0
    darkLayer.alpha = visible ? 0.15 : 1
    viewer.scene.globe.enableLighting = !visible
    onModeChange(visible ? (usingGoogle ? 'Google satellite' : 'Satellite') : 'Globe')
  }

  function syncImageryFromCamera() {
    if (forceSatellite) {
      setSatelliteVisible(true)
      return
    }
    const height = viewer.camera.positionCartographic.height
    setSatelliteVisible(height < SATELLITE_ALTITUDE)
  }

  viewer.camera.changed.addEventListener(syncImageryFromCamera)
  viewer.camera.moveEnd.addEventListener(syncImageryFromCamera)

  return {
    viewer,
    Cesium,
    setForceSatellite(value) {
      forceSatellite = Boolean(value)
      syncImageryFromCamera()
    },
    isSatelliteActive: () => satelliteActive,
    destroy() {
      viewer.destroy()
    },
  }
}
