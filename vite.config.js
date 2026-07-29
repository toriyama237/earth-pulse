import { defineConfig, loadEnv } from 'vite'
import cesium from 'vite-plugin-cesium'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [cesium()],
    server: {
      port: 5173,
      proxy: {
        '/api/opensky': {
          target: 'https://opensky-network.org',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/opensky/, '/api'),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              // Anonymous OpenSky access; optional basic auth via env later
              if (env.OPENSKY_USER && env.OPENSKY_PASS) {
                const token = Buffer.from(`${env.OPENSKY_USER}:${env.OPENSKY_PASS}`).toString('base64')
                proxyReq.setHeader('Authorization', `Basic ${token}`)
              }
            })
          },
        },
      },
    },
  }
})
