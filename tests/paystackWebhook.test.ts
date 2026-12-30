import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "crypto";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  finalizePaidOrder: vi.fn(),
}));

vi.mock("@/src/lib/orders", () => ({
  finalizePaidOrder: mocks.finalizePaidOrder,
}));

const { POST } = await import("@/app/api/paystack/webhook/route");

const SECRET = "test-paystack-secret";

function sign(rawBody: string) {
  return crypto.createHmac("sha512", SECRET).update(rawBody).digest("hex");
}

function makeRequest(rawBody: string, signature?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature !== undefined) headers["x-paystack-signature"] = signature;
  return new NextRequest("http://localhost/api/paystack/webhook", {
    method: "POST",
    headers,
    body: rawBody,
  });
}

const chargeSuccessPayload = {
  event: "charge.success",
  data: {
    reference: "ref-123",
    amount: 500000,
    customer: { email: "buyer@test.com" },
    metadata: {
      cart_items: JSON.stringify([{ product: "p1", quantity: 2, size: "M" }]),
      name: "Buyer",
      email: "buyer@test.com",
      phone: "0800",
      address: "1 Road",
      city: "Lagos",
      state: "Lagos",
      shippingCost: 3000,
    },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PAYSTACK_SECRET_KEY = SECRET;
  mocks.finalizePaidOrder.mockResolvedValue({ order: { _id: "o1" }, created: true });
});

describe("Paystack webhook signature handling", () => {
  it("accepts a correctly signed charge.success payload and finalizes the order", async () => {
    const raw = JSON.stringify(chargeSuccessPayload);
    const res = await POST(makeRequest(raw, sign(raw)));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(mocks.finalizePaidOrder).toHaveBeenCalledTimes(1);
    expect(mocks.finalizePaidOrder).toHaveBeenCalledWith(
      expect.objectContaining({ reference: "ref-123", paidAmountKobo: 500000 }),
    );
  });

  it("rejects a payload with an invalid signature", async () => {
    const raw = JSON.stringify(chargeSuccessPayload);
    const res = await POST(makeRequest(raw, "0".repeat(128)));
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.ok).toBe(false);
    expect(mocks.finalizePaidOrder).not.toHaveBeenCalled();
  });

  it("rejects a payload with a missing signature header", async () => {
    const raw = JSON.stringify(chargeSuccessPayload);
    const res = await POST(makeRequest(raw)); // no signature header at all
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.ok).toBe(false);
    expect(mocks.finalizePaidOrder).not.toHaveBeenCalled();
  });

  it("acknowledges but ignores events other than charge.success", async () => {
    const payload = { event: "charge.failed", data: {} };
    const raw = JSON.stringify(payload);
    const res = await POST(makeRequest(raw, sign(raw)));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.ignored).toBe("charge.failed");
    expect(mocks.finalizePaidOrder).not.toHaveBeenCalled();
  });

  it("still returns 200 on a duplicate delivery of the same event (idempotent finalize)", async () => {
    // Simulates Paystack's at-least-once delivery: finalizePaidOrder's own
    // idempotency (unique index on paymentReference) would normally just
    // return created:false, but even if it throws, the webhook must not
    // surface an error to Paystack and trigger endless retries.
    mocks.finalizePaidOrder.mockRejectedValueOnce(new Error("duplicate"));
    const raw = JSON.stringify(chargeSuccessPayload);

    const res = await POST(makeRequest(raw, sign(raw)));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
  });
});
