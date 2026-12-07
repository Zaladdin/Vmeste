import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { joinCities } from "./cities";
import { CitiesChangedError, createAccountStorage } from "./storage";

describe("city directory storage", () => {
  it("stores joins and rejects a stale revision", async () => {
    const storage = createAccountStorage(crypto.randomUUID());
    const empty = await storage.loadCityDirectory();
    expect(empty.revision).toBe(0);
    const saved = await storage.changeCityDirectory(0, (dir) =>
      joinCities(dir, ["Шеки", "Sheki"], "Шеки", 1),
    );
    expect(saved.revision).toBe(1);
    expect((await storage.loadCityDirectory()).groups).toHaveLength(1);
    await expect(
      storage.changeCityDirectory(0, (dir) => dir),
    ).rejects.toBeInstanceOf(CitiesChangedError);
  });
});
