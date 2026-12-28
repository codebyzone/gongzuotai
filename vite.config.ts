import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import { CatalogService } from './src/host/catalogs/CatalogService'
import type { PromptCollection } from './src/client/app/promptLibrary/catalog'
import type { ToolTab } from './src/client/app/toolWelfare/catalog'

const packageVersion = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version

function devCatalogMiddlewarePlugin(): Plugin {
  let service: CatalogService | null = null
  const getService = () => {
    if (!service) service = new CatalogService()
    return service
  }
  return {
    name: 'paipiange-dev-catalogs',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' || !req.url?.startsWith('/api/paipiange.catalog.')) {
          next()
          return
        }
        try {
          const url = new URL(req.url, 'http://127.0.0.1')
          const parseNum = (v: string | null) => (v && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined)
          let payload: unknown
          if (url.pathname === '/api/paipiange.catalog.prompts') {
            const colRaw = url.searchParams.get('collection')
            const collection: 'all' | PromptCollection = colRaw === 'prompts' || colRaw === 'gpt-image-2' ? colRaw : 'all'
            payload = getService().queryPrompts({
              collection,
              category: url.searchParams.get('category') ?? '',
              q: url.searchParams.get('q') ?? '',
              offset: parseNum(url.searchParams.get('offset')),
              limit: parseNum(url.searchParams.get('limit')),
            })
          } else if (url.pathname === '/api/paipiange.catalog.muse') {
            payload = getService().queryMuse({
              category: url.searchParams.get('category') ?? '',
              q: url.searchParams.get('q') ?? '',
              offset: parseNum(url.searchParams.get('offset')),
              limit: parseNum(url.searchParams.get('limit')),
              all: url.searchParams.get('all') === '1' || url.searchParams.get('all') === 'true',
            })
          } else if (url.pathname === '/api/paipiange.catalog.welfare') {
            const tabRaw = url.searchParams.get('tab')
            const tab: ToolTab = tabRaw === 'websites' || tabRaw === 'welfare' ? tabRaw : 'software'
            payload = getService().queryWelfare({
              tab,
              category: url.searchParams.get('category') ?? '',
              q: url.searchParams.get('q') ?? '',
              offset: parseNum(url.searchParams.get('offset')),
              limit: parseNum(url.searchParams.get('limit')),
            })
          } else {
            next()
            return
          }
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify(payload))
        } catch (cause) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ error: cause instanceof Error ? cause.message : '目录加载失败' }))
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), devCatalogMiddlewarePlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(packageVersion),
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
})
