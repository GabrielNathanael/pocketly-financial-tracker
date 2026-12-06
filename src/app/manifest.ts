import { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Pocketly - Personal Finance Tracker',
    short_name: 'Pocketly',
    description: 'Ultra-fast, mobile-first personal finance tracker with multi-currency support.',
    start_url: '/dashboard',
    id: '/',
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#F8F4FD',
    theme_color: '#7B52A8',
    icons: [
      {
        src: '/favicon/android-chrome-192x192.png?v=2',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/favicon/android-chrome-192x192.png?v=2',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/favicon/android-chrome-512x512.png?v=2',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/favicon/android-chrome-512x512.png?v=2',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
    ],
  }
}
