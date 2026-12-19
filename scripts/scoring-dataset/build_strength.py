"""Builds the strength half of the 3.0.0 reference dataset.

    python build_strength.py <openpowerlifting zip> <repo root>

Needs numpy. Writes two files and touches nothing else (no database, no network):
    lib/scoring/core/v3/strengthModel.json    curve, centre and spread per lift and sex
    data/scoring/3.0.0/strength.json          20,000 reference values per sex

Sources (no names, dates or places are written out):
    OpenPowerlifting bulk file dated 2026-12-12, public domain.
    studies.json: group means from 40 published open-access studies. Credits: STUDIES.md.

Method, per sex:
  1. First full raw meet of each lifter aged 18-39. Fit log(lift) against bodyweight
     (quadratic). What is left over is strength adjusted for bodyweight.
  2. Recreational lifters (75%): the same people, moved and widened or narrowed to the
     level and spread the studies report (random-effects average).
  3. First-time competitors (25%): the same people, unchanged.
  4. A person's strength value is the average of their three standardised lifts.

WHY 25% FIRST-TIME COMPETITORS. Not to balance a fit marathon field: the running
reference is a 5K now, so that reason is gone. The share stays because without it the
dataset has too few strong lifters at the top: an 80 kg man lifting 100/140/180 goes
from about the 64th percentile to the 82nd, and the curve loses its shape up there.
"""
import csv, hashlib, io, json, pathlib, sys, zipfile
import numpy as np

SEED = 20261216
PEOPLE = 20_000
COMPETITOR_SHARE = 0.25
OPL_SHA256 = "26f0dc40bb5e065672ad3d8339e6238e0a657dc918ae52057ccf5d2c8f697566"
LIFTS = ("squat", "bench", "deadlift")
SEXES = {"male": ("M", 80.0, 140.0), "female": ("F", 65.0, 110.0)}  # code, reference kg, max kg used in the fit
HERE = pathlib.Path(__file__).parent


def first_meets(path):
    """One row per lifter: their first full raw meet. Names only tell lifters apart."""
    num = lambda v: float(v) if v else None
    best = {}
    with zipfile.ZipFile(path) as z:
        name = next(n for n in z.namelist() if n.endswith(".csv"))
        for r in csv.DictReader(io.TextIOWrapper(z.open(name), "utf8")):
            if r["Event"] != "SBD" or r["Equipment"] != "Raw" or r["Sex"] not in ("M", "F") or not r["Place"].isdigit():
                continue
            row = [num(r[k]) for k in ("BodyweightKg", "Best3SquatKg", "Best3BenchKg", "Best3DeadliftKg")]
            if not all(row) or min(row[1:]) <= 0:
                continue
            key = (r["Name"], r["Sex"])
            if key not in best or r["Date"] < best[key][0]:
                best[key] = (r["Date"], r["Sex"], num(r["Age"]), row)
    return list(best.values())


def lifters(meets, code, ref, top):
    p = np.array([m[3] for m in meets if m[1] == code and m[2] and 18 <= m[2] < 40])
    p = p[(p[:, 0] > 40) & (p[:, 0] < top)]
    u, y = np.log(p[:, 0] / ref), np.log(p[:, 1:4])
    quad = [np.polyfit(u, y[:, i], 2) for i in range(3)]
    line = [np.polyfit(u, y[:, i], 1) for i in range(3)]
    left = np.column_stack([y[:, i] - np.polyval(quad[i], u) for i in range(3)])
    left = left[(abs(left) < 1.2).all(1)]
    return dict(quad=quad, line=line, left=left, sd=left.std(0), n=len(p))


def study_average(rows, lf, i, ref):
    """Random-effects average at reference bodyweight, on the log scale."""
    cvs = [r["sd"] / r["mean"] for r in rows if r["sd"]]
    mu, s2, n = [], [], []
    for r in rows:
        cv = r["sd"] / r["mean"] if r["sd"] else np.median(cvs)
        kg = r["mean"] * (r["bodyweightKg"] if r["unit"] == "xBodyweight" else 1)
        s2.append(np.log(1 + cv * cv)); n.append(r["n"])
        mu.append(np.log(kg) - s2[-1] / 2 - lf["line"][i][0] * np.log(r["bodyweightKg"] / ref))
    mu, s2, n = map(np.array, (mu, s2, n))
    v = s2 / n; w = 1 / v; m0 = (w * mu).sum() / w.sum()
    q = (w * (mu - m0) ** 2).sum()
    t2 = max(0, (q - (len(mu) - 1)) / (w.sum() - (w * w).sum() / w.sum()))
    w = 1 / (v + t2)
    within = (s2 * (n - 1)).sum() / (n - 1).sum()
    return (w * mu).sum() / w.sum(), w.sum() ** -0.5, (t2 + within) ** 0.5  # centre, standard error, spread


