import { describe, expect, it } from "vitest";
import { unzip } from "@/test/unzip";
import { createZip } from "../zip";

describe("zip", () => {
  it("writes deflated UTF-8 entries that read back identical", () => {
    const zip = createZip([
      { name: "données.json", data: Buffer.from('{"prénom":"Alix"}') },
      { name: "documents/résumé.txt", data: Buffer.from("x".repeat(5000)) },
    ]);
    expect(zip.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    const files = unzip(zip);
    expect(files.get("données.json")?.toString("utf8")).toBe('{"prénom":"Alix"}');
    expect(files.get("documents/résumé.txt")?.toString("utf8")).toBe("x".repeat(5000));
    expect(zip.length).toBeLessThan(1000);
  });
});
