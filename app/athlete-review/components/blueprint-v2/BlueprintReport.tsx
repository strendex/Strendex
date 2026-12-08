"use client";

// The Performance Blueprint v2 report (docs/design/blueprint-v2-mockup.html).
//
// Every number comes from the stored report: the plan engine's TrainingPlan and
// the server's score facts. The only AI text is `aiText`, and each field is
// hidden when empty. The page only chooses what to show: the selected week and
// the units (kg or lb, km or mi). The plan holds every weight in both units,
// so switching only picks which one is shown. The choice is remembered in the
// browser.
//
// The font wrapper lives in BlueprintReportV2.tsx, so this component can also
// be rendered in tests.

import { useState, useSyncExternalStore } from "react";

import type { BlueprintV2Result } from "@/lib/blueprint/reportTypes";
import {
  INTRO_KICKER,
  INTRO_REST,
  afterWeek8Cards,
  defaultUnits,
  glanceView,
  goalView,
  hasRunUnits,
  hasWeightUnits,
  introSentence,
  liftCards,
  paceCards,
  pacesIntro,
  planBRows,
  recoveryCards,
  scenarioRows,
  summaryBars,
  weekView,
} from "@/lib/blueprint/reportView";
import type { ReportUnits } from "@/lib/blueprint/types";
import {
  browserRunUnit,
  browserStorage,
  parseUnits,
  readSavedUnits,
  saveUnits,
  subscribeToLanguage,
  subscribeToSavedUnits,
} from "@/lib/blueprint/unitPreference";
import { GoalCard, SummaryCard } from "./Summary";
import {
  AfterWeek8Section,
  Disclaimer,
  LiftingSection,
  MadeHowSection,
  PacesSection,
  PlanBSection,
  RecoverySection,
  ScenariosDetails,
  WhySection,
} from "./Sections";
import { REPORT_TOKENS, SectionHead } from "./styles";
import { UnitsMenu } from "./UnitsMenu";
import { GlanceTable, WeekPanel, WeekPicker } from "./Week";

export default function BlueprintReport({
  result,
  initialWeek = 0,
  initialUnits,
  initialUnitsOpen = false,
}: {
  result: BlueprintV2Result;
  initialWeek?: number;
  initialUnits?: ReportUnits;
  initialUnitsOpen?: boolean;
}) {
  const { plan } = result;
  const [week, setWeek] = useState(initialWeek);
  // Units: a choice made on this page, else the one remembered in the browser,
  // else the athlete's own weight unit and the browser region's distance unit.
  // The server render has neither storage nor a browser, so it (and hydration)
  // uses the plan's own; the browser's follow at once.
  const [chosen, setChosen] = useState<ReportUnits | null>(initialUnits ?? null);
  const saved = useSyncExternalStore(subscribeToSavedUnits, () => readSavedUnits(browserStorage()), () => null);
  const browserRun = useSyncExternalStore(subscribeToLanguage, browserRunUnit, () => null);
  const units = chosen ?? parseUnits(saved) ?? defaultUnits(plan, browserRun);
  const setUnits = (u: ReportUnits) => {
    setChosen(u);
    saveUnits(browserStorage(), u);
  };

  const goal = goalView(plan, units.weight);
  const scenarios = scenarioRows(result, units.weight);
  const phases = [plan.weeks[0].phase, plan.weeks[2].phase, plan.weeks[6].phase];

  return (
    <article
      className="blueprint-v2 pb-24 text-[var(--bp-ink)] [font-feature-settings:'tnum'_1]"
      style={REPORT_TOKENS}
    >
      <div className="mx-auto flex max-w-[880px] flex-col gap-[72px]">
        <div className="flex flex-col gap-7">
          <div className="flex flex-col gap-[14px] pt-6">
            <div className="text-[14px] text-[var(--bp-ink3)]">{INTRO_KICKER}</div>
            <h1 className="m-0 text-[48px] font-semibold leading-[1.05] tracking-[-0.04em]">Your Performance Blueprint</h1>
            <p className="m-0 max-w-[640px] text-[17px] leading-[1.55] text-[var(--bp-ink2)]">
              {introSentence(plan)} {INTRO_REST}
            </p>
          </div>
          <div className="flex flex-wrap gap-[14px]">
            <SummaryCard score={Math.round(result.computed.hq)} bars={summaryBars(result)} aiText={result.aiText} />
            {goal ? <GoalCard goal={goal} /> : null}
          </div>
        </div>

        <section className="flex flex-col gap-5">
          <SectionHead
            big
            title="Your training, week by week"
            lead="Pick a week. Every session shows that week's exact weights, run times, paces and distances."
          />
          <WeekPicker week={week} onPick={setWeek} />
          <WeekPanel
            view={weekView(plan, week, units)}
            unitsControl={
              <UnitsMenu
                units={units}
                onChange={setUnits}
                showWeight={hasWeightUnits(plan)}
                showRun={hasRunUnits(plan)}
                initialOpen={initialUnitsOpen}
              />
            }
          />
          <GlanceTable rows={glanceView(plan, units)} week={week} onPick={setWeek} />
        </section>

        <WhySection why={result.aiText.why} phases={phases} />
        <PacesSection intro={pacesIntro(plan)} cards={paceCards(plan, units.run)} />
        <LiftingSection cards={liftCards(plan, units.weight)} guidance={plan.guidance.lifting} />
        <PlanBSection rows={planBRows(plan)} />
        <RecoverySection cards={recoveryCards(plan, result.recoveryAnswers)} />
        <AfterWeek8Section cards={afterWeek8Cards(result)} />
        <MadeHowSection />
        <ScenariosDetails rows={scenarios.rows} note={scenarios.note} />
        <Disclaimer />
      </div>
    </article>
  );
}
