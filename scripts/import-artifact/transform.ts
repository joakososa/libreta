// Import from the Libreta artifact (docs/migrations/0001-libreta-artifact.md). Not implemented yet.
import type { Card, CardState } from "../../src/cards";
import type { Project } from "../../src/projects";

export interface ArtifactItem {
  id: string;
  texto: string;
  estado: string;
  creado: string;
  actualizado: string;
  [field: string]: unknown;
}

export interface ImportPlan {
  cards: Card[];
  projects: Project[];
  statements: string[];
  expected: Record<CardState, number>;
  checkSql: string;
}

export class ImportError extends Error {}
export const NAMESPACE = "00000000-0000-0000-0000-000000000000";
export async function uuidV5(_name: string, _namespace: string): Promise<string> {
  throw new Error("not implemented");
}
export async function buildImport(_items: ArtifactItem[], _projectsMd: string, _now: Date): Promise<ImportPlan> {
  throw new Error("not implemented");
}
