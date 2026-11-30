import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import LiveTrackingPage from "../dashboard/live-tracking/page";

const mocks = vi.hoisted(() => ({
  stores: vi.fn(),
  locations: vi.fn(),
}));

vi.mock("@/lib/auth/workspace-context", () => ({
  requireActiveWorkspace: async () => ({ role: "admin", activeOrgId: "workspace" }),
}));
vi.mock("@/modules/stores/repository", () => ({
  SupabaseStoresRepository: class {
    listStores = mocks.stores;
  },
}));
vi.mock("@/modules/location/service", () => ({
  listManagerLiveTracking: mocks.locations,
}));
vi.mock("@/lib/observability/logger", () => ({
  logger: { error: vi.fn() },
}));
vi.mock("@/components/dashboard/LiveTrackingDashboardClient", () => ({
  LiveTrackingDashboardClient: (props: {
    initialLocations: { employeeName: string }[];
    stores: unknown[];
  }) => (
    <div>
      {props.initialLocations.map((location) => location.employeeName).join(", ")}
      <span>{props.stores.length} store markers</span>
    </div>
  ),
}));

it("renders employee locations with a warning when the store query fails", async () => {
  mocks.locations.mockResolvedValue([{ employeeName: "Field employee" }]);
  mocks.stores.mockRejectedValue(new Error("Store query unavailable"));

  const html = renderToStaticMarkup(await LiveTrackingPage());

  expect(html).toContain("Field employee");
  expect(html).toContain("0 store markers");
  expect(html).toContain('role="alert"');
  expect(html).toContain("Store markers could not load");
});
