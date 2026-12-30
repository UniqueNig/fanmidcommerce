import { connectDB } from "@/src/lib/db";
import paymentIssueModel from "@/src/models/PaymentIssue";
import type { GraphqlContext } from "@/src/graphql/context";

function formatPaymentIssue(issue: {
  _id: { toString(): string };
  reference: string;
  reason: string;
  details?: unknown;
  resolved: boolean;
  createdAt: Date;
}) {
  return {
    id: issue._id.toString(),
    reference: issue.reference,
    reason: issue.reason,
    details: issue.details == null ? null : JSON.stringify(issue.details),
    resolved: issue.resolved,
    createdAt: new Date(issue.createdAt).toISOString(),
  };
}

export const paymentIssueResolvers = {
  Query: {
    paymentIssues: async (_: unknown, __: unknown, context: GraphqlContext) => {
      await connectDB();
      if (!context.user || !["admin", "superadmin"].includes(context.user.role))
        throw new Error("Unauthorized");
      const issues = await paymentIssueModel.find().sort({ createdAt: -1 });
      return issues.map(formatPaymentIssue);
    },
  },

  Mutation: {
    resolvePaymentIssue: async (_: unknown, { id }: { id: string }, context: GraphqlContext) => {
      await connectDB();
      if (!context.user || !["admin", "superadmin"].includes(context.user.role))
        throw new Error("Unauthorized");
      const issue = await paymentIssueModel.findById(id);
      if (!issue) throw new Error("Payment issue not found");
      issue.resolved = true;
      await issue.save();
      return formatPaymentIssue(issue);
    },
  },
};
