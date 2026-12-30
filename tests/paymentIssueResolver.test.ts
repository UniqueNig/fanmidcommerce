import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  findById: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({ connectDB: vi.fn() }));
vi.mock("@/src/models/PaymentIssue", () => ({
  default: { find: mocks.find, findById: mocks.findById },
}));

const { paymentIssueResolvers } = await import("@/src/graphql/resolvers/paymentIssueResolver");

const ADMIN_CTX = { user: { id: "admin1", role: "admin" }, ip: "1.2.3.4" };
const CUSTOMER_CTX = { user: { id: "u1", role: "user" }, ip: "1.2.3.4" };

function makeIssue(overrides: Record<string, unknown> = {}) {
  return {
    _id: { toString: () => "i1" },
    reference: "FANMID-1",
    reason: "No matching locked checkout session",
    details: { amount: 5000 },
    resolved: false,
    createdAt: new Date("2026-01-01"),
    save: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("paymentIssues query", () => {
  it("rejects a non-admin caller", async () => {
    await expect(
      paymentIssueResolvers.Query.paymentIssues(null, {}, CUSTOMER_CTX),
    ).rejects.toThrow(/unauthorized/i);
    expect(mocks.find).not.toHaveBeenCalled();
  });

  it("lists payment issues for an admin, newest first", async () => {
    const sort = vi.fn().mockResolvedValue([makeIssue()]);
    mocks.find.mockReturnValue({ sort });
    const result = await paymentIssueResolvers.Query.paymentIssues(null, {}, ADMIN_CTX);
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(result).toHaveLength(1);
    expect(result[0].reference).toBe("FANMID-1");
    expect(result[0].resolved).toBe(false);
  });
});

describe("resolvePaymentIssue mutation", () => {
  it("rejects a non-admin caller", async () => {
    await expect(
      paymentIssueResolvers.Mutation.resolvePaymentIssue(null, { id: "i1" }, CUSTOMER_CTX),
    ).rejects.toThrow(/unauthorized/i);
    expect(mocks.findById).not.toHaveBeenCalled();
  });

  it("marks the issue resolved", async () => {
    const issue = makeIssue({ resolved: false });
    mocks.findById.mockResolvedValue(issue);
    const result = await paymentIssueResolvers.Mutation.resolvePaymentIssue(
      null,
      { id: "i1" },
      ADMIN_CTX,
    );
    expect(issue.resolved).toBe(true);
    expect(issue.save).toHaveBeenCalledTimes(1);
    expect(result.resolved).toBe(true);
  });

  it("throws when the issue doesn't exist", async () => {
    mocks.findById.mockResolvedValue(null);
    await expect(
      paymentIssueResolvers.Mutation.resolvePaymentIssue(null, { id: "missing" }, ADMIN_CTX),
    ).rejects.toThrow(/not found/i);
  });
});
