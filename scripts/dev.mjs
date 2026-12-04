// Starts the engine (as a demo, unless other flags are given) and the pages
// side by side. Open http://127.0.0.1:4748.
import { spawn } from "node:child_process";

const flags = process.argv.slice(2);
const engineFlags = flags.length > 0 ? flags : ["--demo"];
const run = (command, args) => spawn(command, args, { stdio: "inherit", shell: process.platform === "win32" });

const children = [
  run("npx", ["tsx", "watch", "src/cli/main.ts", ...engineFlags, "--no-open", "--port", "4747"]),
  run("npx", ["vite"]),
];

const stop = () => {
  for (const child of children) child.kill();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const child of children) child.on("exit", stop);
