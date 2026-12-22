import test from "node:test";
import assert from "node:assert/strict";
import {
  POCKY_TOOLS,
  findPockyTool,
  toGeminiFunctionDeclarations,
  toolsForDomain,
} from "../src/lib/pocky/ai/tools.ts";

/** Keys Gemini accepts in a function declaration schema. */
const GEMINI_SCHEMA_KEYS = new Set([
  "type",
  "title",
  "description",
  "nullable",
  "enum",
  "maxItems",
  "minItems",
  "properties",
  "required",
  "items",
  "minimum",
  "maximum",
  "anyOf",
  "propertyOrdering",
]);

function assertSupportedSchema(schema, path) {
  assert.ok(schema && typeof schema === "object" && !Array.isArray(schema), path);
  for (const [key, value] of Object.entries(schema)) {
    assert.ok(GEMINI_SCHEMA_KEYS.has(key), `${path}.${key} is not a Gemini schema key`);
    if (key === "properties") {
      for (const [name, child] of Object.entries(value)) {
        assertSupportedSchema(child, `${path}.properties.${name}`);
      }
    } else if (key === "items") {
      assertSupportedSchema(value, `${path}.items`);
    } else if (key === "anyOf") {
      value.forEach((branch, index) => assertSupportedSchema(branch, `${path}.anyOf[${index}]`));
    }
  }
}

test("declarations match the catalog exactly, in order, with no extra tools", () => {
  const declarations = toGeminiFunctionDeclarations(POCKY_TOOLS);
  assert.deepEqual(
    declarations.map((declaration) => declaration.name),
    POCKY_TOOLS.map((tool) => tool.name),
  );
  assert.equal(declarations.length, POCKY_TOOLS.length);
});

test("every declaration is a named, described function", () => {
  for (const declaration of toGeminiFunctionDeclarations(POCKY_TOOLS)) {
    assert.ok(declaration.name.length > 0);
    assert.ok(declaration.description.length > 10, declaration.name);
  }
});

test("parameter schemas stay inside the Gemini OpenAPI subset", () => {
  for (const declaration of toGeminiFunctionDeclarations(POCKY_TOOLS)) {
    if (!declaration.parameters) continue;
    assert.equal(declaration.parameters.type, "object", declaration.name);
    assertSupportedSchema(declaration.parameters, declaration.name);
    // The keys that made the API reject requests are gone.
    const json = JSON.stringify(declaration.parameters);
    for (const unsupported of ["$schema", "additionalProperties", "minLength", "maxLength", "pattern", "default"]) {
      assert.ok(!json.includes(`"${unsupported}"`), `${declaration.name} leaked ${unsupported}`);
    }
  }
});

test("no-argument tools declare no parameters at all", () => {
  for (const tool of POCKY_TOOLS) {
    if (tool.params.length > 0) continue;
    const declaration = toGeminiFunctionDeclarations([tool])[0];
    assert.equal(declaration.parameters, undefined, tool.name);
  }
});

test("period enum and bounded fields survive the conversion", () => {
  const declarations = toGeminiFunctionDeclarations(toolsForDomain("ledger"));
  const summary = declarations.find((entry) => entry.name === "getSpendingSummary");
  assert.ok(summary);
  assert.deepEqual(summary.parameters.properties.period.enum, [
    "this_month",
    "last_month",
    "this_year",
  ]);

  const search = declarations.find((entry) => entry.name === "searchTransactions");
  assert.ok(search);
  assert.equal(search.parameters.properties.query.type, "string");
  assert.equal(search.parameters.properties.limit.type, "integer");
  assert.equal(search.parameters.properties.limit.minimum, 1);
  // The JSON-safe cap is dropped: the tool clamps to 20 at runtime.
  assert.equal(search.parameters.properties.limit.maximum, undefined);
});

