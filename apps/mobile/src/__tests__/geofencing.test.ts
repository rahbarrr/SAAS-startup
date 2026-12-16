import * as Location from "expo-location";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConsentManager } from "../services/consent";
import { MobileAuthService } from "../services/auth";
import { locationSession } from "./locationSession";
import { EventQueueManager } from "../services/eventQueue";
import {
  buildRegionIdentifier,
  DEFAULT_GEOFENCE_RADIUS_METERS,
  FIELDTRACK_GEOFENCE_TASK,
  GeofenceManager,
  handleGeofenceTaskEvent,
  MAX_CONCURRENT_REGIONS,
  parseRegionIdentifier,
  reminderProviderWarning,
} from "../services/geofencing";
import type { MobileTrip, MobileTripStop } from "../types";

const native = vi.hoisted(() => ({
  appState: { currentState: "active" },
  schedule: vi.fn().mockResolvedValue(true),
  activeVisit: vi.fn().mockResolvedValue(null),
}));
vi.mock("react-native", () => ({ AppState: native.appState }));
vi.mock("../services/arrivalNotifications", () => ({ showArrivalNotification: native.schedule }));
vi.mock("../services/visitDrafts", () => ({ loadActiveVisitSnapshot: native.activeVisit }));

// Mock expo-location
vi.mock("expo-location", () => ({
  getProviderStatusAsync: vi.fn(),
  startGeofencingAsync: vi.fn().mockResolvedValue(undefined),
  stopGeofencingAsync: vi.fn().mockResolvedValue(undefined),
  hasStartedGeofencingAsync: vi.fn().mockResolvedValue(true),
  getForegroundPermissionsAsync: vi.fn().mockResolvedValue({ granted: true }),
  getBackgroundPermissionsAsync: vi.fn().mockResolvedValue({ granted: true }),
  requestForegroundPermissionsAsync: vi.fn().mockResolvedValue({ status: "granted" }),
  requestBackgroundPermissionsAsync: vi.fn().mockResolvedValue({ status: "granted" }),
  getLastKnownPositionAsync: vi.fn().mockResolvedValue({
    coords: { latitude: 40.7128, longitude: -74.006, accuracy: 15 },
  }),
  GeofencingEventType: {
    Enter: 1,
    Exit: 2,
  },
}));

// Mock expo-task-manager
vi.mock("expo-task-manager", () => ({
  defineTask: vi.fn(),
  isTaskRegisteredAsync: vi.fn().mockResolvedValue(true),
}));

// Mock expo-secure-store
let store: Record<string, string> = {};
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn((key: string) => Promise.resolve(store[key] ?? null)),
  setItemAsync: vi.fn((key: string, val: string) => {
    store[key] = val;
    return Promise.resolve();
  }),
  deleteItemAsync: vi.fn((key: string) => {
    Reflect.deleteProperty(store, key);
    return Promise.resolve();
  }),
}));

