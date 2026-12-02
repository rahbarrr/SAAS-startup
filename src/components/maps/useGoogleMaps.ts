"use client";

import { useEffect, useSyncExternalStore } from "react";
import { importLibrary, setOptions } from "@googlemaps/js-api-loader";
import { googleMapsFailureMessage } from "./googleMapsFailure";

export type GoogleMapsStatus = "unconfigured" | "loading" | "ready" | "error";

export interface UseGoogleMapsResult {
  status: GoogleMapsStatus;
  error: string | null;
  google: typeof google | null;
}

const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
const initial: UseGoogleMapsResult = {
  status: apiKey ? "loading" : "unconfigured",
  google: null,
  error: null,
};
let state = initial;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(next: UseGoogleMapsResult) {
  state = next;
  listeners.forEach((listener) => listener());
}

export function reportGoogleMapsFailure(error?: unknown) {
  if (state.status === "error") return;
  publish({ status: "error", google: null, error: googleMapsFailureMessage(error) });
}

let loadingStarted = false;

function loadGoogleMaps() {
  if (!apiKey || loadingStarted) return;
  loadingStarted = true;

  const globals: Window & { gm_authFailure?: () => void } = window;
  const previous = globals.gm_authFailure;
  // Google can reject credentials after importLibrary has already resolved.
  globals.gm_authFailure = () => {
    reportGoogleMapsFailure("AUTH_CALLBACK");
    previous?.();
  };

  const timeout = window.setTimeout(reportGoogleMapsFailure, 12000);

  void (async () => {
    try {
      setOptions({ key: apiKey, v: "weekly", region: "IN" });
      await Promise.all([importLibrary("maps"), importLibrary("places")]);
      if (state.status === "loading") {
        publish({ status: "ready", google: window.google, error: null });
      }
    } catch (error) {
      reportGoogleMapsFailure(error);
    } finally {
      window.clearTimeout(timeout);
    }
  })();
}

export function useGoogleMaps(): UseGoogleMapsResult {
  const result = useSyncExternalStore(
    subscribe,
    () => state,
    () => initial
  );
  useEffect(loadGoogleMaps, []);
  return result;
}