test("every declared parameter keeps its description through the conversion", () => {
  const missing = [];
  for (const declaration of toGeminiFunctionDeclarations(POCKY_TOOLS)) {
    for (const [name, property] of Object.entries(declaration.parameters?.properties ?? {})) {
      if (!property.description || property.description.length < 8) {
        missing.push(`${declaration.name}.${name}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("enum, default and range docs reach the model in the declarations", () => {
  const byName = new Map(
    toGeminiFunctionDeclarations(POCKY_TOOLS).map((entry) => [entry.name, entry]),
  );

  const period = byName.get("getSpendingSummary").parameters.properties.period;
  assert.match(period.description, /this_month/);
  assert.match(period.description, /last_month/);
  assert.match(period.description, /this_year/);

  const limit = byName.get("searchTransactions").parameters.properties.limit;
  assert.match(limit.description, /default 5/);
  assert.match(limit.description, /20/);

  const days = byName.get("getDueItems").parameters.properties.days;
  assert.match(days.description, /default 30/);
  assert.match(days.description, /90/);

  const currencies = byName.get("getExchangeRates").parameters.properties.currencies;
  assert.match(currencies.description, /ISO/);
  assert.match(currencies.items.description, /ISO/);

  const kind = byName.get("lookupAssetPrice").parameters.properties.kind;
  assert.match(kind.description, /crypto/);
  assert.match(kind.description, /etf/);

  const groupBy = byName.get("queryTransactions").parameters.properties.groupBy;
  assert.deepEqual(groupBy.enum, ["none", "category", "account", "month", "tag"]);
  const metric = byName.get("queryTransactions").parameters.properties.metric;
  assert.deepEqual(metric.enum, ["count", "sum", "avg", "max", "min"]);
});

test("required names follow the prompt registry, not the coercion internals", () => {
  const declarations = toGeminiFunctionDeclarations(POCKY_TOOLS);
  const byName = new Map(declarations.map((entry) => [entry.name, entry]));

  // Every arg of searchTransactions is optional (defaults apply).
  assert.equal(byName.get("searchTransactions").parameters.required, undefined);
  // queryTransactions genuinely requires a range; the rest is optional.
  assert.deepEqual(byName.get("queryTransactions").parameters.required, ["from", "to"]);
  // `days?` defaults to 30 even though the input schema needs a number.
  assert.equal(byName.get("getDueItems").parameters.required, undefined);
  // The keyword is genuinely required.
  assert.deepEqual(byName.get("getPurchaseInterval").parameters.required, ["keyword"]);
  // The lookup symbol is required; kind stays optional.
  assert.deepEqual(byName.get("lookupAssetPrice").parameters.required, ["symbol"]);
  assert.deepEqual(byName.get("lookupAssetPrice").parameters.properties.kind.enum, [
    "stock",
    "etf",
    "crypto",
  ]);
});

test("a plain definition resolves its schema from the catalog by name", () => {
  const catalog = findPockyTool("getExchangeRates");
  assert.ok(catalog);
  const declaration = toGeminiFunctionDeclarations([
    {
      name: "getExchangeRates",
      domain: catalog.domain,
      description: catalog.description,
      params: catalog.params,
    },
  ])[0];
  assert.equal(declaration.parameters.properties.currencies.type, "array");
  assert.equal(declaration.parameters.properties.currencies.items.type, "string");
  assert.equal(declaration.parameters.properties.currencies.maxItems, 10);
});

test("an unknown plain definition degrades to a no-parameter function", () => {
  const declaration = toGeminiFunctionDeclarations([
    { name: "notACatalogTool", domain: "general", description: "Unknown tool", params: [] },
  ])[0];
  assert.equal(declaration.name, "notACatalogTool");
  assert.equal(declaration.parameters, undefined);
});

test("declarations are pure: same input, same output, catalog untouched", () => {
  const first = JSON.stringify(toGeminiFunctionDeclarations(POCKY_TOOLS));
  const second = JSON.stringify(toGeminiFunctionDeclarations(POCKY_TOOLS));
  assert.equal(first, second);
  assert.equal(POCKY_TOOLS.length, 29);
});
