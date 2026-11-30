// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    '@vite-pwa/nuxt'
  ],

  // Local-first : toutes les données vivent dans le navigateur (IndexedDB).
  // Le serveur Vercel ne sert que la SPA et, plus tard, des proxys sans état.
  ssr: false,

  devtools: {
    enabled: true
  },

  app: {
    head: {
      htmlAttrs: { lang: 'fr' },
      title: 'Finemix',
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: 'Budget, patrimoine et objectifs — vos finances personnelles, stockées sur votre appareil.' },
        { name: 'theme-color', content: '#c2410c' }
      ],
      link: [
        { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }
      ]
    }
  },

  css: ['~/assets/css/main.css'],

  ui: {
    eslint: {
      rules: {
        'no-unknown-classes': 'error',
        'no-conflicting-classes': 'error',
        'no-palette-colors': 'error'
      }
    }
  },

  // Synchronisation entre appareils : URL et clé publiable Supabase, lues au build
  // (variables posées par l'intégration Supabase de Vercel). Ce sont des valeurs
  // publiques par nature : l'accès aux données est protégé par la connexion et les
  // règles RLS. Aucune clé secrète (service_role, secret, JWT) n'est utilisée.
  runtimeConfig: {
    public: {
      supabaseUrl: process.env.SUPABASE_URL ?? process.env.NUXT_PUBLIC_SUPABASE_URL ?? '',
      supabaseKey: process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY ?? process.env.NUXT_PUBLIC_SUPABASE_KEY ?? ''
    }
  },

  routeRules: {
    // Génère la coquille SPA `index.html`, précachée par le service worker
    // (indispensable au repli hors ligne `navigateFallback: '/'`).
    '/': { prerender: true },
    // Pages légales : exigées (URL publiques) par l'enregistrement de l'application Enable Banking.
    '/confidentialite': { prerender: true },
    '/conditions': { prerender: true }
  },

  compatibilityDate: '2026-06-30',

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  },

  icon: {
    // Toutes les icônes sont embarquées dans le bundle : aucune requête vers
    // l'API Iconify (fonctionne hors ligne, aucune fuite vers un tiers).
    clientBundle: {
      scan: {
        globInclude: ['app/**/*.{vue,ts}']
      }
    },
    fallbackToApi: false
  },

  pwa: {
    registerType: 'autoUpdate',
    manifest: {
      name: 'Finemix',
      short_name: 'Finemix',
      description: 'Budget, patrimoine et objectifs — vos finances personnelles, stockées sur votre appareil.',
      lang: 'fr',
      start_url: '/',
      display: 'standalone',
      background_color: '#ffffff',
      theme_color: '#c2410c',
      icons: [
        { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
        { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ]
    },
    generateSW: {
      // SPA : toute navigation retombe sur la page d'accueil mise en cache.
      navigateFallback: '/',
      globPatterns: ['**/*.{js,css,html,png,svg,ico,woff2}'],
      // Les futures routes /api (proxys) ne doivent jamais être servies depuis le cache.
      navigateFallbackDenylist: [/^\/api\//]
    },
    client: {
      installPrompt: true
    },
    devOptions: {
      enabled: false
    }
  }
})
