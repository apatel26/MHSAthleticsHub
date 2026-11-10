import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import localFont from 'next/font/local';
import Script from 'next/script';
import './globals.css';
import { Toaster } from 'sonner';
import { getSessionUser } from '@/lib/auth';
import { DEFAULT_THEME, isThemeId } from '@/lib/themes';

const geist = localFont({ src: './fonts/GeistVF.woff', variable: '--font-geist-sans', weight: '100 900' });

export const metadata: Metadata = {
  title: { default: 'MHS Athletics Hub', template: '%s · MHS Athletics Hub' },
  description: 'Weight room timers, workout schedule and plans for the MHS athletics department.',
  applicationName: 'MHS Athletics Hub',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Athletics Hub', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  themeColor: '#0a0a0b',
  width: 'device-width',
  initialScale: 1,
};

async function currentTheme(): Promise<string> {
  try {
    const user = await getSessionUser();
    return user && isThemeId(user.theme) ? user.theme : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME; // never let a database hiccup break the sign-in or TV pages
  }
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const theme = await currentTheme();
  return (
    <html lang="en" data-theme={theme} className={geist.variable}>
      <body>
        {/* Tiny polyfills so older Chromebooks still run the app. Loaded before everything else. */}
        <Script src="/ath-polyfills.js" strategy="beforeInteractive" nonce={nonce} />
        {children}
        <Toaster theme="dark" position="top-center" richColors closeButton />
      </body>
    </html>
  );
}
