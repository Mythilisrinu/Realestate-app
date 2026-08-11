import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { AuthProvider } from '@/components/auth/auth-provider';
import { SiteHeader } from '@/components/layout/site-header';
import { SiteFooter } from '@/components/layout/site-footer';
import { SITE_NAME, SITE_URL } from '@/lib/constants';
import './globals.css';

// Self-hosted at build time by next/font — no render-blocking request to
// Google, and no layout shift because the metrics are known up front.
const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

/**
 * Root metadata. `metadataBase` is what lets every child page declare relative
 * OG image and canonical URLs; `title.template` gives each page a consistent
 * suffix without repeating the brand name in twenty files.
 */
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME} — Buy, rent and list property across India`,
    template: `%s | ${SITE_NAME}`,
  },
  description:
    'Browse verified apartments, villas, plots and commercial property across 30 Indian cities. ' +
    'Connect directly with owners — no brokerage.',
  applicationName: SITE_NAME,
  keywords: [
    'real estate',
    'property for sale',
    'flats for rent',
    'apartments India',
    'no brokerage',
  ],
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'en_IN',
    url: SITE_URL,
  },
  twitter: { card: 'summary_large_image' },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 },
  },
  alternates: { canonical: '/' },
};

export const viewport: Viewport = {
  themeColor: '#ffffff',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" className={inter.variable} data-scroll-behavior="smooth">
      <body className="flex min-h-screen flex-col font-sans">
        {/* The only client-side context in the tree; everything below it stays
            a server component unless it opts in. */}
        <AuthProvider>
          <SiteHeader />
          <main id="main" className="flex-1">
            {children}
          </main>
          <SiteFooter />
        </AuthProvider>
      </body>
    </html>
  );
}
