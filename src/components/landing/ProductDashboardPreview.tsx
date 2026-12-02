import Image from "next/image";
import managerPreview from "../../../docs/references/manager-web.png";

export function ProductDashboardPreview() {
  return (
    <figure className="landing-workspace-preview">
      <Image
        src={managerPreview}
        width={1440}
        height={979}
        alt="Illustrated manager workspace with visit activity, recent trips and an approval queue"
        sizes="(max-width: 767px) 100vw, 55vw"
        priority
      />
      <figcaption>Manager workspace design preview · Sample data</figcaption>
    </figure>
  );
}