describe("Nearby reminder availability", () => {
  it("distinguishes GPS-only Android from a recovered network provider", async () => {
    const provider = { locationServicesEnabled: true, gpsAvailable: true, backgroundModeEnabled: true };
    vi.mocked(Location.getProviderStatusAsync)
      .mockResolvedValueOnce({ ...provider, networkAvailable: false })
      .mockResolvedValueOnce({ ...provider, networkAvailable: true })
      .mockResolvedValueOnce(provider);
    expect(await reminderProviderWarning()).toMatch(/Network location is off/);
    expect(await reminderProviderWarning()).toBeNull();
    expect(await reminderProviderWarning()).toBeNull();
  });

  it("reports disabled services and failed checks without requesting consent", async () => {
    vi.mocked(Location.getProviderStatusAsync)
      .mockResolvedValueOnce({ locationServicesEnabled: false, backgroundModeEnabled: false })
      .mockRejectedValueOnce(new Error("Unavailable"));
    expect(await reminderProviderWarning()).toBe("Device location is off.");
    expect(await reminderProviderWarning()).toMatch(/Could not verify/);
    expect(Location.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe("FieldTrack Mobile Geofencing Manager", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    native.appState.currentState = "active";
    store = {};
    MobileAuthService.resetMemoryCache();
    await MobileAuthService.saveSession(locationSession);
    await ConsentManager.grantConsent();
    EventQueueManager.resetMemoryCache();
    await EventQueueManager.clearQueue();
    await GeofenceManager.stopGeofencing();
  });

  it("blocks another workspace or trip owner even without an explicit scope from the caller", async () => {
    const trip: MobileTrip = {
      id: "trip-1", orgId: "org-2", title: "Switched trip", ownerUserId: "emp-1",
      status: "approved", stops: [],
    };
    await expect(GeofenceManager.registerTripGeofences(trip)).rejects.toThrow(/assigned trip owner/);
    await expect(GeofenceManager.registerTripGeofences({
      ...trip, orgId: "org-1", ownerUserId: "emp-2",
    })).rejects.toThrow(/assigned trip owner/);
    await expect(GeofenceManager.registerTripGeofences({
      ...trip, orgId: "org-1",
    }, { scope: JSON.stringify(["https://other.test", "org-1", "emp-1"]) }))
      .rejects.toThrow(/employee consent/);
    expect(Location.startGeofencingAsync).not.toHaveBeenCalled();
  });

  it("fits Android's ID limit with real UUIDs and parses legacy iOS registrations", () => {
    const tripId = "2b1c490e-18bf-413b-a770-4c6078c7f992";
    const tripStopId = "21888cfd-fa33-4617-b431-7fa5d4d234e5";
    const storeId = "40000000-0000-4000-8000-000000000002";
    const id = buildRegionIdentifier(tripId, tripStopId);
    expect(id.length).toBeLessThanOrEqual(100);
    expect(parseRegionIdentifier(id)).toEqual({ tripId, tripStopId });
    expect(parseRegionIdentifier(`${id}:${storeId}`)).toEqual({
      tripId,
      tripStopId,
      storeId,
    });
    expect(parseRegionIdentifier("invalid")).toBeNull();
    expect(parseRegionIdentifier("a:b:")).toBeNull();
    expect(FIELDTRACK_GEOFENCE_TASK).toBe("FIELDTRACK_BACKGROUND_GEOFENCE_TASK");
  });

  it("registers valid stops sorted by sequenceNumber within the 150m default radius", async () => {
    const trip: MobileTrip = {
      id: "trip-1",
      orgId: "org-1",
      title: "Manhattan Retail Tour",
      status: "approved",
      ownerUserId: "emp-1",
      stops: [
        {
          id: "stop-2",
          storeId: "store-2",
          storeName: "Crosby Boutique",
          sequenceNumber: 2,
          latitude: 40.72,
          longitude: -74.0,
          addressLine1: "45 Crosby St",
          city: "New York",
          status: "planned",
        },
        {
          id: "stop-1",
          storeId: "store-1",
          storeName: "Broadway Supermarket",
          sequenceNumber: 1,
          latitude: 40.7128,
          longitude: -74.006,
          addressLine1: "123 Broadway",
          city: "New York",
          status: "planned",
        },
      ],
    };

    const result = await GeofenceManager.registerTripGeofences(trip, {
      currentUserId: "emp-1",
    });
    expect(result.registeredCount).toBe(2);
    expect(result.regions).toHaveLength(2);
    expect(result.regions[0]?.radius).toBe(DEFAULT_GEOFENCE_RADIUS_METERS);
    expect(result.regions[0]?.identifier).toBe("trip-1:stop-1");
    expect(result.regions[1]?.identifier).toBe("trip-1:stop-2");
    expect(result.skippedUnconfiguredCount).toBe(0);
    expect(result.overlappingRegionWarnings).toHaveLength(0);
  });

  it("preserves the agreed radius for neighboring stores", async () => {
    const trip: MobileTrip = {
      id: "trip-overlap",
      orgId: "org-1",
      title: "Adjacent Stores Tour",
      status: "approved",
      ownerUserId: "emp-1",
      stops: [
        {
          id: "stop-a",
          storeId: "store-a",
          storeName: "Store A",
          sequenceNumber: 1,
          latitude: 40.7128,
          longitude: -74.006,
          addressLine1: "100 Main St",
          city: "New York",
          status: "planned",
        },
        {
          id: "stop-b",
          storeId: "store-b",
          storeName: "Store B (100m away)",
          sequenceNumber: 2,
          latitude: 40.7135, // ~78m north of Store A (< 240m combined radii)
          longitude: -74.006,
          addressLine1: "104 Main St",
          city: "New York",
          status: "planned",
        },
      ],
    };

    const result = await GeofenceManager.registerTripGeofences(trip);
    expect(result.registeredCount).toBe(2);
    expect(result.regions.map((region) => region.radius)).toEqual([150, 150]);
  });

  it("skips stops without coordinates and stops already visited", async () => {
    const trip: MobileTrip = {
      id: "trip-2",
      orgId: "org-1",
      title: "Mixed Stops Trip",
      status: "in_progress",
      ownerUserId: "emp-1",
      stops: [
        {
          id: "stop-1",
          storeId: "store-1",
          storeName: "Valid Planned Store",
          sequenceNumber: 1,
          latitude: 40.71,
          longitude: -74.01,
          addressLine1: "1 Main St",
          city: "New York",
          status: "planned",
        },
        {
          id: "stop-2",
          storeId: "store-2",
          storeName: "Unconfigured Store",
          sequenceNumber: 2,
          latitude: null,
          longitude: null,
          addressLine1: "2 Main St",
          city: "New York",
          status: "planned",
        },
        {
          id: "stop-3",
          storeId: "store-3",
          storeName: "Already Visited Store",
          sequenceNumber: 3,
          latitude: 40.73,
          longitude: -74.03,
          addressLine1: "3 Main St",
          city: "New York",
          status: "visited",
        },
      ],
    };

    const result = await GeofenceManager.registerTripGeofences(trip);
    expect(result.registeredCount).toBe(1);
    expect(result.regions[0]?.identifier).toBe("trip-2:stop-1");
    expect(result.skippedUnconfiguredCount).toBe(1);
  });

  it("strictly enforces the cross-platform maximum limit of 20 regions", async () => {
    const stops: MobileTripStop[] = [];
    for (let i = 1; i <= 25; i++) {
      stops.push({
        id: `stop-${i}`,
        storeId: `store-${i}`,
        storeName: `Store ${i}`,
        sequenceNumber: i,
        latitude: 40.7 + i * 0.003,
        longitude: -74.0 + i * 0.003,
        addressLine1: `${i} Market St`,
        city: "New York",
        status: "planned",
      });
    }

    const trip: MobileTrip = {
      id: "trip-large",
      orgId: "org-1",
      title: "Large Store Chain Route",
      status: "approved",
      ownerUserId: "emp-1",
      stops,
    };

    const result = await GeofenceManager.registerTripGeofences(trip);
    expect(result.registeredCount).toBe(MAX_CONCURRENT_REGIONS);
    expect(result.regions).toHaveLength(20);
  });

  it("rejects geofencing when trip status is not approved/in_progress or owner does not match", async () => {
    const draftTrip: MobileTrip = {
      id: "trip-draft",
      orgId: "org-1",
      title: "Draft Trip",
      status: "completed",
      ownerUserId: "emp-1",
      stops: [
        {
          id: "stop-1",
          storeId: "store-1",
          storeName: "Store 1",
          sequenceNumber: 1,
          latitude: 40.7,
          longitude: -74.0,
          addressLine1: "1 Main St",
          city: "New York",
          status: "planned",
        },
      ],
    };

    await expect(GeofenceManager.registerTripGeofences(draftTrip)).rejects.toThrow(
      /Cannot start geofencing: trip status is 'completed'/
    );

    const wrongOwnerTrip: MobileTrip = {
      ...draftTrip,
      status: "approved",
      ownerUserId: "emp-owner",
    };

    await expect(
      GeofenceManager.registerTripGeofences(wrongOwnerTrip, {
        currentUserId: "emp-other",
      })
    ).rejects.toThrow(/only the assigned trip owner can register geofences/);
  });

  it("delivers one notification from a fresh background task for the saved account and trip", async () => {
    const trip: MobileTrip = {
      id: "trip-1",
      orgId: "org-1",
      title: "Active trip",
      status: "in_progress",
      ownerUserId: "emp-1",
      stops: [
        {
          id: "stop-1",
          storeId: "store-1",
          storeName: "Store 1",
          sequenceNumber: 1,
          latitude: 40.7128,
          longitude: -74.006,
          addressLine1: "123 Broadway",
          city: "New York",
          status: "planned",
        },
      ],
    };
    const scope = JSON.stringify(["https://example.test", trip.orgId, trip.ownerUserId]);
    const session = {
      baseUrl: "https://example.test",
      accessToken: "token",
      user: { id: trip.ownerUserId, email: "employee@example.test" },
      activeOrgId: trip.orgId,
      activeTripId: trip.id,
      organizations: [{
        organization: { id: trip.orgId, name: "FieldTrack", slug: "fieldtrack", status: "active" },
        status: "active",
        role: "field_employee",
      }],
      expiresAt: Math.floor(Date.now() / 1000) + 60,
    } satisfies import("../types").MobileAuthSession;
    const sessionKey = "fieldtrack_mobile_auth_session_v1";
    store[sessionKey] = JSON.stringify(session);
    const { regions: [region] } = await GeofenceManager.registerTripGeofences(trip, {
      currentUserId: trip.ownerUserId, scope,
    });
    const enter = { data: { eventType: Location.GeofencingEventType.Enter, region } };
    native.appState.currentState = "background";
    vi.resetModules();
    const headless = await import("../services/geofencing");
    expect(headless.GeofenceManager.getActiveTrip()).toBeNull();
    vi.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(null);
    await headless.handleGeofenceTaskEvent(enter);
    expect(native.schedule).not.toHaveBeenCalled();
    native.activeVisit.mockResolvedValueOnce({ id: "in-progress-visit" });
    await headless.handleGeofenceTaskEvent(enter);
    expect(native.schedule).not.toHaveBeenCalled();
    await Promise.all([headless.handleGeofenceTaskEvent(enter), headless.handleGeofenceTaskEvent(enter)]);
    expect(native.schedule).toHaveBeenCalledTimes(1);
    expect(native.schedule).toHaveBeenCalledWith(expect.objectContaining({ scope, tripId: trip.id }));
    await headless.handleGeofenceTaskEvent({
      data: { eventType: Location.GeofencingEventType.Exit, region },
    });
    const { MobileAuthService } = await import("../services/auth");
    await MobileAuthService.saveSession({ ...session, activeOrgId: "other-org" });
    await headless.handleGeofenceTaskEvent(enter);
    expect(native.schedule).toHaveBeenCalledTimes(1);
    await MobileAuthService.clearSession();
    await headless.handleGeofenceTaskEvent(enter);
    expect(native.schedule).toHaveBeenCalledTimes(1);
    await MobileAuthService.saveSession(session);
    await headless.GeofenceManager.stopGeofencing();
    await headless.handleGeofenceTaskEvent(enter);
    expect(native.schedule).toHaveBeenCalledTimes(1);
    expect(await EventQueueManager.getQueue()).toEqual([]);
  });

  it("prompts once per arrival using a real fix and creates no automatic visit event", async () => {
    const trip: MobileTrip = {
      id: "trip-1",
      orgId: "org-1",
      title: "Active trip",
      status: "in_progress",
      ownerUserId: "emp-1",
      stops: [
        {
          id: "stop-1",
          storeId: "store-1",
          storeName: "Store 1",
          sequenceNumber: 1,
          latitude: 40.7128,
          longitude: -74.006,
          addressLine1: "123 Broadway",
          city: "New York",
          status: "planned",
        },
      ],
    };
    const { regions } = await GeofenceManager.registerTripGeofences(trip);
    const notify = vi.fn();
    const unsubscribe = GeofenceManager.subscribeToArrival(notify);
    const region = regions[0];
    if (!region) throw new Error("Expected a registered region");
    const enter = () =>
      handleGeofenceTaskEvent({
        data: { eventType: Location.GeofencingEventType.Enter, region },
      });

    vi.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(null);
    await enter();
    expect(notify).not.toHaveBeenCalled();
    vi.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce({
      timestamp: Date.now(),
      coords: {
        latitude: 40.72,
        longitude: -74.006,
        accuracy: 15,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
    });
    await enter();
    vi.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce({
      timestamp: Date.now(),
      coords: {
        latitude: 40.7128,
        longitude: -74.006,
        accuracy: 80,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
    });
    await enter();
    expect(notify).not.toHaveBeenCalled();

    await enter();
    await enter();
    expect(notify).toHaveBeenCalledExactlyOnceWith(trip.stops[0]);
    expect(await EventQueueManager.getQueue()).toEqual([]);

    await handleGeofenceTaskEvent({
      data: { eventType: Location.GeofencingEventType.Exit, region },
    });
    await enter();
    expect(notify).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("immediately deregisters OS geofences when ConsentManager.revokeConsent() is called", async () => {
    const trip: MobileTrip = {
      id: "trip-1",
      orgId: "org-1",
      title: "Active Trip",
      status: "in_progress",
      ownerUserId: "emp-1",
      stops: [
        {
          id: "stop-1",
          storeId: "store-1",
          storeName: "Store 1",
          sequenceNumber: 1,
          latitude: 40.7128,
          longitude: -74.006,
          addressLine1: "123 Broadway",
          city: "New York",
          status: "planned",
        },
      ],
    };

    await GeofenceManager.registerTripGeofences(trip);
    expect(GeofenceManager.getActiveTrip()?.id).toBe("trip-1");

    await ConsentManager.revokeConsent();

    expect(Location.stopGeofencingAsync).toHaveBeenCalledWith(FIELDTRACK_GEOFENCE_TASK);
    expect(GeofenceManager.getActiveTrip()).toBeNull();
  });
});