def main(opl, repo):
    digest = hashlib.sha256(pathlib.Path(opl).read_bytes()).hexdigest()
    if digest != OPL_SHA256:
        sys.exit("Refusing: this is not the OpenPowerlifting file the dataset was built from.")
    studies = json.loads((HERE / "studies.json").read_text())
    meets = first_meets(opl)
    lf = {s: lifters(meets, *a) for s, a in SEXES.items()}
    est = {s: [study_average(studies[s][l], lf[s], i, SEXES[s][1]) for i, l in enumerate(LIFTS)] for s in SEXES}

    # Partial pooling for women: there are far fewer measured women, so each lift's gap to
    # first-time competitors is a weighted blend of the women's own studies and the men's gap.
    # The weights come from how precise each estimate is, not from a chosen number.
    base = {s: np.array([lf[s]["line"][i][1] for i in range(3)]) for s in SEXES}
    gap = {s: np.array([e[0] for e in est[s]]) - base[s] for s in SEXES}
    se2 = {s: np.array([e[1] for e in est[s]]) ** 2 for s in SEXES}
    wide = {s: np.log(np.array([e[2] for e in est[s]]) / lf[s]["sd"]) for s in SEXES}
    tau2 = max(0, np.mean((gap["female"] - gap["male"]) ** 2 - se2["female"] - se2["male"]))
    own = (tau2 + se2["male"]) / (tau2 + se2["male"] + se2["female"])
    blend = lambda d: own * d["female"] + (1 - own) * d["male"]
    centre = {"male": base["male"] + gap["male"], "female": base["female"] + blend(gap)}
    spread = {"male": np.exp(wide["male"]) * lf["male"]["sd"], "female": np.exp(blend(wide)) * lf["female"]["sd"]}

    model, values = {}, {}
    for s, (_, ref, _) in SEXES.items():
        rng, left, nc = np.random.default_rng(SEED), lf[s]["left"], round(PEOPLE * COMPETITOR_SHARE)
        comp = np.array([c[2] for c in lf[s]["quad"]]) + left[rng.choice(len(left), nc, replace=False)]
        rec = left[rng.choice(len(left), PEOPLE - nc, replace=False)]
        rec = centre[s] + (rec - np.median(left, 0)) / lf[s]["sd"] * spread[s]
        pop = np.vstack([comp, rec])
        mid, sd = np.median(pop, 0), pop.std(0)
        model[s] = dict(referenceBodyweightKg=ref, lifts={l: dict(
            bodyweightSquared=round(float(lf[s]["quad"][i][0]), 8), bodyweight=round(float(lf[s]["quad"][i][1]), 8),
            centreLogKg=round(float(mid[i]), 8), spread=round(float(sd[i]), 8)) for i, l in enumerate(LIFTS)})
        # 50 = middle of the reference, 10 points = one standard deviation of a single lift.
        values[s] = sorted(round(float(x), 3) for x in np.clip(50 + 10 * ((pop - mid) / sd).mean(1), 0, 100))
        print(s, "lifters", lf[s]["n"], "study kg", np.exp(centre[s]).round(1), "reference median kg", np.exp(mid).round(1))
    print("women: weight on their own studies (squat, bench, deadlift)", own.round(2))

    repo = pathlib.Path(repo)
    (repo / "lib/scoring/core/v3/strengthModel.json").write_text(json.dumps(model, indent=2) + "\n")
    (repo / "data/scoring/3.0.0/strength.json").write_text(json.dumps(dict(
        seed=SEED, people=PEOPLE, competitorShare=COMPETITOR_SHARE, openPowerliftingSha256=digest, **values), separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main(*sys.argv[1:3])
