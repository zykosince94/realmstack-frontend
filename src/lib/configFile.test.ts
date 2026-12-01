import { describe, expect, it } from "vitest";
import type { Config } from "../api/types";
import { configFileFormat, definitionCount, emptyConfig, exportConfiguration, parseConfigurationFile } from "./config";

describe("configuration files", () => {
  const config = { ...emptyConfig(), items: [{ key: "sword", name: "Sword", category: "", stackable: false, max_stack: 1, metadata: {} }], progression: [100] } as Config;

  it("wraps an export with its source and round-trips through import", () => {
    const file = exportConfiguration(config, { project: "Star Forge", slug: "star-forge", environment: "development", version: 4 }, new Date("2027-01-02T03:04:05Z"));
    expect(file).toMatchObject({ format: configFileFormat, version: 1, exported_at: "2027-01-02T03:04:05.000Z", source: { configuration_version: 4 } });
    expect(parseConfigurationFile(JSON.stringify(file))).toEqual(config);
  });

  it("accepts a complete bare configuration", () => {
    expect(parseConfigurationFile(JSON.stringify(config))).toEqual(config);
    expect(definitionCount(config)).toBe(2);
  });

  it("refuses partial documents instead of empty-filling omitted collections", () => {
    for (const key of ["items", "currencies", "progression", "leaderboards", "stats", "achievements", "quests"]) {
      const incomplete = Object.fromEntries(Object.entries(emptyConfig()).filter(([name]) => name !== key));
      expect(() => parseConfigurationFile(JSON.stringify(incomplete))).toThrow(`"${key}"`);
    }
  });

  it("explains what is wrong with a file that is not a configuration", () => {
    expect(() => parseConfigurationFile("{nope")).toThrow("not valid JSON");
    expect(() => parseConfigurationFile("[]")).toThrow("does not contain");
    expect(() => parseConfigurationFile(JSON.stringify({ format: "other" }))).toThrow("not a RealmStack configuration export");
    expect(() => parseConfigurationFile(JSON.stringify({ format: configFileFormat, version: 2, config }))).toThrow("newer RealmStack");
    expect(() => parseConfigurationFile(JSON.stringify({ format: configFileFormat, version: 1 }))).toThrow("no configuration");
    expect(() => parseConfigurationFile(JSON.stringify({ items: [] }))).toThrow("\"currencies\"");
    expect(() => parseConfigurationFile(JSON.stringify({ items: [], currencies: [], progression: [], leaderboards: [], stats: [], achievements: [], quests: {} }))).toThrow("The configuration needs a \"quests\" list");
  });
});
