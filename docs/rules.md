# Rules

The app compares a layout with the numbers below. They were read in December 2026 and live in `src/engine/norms.js` and `src/engine/rules.js`.

**This is a planning aid, not legal advice.** A development plan of the city can override the state rules, and rules change. Have the local authority or a town planner confirm the numbers before you rely on them.

## How sure a number is

Every check has a class, so that an assumption never looks like a law.

| Class | Meaning |
|---|---|
| LAW | From the text of a rule for the chosen state |
| STANDARD | From a national code, for reference only |
| DERIVED | Calculated from the layout |
| TARGET | A wish from the brief, such as the number of plots |
| ASSUMPTION | Common practice or the app's own safe value |
| UNKNOWN | The app cannot know it. It is never counted as passed |

## Numbers by state

Road width depends on the length of the road: "9 to 150 m" means 9 m wide for roads up to 150 m long.

| State | Road width (m) by road length | Open space | Smallest plot | Source |
|---|---|---|---|---|
| Safe (strictest common) | 9 to 150 m, 12 to 300 m, then 15 | 10 % | 50 m² | UDCPR 2020 (MH) road table + TG/URDPFI plot minimums + 10 % open space |
| Maharashtra (UDCPR 2020) | 9 to 150 m, 12 to 300 m, then 15 | 10 % | 30 m² | UDCPR 3.3, 3.4, 3.5, Table 6-D |
| Gujarat (CGDCR 2017) | 6 to 75 m, 7.5 to 150 m, 9 to 450 m, then 12 | 10 % | 50 m² | CGDCR 2017 Table 6.47 road widths |
| Telangana (HMDA/DTCP) | 9 to 150 m, 12 to 300 m, then 15 | 10 % | 50 m² | G.O.105 FAQ: 9 % green + 1 % utility, utilities must not abut plots |
| Tamil Nadu (TNCDBR 2019) | 7.2 to 120 m, 9 to 240 m, 12 to 400 m, 18 to 1000 m, then 24 | 10 % | 72 m² | TNCDBR rule 47: OSR 10 %, cul-de-sac 60 m |
| Madhya Pradesh (Bhumi Vikas Rules 2012) | 7.5 to 150 m, 9 to 250 m, 12 to 400 m, 18 to 1000 m, then 24 | 10 % | 50 m² | MP Bhumi Vikas Rules 2012 (to 6-3-2025): Rule 38(4)(a) Table 3 road width by length, Rule 47 open space 10 %, Rule 53 plot types (row plot 50 m2, 4.5 m frontage) |
| Uttar Pradesh (Model Bye-laws 2025) | 7.5 to 150 m, 9 to 300 m, 12 to 750 m, 18 to 1200 m, 24 to 1500 m, then 30 | 15 % | 35 m² | UP Model Building Construction and Development Byelaws 2025, cl. 3.1.3.1, 3.1.2.2, 4.1.2 |
| Rajasthan (Township Policy 2024) | 9 to 100 m, 12 to 400 m, 18 to 750 m, then 24 | 7 % | 50 m² | Rajasthan Township Policy 2024, cl. 3.2.1 and Table 6 |
| Andhra Pradesh (Layout Rules 2017, amended 2025) | 9 to 300 m, 12 to 500 m, 18 to 1000 m, then 24 | 10 % | 100 m² | G.O.Ms.275 of 2017, rules 11-13, amended by G.O.Ms.3 of 2025 |
| Kerala (Building Rules 2019) | 7 m | 10 % | 125 m² | KMBR / KPBR 2019, rule 31 |
| West Bengal (Municipal Building Rules 2007) | 7 to 75 m, 7.5 to 150 m, then 10.5 | 8 % | 80 m² | West Bengal Municipal (Building) Rules 2007, rule 9 |
| Karnataka (Bengaluru BDA, RMP 2015) | 9 m | 15 % | 50 m² | BDA Revised Master Plan 2015, Zoning Regulations ch. 6 |
| Haryana (DDJAY affordable plots) | 9 m | 7.5 % | up to 150 m² | Deen Dayal Jan Awas Yojana policy 2016, cl. 4 |

### Known gaps

