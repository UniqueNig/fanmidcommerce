import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  userFindById: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({ connectDB: vi.fn() }));
vi.mock("@/src/models/User", () => ({ default: { findById: mocks.userFindById } }));
vi.mock("@/src/graphql", () => ({ resolvers: {}, typeDefs: "type Query { _: Boolean }" }));

const { buildContext } = await import("@/app/api/graphql/route");

const SECRET = "test-jwt-secret";

function chainableUser(result: unknown) {
  return { select: () => ({ lean: () => Promise.resolve(result) }) };
}

function requestWithCookie(token: string) {
  return new NextRequest("http://localhost/api/graphql", {
    headers: { cookie: `user_token=${token}` },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.JWT_SECRET = SECRET;
});

describe("GraphQL context — token/status checks", () => {
  it("returns no user when no token is present", async () => {
    const ctx = await buildContext(new NextRequest("http://localhost/api/graphql"));
    expect(ctx.user).toBeNull();
  });

  it("accepts a normal session token for an active user", async () => {
    mocks.userFindById.mockReturnValue(chainableUser({ status: "Active" }));
    const token = jwt.sign({ id: "u1", role: "user" }, SECRET);
    const ctx = await buildContext(requestWithCookie(token));
    expect(ctx.user).toMatchObject({ id: "u1", role: "user" });
  });

  it("rejects a password-reset-purpose token used as a session token", async () => {
    const resetToken = jwt.sign({ id: "u1", purpose: "reset" }, SECRET);
    const ctx = await buildContext(requestWithCookie(resetToken));
    expect(ctx.user).toBeNull();
    // Must never even reach the DB — the purpose check short-circuits first.
    expect(mocks.userFindById).not.toHaveBeenCalled();
  });

  it("rejects a valid token for a user who has since been deactivated", async () => {
    mocks.userFindById.mockReturnValue(chainableUser({ status: "Inactive" }));
    const token = jwt.sign({ id: "u1", role: "user" }, SECRET);
    const ctx = await buildContext(requestWithCookie(token));
    expect(ctx.user).toBeNull();
  });

  it("rejects a token for a user who no longer exists", async () => {
    mocks.userFindById.mockReturnValue(chainableUser(null));
    const token = jwt.sign({ id: "u1", role: "user" }, SECRET);
    const ctx = await buildContext(requestWithCookie(token));
    expect(ctx.user).toBeNull();
  });
});
