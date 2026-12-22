#!/usr/bin/env python3
"""Check data/recipes.txt against the food rules and write recipes.json.

Protein, calories and cost are calculated from data/ingredients.txt.
Exits with an error, and writes nothing, if any recipe breaks a rule.
"""
import json, re, sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MIN_PROTEIN = {"lunch": 40, "breakfast": 30, "dinner": 40, "snack": 15}
MAX_ACTIVE = {"lunch": 40, "breakfast": 20, "dinner": 20, "snack": 20}
# CZK per portion: below the first is cheap, from the second on is expensive.
COST = {"lunch": (55, 85), "breakfast": (35, 55), "dinner": (45, 75), "snack": (20, 32)}
STYLES = {"czech", "med", "asian", "mex", "warm", "cold", "sweet", "prep"}
MAINS = {"chicken", "turkey", "beef", "fish", "eggs", "dairy", "legumes", "tofu"}
# "chilli con carne" is allowed as a dish name; hot ingredients are not.
BANNED = re.compile(
    r"peanut|arašíd|burák|satay|pork|vepř|bacon|slanin|\bham\b(?<!turkey ham)|prosciutto|chorizo|salám|salami|"
    r"\blard\b|sádl|gelatin|želatin|\bveal|telec|lamb\b|jehně|\boats?\b|oatmeal|ovesn|\bvločk|"
    r"chil+i(?! con carne)|jalape|srirach|sambal|harissa|cayenne|kajensk|tabasco|feferon|pálivá paprika|hot paprika", re.I)


def lines(name):
    for n, raw in enumerate((ROOT / "data" / name).read_text("utf-8").splitlines(), 1):
        if raw.strip() and not raw.startswith("#"):
            yield n, raw.strip()


def main():
    errors, ings = [], {}
    for n, l in lines("ingredients.txt"):
        p = l.split("|")
        if len(p) != 9:
            sys.exit(f"ingredients.txt:{n}: need 9 fields, got {len(p)}")
        if p[0] in ings:
            errors.append(f"ingredients.txt:{n}: duplicate {p[0]}")
        if BANNED.search(f"{p[1]} {p[2]}"):
            errors.append(f"ingredients.txt:{n}: banned food {p[2]}")
        ings[p[0]] = dict(cs=p[1], en=p[2], unit=p[3], prot=float(p[4]), kcal=float(p[5]),
                          czk=float(p[6]), aisle=p[7], flags=p[8])

    rows, out, seen = list(lines("recipes.txt")), [], set()
    for i in range(0, len(rows), 4):
        block = rows[i:i + 4]
        n, head = block[0]
        h = head.split("|")
        if len(block) != 4 or len(h) != 11 or not block[2][1].startswith("cs: ") or not block[3][1].startswith("en: "):
            sys.exit(f"recipes.txt:{n}: broken block near '{head[:50]}'")
        rid, meal, portions, active, wait, style, main_, keeps, cs, en, flag = h
        err = lambda m: errors.append(f"recipes.txt:{n} {rid}: {m}")
        portions, active, wait, keeps = int(portions), int(active), int(wait), int(keeps)
        if rid in seen: err("duplicate id")
        seen.add(rid)
        if meal not in MIN_PROTEIN: sys.exit(f"{rid}: unknown meal {meal}")
        if style not in STYLES: err(f"unknown style {style}")
        if main_ not in MAINS: err(f"unknown main {main_}")
        if active > MAX_ACTIVE[meal]: err(f"{active} min of work, max {MAX_ACTIVE[meal]}")
        items, prot, kcal, czk, flags = [], 0, 0, 0, set()
        for part in block[1][1].split(","):
            bits = part.split()
            ing = ings.get(bits[0])
            if not ing:
                err(f"unknown ingredient {bits[0]}"); continue
            qty = float(bits[1]) if len(bits) > 1 else 0
            if (ing["unit"] == "-") != (qty == 0): err(f"wrong amount for {bits[0]}")
            f = qty if ing["unit"] == "pc" else qty / 100
            prot += f * ing["prot"]; kcal += f * ing["kcal"]; czk += f * ing["czk"]
            flags |= set(ing["flags"])
            items.append([bits[0], int(qty) if qty == int(qty) else qty])
        steps = {k: [s.strip() for s in block[j][1][4:].split(" / ")] for j, k in ((2, "cs"), (3, "en"))}
        if len(steps["cs"]) != len(steps["en"]): err("cs and en have a different number of steps")
        bad = BANNED.search(" ".join([cs, en, *steps["cs"], *steps["en"]]))
        if bad: err(f"banned word '{bad.group()}'")
        prot, kcal, czk = prot / portions, kcal / portions, czk / portions
        if prot < MIN_PROTEIN[meal]: err(f"{prot:.1f} g protein, needs {MIN_PROTEIN[meal]}")
        out.append(dict(id=rid, meal=meal, portions=portions, active=active, wait=wait, style=style, main=main_,
                        keeps=keeps, cs=cs, en=en, base=flag == "base", ing=items, steps=steps,
                        protein=round(prot), kcal=int(round(kcal, -1)), cost=1 if czk < COST[meal][0] else 2 if czk < COST[meal][1] else 3,
                        flags="".join(sorted(flags))))
    if errors:
        print("\n".join(errors)); sys.exit(1)
    data = dict(ingredients={k: {x: v[x] for x in ("cs", "en", "unit", "aisle", "flags")} for k, v in ings.items()}, recipes=out)
    (ROOT / "recipes.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), "utf-8")
    print(len(out), "recipes OK", dict(Counter(r["meal"] for r in out)),
          "cost", dict(Counter(r["cost"] for r in out)))


main()
