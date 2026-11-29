// Memory of N idle hosts: RSS, PSS (shared pages split) and private (USS), per host and total.
//   HERDR_CHAT_TEST_HOST=dist/.../host/main.js node tests/bench/hosts.ts 1 3 5
import { readFileSync } from "node:fs";
import { idle } from "../host/harness.ts";
import { startClaude } from "../fake-claude/host.ts";

const kb = (pid: number) => {
  const t = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
  const g = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(t)?.[1] ?? 0);
  return { rss: g("Rss"), pss: g("Pss"), uss: g("Private_Clean") + g("Private_Dirty") };
};
for (const n of process.argv.slice(2).map(Number)) {
  const hs = [];
  for (let i = 0; i < n; i++) hs.push(await startClaude({ name: `mem-${n}-${i}`, args: ["--model", "haiku"] }));
  await Promise.all(hs.map((h) => h.client.waitFor(idle, 20_000, "started")));
  await new Promise((r) => setTimeout(r, 8000));
  const m = hs.map((h) => kb(h.proc.pid!));
  const sum = (k: "rss" | "pss" | "uss") => Math.round(m.reduce((a, x) => a + x[k], 0) / 1024);
  console.log(`${n} hosts: RSS ${sum("rss")} MB, PSS ${sum("pss")} MB, private ${sum("uss")} MB  (per host: PSS ${Math.round(sum("pss") / n)}, private ${Math.round(sum("uss") / n)})`);
  await Promise.all(hs.map((h) => h.stop()));
}
