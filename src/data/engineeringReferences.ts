export type ReferenceOrganization = 'NASA' | 'ISRO' | 'Government of India (PIB)' | 'Studio Heuristic';

export type ReferenceKind =
  | 'authoritative_requirement'
  | 'published_study_baseline'
  | 'mission_reference_example'
  | 'studio_heuristic';

export interface EngineeringReference {
  id: string;
  title: string;
  organization: ReferenceOrganization;
  url?: string;
  kind: ReferenceKind;
  parameter: string;
  valueAndUnits: string;
  context: string;
  limitations: string;
}

export interface RecordedSyntheticBenchmark {
  model: string;
  evalFile: string;
  rowsEvaluated: number;
  validActions: number;
  totalActions: number;
  validPct: number;
  meanScoreDelta: number;
  evaluatedAtUtc: string;
  caveat: string;
}

export const NON_CERTIFICATION_NOTICE =
  'Design exploration metrics only — not official NASA or ISRO human-rating, pressure-vessel, or flight certification.';

export const RECORDED_SYNTHETIC_BENCHMARK: RecordedSyntheticBenchmark = {
  model: 'stack/space-habitat-engineer',
  evalFile: 'datasets/sft_eval.jsonl',
  rowsEvaluated: 40,
  validActions: 57,
  totalActions: 92,
  validPct: 62.0,
  meanScoreDelta: 9.28,
  evaluatedAtUtc: '2026-12-12T06:18:42.013Z',
  caveat:
    'Recorded historical synthetic-case benchmark (57 of 92 proposed actions across 40 held-out synthetic sft_eval scenarios passed deterministic action validation on 2026-12-12). Not a measure of mission-safety accuracy and not tested against custom outline geometry or resource-endurance rules.',
};

