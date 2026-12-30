"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const getSnapshot = () => true;
const getServerSnapshot = () => false;

/**
 * True once the component has hydrated on the client, false during SSR and
 * the initial hydration render. Replaces the `useState(false) + useEffect`
 * "mounted" flag pattern — useSyncExternalStore lets React reconcile the
 * server/client snapshot difference itself instead of via an effect setState.
 */
export function useHasMounted(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
