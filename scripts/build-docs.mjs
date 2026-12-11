import { spawnSync } from "node:child_process";

const args = ["-m", "zensical", "build", "--clean", "--strict"];
const commands = process.platform === "win32" ? ["py", "python"] : ["python3", "python"];

for (const command of commands) {
	const result = spawnSync(command, args, { stdio: "inherit" });
	if (result.error?.code === "ENOENT") continue;
	if (result.error) throw result.error;
	process.exit(result.status ?? 1);
}

console.error("Could not find Python. Install Python 3 and the dependencies in requirements-docs.txt.");
process.exit(1);
