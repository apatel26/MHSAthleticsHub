import type { Metadata } from 'next';
import { TvClient } from './TvClient';

export const metadata: Metadata = { title: 'TV' };

// Public on purpose: a TV that is not paired only ever sees the PIN screen. Everything else is gated by the device cookie.
export default function TvPage() {
  return <TvClient />;
}
