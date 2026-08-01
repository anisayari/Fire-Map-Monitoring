import { FireDashboard } from "@/components/dashboard/fire-dashboard";
import { DEFAULT_COUNTRY_CODE, getCountry } from "@/lib/countries";
import { buildUnavailablePayload } from "@/lib/dashboard-defaults";

export default function Home() {
  const initialData = buildUnavailablePayload(
    30,
    getCountry(DEFAULT_COUNTRY_CODE),
  );

  return <FireDashboard initialData={initialData} />;
}
