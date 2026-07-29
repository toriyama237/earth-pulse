export function createHud({ threats, flights, globe }) {
  const elThreats = document.getElementById('stat-threats')
  const elFlights = document.getElementById('stat-flights')
  const elView = document.getElementById('stat-view')
  const elStatus = document.getElementById('status-line')

  const toggleThreats = document.getElementById('toggle-threats')
  const toggleFlights = document.getElementById('toggle-flights')
  const toggleSatellite = document.getElementById('toggle-satellite')

  toggleThreats.addEventListener('change', () => {
    threats.setVisible(toggleThreats.checked)
  })

  toggleFlights.addEventListener('change', () => {
    flights.setVisible(toggleFlights.checked)
  })

  toggleSatellite.addEventListener('change', () => {
    globe.setForceSatellite(toggleSatellite.checked)
  })

  function tick() {
    elThreats.textContent = String(threats.getCount())
    elFlights.textContent = String(flights.getCount())
    elStatus.textContent = flights.getStatus()
    requestAnimationFrame(tick)
  }

  tick()

  return {
    setViewMode(label) {
      elView.textContent = label
    },
  }
}
