import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import type { GeofenceConsentState } from "../types";
import { GEOFENCE_CONSENT_KEY, MobileAuthService } from "./auth";

function defaultState(): GeofenceConsentState {
  return {
    consented: false,
    consentedAt: null,
    revokedAt: null,
    foregroundGranted: false,
    backgroundGranted: false,
  };
}

type RevocationListener = () => Promise<void> | void;

export class ConsentManager {
  private static revocationListeners: Set<RevocationListener> = new Set();
  private static revocation = 0;

  /** Discard any in-flight permission reads when the runtime is reset. */
  static resetMemoryCache(): void {
    this.revocation++;
  }

  /**
   * Registers a callback invoked immediately whenever consent is revoked
   * (e.g., to deregister active OS geofences).
   */
  static onConsentRevoked(listener: RevocationListener): () => void {
    this.revocationListeners.add(listener);
    return () => {
      this.revocationListeners.delete(listener);
    };
  }

  /**
   * Loads the current employee consent state from persistent secure storage
   * and synchronizes live OS foreground/background permission states.
   */
  static async getConsentState(expectedScope?: string | null): Promise<GeofenceConsentState> {
    const revision = this.revocation;
    const context = await MobileAuthService.getLocationContext();
    if (context?.role !== "field_employee" ||
        (expectedScope !== undefined && expectedScope !== context.scope)) return defaultState();
    const state = defaultState();
    try {
      const raw = await SecureStore.getItemAsync(GEOFENCE_CONSENT_KEY);
      const saved = raw && JSON.parse(raw);
      // An unscoped legacy opt-in cannot be attributed to the current employee.
      if (saved?.scope === context.scope) {
        state.consentedAt = typeof saved.consentedAt === "string" ? saved.consentedAt : null;
        state.revokedAt = typeof saved.revokedAt === "string" ? saved.revokedAt : null;
        state.consented = saved.consented === true && saved.revokedAt === null &&
          state.consentedAt !== null && Number.isFinite(Date.parse(state.consentedAt));
      }
    } catch {
      return defaultState();
    }
    await this.syncOsPermissions(state);
    const current = await MobileAuthService.getLocationContext();
    return revision === this.revocation &&
      current?.scope === context.scope && current.revision === context.revision
      ? state : defaultState();
  }

  /**
   * Refreshes the OS permission status from expo-location.
   */
  static async refreshPermissions(): Promise<GeofenceConsentState> {
    return this.getConsentState();
  }

  private static async syncOsPermissions(state: GeofenceConsentState): Promise<void> {
    try {
      const fg = await Location.getForegroundPermissionsAsync();
      const hasPreciseAccuracy =
        fg?.ios?.accuracy !== "reduced" && fg?.android?.accuracy !== "coarse";
      state.foregroundGranted = Boolean(fg?.granted) && hasPreciseAccuracy;

      if (state.foregroundGranted) {
        const bg = await Location.getBackgroundPermissionsAsync();
        state.backgroundGranted = Boolean(bg?.granted);
      } else {
        state.backgroundGranted = false;
      }
    } catch {
      state.foregroundGranted = false;
      state.backgroundGranted = false;
    }
  }

  /**
   * Step 1: Employee grants explicit consent in the app UI.
   */
  static async grantConsent(): Promise<GeofenceConsentState> {
    const context = await MobileAuthService.getLocationContext();
    if (context?.role !== "field_employee")
      throw new Error("An active employee workspace is required for nearby reminders.");
    await SecureStore.setItemAsync(GEOFENCE_CONSENT_KEY, JSON.stringify({
      scope: context.scope, consented: true, consentedAt: new Date().toISOString(), revokedAt: null,
    }));
    return this.getConsentState(context.scope);
  }

  /**
   * Step 2: Request foreground location permission.
   * Must be called before background location permission can be requested.
   */
  static async requestForegroundPermission(): Promise<boolean> {
    const state = await this.getConsentState();
    if (!state.consented) {
      throw new Error(
        "Explicit employee consent is required before requesting location permissions."
      );
    }

    const fg = await Location.requestForegroundPermissionsAsync();
    const hasPreciseAccuracy =
      fg?.ios?.accuracy !== "reduced" && fg?.android?.accuracy !== "coarse";
    // Android permissions are device-wide. Never write an old opt-in back after a dialog.
    return fg.status === "granted" && hasPreciseAccuracy && (await this.getConsentState()).consented;
  }

  /**
   * Step 3: Request background location permission.
   * Must only be called after foreground permission has been granted.
   */
  static async requestBackgroundPermission(): Promise<boolean> {
    const state = await this.getConsentState();
    if (!state.consented) {
      throw new Error(
        "Explicit employee consent is required before requesting background location permissions."
      );
    }
    if (!state.foregroundGranted) {
      throw new Error(
        "Foreground location permission must be granted before requesting background permission."
      );
    }

    const { status } = await Location.requestBackgroundPermissionsAsync();
    return status === "granted" && (await this.isGeofencingAuthorized());
  }

  /**
   * Revoke employee consent at any time.
   * Immediately clears consent, marks revokedAt timestamp, and triggers registered
   * revocation listeners to stop active geofence monitoring.
   */
  static async revokeConsent(): Promise<GeofenceConsentState> {
    this.revocation++;
    const state = defaultState();
    state.revokedAt = new Date().toISOString();
    try {
      const context = await MobileAuthService.getLocationContext();
      if (context) {
        await SecureStore.setItemAsync(GEOFENCE_CONSENT_KEY, JSON.stringify({
          scope: context.scope, consented: false, revokedAt: state.revokedAt,
        })).catch(() => SecureStore.deleteItemAsync(GEOFENCE_CONSENT_KEY));
      } else {
        await SecureStore.deleteItemAsync(GEOFENCE_CONSENT_KEY);
      }
    } finally {
      for (const listener of this.revocationListeners) {
        try {
          await listener();
        } catch {
          // Continue stopping the other location tasks.
        }
      }
    }

    return { ...state };
  }

  /**
   * Verifies if geofencing is fully authorized (consent + foreground + background).
   */
  static async isGeofencingAuthorized(expectedScope?: string | null): Promise<boolean> {
    const state = await this.getConsentState(expectedScope);
    return state.consented && state.foregroundGranted && state.backgroundGranted;
  }
}
