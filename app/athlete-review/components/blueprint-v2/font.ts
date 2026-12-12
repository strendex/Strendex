// The Blueprint v2 report's typeface, loaded once through next/font and shared
// by the report and the paywall's week 1 preview.

import { Geist } from "next/font/google";

export const geist = Geist({ subsets: ["latin"], display: "swap" });
