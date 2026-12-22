// The performance signature: the four sides of the SAVED result on one diamond,
// each 0–100. Blue dots are strength, the orange one endurance.

export type Signature = { bench: number; squat: number; deadlift: number; endurance: number };

const CENTRE = 150;
const RADIUS = 112;
const LINE = "rgba(255,255,255,.13)";

const reach = (value: number) => (Math.min(100, Math.max(0, value)) / 100) * RADIUS;

/** Bench up, squat right, deadlift down, endurance left. */
function diamond([up, right, down, left]: readonly number[]): Array<[number, number]> {
  return [
    [CENTRE, CENTRE - up],
    [CENTRE + right, CENTRE],
    [CENTRE, CENTRE + down],
    [CENTRE - left, CENTRE],
  ];
}
const points = (corners: Array<[number, number]>) => corners.map((c) => c.map((n) => n.toFixed(1)).join(",")).join(" ");

export default function SignatureCard({ signature, wide }: { signature: Signature; wide: boolean }) {
  const corners = diamond([signature.bench, signature.squat, signature.deadlift, signature.endurance].map(reach));
  const shown = {
    bench: Math.round(signature.bench),
    squat: Math.round(signature.squat),
    deadlift: Math.round(signature.deadlift),
    endurance: Math.round(signature.endurance),
  };
  return (
    <section aria-labelledby="signature" className="rcard">
      <h3 id="signature" className="tool-title mb-2">
        Performance signature
      </h3>
      <svg
        viewBox={wide ? "-70 0 440 300" : "-104 0 508 300"}
        role="img"
        aria-label={`Bench ${shown.bench}, squat ${shown.squat}, deadlift ${shown.deadlift}, endurance ${shown.endurance}, out of 100`}
        className="signature block w-full lg:max-h-[330px]"
      >
        <g fill="none" stroke={LINE}>
          {[0.25, 0.5, 0.75, 1].map((ring) => (
            <polygon key={ring} points={points(diamond(Array(4).fill(RADIUS * ring)))} />
          ))}
          <path d="M150 38V262M38 150H262" />
        </g>
        <polygon
          points={points(corners)}
          fill="rgba(245,247,250,.16)"
          stroke="var(--ink)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {corners.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="5" fill={i === 3 ? "var(--endurance)" : "var(--strength)"} />
        ))}
        <text x="150" y="22" textAnchor="middle">
          Bench <tspan>{shown.bench}</tspan>
        </text>
        <text x="276" y="155">
          Squat <tspan>{shown.squat}</tspan>
        </text>
        <text x="150" y="288" textAnchor="middle">
          Deadlift <tspan>{shown.deadlift}</tspan>
        </text>
        <text x="24" y="155" textAnchor="end">
          Endurance <tspan>{shown.endurance}</tspan>
        </text>
      </svg>
    </section>
  );
}
