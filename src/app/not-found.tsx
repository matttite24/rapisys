import { HomeLink, StatusPage } from "@/components/status-page";

export default function NotFound() {
  return (
    <StatusPage code="404" title="No encontramos esa página">
      <HomeLink />
    </StatusPage>
  );
}