- **Uttar Pradesh (Model Bye-laws 2025).** Non-built-up area road widths. Open space 15 % assumes no Zonal Development Plan (10 % with one). Frontage is not fixed in the bye-laws (4.5 m used). EWS / LIG units (10 % + 10 %) and industrial-authority rules (NOIDA, YEIDA) are not covered.
- **Rajasthan (Township Policy 2024).** Minimum plot, frontage and dead-end length are not in the policy (planner values used). A 7 Dec 2026 amendment reportedly allows 9 m roads up to 200 m; not applied. EWS / LIG and facility plots are not checked.
- **Andhra Pradesh (Layout Rules 2017, amended 2025).** Amenity land (2-3 %), utility land (0.5-1 %) and the two 12 m internal roads above 5 acres are not checked.
- **Kerala (Building Rules 2019).** The access road from the main road and the transformer site are not checked. Amendments between 2019 and early 2025 were not read.
- **West Bengal (Municipal Building Rules 2007).** Plains municipalities only (not hills, Kolkata or New Town). The 7 % facility land above 2.5 ha is not checked. Later amendments were not verified.
- **Karnataka (Bengaluru BDA, RMP 2015).** Bengaluru development authority only. Minimum plot for a new layout was not found (planner values used). Civic-amenity land and the 12 m width of every fourth road are not checked.
- **Haryana (DDJAY affordable plots).** Only the DDJAY scheme (5-15 acres); other Haryana licences differ. The 10 % community land given to government is not drawn. Later changes to the scheme were not verified.
- **Gujarat.** The smallest plot is a practical value, not taken from the regulations.

## Madhya Pradesh

This is the most complete set. It was read in the Bhumi Vikas Rules 2012, as amended to 6 March 2025 (BVR), and in the Nagarpalika (Colony Development) Rules 2021 (CDR). The copy of the BVR was not downloaded from the state's own site, and its appendices were not in it.

| Subject | Rule | Source |
|---|---|---|
| Approach road | At least 7.5 m wide | BVR 38(4) |
| Length of a road | Measured to the next wider road it meets | BVR 38(6) |
| Dead ends | Only on straight roads; turning space of 121 m², no side under 11 m | BVR 43 |
| Junctions | Close to a right angle; avoid less than 30 degrees | BVR 45 |
| Open space | 10 % of the layout; length up to 2.5 times the width | BVR 47 |
| Community facilities | By population; the areas are indicative | BVR 49, Table 6 |
| Water | 9 m free from a water body, 15 m from a river | BVR 50 |
| Row plots | 50 to 225 m², 4.5 to 12 m wide | BVR 53 |
| Semi-detached plots | 125 to 225 m², 8 to 12 m wide | BVR 53 |
| Detached plots | Over 225 m², over 12 m wide | BVR 53 |
| Front margin | 3 m on a road to 9 m, 3.6 to 12 m, 4.5 to 18 m, then 6 m | BVR 56 |
| Rear margin | None to 40 m², 1.5 m to 150 m², 2.5 m to 225 m², then 3 m | BVR 56 |
| Floor area ratio | 1.25 unless the development plan says otherwise | BVR 61 |
| Trees, rain water | One tree for each 100 m² of plot; rain water harvesting on plots over 140 m² | BVR 67, 81 |
| Small homes | 15 % of plots or homes, or a fee | CDR 10 |

Not found, so not checked as law: a longest dead end, a corner radius, a smallest plot depth, a share of land for roads or sale, ground coverage, and the size of a sewage plant. For a dead end the app warns above 150 m by its own choice.

## National codes, for reference

NBC 2016 (road widths, 15 % open space), IRC:86 and IRC:103 (lanes, footpaths), Solid Waste Management Rules 2016 (space for waste above 200 homes or 5,000 m²). They appear as remarks and never make a layout fail.

## The app's own assumptions

| Subject | Value |
|---|---|
| Residents | 4.5 for each home, one home for each plot |
| Water | 135 litres a day for each resident |
| Sewage | 80 % of the water |
| Land for the sewage plant | 1.5 m² for each 1,000 litres a day, at least 150 m² |
| Noisy places and the sewage plant | 30 m from homes |
| Garden within a walk | 300 m; shops and clubhouse 500 m |
| Footpath | 1.8 m clear |
| Extra price of better plots | Corner 10 %, garden 5 %, main road 10 %, east 5 %, 15 % at most. Market practice; you can change it |

## What the app cannot check

- Land title, ownership, encumbrances and covenants. Needs: Title documents, revenue records and a legal search.
- Water source and availability for the demand. Needs: Borewell yield test or a municipal supply letter.
- Flood line, levels and storm-water outfall. Needs: A topographic survey and a drainage study.
- Terrain, soil and ground conditions. Needs: Contour survey and a soil investigation.
- Statutory approvals and NOCs that apply to this site. Needs: The local authority and the departments that issue them.
- Water, sewer and storm-drain pipe sizing. Needs: A hydraulic design by a services engineer.
- Traffic on the approach road and at the gate. Needs: A traffic count and a junction study.
- Thermal comfort and wind (microclimate). Needs: A microclimate simulation.
- Financial viability (cost, absorption, maintenance). Needs: A feasibility model with local prices.
- Power grid capacity, sanctioned load and the number of transformer sites. Needs: A DISCOM load study and sanction (no MP kVA-per-plot figure was found).
- Ground coverage limit and building height on the plots. Needs: BVR Table 8 coverage and the development plan.

## Adding or correcting a state

Change `src/engine/norms.js` and send the source with it: the name of the rule, its number and a link to the official text. See [CONTRIBUTING.md](../CONTRIBUTING.md).
