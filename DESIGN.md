# Space Habitat Studio — Design System (`Operate` Mode: Precision Studio Frosted Silver)

## Surface Intent
**Space Habitat Studio** is a daylight industrial-design and NASA-STD-3001 human-factors CAD workspace (`Operate` mode). The **Precision Studio Frosted Silver** world treats the 2D blueprint as a crisp cool-silver architectural drafting sheet (`#EAEFF4`) flanked by slim collapsible frosted-glass instrument rails, and treats `"3D Walk"` as a full-screen modern ISS / SpaceX Dragon-inspired composite cabin with minimal frosted HUD pills.

## Color & Surface Tokens
| Role | Token | Value | Purpose |
|---|---|---|---|
| Drafting Surface | `--surface-canvas` | `#EAEFF4` | Cool-silver engineering drafting ground |
| Frosted Rail | `--surface-panel` | `rgba(255, 255, 255, 0.88)` | Top bar, collapsible sidebars, floating HUD pills |
| Elevated Control | `--surface-elevated` | `#F3F6FA` | Segmented switches, inputs, metric cells |
| Control Hover | `--surface-hover` | `#E6ECF3` | Interactive hover surface |
| Hairline Border | `--border-subtle` | `#D8E1EB` | Panel dividers, matrix hairlines, card strokes |
| Active Border | `--border-strong` | `#B9C7D8` | Emphasized control borders |
| Primary Ink | `--text-primary` | `#0F172A` | Charcoal titles, active values, module labels (>14:1) |
| Secondary Ink | `--text-secondary` | `#334155` | Body explanations, control labels (>8.5:1) |
| Muted Ink | `--text-muted` | `#526277` | Ruler ticks, rule codes, secondary units (≥5.1:1) |
| Studio Accent | `--accent-primary` | `#0284C7` | Primary CTA, selection rings, focus outlines |
| Semantic Status | Emerald / Amber / Rose | `#059669 / #D97706 / #E11D48` | Strict PASS, WARNING, and CRITICAL compliance states |

## Workspace & 3D Architecture
- **Default Full-Height 2D CAD**: Opens cleanly in full-height 2D CAD with soft muted architectural pastel module fills, crisp borders, dark charcoal typography, a bottom-center `Egress | Airflow | Hazards` frosted pill, and a bottom-right zoom pill.
- **Slim Collapsible Sidebars**: `220px` Left (`Zones` single-line list with hover spec tooltip + `Mission`) and `260px` Right (`100 / 100 Flight Ready`, `Auto-Optimize Layout`, `2×2` core metrics grid, and 1-line expandable NASA-STD-3001 audit checklist).
- **Full-Screen Realistic 3D Cabin (`3D Walk`)**: Hides both sidebars and top chrome so the PBR Three.js cabin (matte-white composite bulkheads, brushed-metal grab handrails, warm-white recessed indirect LED strips, circular airlock/viewport hatch geometry, modular room partitions with wall signboards, and glowing emerald A* floor path) fills 100% of the viewport under four minimal frosted-glass pills.
