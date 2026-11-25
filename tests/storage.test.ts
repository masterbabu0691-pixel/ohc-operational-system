import { afterAll, describe, expect, it } from "vitest";
import os from "os";
import path from "path";
import { promises as fs } from "fs";

const dir = path.join(os.tmpdir(), `vyora-storage-test-${process.pid}`);
process.env.STORAGE_DRIVER = "local";
process.env.LOCAL_STORAGE_DIR = dir;

import { detectFileType, getStorage, safeDownloadName, sha256Hex, storageKeyFor } from "@/lib/storage";

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const pad = (b: number[]) => Buffer.concat([Buffer.from(b), Buffer.alloc(16)]);

describe("file type is detected from content, not the file name", () => {
  it("accepts PDF, JPEG, PNG, WEBP", () => {
    expect(detectFileType(Buffer.from("%PDF-1.7\n%âãÏÓ\n1 0 obj"))?.mime).toBe("application/pdf");
    expect(detectFileType(pad([0xff, 0xd8, 0xff, 0xe0]))?.mime).toBe("image/jpeg");
    expect(detectFileType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.mime).toBe("image/png");
    expect(detectFileType(Buffer.from("RIFF\x00\x00\x00\x00WEBPVP8 "))?.mime).toBe("image/webp");
  });
  it("rejects executables, HTML and scripts even if renamed", () => {
    expect(detectFileType(pad([0x4d, 0x5a, 0x90, 0x00]))).toBeNull(); // Windows .exe
    expect(detectFileType(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
    expect(detectFileType(Buffer.from("#!/bin/sh\nrm -rf /tmp/x"))).toBeNull();
  });
});

describe("storage keys and names", () => {
  it("keys contain only year/month/id", () => {
    expect(storageKeyFor("fil_abc123", new Date("2026-11-25T10:00:00Z"))).toBe("2026/11/fil_abc123");
  });
  it("download names are sanitised for headers", () => {
    expect(safeDownloadName('x"; rm -rf /.pdf')).not.toContain('"');
    expect(safeDownloadName("")).toBe("file");
  });
  it("sha256 is stable", () => {
    expect(sha256Hex(Buffer.from("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("local disk storage", () => {
  it("stores and reads back bytes", async () => {
    const s = getStorage();
    await s.put("2026/11/fil_roundtrip", Buffer.from("hello"));
    expect((await s.get("2026/11/fil_roundtrip")).toString()).toBe("hello");
  });
  it("never overwrites an existing stored file", async () => {
    await expect(getStorage().put("2026/11/fil_roundtrip", Buffer.from("other"))).rejects.toThrow();
  });
  it("refuses path traversal outside the storage folder", async () => {
    await expect(getStorage().put("../outside", Buffer.from("x"))).rejects.toThrow("Invalid storage key");
    await expect(getStorage().get("2026/../../etc/passwd")).rejects.toThrow("Invalid storage key");
  });
});
