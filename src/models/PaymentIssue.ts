import mongoose from "mongoose";

// A payment that was actually captured by Paystack but could not be turned
// into an order automatically (e.g. no matching locked checkout session, or
// an amount mismatch). Kept for admin review — never silently dropped.
const paymentIssueSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true },
    reason: { type: String, required: true },
    details: { type: mongoose.Schema.Types.Mixed },
    resolved: { type: Boolean, default: false },
  },
  { timestamps: true },
);

const paymentIssueModel =
  mongoose.models["fanmidcommerce-payment-issues"] ||
  mongoose.model("fanmidcommerce-payment-issues", paymentIssueSchema);

export default paymentIssueModel;
