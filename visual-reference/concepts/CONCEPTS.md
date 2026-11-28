# GitHub Username Intelligence Studio — Phase 0 Reconnaissance & Phase 1 Design Concepts

---

## Phase 0: Project Reconnaissance & Internal Product Brief

### 1. Workspace Audit
Inspection of the repository (`/server.ts`, `/src/`, `/package.json`, `/.data/sef/`) confirms this workspace is **Super Collective** (Express + Vite + React 19 + TypeScript + SQLite WAL). There is **no pre-existing GitHub Username Scanner module** currently implemented in `src/` or `server.ts`. However, the platform already provides foundational backend infrastructure that will support the chosen studio design once selected:
- **Persistence & Encryption**: SQLite WAL (`src/server/sef/persistence.ts`) with AES-256-GCM secret/credential storage.
- **Network & Proxy Security**: Outbound URL guards (`src/server/sef/auth.ts`) and Express `/api/v1/*` routing (`src/server/apiV1Router.ts`).
- **Modular Runtime Hosting**: Isolated module registry (`src/server/sef/dynamicCodebaseIngestion.ts`, `src/modules/`) and lazy frontend module loading (`src/utils/moduleLoader.ts`).

### 2. Core Product Architecture & Information Hierarchy
Every design concept communicates the five unified operational pillars of **GitHub Username Intelligence Studio**:
1. **Username Discovery**: Rare handle generation (3-char, 4-char CVCCV, pronounceable, dictionary patterns), generation parameter controls (length, pattern preset, batch size, seed rules), rarity/quality scoring indicators, and saved candidate staging.
2. **Availability Intelligence**: Real-time scan progress, four-state outcome tracking (`Available`, `Unavailable`, `Reserved`, `Inconclusive`), recent scan activity feed, completed-candidate tracking, and GitHub API rate-limit budget / backoff awareness.
3. **Proxy Intelligence**: Proxy pool inventory, connection health ratios, endpoint latency distribution, live diagnostics, and automatic quarantine/cooldown/recovery state transitions.
4. **Rare-Name Vault**: Persistent saved discoveries ranked by quality and rarity score, instant search/pattern filtering, and detailed candidate inspection.
5. **Account & Credentials**: Official GitHub account-creation guidance, manual account-creation compliance workflow status, secure credential/token configuration, and AES-256-GCM encrypted credential storage verification (with zero raw secret exposure).

---

## Phase 1: Five Competing Studio Design Concepts

### 1. NEXUS — Futuristic Intelligence
- **Creative Direction**: Sophisticated cyber-intelligence command center built for elite technical operators.
- **Design Identity**: Precision dark telemetry hub combining luminous vector data streams with disciplined multi-column hierarchy.
- **Color Philosophy**: Deep obsidian (`#07090F`) and midnight navy (`#0D121F`) base surfaces framed by crisp hairline slate borders, accented by electric cyan (`#00E5FF`), cobalt (`#3B82F6`), ultraviolet (`#8B5CF6`), and restrained acid-green (`#22C55E`) strictly signaling `Available` states.
- **Typography Direction**: Geometric technical sans (`Outfit` / `Plus Jakarta Sans`) paired with sharp tabular monospace (`JetBrains Mono`) for handles, millisecond latencies, and quota ratios.
- **Layout Philosophy**: Left vertical icon-and-label navigation rail + top live-scan control bar + 4-column telemetry KPI strip + wide central Availability Intelligence area chart alongside live scan stream + right-hand Proxy Mesh diagnostics, Rare-Name Vault shortlist, and Encrypted Credential status.
- **Distinctive Components**: Multi-series stacked Availability Intelligence area chart, circular Rarity Score radial gauge (`98.4`), live-streaming handle feed, and real-time Proxy Latency waveform.
- **Strengths**: Immediate executive overview of scan progress, rate-limit budget, and proxy health at a single glance; unmistakable technical authority.
- **Potential Usability Trade-offs**: High simultaneous metric density on the primary screen can demand higher visual scanning effort during extended data-entry or table-sorting sessions.

### 2. ATELIER — Luxury Editorial
- **Creative Direction**: Exceptionally refined luxury software crafted with Swiss editorial restraint.
- **Design Identity**: Timeless publication-grade intelligence ledger that prioritizes typographic clarity, calm rhythm, and effortless legibility over heavy chrome.
- **Color Philosophy**: Warm alabaster (`#F8F7F4`) canvas with pure ivory (`#FFFFFF`) content sheets, delicate warm-stone hairline dividers (`#E5E2DC`), deep charcoal ink (`#18181B`), and restrained muted bronze (`#B45309`) / forest sage (`#15803D`) state indicators.
- **Typography Direction**: High-contrast editorial serif display headings (`Playfair Display` / `Fraunces`) juxtaposed with clean Swiss grotesque UI sans (`Plus Jakarta Sans`) and crisp monospace numerals.
- **Layout Philosophy**: Sidebar-free horizontal top editorial navigation bar + generous asymmetric 12-column grid placing the Rare-Name Vault ledger front-and-center alongside a focused Username Discovery composer and Availability summary, anchored by a balanced 3-column lower ledger.
- **Distinctive Components**: Editorial-grade Rare-Name Vault ranked table with hairline rules, clean proportional Availability segmented progress bar, and typographic scan timeline.
- **Strengths**: Maximum readability, zero visual fatigue, and elevates curated handle discoveries into an authoritative archival catalog.
- **Potential Usability Trade-offs**: Lower ambient telemetry density means deep proxy packet/node graphs require drilling into dedicated secondary tabs.

