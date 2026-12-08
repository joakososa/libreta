// Generates the SQL of the artifact import (docs/migrations/0001-libreta-artifact.md).
//   npm run import:artifact -- <export.json> <projects.md> <out.sql>
// The inputs and the output hold real data: keep them in the private context repo, never in this one.

import { readFileSync, writeFileSync } from "node:fs";
import { buildImport, ImportError, type ArtifactItem } from "./transform";

const [exportPath, projectsPath, outPath] = process.argv.slice(2);
if (!exportPath || !projectsPath || !outPath) {
  console.error("Usage: npm run import:artifact -- <export.json> <projects.md> <out.sql>");
  process.exit(2);
}

const exported = JSON.parse(readFileSync(exportPath, "utf8")) as { items: ArtifactItem[] };
try {
  const plan = await buildImport(exported.items, readFileSync(projectsPath, "utf8"), new Date());
  writeFileSync(outPath, plan.statements.map((s) => `${s};\n`).join(""));
  console.log(`Wrote ${plan.statements.length} statements to ${outPath}`);
  console.log(`Projects: ${plan.projects.length}. Cards: ${plan.cards.length}.`);
  console.log("Expected cards per state:");
  for (const [state, n] of Object.entries(plan.expected)) console.log(`  ${state}: ${n}`);
  console.log(`Check after the run:\n  ${plan.checkSql}`);
} catch (error) {
  if (!(error instanceof ImportError)) throw error;
  console.error(`Import stopped, nothing written: ${error.message}`);
  process.exit(1);
}
