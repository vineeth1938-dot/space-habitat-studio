# User guide

[Open the studio](https://vineeth1938-dot.github.io/space-habitat-studio/) · [Back to README](../README.md)

## Start with a mission

Choose a preset, then open **Mission** to set the crew and duration. The default faulty-baseline preset is a demonstration with intentionally poor placement; a low design score on that preset is expected.

The left rail groups **Zones**, **Mission**, **Geom** and **Res**. The right-hand audit explains modeled design issues. Snapshots, comparisons, undo and exports help you inspect alternatives without treating an optimized layout as independently certified.

## Geometry and measurements

Use **Geom** for dimensions and footprint presets. The custom outline editor supports concave planar boundaries, vertex/coordinate editing and internal exclusion holes. Resolve invalid outlines and review the affected-room preview before applying a boundary change. Inspect the result in both 2D and 3D.

Keep units and wall/deck measurements consistent. Narrow passages, holes and wall offsets can reduce usable area. Existing rooms and locked modules may prevent a proposed boundary from being applied. Supported geometry is bounded by the editor's validation and computational limits; it is not arbitrary sculpted 3D CAD.

## Budget and materials synthesizer (`Budget Build`)

Open **Budget Build** in the top bar (or **Open Budget Builder** inside **Geom**) to synthesize a complete habitat layout, material stack, life-support configuration and itemized Bill of Materials (BOM) for a target USD program budget:

1. **Choose mission & budget inputs:** set your target budget (`$M`), crew size (`2–12`), duration (`7–1000` days), emergency reserve days, destination gravity (`0g` Orbital, `1/6g` Lunar or `3/8g` Mars), launch architecture and optional footprint shape.
2. **Material selection policy:** keep hull pressure-shell (`Al-Li 2195`, `Kevlar/Vectran`, `CFRP Composite`, `Ti-6Al-4V` or surface-only `ISRU Sintered Regolith`), interior partitions (`Al Isogrid`, `Nomex Honeycomb` or `Acoustic Aerogel`) and radiation shielding (`HDPE`, `H2O Bladders`, `Borated PE` or surface-only `ISRU Regolith Berm`) on auto or override individual choices.
3. **Review trade-offs & honest infeasibility warnings:** compare `Recommended Fit`, `Lowest Total Cost` and `Highest Shielding` options alongside the itemized BOM table. If a target budget is below the lowest physical configuration without removing required crew volume or life-support mass, an amber banner reports the gap and minimum modeled budget.
4. **Apply with Undo & Compare:** click **Apply Complete Habitat** to update geometry, materials, resources, 3D shell appearance and rooms together while recording an Undo step and pre/post Compare snapshots. Exported HTML/JSON reports include the configured BOM breakdown. USD estimates are parametric planning figures, not procurement quotes.

## Resources and endurance

**Resource adequacy** compares the supplies and life-support equipment configured in a study with the crew's modeled demand over time. It is separate from spatial habitability.

### Why “Not Assessed” appears

Legacy/preset layouts can have no explicit resource configuration. The application does not assume that a room labeled ECLSS provides unlimited air treatment, water recovery or supplies. Until you initialize the study, resources are unassessed and mass uses the legacy lumped consumables estimate.

### A six-crew example

1. In **Mission**, select **6 crew** and **30 days**.
2. Open **Res**.
3. Choose **Load NTRS Table 1 Open-Loop Baseline**.
4. Inspect the example rates, supplied inventory and CO2-removal capacity. This preset sizes example inventories to the chosen duration; replace them with actual planned values.
5. Add reserve days and adjust inventories accordingly. Reduce a supply or equipment capacity to see the limiting subsystem and shortfall change.

The study baseline gives the following consumption/processing quantities:

| Quantity | Six crew, 30 days |
| --- | ---: |
| Oxygen consumed | 151.2 kg |
| Dry food solids consumed | 111.6 kg |
| Drinking/food water demand | 633.6 kg |
| CO2 generated for removal | 180 kg |

These are not a complete launch manifest. The preset's base rates omit additional hygiene/flush water unless enabled, and food mass excludes packaging and nutritional validation. Initial cabin fill, leakage, reserves, equipment and other unmodeled items need their own accounting. The example's default reserve is zero.

### Open-loop versus regenerative study

- **Open-loop baseline:** example stored supplies; no oxygen generation or water recycling by default. CO2-removal capacity is explicitly supplied as a study assumption.
- **Regenerative ECLSS study:** example generation/recovery equipment, inventories, power, availability and reserves. Its settings are illustrative, not a flight-qualified hardware specification.

Check oxygen, potable water, dry food and CO2 removal. Inspect demand, processing capacity, ending inventory, modeled supported days, reserves and power. Configure collection efficiency separately from recovery efficiency; recovered water is not a free source independent of wastewater, processing capacity and power.

### Read the result

| Status | Interpretation |
| --- | --- |
| Not Assessed | No explicit configured resource study. |
| Incomplete | Required inputs cannot be evaluated. |
| Adequate (Modeled) | The configured study meets its modeled demand and reserve conditions. |
| Deficit | A reserve/power condition is insufficient; inspect the details. |
| Critical Shortfall | A modeled essential supply or processing capacity is insufficient. |

A favorable result applies only to the modeled inputs. An adequate layout/resource study does not establish physiological, structural, operational or flight safety.

## Optimization and AI

**Auto-Optimize** runs the deterministic layout optimizer. AI workflows require the separately configured API. The Copilot proposes actions; independent validation checks modeled geometry and constraints, and the designer reviews proposals and remaining violations. Use comparison and undo to inspect changes.

A valid JSON response or improved design score is not proof that a recommendation is correct for a real spacecraft. Historical evaluation rates are specific to the recorded models and synthetic cases. See the [integration/evaluation report](ADAPTION_INTEGRATION_AND_CREDITS.md).

## Common issues

- **AI is unavailable on the public site:** Pages serves static files; configure a separate HTTPS API backend to use AI there. Local full-stack setup is in the README.
- **The baseline has many warnings:** this is intentional demo data; inspect and compare proposed fixes.
- **Old settings remain after reload:** workspace state is stored in the browser. Export useful snapshots before resetting site data.
- **A shape cannot be applied:** inspect geometry errors and affected/locked rooms rather than forcing an invalid boundary.

[Reference basis](ENGINEERING_REFERENCES.md) · [Deployment](DEPLOYMENT.md)