### 3. TERMINAL — Developer Workstation
- **Creative Direction**: World-class IDE-grade developer intelligence workstation blending operational telemetry with keyboard-first tooling.
- **Design Identity**: Multi-pane tiling engineering environment built for power users who expect dense tabular matrices, command palettes, and raw diagnostic streams.
- **Color Philosophy**: Deep carbon graphite (`#111318`) and slate (`#181B22`) panes divided by crisp 1px rules (`#2A2F3A`), using disciplined syntax-inspired semantic colors: mint (`#34D399`), sky cyan (`#38BDF8`), amber (`#F59E0B`), and crimson (`#F87171`).
- **Typography Direction**: Monospace-forward hierarchy (`JetBrains Mono` / `IBM Plex Mono`) for matrices, timestamps, logs, and node IDs, supported by compact UI sans (`DM Sans`).
- **Layout Philosophy**: Top `Cmd+K` command bar + collapsible Explorer tree (Pattern Presets, Saved Vault, Proxy Pool, Credential Store) + horizontally split center workspace (dense Availability Matrix table above Live Scan Activity telemetry stream) + docked right Inspector pane.
- **Distinctive Components**: Interactive `Cmd+K` global command palette, multi-column Availability Matrix (`Available` / `Unavailable` / `Reserved` / `Inconclusive`), timestamped stdout-style scan stream, and right-hand Proxy Health & Latency bar histograms.
- **Strengths**: Unmatched information density, keyboard-driven ergonomics, and instant access to both structured tabular results and granular live diagnostics.
- **Potential Usability Trade-offs**: Visual complexity and compact spacing feel engineered for technical operators rather than casual or presentation-oriented audiences.

### 4. AURORA — Immersive Next-Generation SaaS
- **Creative Direction**: Atmospheric, luminous premium commercial SaaS with spatial depth and modern fluidity.
- **Design Identity**: Smooth translucent bento-grid workspace balancing soft ambient illumination with crisp, high-contrast frosted-slate containers.
- **Color Philosophy**: Deep midnight-indigo backdrop (`#0B1020`) washed with restrained teal (`#14B8A6`) and periwinkle (`#6366F1`) radial depth behind frosted dark-slate glass panels (`backdrop-blur`), clean white typography, and crisp emerald/crimson/amber ring gauges.
- **Typography Direction**: Contemporary geometric display (`Manrope` / `Outfit`) with balanced weight contrast, relaxed vertical breathing room, and aligned tabular figures.
- **Layout Philosophy**: Floating segmented navigation header + 3-column bento upper grid (Username Discovery interactive studio with range sliders, central Availability Intelligence smooth spline curve + outcome ring gauges + rate-limit dial, right Rare-Name Vault ranked card stack) + 3-column lower operational row.
- **Distinctive Components**: Dual-range interactive length & rarity sliders, glowing spline throughput chart, ring-gauge outcome breakdown, semi-circular GitHub rate-limit dial, and radial Proxy Pool Health ring.
- **Strengths**: Effortless visual polish, immediately approachable interactive controls, and harmonious separation between generation, live telemetry, and vault curation.
- **Potential Usability Trade-offs**: Card-based Rare-Name Vault displays fewer simultaneous rows than a full-width ledger table when scanning hundreds of candidates.

### 5. MONOLITH — Bold Experimental Data Lab
- **Creative Direction**: Daring, visionary architectural data laboratory inspired by contemporary Swiss brutalist design systems.
- **Design Identity**: Unapologetically high-contrast structural layout that uses oversized typographic scale and strict color blocking to make quantitative intelligence unmistakable.
- **Color Philosophy**: Warm bone-white (`#F4F2ED`) architectural field intersected by stark 2px ink-black (`#0A0A0A`) structural grid lines, dramatic inverted black data blocks, electric cobalt (`#0047FF`), signal vermilion (`#FF3B00`), and crisp emerald (`#00A859`).
- **Typography Direction**: Oversized condensed grotesque display numerals (`Archivo` / `Barlow Condensed`) paired with razor-sharp monospace telemetry labels.
- **Layout Philosophy**: Full-bleed edge-to-edge 2px architectural grid split into bold functional quadrants: oversized black Availability & Rate-Limit hero block, geometric Username Discovery matrix, stark Rare-Name Vault leaderboard, electric-cobalt Proxy Intelligence diagnostic block, and monochrome Scan Activity + Account/Credential verification strip.
- **Distinctive Components**: Monumental typographic KPI counters (`326,971` scanned / `42 AVAILABLE`), stark geometric pattern selector icons, two-tone API Rate-Limit bar graph, and high-impact cobalt Proxy Diagnostics & Quarantine rotation panel.
- **Strengths**: Instant visual hierarchy from across a room, zero ambiguity between functional zones, and unforgettable studio brand identity.
- **Potential Usability Trade-offs**: High-contrast color blocks and intense structural grid lines create a bold visual personality that prioritizes stark clarity over quiet neutrality.
