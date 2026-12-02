import type { ReactNode } from 'react';
import { Shell } from '@/components/session';

export default function Layout({ children }: { children: ReactNode }) {
  return <Shell>{children}</Shell>;
}
