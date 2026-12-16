"use client";
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, ResponsiveContainer } from 'recharts';

interface ChartProps {
  data: { subject: string; value: number }[];
}

export default function StrendexChart({ data }: ChartProps) {
  return (
    <div className="w-full h-[400px] flex items-center justify-center">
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
  );
}