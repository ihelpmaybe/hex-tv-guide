// Lab smoke loop. Production sheet/Pages untouched.
//   node lab/loop.mjs
import { spawn } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(root, "..");
const rounds = Number(process.env.LAB_ROUNDS || 3);

function run(label, args) {
  return new Promise((resolve) => {
    console.log("\n=== " + label + " ===");
    const child = spawn(process.execPath, args, { cwd: repo, stdio: "inherit" });
    child.on("exit", (code) => resolve(code || 0));
  });
}

let failed = 0;
for (let round = 1; round <= rounds; round++) {
  console.log("\n######## LAB LOOP " + round + "/" + rounds + " ########");
  const steps = [
    ["lab", ["lab/run-lab.mjs"]],
    ["smoke", ["smoke.mjs"]],
    ["sim", ["sim.mjs"]],
  ];
  for (const [label, args] of steps) {
    const code = await run(label + " r" + round, args);
    if (code !== 0) {
      console.error("LOOP FAIL at " + label + " round " + round);
      failed += 1;
      break;
    }
  }
  if (failed) continue;
  // Cool down so YouTube stops rate-limiting after the lab hammer.
  console.log("cooling 20s before live-smoke…");
  await new Promise((r) => setTimeout(r, 20_000));
  let liveCode = await run("live-smoke r" + round, ["live-smoke.mjs"]);
  if (liveCode !== 0) {
    console.log("live-smoke miss — retry after 45s cool-down");
    await new Promise((r) => setTimeout(r, 45_000));
    liveCode = await run("live-smoke-retry r" + round, ["live-smoke.mjs"]);
  }
  if (liveCode !== 0) {
    console.error("LOOP FAIL at live-smoke round " + round);
    failed += 1;
  }
}

if (failed) {
  console.error("LAB LOOP FAILED rounds_with_fail=" + failed);
  process.exit(1);
}
console.log("LAB LOOP PASSED " + rounds + " full rounds");
