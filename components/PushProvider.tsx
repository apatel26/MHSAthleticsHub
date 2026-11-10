'use client';
import { useEffect } from 'react';
import { attachUser, configurePush, pushSupport } from '@/components/push';

/**
 * Keeps this device linked to the signed-in person for push notifications. It does nothing at all unless
 * notifications are already allowed on this device, so people who never opted in load no third-party code.
 */
export function PushProvider({ appId, userId }: { appId: string | null; userId: string }) {
  useEffect(() => {
    configurePush(appId);
    if (!appId || pushSupport() !== 'ok' || Notification.permission !== 'granted') return;
    attachUser(appId, userId).catch(err => console.warn('[push] could not start:', err instanceof Error ? err.message : err));
  }, [appId, userId]);
  return null;
}
