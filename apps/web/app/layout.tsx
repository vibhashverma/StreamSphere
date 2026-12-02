import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Providers } from '@/components/session';
import './globals.css';

export const metadata: Metadata = { title: 'StreamSphere', description: 'Video content, playback entitlements and subscriptions (educational demo)' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
