"""Builds the running half of the 3.0.0 reference dataset.

    python build_endurance.py <swiss races xlsx> <recreational runners xlsx> <repo root>

Needs numpy and openpyxl. Writes two files and touches nothing else (no database, no network):
    lib/scoring/core/v3/runModel.json       converts 10K, half and marathon times to a 5K time
    data/scoring/3.0.0/endurance.json       20,000 reference values per sex

Sources, both CC BY 4.0 (no names, birth years or places are written out):
    Swiss road races: Witthoeft et al. 2025, supplementary race results.
    Runners with a 5K and a longer race: Vickers and Vertosick 2016, supplementary data.

Why this race data, and why the largest event stays in: RUNNING.md, next to this file.

Method:
  1. Swiss 5 km sheet, flat road races, runners aged 18-39, 2010-2019.
  2. The sheet calls every race 5.0 km, but many were published as another length. Keep the
     races whose published length is known (COURSE_KM) and adjust each time to 5 km. Drop the rest.
  3. 20,000 evenly spaced values per sex, to line up with the strength half.
"""
import hashlib, json, pathlib, sys
import numpy as np, openpyxl

SWISS_SHA256 = "2e63ab23fe7e90495a30e30176e6adb9475afd17697667b0638bbec00d21b498"
RUNNERS_SHA256 = "efee4d95613f10280082ebe4b44bbfce327594c0d7552b10995e51c39088ff22"
PEOPLE = 20_000
LENGTH_EXPONENT = 1.07  # 4.4-5.7 km to 5 km. Anything from 1.0 to 1.1 moves a percentile by 0.3 at most.
SEXES = {"male": "m", "female": "w"}
# Endurance value: 100 at 600 s, 0 at 6600 s for 5 km. Must match lib/scoring/core/v3/endurance.ts.
TOP_SECONDS, BOTTOM_SECONDS = 600, 6600

span = lambda a, b, km: {y: km for y in range(a, b + 1)}
# Published length of each race by year: race category titles on datasport.com. None of the
# races says its course was officially measured. A year that is missing here is not used.
COURSE_KM = {
    "Silvesterlauf Zürich": {**span(2010, 2012, 4.4), **span(2013, 2017, 5.0), **span(2018, 2019, 5.5)},
    "Course de l'escalade Genf": span(2015, 2019, 4.8),
    "Christmas Run Lausanne": {**span(2010, 2012, 5.0), **span(2013, 2017, 4.8)},
    "Kerzerslauf": {2010: 5.0, 2012: 5.0, **span(2014, 2019, 5.0)},
    "La Montheysanne": span(2012, 2019, 5.0),
    "Langenthaler Stadtlauf": span(2010, 2019, 5.0),
    "Tour de Presinge": span(2010, 2019, 5.0),
    "Gersauer Silvesterlauf": span(2010, 2019, 5.0),
    "Burgdorfer Stadtlauf": span(2016, 2019, 5.0),
    "Walliseller Lauf": span(2015, 2019, 5.0),
    "Antigel Run Genf": span(2017, 2019, 5.0),
    "Sempacherseelauf": {2015: 5.0},
    "Münsiger Louf": span(2010, 2018, 5.2),
    "Winterthur Marathon": {**span(2011, 2013, 5.2), **span(2014, 2019, 5.4)},
    "Kyburglauf": {**span(2010, 2017, 5.0), **span(2018, 2019, 5.7)},
    "Derendinger Abendlauf": {2014: 5.4, 2016: 5.4, **span(2017, 2019, 5.0)},
    "Muttenzer Herbstlauf": span(2012, 2019, 5.6),
}
UNKNOWN_FOR_WOMEN = {("Course de l'escalade Genf", 2015)}  # the women's race that year has no published length


def rows(path, digest, sheet):
    if hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest() != digest:
        sys.exit(f"Refusing: {path} is not the file the dataset was built from.")
    it = openpyxl.load_workbook(path, read_only=True, data_only=True)[sheet].iter_rows(values_only=True)
    return next(it), it


def swiss_times(path):
    """Times adjusted to 5 km, in seconds, and how many came from each race."""
    times, races = {s: [] for s in SEXES}, {s: {} for s in SEXES}
    _, it = rows(path, SWISS_SHA256, "5 km")
    code = {v: k for k, v in SEXES.items()}
    for year, race, sex, _, age, _, _, time, _, _, _, ground, *_ in it:
        try:
            year, age, seconds = int(year), int(float(age)), float(time) * 86400
        except (TypeError, ValueError):
            continue
        sex, race = code.get(str(sex).strip().lower()), str(race).strip()
        if sex is None or str(ground).strip() != "Flat run" or not 18 <= age < 40:
            continue
        km = COURSE_KM.get(race, {}).get(year)
        if km is None or (sex == "female" and (race, year) in UNKNOWN_FOR_WOMEN):
            continue
        times[sex].append(seconds * (5 / km) ** LENGTH_EXPONENT)
        races[sex][race] = races[sex].get(race, 0) + 1
    return {s: np.array(t) for s, t in times.items()}, races


def conversion(path):
    """log(5K time) = intercept + slope * log(time), so equal standing maps to equal standing.

    Outside the middle 95% of the runners' times the pace relationship is held where the data ends."""
    head, it = rows(path, RUNNERS_SHA256, "Sheet1")
    people = [dict(zip(head, r)) for r in it]
    out = {}
    for name, column, metres in (("10k", "k10_ti", 10000), ("half", "mh_ti", 21097.5), ("marathon", "mf_ti", 42195)):
        p = np.array([(r["k5_ti"], r[column]) for r in people if r["k5_ti"] and r[column]], float)
        k = np.log(p[:, 1] / p[:, 0]) / np.log(metres / 5000)
        off = abs(k - np.median(k))
        p = p[off < 3 * 1.4826 * np.median(off)]  # two races that cannot belong to one fit runner
        x, y = np.log(p[:, 1]), np.log(p[:, 0])
        slope = y.std() / x.std()
        lo, hi = np.percentile(p[:, 1], [2.5, 97.5])
        out[name] = dict(intercept=round(float(y.mean() - slope * x.mean()), 8), slope=round(float(slope), 8),
                         fromSeconds=round(float(lo)), toSeconds=round(float(hi)), runners=len(p))
    return out


def main(swiss, runners, repo):
    repo = pathlib.Path(repo)
    model = conversion(runners)
    times, races = swiss_times(swiss)
    values, summary = {}, {}
    clock = lambda t: "%d:%02d" % divmod(round(t), 60)
    for s, t in times.items():
        even = np.quantile(t, (np.arange(PEOPLE) + 0.5) / PEOPLE)
        index = 100 * (BOTTOM_SECONDS - even) / (BOTTOM_SECONDS - TOP_SECONDS)
        values[s] = sorted(round(float(v), 3) for v in np.clip(index, 0, 100))
        big = max(races[s], key=races[s].get)
        summary[s] = dict(runners=len(t), races=len(races[s]), largestRaceShare=round(races[s][big] / len(t), 3))
        print(s, summary[s], big, "quarter, middle, three quarters", [clock(v) for v in np.percentile(t, [25, 50, 75])])
    print(model)
    (repo / "lib/scoring/core/v3/runModel.json").write_text(json.dumps(model, indent=2) + "\n")
    (repo / "data/scoring/3.0.0/endurance.json").write_text(json.dumps(dict(
        people=PEOPLE, raceFileSha256=SWISS_SHA256, runnerFileSha256=RUNNERS_SHA256, source=summary, **values),
        separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main(*sys.argv[1:4])
