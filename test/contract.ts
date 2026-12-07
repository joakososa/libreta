// The API contract (docs/openapi.yaml, ADR-0014) checked on every test call: each /api response must be one the
// contract lists for that method, path and status, and its body must match the listed schema. Any route the
// contract does not list must answer 404 with an Error body.

import { Validator, type Schema } from "@cfworker/json-schema";
import { parse } from "yaml";
import source from "../docs/openapi.yaml?raw";

type Json = Record<string, unknown>;

// OpenAPI 3.1 schemas are JSON Schema 2020-12; the validator resolves refs inside $defs, so components move there.
const openapi = JSON.parse(JSON.stringify(parse(source)).replaceAll("#/components/schemas/", "#/$defs/")) as {
  paths: Record<string, Record<string, { responses: Record<string, Json> }>>;
  components: { schemas: Record<string, Schema>; responses: Record<string, Json> };
};

const routes = Object.entries(openapi.paths).map(([template, item]) => ({
  match: new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`),
  template,
  item,
}));

function responseSchema(method: string, path: string, status: number): Schema {
  const route = routes.find((r) => r.match.test(path));
  const operation = route?.item[method.toLowerCase()];
  if (!route || !operation) {
    if (status !== 404) throw new Error(`Contract: ${method} ${path} is not in docs/openapi.yaml, so it must answer 404 (got ${status})`);
    return { $ref: "#/$defs/Error" };
  }
  let response = operation.responses[String(status)];
  if (!response) {
    throw new Error(`Contract: ${method} ${route.template} does not list status ${status} in docs/openapi.yaml`);
  }
  const ref = response.$ref as string | undefined;
  if (ref) response = openapi.components.responses[ref.split("/").pop()!]!;
  return (response.content as Json)["application/json"] ? ((response.content as Json)["application/json"] as Json).schema as Schema : {};
}

/** Throws when the response is not one the contract allows. */
export function checkContract(method: string, url: string, status: number, body: unknown) {
  const path = new URL(url, "https://x").pathname;
  if (!path.startsWith("/api/")) return;
  const schema = { ...responseSchema(method, path, status), $defs: openapi.components.schemas } as Schema;
  const result = new Validator(schema, "2020-12", false).validate(body);
  if (!result.valid) {
    const errors = result.errors.map((e) => `${e.instanceLocation}: ${e.error}`).join("; ");
    throw new Error(`Contract: ${method} ${path} → ${status} does not match docs/openapi.yaml: ${errors}`);
  }
}
