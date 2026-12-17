# Running reference for score version 3.0.0: internal notes

Not customer copy. The customer wording is on the Methodology page.

## What it is

Finishers of flat road races in Switzerland, aged 18 to 39, 2010 to 2019. Men: 13,170 finishes in 16
races. Women: 22,396 finishes in 17 races. The races were published as 4.4 to 5.7 km; each time is
adjusted to 5 km. Finishes, not people: one runner can appear in several years.

Source: Witthöft et al. 2025, CC BY 4.0, adapted. Conversion of longer distances: Vickers and
Vertosick 2016, CC BY 4.0, adapted.

## Why this source, with every race in it

Decided by the owner, December 2026.

The middle of this reference is 28:52 for men and 33:20 for women. Published parkrun averages are
about 27 to 28 minutes and 31 to 32. Published medians for races open to all ages are about 31:18
and 36:24. A general field aged 18 to 39 should land between the two, and it does. Agreement with
outside figures is better evidence than how steady the number is when one race is left out.

Silvesterlauf Zürich is about a third of the sample (32% of men, 35% of women). Leaving it out
moves a 28:00 5K from the 54th percentile to the 43rd for men, and from the 84th to the 79th for
women. No other race moves it by more than 3.3 points. Zürich stays: it is the race with the most
ordinary runners, so dropping it would tilt the reference towards people who race.

Looked at and not used: Cherry Blossom (adds a second country but not a better match), and parkrun
results (the licence does not allow it).

## What is weak about it

- One country, and a third of it is one event.
- Course lengths are the published ones. None of the races says its course was officially measured.
- Races with no published length were dropped (about a fifth of the finishes).
- Longer distances are converted with runners who are faster than average, so a 10K, half or
  marathon time is an estimate of a 5K time. Someone who only trains for long races can get a
  higher or lower percentile than they would among marathon finishers.

## Two exponents on purpose

This conversion is for scoring. The Blueprint's training paces use Riegel's 1.06 in
`lib/blueprint/paces.ts`. They answer different questions and are meant to differ.
