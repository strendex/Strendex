"use client";

// Step 3: which distance, and the time. A wheel on phones and tablets, typed
// boxes on a desktop; both fill the same run-time boxes.

import type { Dispatch, SetStateAction } from "react";
import { useMediaQuery } from "@/components/home/motion";
import type { RunDistance } from "@/lib/scoring/core";
import type { RunTimeBoxes } from "@/lib/tool/runTimeBoxes";
import { runTimeRangeText } from "@/lib/tool/scoreSubmission";
import RunTimeInput from "../RunTimeInput";
import { FieldError, Segmented } from "./controls";
import { DISTANCE_LABEL, fieldId } from "./fields";
import { DESKTOP } from "./StepPhotos";
import TimeWheel from "./TimeWheel";

const DISTANCES = [
  { value: "3mi", text: "3 mi", label: DISTANCE_LABEL["3mi"] },
  { value: "5k", text: "5K" },
  { value: "10k", text: "10K" },
  { value: "half", text: "Half", label: DISTANCE_LABEL.half },
  {
    value: "marathon",
    text: (
      <>
        <span className="lg:hidden">Full</span>
        <span className="hidden lg:inline">Marathon</span>
      </>
    ),
    label: DISTANCE_LABEL.marathon,
  },
] as const;

export default function RunStep({
  distance,
  onDistance,
  distanceError,
  time,
  onTime,
  timeError,
}: {
  distance: RunDistance;
  onDistance: (v: RunDistance) => void;
  distanceError: string | null;
  time: RunTimeBoxes;
  onTime: Dispatch<SetStateAction<RunTimeBoxes>>;
  timeError: string | null;
}) {
  const typed = useMediaQuery(DESKTOP);
  const distanceId = fieldId("run_distance");
  const timeId = fieldId("run_seconds");
  const TimeControl = typed ? RunTimeInput : TimeWheel;

  return (
    <>
      <div data-field className="scroll-mt-[72px]">
        <Segmented
          options={DISTANCES}
          value={distance}
          onChange={onDistance}
          label="Distance"
          describedBy={distanceError ? `${distanceId}-error` : undefined}
          firstId={distanceId}
          invalid={Boolean(distanceError)}
          className="seg-wide"
        />
        {distanceError ? <FieldError id={`${distanceId}-error`} message={distanceError} /> : null}
      </div>

      <div data-field className="scroll-mt-[72px]">
        <span id={`${timeId}-label`} className="sr-only">
          Time
        </span>
        <span id={`${timeId}-hint`} className="sr-only">
          Accepted range: {runTimeRangeText(distance)}.
        </span>
        <TimeControl
          id={timeId}
          labelledBy={`${timeId}-label`}
          describedBy={timeError ? `${timeId}-error` : `${timeId}-hint`}
          invalid={Boolean(timeError)}
          distance={distance}
          value={time}
          onChange={onTime}
        />
        <div aria-live="polite" className="pt-2.5 empty:hidden">
          {timeError ? <FieldError id={`${timeId}-error`} message={timeError} /> : null}
        </div>
      </div>
    </>
  );
}
