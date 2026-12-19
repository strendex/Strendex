"use client";
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, ResponsiveContainer } from 'recharts';

interface ChartProps {
  /** Every value is on a 0-100 scale. */
  data: readonly { subject: string; value: number; side: "strength" | "endurance" }[];
}

/** Phones get one bar per value; from md up the same data is drawn as a radar. */
export default function StrendexChart({ data }: ChartProps) {
  return (
    <>
      <div className="w-full space-y-5 md:hidden">
        {data.map(({ subject, value, side }) => (
          <div key={subject}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm text-white/70">{side === "endurance" ? "Run" : subject}</span>
              <span className="text-base font-semibold tabular-nums text-white">{Math.round(value)}</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.08]" aria-hidden="true">
              <div
                className={`h-full rounded-full ${side === "strength" ? "bg-strength" : "bg-endurance"}`}
                style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="hidden h-[400px] w-full items-center justify-center md:flex">
        <ResponsiveContainer width="100%" height="100%">
          <RadarChart cx="50%" cy="50%" outerRadius="80%" data={data}>
            <PolarGrid stroke="rgba(255,255,255,0.14)" />
            <PolarAngleAxis
              dataKey="subject"
              tick={{ fill: '#A0A6B0', fontSize: 12, fontWeight: 500 }}
            />
            <Radar
              name="Performance"
              dataKey="value"
              stroke="#F5F7FA"
              fill="#F5F7FA"
              fillOpacity={0.16}
            />
          </RadarChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}
