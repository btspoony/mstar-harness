import { describe, expect, test } from "bun:test";
import { resolveSessionLocale, type KeyValueStorage } from "./locale";

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

describe("R3: session locale override", () => {
  test("explicit server zh or en wins over saved preference and browser language", () => {
    const savedZh = memoryStorage({ "mstar-view-locale": "zh" });
    const savedEn = memoryStorage({ "mstar-view-locale": "en" });

    expect(resolveSessionLocale("en", savedZh, "zh-CN")).toBe("en");
    expect(resolveSessionLocale("zh", savedEn, "en-US")).toBe("zh");
    expect(resolveSessionLocale("en", memoryStorage(), "zh-TW")).toBe("en");
    expect(resolveSessionLocale("zh", memoryStorage(), "en-GB")).toBe("zh");
  });

  test("auto keeps the saved preference first and otherwise uses browser detection", () => {
    expect(resolveSessionLocale("auto", memoryStorage({ "mstar-view-locale": "en" }), "zh-CN")).toBe("en");
    expect(resolveSessionLocale("auto", memoryStorage({ "mstar-view-locale": "zh" }), "en-US")).toBe("zh");
    expect(resolveSessionLocale("auto", memoryStorage(), "zh-CN")).toBe("zh");
    expect(resolveSessionLocale("auto", memoryStorage(), "en-US")).toBe("en");
    expect(resolveSessionLocale(undefined, memoryStorage({ "mstar-view-locale": "zh" }), "en-US")).toBe("zh");
    expect(resolveSessionLocale("bogus", memoryStorage(), "zh-TW")).toBe("zh");
  });
});
