// Cloud bucket storage (Cloudflare R2): never overwrites, safe keys only, clear errors.
import { describe, it, expect, vi, beforeEach } from "vitest";

const sent: { name: string; input: Record<string, unknown> }[] = [];
let nextError: unknown = null;
const stored = new Map<string, Buffer>();

vi.mock("@aws-sdk/client-s3", () => {
  class Cmd {
    constructor(public input: Record<string, unknown>) {}
  }
  class PutObjectCommand extends Cmd {}
  class GetObjectCommand extends Cmd {}
  class DeleteObjectCommand extends Cmd {}
  class S3Client {
    constructor(public cfg: unknown) {}
    async send(cmd: Cmd) {
      sent.push({ name: cmd.constructor.name, input: cmd.input });
      if (nextError) {
        const e = nextError;
        nextError = null;
        throw e;
      }
      const key = String(cmd.input.Key);
      if (cmd instanceof PutObjectCommand) stored.set(key, cmd.input.Body as Buffer);
      if (cmd instanceof GetObjectCommand) return { Body: { transformToByteArray: async () => new Uint8Array(stored.get(key)!) } };
      if (cmd instanceof DeleteObjectCommand) stored.delete(key);
      return {};
    }
  }
  return { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand };
});

async function freshStorage() {
  vi.resetModules();
  process.env.STORAGE_DRIVER = "r2";
  process.env.S3_ENDPOINT = "https://acct.r2.cloudflarestorage.com";
  process.env.S3_BUCKET = "vyora-files";
  process.env.S3_ACCESS_KEY_ID = "id";
  process.env.S3_SECRET_ACCESS_KEY = "secret";
  return (await import("@/lib/storage")).getStorage();
}

describe("R2 bucket storage", () => {
  beforeEach(() => {
    sent.length = 0;
    stored.clear();
    nextError = null;
  });

  it("stores, reads back and removes a file in the configured bucket", async () => {
    const s = await freshStorage();
    await s.put("2026/12/fil_abc", Buffer.from("%PDF-1.4 hello"));
    expect(sent[0].input).toMatchObject({ Bucket: "vyora-files", Key: "2026/12/fil_abc", IfNoneMatch: "*" });
    expect((await s.get("2026/12/fil_abc")).toString()).toBe("%PDF-1.4 hello");
    await s.remove("2026/12/fil_abc");
    expect(stored.size).toBe(0);
  });

  it("an existing file is never replaced (EEXIST, as on disk)", async () => {
    const s = await freshStorage();
    nextError = Object.assign(new Error("PreconditionFailed"), { $metadata: { httpStatusCode: 412 } });
    await expect(s.put("2026/12/fil_abc", Buffer.from("x"))).rejects.toThrow(/EEXIST/);
  });

  it("a missing file gives ENOENT", async () => {
    const s = await freshStorage();
    nextError = Object.assign(new Error("not found"), { name: "NoSuchKey" });
    await expect(s.get("2026/12/nope")).rejects.toThrow(/ENOENT/);
  });

  it("refuses unsafe keys", async () => {
    const s = await freshStorage();
    await expect(s.put("../etc/passwd", Buffer.from("x"))).rejects.toThrow(/Invalid storage key/);
    expect(sent).toHaveLength(0);
  });

  it("names the missing settings", async () => {
    vi.resetModules();
    process.env.STORAGE_DRIVER = "r2";
    delete process.env.S3_BUCKET;
    const { getStorage } = await import("@/lib/storage");
    expect(() => getStorage()).toThrow(/S3_BUCKET/);
  });
});
