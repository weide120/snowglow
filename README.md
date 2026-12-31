# Snowglow

A ski-resort management game that runs in the browser. You are given a mountain with a village, two lifts and three runs, some money and a loan. Lay runs as the mountain lies, build lifts, huts and lodges, set prices, look after the snow, and make it a place people come back to.

**Play it: https://snowglow.foo/**

The game is free, and so is its code (see [Licence](#licence)).

## What is in it

- **Mountains.** Generated mountains of several shapes, each with a number you can come back to, and eight real places on measured ground: Kanin with Sella Nevea, Colfosco, the Sella Ronda, Jackson Hole, Alta with Snowbird, Telluride, Niseko and Hakuba Happo-One. The game opens on a list of them with a small map of each; after that it opens on your resort, and "Choose from the maps" in the ··· menu brings the list back.
- **Runs and lifts.** Runs follow the ground and are graded by how steep they really are. Drag lifts, chairlifts of several sizes, gondolas and larger ropeways, with mid stations, bubbles, heating and upgrades. Cross-country tracks on the gentle ground, set while the snow lies.
- **Weather, and a year that runs through.** Snow falls more up high, melts, is groomed, and is made by cannons where you lay them. Wind closes lifts, big snowfalls bring avalanches, and summer brings walkers, bikes and open huts.
- **People.** Skiers, snowboarders, cross-country skiers, walkers and bikers choose where to go, queue, eat, grumble and come back, or do not. They leave their tracks in the snow until new snow or a snowcat takes them. What a house says about its visitors is what happened: they are counted at its door.
- **Money.** Tickets and passes, huts and lodging, staff, loans, insurance and sponsors, with accounts by the year.
- **A village** with trades of its own, a valley road where cars come up in the morning, stop for people and park, and, if you call it, a council that has a say.
- **Animals.** Chamois on the heights, cows on the summer pastures, an eagle overhead. A herd runs from a skier who comes too near.
- **Light.** Sunrise, the evening glow on the peaks, night skiing under lamps.
- **Sound and music**, made in the browser as you play.

## What it needs

A recent browser on a computer. The picture is drawn with WebGPU where the browser has it, and with WebGL 2 where it does not. Phones work in landscape, but a large screen is the better way to play.

Your resorts are saved in your own browser. "Save and load" in the ··· menu also writes a resort to a file that can be carried to another browser or computer.

At snowglow.foo and on itch.io the game counts that it was played, for how many minutes and from which country, without knowing who you are. "Count my play time" in the ··· menu switches that off. A copy of the game run from anywhere else sends nothing. What is sent and what is kept: `src/count.ts` and `tools/count/`.

## Running it yourself

```
pnpm install
pnpm dev
```

Then open http://localhost:5273. `pnpm build` makes the finished game in `dist/`; it runs from any folder of any web server.

The small maps of the first screen are files in `public/previews/`. They are made from the mountains themselves by `pnpm dlx tsx tools/maps/previews.ts`, and want making again when the mountains or what a resort begins with change (`--check` says whether they still match).

## The code

- `src/gen/`: the mountains, generated and real, the village's site, trees and rocks.
- `src/sim/`: the resort and all that happens on it: runs, lifts, buildings, people, weather, money.
- `src/game/`: the session that ties the simulation together and saves it, and the tools that build.
- `src/render/`: everything drawn, with three.js.
- `src/ui/` and `src/audio/`: the panels, and the sound and music.
- `tools/checks/`: scripts that run the simulation without the picture.
- `tools/maps/`: makes the map file of a real place from open elevation data, and the small maps of the first screen.
- `tools/perf/`: measures what the picture costs.
- `desktop/`: runs the game in a window of its own on a Mac (`pnpm desktop`). No installer is published.

## Credits

The ground of the real places is made from open elevation data of the Slovenian Environment Agency, the Istituto Nazionale di Geofisica e Vulcanologia (TINITALY), the Autonomous Province of Bolzano, the U.S. Geological Survey, the Geospatial Information Authority of Japan, and the Copernicus programme. The credits in full, in the wording each source asks for, are in [public/credits.txt](public/credits.txt); the game shows them at the foot of its menu.

The picture is drawn with three.js (MIT licence). The erosion of the generated mountains follows Sebastian Lague's Hydraulic-Erosion (MIT licence), which implements the method of Hans Theobald Beyer's thesis. Both are credited in the same file.

The real places are named as places. The game is not connected with any resort, lift company or agency, and none of them has endorsed it. The villages, lifts and runs on a real place are the game's own.

## Licence

Snowglow is free software: you may pass it on and change it under the terms of the GNU General Public License, version 3 or, at your choice, any later version. It comes without any warranty. The licence is in [LICENSE](LICENSE).

The map files in `public/maps/` are made from other people's data and stay under the terms of their sources, as [public/credits.txt](public/credits.txt) says.

Copyright © 2026 the Snowglow authors.
