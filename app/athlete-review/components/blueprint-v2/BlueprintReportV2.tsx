// The Performance Blueprint v2 report with its typeface. Geist is loaded here,
// through next/font, and applied to the report only — the rest of the site
// keeps its own fonts.

import type { BlueprintV2Result } from "@/lib/blueprint/reportTypes";
import BlueprintReport from "./BlueprintReport";
import { geist } from "./font";

export default function BlueprintReportV2({ result }: { result: BlueprintV2Result }) {
  return (
    <div className={geist.className}>
      <BlueprintReport result={result} />
    </div>
  );
}
