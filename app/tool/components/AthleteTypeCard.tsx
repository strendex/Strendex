// The athlete type and what it means. On phones a closed dropdown showing the
// emblem and name; on a desktop always open.

import { ARCHETYPE_COPY } from "@/lib/archetypeCopy";
import type { Archetype } from "@/lib/scoring/core";
import { ATHLETE_TYPE } from "@/lib/tool/athleteType";
import { Chevron } from "./controls";
import Emblem from "./Emblem";

export default function AthleteTypeCard({ archetype, open }: { archetype: Archetype; open: boolean }) {
  const { name } = ATHLETE_TYPE[archetype];
  if (open) {
    return (
      <section aria-labelledby="athlete-type" className="rcard">
        <div className="mb-[18px] flex items-center gap-5">
          <Emblem archetype={archetype} className="w-[132px] max-w-[30%]" />
          <div className="min-w-0">
            <p className="text-[15px] text-subtle">Athlete type</p>
            <h3 id="athlete-type" className="tool-title mt-1 text-[clamp(20px,2.2vw,32px)]!">
              {name}
            </h3>
          </div>
        </div>
        <About archetype={archetype} />
      </section>
    );
  }
  return (
    <details className="rcard drop">
      <summary>
        <Emblem archetype={archetype} className="w-[84px]" />
        <span className="min-w-0 flex-1">
          <small>Athlete type</small>
          <b>{name}</b>
        </span>
        <Chevron />
      </summary>
      <div className="pt-3.5">
        <About archetype={archetype} />
      </div>
    </details>
  );
}

function About({ archetype }: { archetype: Archetype }) {
  const { tagline, description, focus } = ARCHETYPE_COPY[archetype];
  return (
    <div className="rcard-text text-base lg:text-[17px]">
      <p className="mb-2.5 font-medium text-ink lg:mb-3.5">{tagline}</p>
      <p>{description}</p>
      <div className="mt-[18px] border-t border-white/10 pt-[18px] lg:mt-5 lg:pt-5">
        <p className="text-[15px] text-subtle">Focus</p>
        <p>{focus}</p>
      </div>
    </div>
  );
}
