// Temporary development loader (replaced by tool.js in Task 6).
import { createScene } from "./scene.js";
import { polylineFromGeometry } from "./geo.js";
import { Traffic } from "./traffic.js";
import { ttFromSpeed } from "./flow-math.js";

const stage = await createScene(document.getElementById("stage"));
const story = await (await fetch("/static/assets/story.json")).json();
const polys = {
  S: polylineFromGeometry(story.dirs.S.geometry, 0.6),
  N: polylineFromGeometry(story.dirs.N.geometry, 0.6),
};
const traffic = new Traffic(stage, polys);
function setTime(i) {
  for (const dir of ["S", "N"]) {
    const g = story.dirs[dir].geometry;
    traffic.setFlow(dir, g.map((s, k) => {
      const km = Math.abs(s.km_to - s.km_from), sp = story.speed[dir][i][k];
      return { ttMin: ttFromSpeed(km, sp), veh5: story.veh5[dir][i][k], speedKmh: sp, predicted: false };
    }));
  }
}
setTime(32);
Object.assign(window, { stage, traffic, story, setTime });
