import assert from "node:assert/strict";
import { PaperCloth } from "../lib/paper-cloth-physics.ts";
import { intersections } from "./paper-intersections.mjs";

// Distinguish a visible overlap (desirable) from triangles crossing in 3D.
const corner = (x, y, z) => ({ u: .92, v: .94, x, y, z });
const shake = i => corner(160 + 380 * Math.cos(i * .38), 50 + 540 * Math.sin(i * .31), 280);
const paths = {
  normal: () => ({ u: .35, v: .65, x: 120, y: 190, z: 160 }),
  peel: () => corner(300, 190, 220),
  high: () => corner(150, -80, 280),
  loop: i => corner(190 + 220 * Math.cos(i * .18), 110 + 230 * Math.sin(i * .18), 240 + 30 * Math.cos(i * .18)),
  toss: i => corner(i % 16 < 8 ? -175 : 435, 40, 260),
  shake,
  long: shake,
  press: () => ({ u: .3, v: .72, x: 25, y: 18, z: 10 }),
};

for (const [name, path] of Object.entries(paths)) {
  const height = name === "long" ? 860 : 430;
  const cloth = new PaperCloth(320, height, 16, Math.min(36, Math.round(height / 19)));
  let curled = false;
  for (let frame = 0; frame < 120; frame++) {
    cloth.hold(path(frame));
    cloth.step(1 / 60);
    if (frame % 8 === 7) {
      assert.equal(intersections(cloth, 1), 0, `${name}: crossing during drag at frame ${frame}`);
      const stride = cloth.columns + 1;
      curled ||= cloth.nodes.some((p, i) => i >= stride && p.y < cloth.nodes[i - stride].y);
    }
  }
  if (name === "high") assert.ok(curled, "a high pull must still be able to turn the paper over");
  cloth.release();
  for (let frame = 0; frame < 720 && !cloth.settled; frame++) cloth.step(1 / 60);
  assert.ok(cloth.settled, `${name}: sheet remained tangled after release`);
  console.log(`PASS ${name}: 15 drag samples and recovery`);
}
