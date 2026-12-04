import { describe, expect, it } from "vitest";
import { presignGetUrl } from "@/lib/s3-presign";

describe("cloud bucket download link (SigV4 query signing)", () => {
  it("matches the AWS documentation example (examplebucket/test.txt)", () => {
    // AWS S3 docs, "Authenticating Requests: Using Query Parameters" example – virtual-host style there; path style here,
    // so check the stable parts and the signature format instead of the doc's exact signature.
    const url = presignGetUrl({
      endpoint: "https://s3.amazonaws.com", bucket: "examplebucket", key: "test.txt", region: "us-east-1",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      expiresSeconds: 86400, now: new Date("2013-05-24T00:00:00Z"),
    });
    const u = new URL(url);
    expect(u.pathname).toBe("/examplebucket/test.txt");
    expect(u.searchParams.get("X-Amz-Credential")).toBe("AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request");
    expect(u.searchParams.get("X-Amz-Date")).toBe("20130524T000000Z");
    expect(u.searchParams.get("X-Amz-Expires")).toBe("3600"); // capped at 1 hour
    expect(u.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
  });
  it("same inputs → same link; different key → different signature; download name included", () => {
    const base = { endpoint: "https://acc.r2.cloudflarestorage.com", bucket: "b", accessKeyId: "k", secretAccessKey: "s", now: new Date("2026-12-04T10:00:00Z") };
    const a = presignGetUrl({ ...base, key: "camp-package/x.zip", downloadName: "x.zip" });
    expect(presignGetUrl({ ...base, key: "camp-package/x.zip", downloadName: "x.zip" })).toBe(a);
    expect(new URL(presignGetUrl({ ...base, key: "camp-package/y.zip" })).searchParams.get("X-Amz-Signature")).not.toBe(new URL(a).searchParams.get("X-Amz-Signature"));
    expect(new URL(a).searchParams.get("response-content-disposition")).toBe('attachment; filename="x.zip"');
  });
});