export const ENGINEERING_REFERENCES: EngineeringReference[] = [
  {
    id: 'ntrs-20160005782-table1',
    title: 'Design and Analysis of a Flexible, Reliable Deep Space Life Support System (Jones, H. W., 2012 — Table 1)',
    organization: 'NASA',
    url: 'https://ntrs.nasa.gov/api/citations/20160005782/downloads/20160005782.pdf',
    kind: 'published_study_baseline',
    parameter: 'Minimum life-support crewmember baseline metabolic & potable rates',
    valueAndUnits:
      'O2: 0.84 kg/CM-d · Dry food solids: 0.62 kg/CM-d · Drinking & food water: 3.52 kg/CM-d · CO2 generated: 1.00 kg/CM-d · Optional Table 1 minimal urine flush (0.50 kg/CM-d) & wash water (1.29 kg/CM-d)',
    context:
      'NASA Ames Research Center study (NTRS 20160005782) minimum requirements derived from ISS analysis with showers, dish washing, and most crew hygiene eliminated. Includes metabolic O2/CO2/water closure from dehydrated food.',
    limitations:
      'Study assumption, not a universal mission requirement. Excludes food packaging, tanks/plumbing, LiOH sorbent canisters, initial cabin atmosphere, atmospheric leakage, hygiene expansion (Table 2), and contingency reserves.',
  },
  {
    id: 'nasa-iss-eclss',
    title: 'NASA ISS Environmental Control and Life Support Systems (ECLSS)',
    organization: 'NASA',
    url: 'https://www.nasa.gov/reference/environmental-control-and-life-support-systems-eclss/',
    kind: 'mission_reference_example',
    parameter: 'Regenerative ECLSS architecture reference (WRS, OGS, CDRA)',
    valueAndUnits: 'Oxygen Generation System (water electrolysis) · CO2 Removal Assembly · Water Recovery System',
    context:
      'Operational ISS closed-loop architecture demonstrating that oxygen generation consumes potable water via electrolysis and electrical power while CO2 scrubbing and water processing depend on hardware throughput and availability.',
    limitations:
      'Architectural reference example, not an endorsement. Placing an ECLSS zone on a floorplan does NOT grant unlimited oxygen, CO2 removal, or water recovery; equipment capacities and power must be configured explicitly.',
  },
  {
    id: 'nasa-iss-wrs-98',
    title: 'NASA Achieves Water Recovery Milestone on International Space Station',
    organization: 'NASA',
    url: 'https://www.nasa.gov/missions/station/nasa-achieves-water-recovery-milestone-on-international-space-station/',
    kind: 'mission_reference_example',
    parameter: 'Wastewater recovery milestone (WRS: UPA + BPA + condensate)',
    valueAndUnits: 'Up to 98% water recovery achieved (up from ~93–94% prior to Brine Processor Assembly)',
    context:
      'Demonstrated on ISS using humidity dehumidifiers, Urine Processor Assembly (UPA), and Brine Processor Assembly (BPA).',
    limitations:
      'Studio NEVER assumes 98% recovery by default and NEVER applies recovery to uncollected wastewater. Recovery applies strictly to explicitly collected wastewater fraction multiplied by recovery efficiency and capped by processor throughput.',
  },
  {
    id: 'nasa-chapea',
    title: 'NASA CHAPEA (Crew Health and Performance Exploration Analog — Mars Dune Alpha)',
    organization: 'NASA',
    url: 'https://www.nasa.gov/humans-in-space/chapea/about-chapea/',
    kind: 'mission_reference_example',
    parameter: 'Long-duration isolated surface analog habitat example',
    valueAndUnits: '4 crew · 378 days · ~1,700 sq ft (~158 m²) 3D-printed habitat · Simulated equipment faults & up to 22-min delay',
    context:
      'Analog testbed studying crew health, resource constraints, equipment failures, and habitability in confined Mars-surface-like volume.',
    limitations:
      'Analog Earth habitat example, not a flight pressure vessel or Space Habitat Studio endorsement.',
  },
  {
    id: 'isro-gaganyaan',
    title: 'ISRO Gaganyaan Programme (Human Spaceflight Mission)',
    organization: 'ISRO',
    url: 'https://www.isro.gov.in/Gaganyaan.html',
    kind: 'mission_reference_example',
    parameter: 'Short-duration orbital crewed mission reference example',
    valueAndUnits: '3 crew · ~400 km LEO · 3-day mission · HLVM3 + Orbital Module + Indigenous ECLSS + Crew Escape System',
    context:
      'Demonstrates short-duration crewed LEO mission sizing where open-loop/consumable-dominated architecture differs fundamentally from multi-month regenerative deep-space habitats.',
    limitations:
      'Mission reference example only; not a Space Habitat Studio endorsement or spacecraft structural specification.',
  },
  {
    id: 'pib-bas-2291822',
    title: 'Government of India PIB Release PRID=2291822 — Bharatiya Antariksh Station (BAS)',
    organization: 'Government of India (PIB)',
    url: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=2291822&lang=1&reg=48',
    kind: 'mission_reference_example',
    parameter: 'Multi-module indigenous LEO space station roadmap reference',
    valueAndUnits: '5-module station planned by 2035 · BAS-01 Base Module approved Oct 2024 targeting 2028 · 31 baseline docs completed',
    context:
      'Official Department of Space / PIB update noting completion of BAS-01 Baseline Design Review, System Engineering, and precursor crew-escape/parachute milestones (TV-D1, IADT-01/02).',
    limitations:
      'Programmatic roadmap reference example; no specific BAS-01 internal room dimensions are inferred or claimed beyond published press release facts.',
  },
  {
    id: 'nasa-std-3001-vol2',
    title: 'NASA-STD-3001 Vol. 2 & Human Integration Design Handbook (NASA/SP-2010-3407)',
    organization: 'NASA',
    url: 'https://www.nasa.gov/ochmo/human-spaceflight-and-aviation-standards/',
    kind: 'authoritative_requirement',
    parameter: 'Habitability, acoustics, contamination isolation, illumination, radiation acute BFO reference',
    valueAndUnits:
      'Sleep continuous noise guidance (modeled ≤50 dBA limit) · Hygiene/Food separation (modeled ≥3.0 m) · Acute 30-day BFO radiation reference: 250 mSv',
    context:
      'Basis for habitat functional zoning heuristics, crew translation/egress separation, task vs sleep lighting separation, and storm shelter acute dose context.',
    limitations:
      'Exact spacecraft compliance depends on hardware test verification, acoustic spectrum, airflow CFD, and flight mission rules not captured in planar CAD.',
  },
  {
    id: 'heuristic-electrolysis-stoich',
    title: 'Water Electrolysis Stoichiometry & ECLSS Power Allocation Model',
    organization: 'Studio Heuristic',
    kind: 'studio_heuristic',
    parameter: 'Oxygen generation water feed & electrical power demand',
    valueAndUnits: '1.126 kg H2O / kg O2 (2 H2O → O2 + 2 H2 molar ratio) · ~0.35 kW / (kg O2/d) default power heuristic',
    context:
      'Prevents "free oxygen" in resource simulation by deducting stoichiometric feed water from potable storage and throttling generation if electrical power or feed water is exhausted.',
    limitations:
      'Stoichiometry (1.126 kg H2O/kg O2) is exact chemistry assuming 100% conversion without Sabatier O2 recovery; power-per-kg/d is an editable simplified planning heuristic.',
  },
  {
    id: 'heuristic-nhv-and-layout-score',
    title: 'Studio Modeled Layout Score & Conceptual Planar Geometry Model',
    organization: 'Studio Heuristic',
    kind: 'studio_heuristic',
    parameter: '0–100 composite layout score, 0.25 m A* grid, custom planar extrusion volume',
    valueAndUnits: '0–100 unweighted penalty score · 0.25 m A* grid (≤40×40 m, ≤64 outer vertices, ≤8 holes)',
    context:
      'Computes deterministic penalties across NHV, acoustics, bio-separation, 0.25 m A* egress, IMV airflow, illumination, radiation water-wall adjacency, and orientation.',
    limitations:
      'Not NASA/ISRO flight certification. Arbitrary custom footprints compute extruded usable area × deck height as conceptual layouts (no pressure-vessel structural or thermal/launch-load analysis). Layout score is kept strictly separate from Mission Resource Adequacy.',
  },
];

export const ENGINEERING_REFERENCES_BY_ID: Record<string, EngineeringReference> = Object.fromEntries(
  ENGINEERING_REFERENCES.map((ref) => [ref.id, ref])
);
