import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { finalizePaidOrder, recordPaymentIssue, PermanentFinalizeError } from "@/src/lib/orders";

/**
 * Paystack webhook — the reliable, server-side way to finalize a paid order.
 * Fires even if the customer closes the tab before the success page loads.
 *
 * Configure in Paystack dashboard → Settings → API Keys & Webhooks:
 *   Webhook URL: https://YOUR_DOMAIN/api/paystack/webhook
 *
 * Security: every payload is signed with HMAC-SHA512 using your secret key.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return NextResponse.json({ ok: false }, { status: 500 });

  // Must verify against the RAW body, not re-stringified JSON.
  const raw = await req.text();
  const signature = req.headers.get("x-paystack-signature") || "";
  const expected = crypto.createHmac("sha512", secret).update(raw).digest("hex");
  if (expected !== signature) {
    return NextResponse.json({ ok: false, error: "invalid signature" }, { status: 401 });
  }

  let event: Record<string, unknown>;
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  // Acknowledge anything we don't act on (Paystack only needs a 200).
  if (event?.event !== "charge.success") {
    return NextResponse.json({ ok: true, ignored: event?.event ?? null });
  }

  const data = (event.data ?? {}) as { reference?: string; amount?: number };
  if (!data.reference) {
    return NextResponse.json({ ok: true, skipped: "missing reference" });
  }

  try {
    await finalizePaidOrder({ reference: data.reference, paidAmountKobo: data.amount ?? 0 });
  } catch (err) {
    if (err instanceof PermanentFinalizeError) {
      // Will never succeed on retry — acknowledge so Paystack stops, but
      // flag it for a human instead of silently dropping a captured payment.
      await recordPaymentIssue(data.reference, err.message, { amount: data.amount });
      return NextResponse.json({ ok: true, issue: err.message });
    }
    // Unknown/transient failure (DB hiccup, etc.) — ask Paystack to retry.
    console.error("Webhook finalize error:", err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
