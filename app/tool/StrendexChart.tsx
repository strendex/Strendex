"use client";
import { useState } from 'react';
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, ResponsiveContainer } from 'recharts';

interface ChartProps {
  data: { subject: string; value: number }[];
}

// Room each side label needs beside the web ("Endurance" at 12px, plus its gap).
const SIDE_LABEL = 72;

// 80% of the space inside the chart's 5px margins, or less when the side
// labels would not fit, as on phones.
function webRadius(width: number, height: number): number {
  return Math.max(0, Math.min(0.4 * (Math.min(width, height) - 10), width / 2 - SIDE_LABEL));
}

export default function StrendexChart({ data }: ChartProps) {
  const [radius, setRadius] = useState<number | null>(null);

  return (
    <div className="w-full h-[240px] sm:h-[400px] flex items-center justify-center">
      <ResponsiveContainer width="100%" height="100%" onResize={(w, h) => setRadius(webRadius(w, h))}>
        <RadarChart cx="50%" cy="50%" outerRadius={radius ?? "80%"} data={data}>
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
  );
}
