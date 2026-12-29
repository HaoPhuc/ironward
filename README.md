# Ironward

**Energy is released when nuclei move toward iron.**

Ironward is a single-page teaching game for high-school and early-college
students. Students slingshot neutrons and nuclei at a target on a bench and see
whether the collision **releases** energy or **costs** energy.

## What the lesson is

The score of every reaction is its **Q-value**:

> Q = (total binding energy of the products) − (total binding energy of the
> reactants), in MeV.

Q is the *increase in total binding energy*. It is **not** the binding energy
per nucleon (B/A) of the projectile, and a high-B/A nucleus is *more stable*,
not a harder hitter. Because the B/A curve peaks near iron (Ni-62 is the actual
maximum; Fe-56 is the iron peak students aim at):

- reactions that move nuclei **toward iron** release energy (Q > 0),
- reactions that move them **away** absorb energy (Q < 0).

The game shows every scored reaction both ways — Q per event and Q per nucleon
— because fission is far larger per event (~200 MeV vs 17.6 MeV) while D+T is
far larger per nucleon (~3.5 MeV vs ~0.85 MeV).

Three modes:

| Mode | What it teaches |
| --- | --- |
| **Bench** | The main slingshot game in a portrait cloud chamber: launcher at the bottom, target in a trap at the top, and nucleus pickers in the bottom corners. Nuclei are drawn as liquid drops holding their real numbers of protons and neutrons, to one scale within each shot (a 5 fm bar shows the zoom); a tightly bound drop has a firmer skin. Charged shots fly under a simulated Coulomb repulsion — slow shots visibly curve away, fast shots climb the barrier — with a live trajectory preview while aiming, and on a hit the two drops merge, trade nucleons and come apart into the products, which fly off along their own tracks. Scatters, capture, and failed past-iron attempts are all shown. Charged particles leave vapour tracks that build up on a plate for the session (save it, print it, or reveal the neutrons it missed), and the result panel loses a corner with exactly the share of its area that the reaction lost in mass. |
| **Plasma** | Why you cannot just keep flicking cold deuterons: reactivity vs temperature, bremsstrahlung, transport losses, heater power, Q_plasma, and the triple product. A shape-of-the-lesson sketch, not a design code. |
| **Pile** | A schematic 6×6 classroom pile: rods eat neutrons, water slows them, thermal neutrons fission U-235, and k tells you whether the pile dies, sits steady, or runs away. |

Boundary note: the fission mode is a **schematic classroom pile only**. There
are no weapons-related numbers, designs, or procedures anywhere in the project.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Build

```bash
npm run build
```

## Deploy on Vercel

From the project directory:

```bash
npx vercel
```

Follow the prompts; Vercel detects Next.js automatically. To ship a production
deployment:

```bash
npx vercel --prod
```

(Or push the repository to GitHub and import it at vercel.com — no extra
configuration is needed; everything is client-side.)

## Where things live

- `src/data/nuclei.ts` — the only source of nuclear truth: 12 nuclides with A, Z, and **total** binding energy.
- `src/data/reactions.ts` — the channel table and the shot resolver. Q-values are computed from the table; the only hard-coded ones are fission (a fixed 200 MeV schematic) and the He4+He4 special case (−0.09 MeV).
- `src/lib/pileLogic.ts` — the pile rules, with a tuning comment documenting how the three presets were verified by simulation.
- `src/lib/baCurve.ts` — the illustrative B/A sketch curve drawn on the chart.
- `src/lib/cloudTracks.ts` — what leaves a collision and what a cloud chamber would show of it: momentum-conserving directions, range, ionisation. Neutrons leave no track.
- `src/lib/vapour.ts`, `src/components/CloudPlate.tsx` — droplet drawing and the session plate.
- `src/components/MassPanel.tsx` — the result panel that loses its own missing mass, to scale by area.
- `app/drops/`, `src/components/DropStage.tsx`, `src/lib/drops.ts` — prototype at `/drops`, not linked from the game: fusion and fission as liquid drops you can pull, with an energy hill as the timeline. Drops keep their volume; the hills are sketches.
- `src/lib/collide.ts` — every nuclide and every Bench collision as liquid drops: layouts, scale, merging, splitting. Conserves nucleons and volume.
- `src/lib/dropArt.ts` — draws drops (skin, nucleons, labels) for the Bench and `/drops`.
- `src/lib/coulombSim.ts` — the Coulomb repulsion flight sim; scaled so a head-on shot turns back exactly when KE < 0.15·B, matching the rules engine.
- `src/lib/predict.ts` — predict-before-you-shoot: turns a shot result into "energy out / energy in / no reaction", grades the student's prediction (right, half right, wrong) and explains the gap, keeping "did the nuclei touch?" (barrier) apart from "what did it release?" (Q).
- `scripts/check.ts` — an acceptance harness: `npm run check` re-checks the Q-values, barrier behaviour, fission nucleon conservation, the Q = nucleons × Δ⟨B/A⟩ identity, prediction grading, and preset behaviours.
