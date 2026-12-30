"use client";

import { CheckCircle2, Loader2, RefreshCw, AlertTriangle } from "lucide-react";
import { useQuery, useMutation } from "@apollo/client/react";
import gql from "graphql-tag";

const GET = gql`
  query PaymentIssues {
    paymentIssues { id reference reason details resolved createdAt }
  }
`;
const RESOLVE = gql`mutation ResolvePaymentIssue($id: ID!) { resolvePaymentIssue(id: $id) { id resolved } }`;

type Issue = {
  id: string;
  reference: string;
  reason: string;
  details: string | null;
  resolved: boolean;
  createdAt: string;
};

export default function AdminPaymentIssuesPage() {
  const { data, loading, error, refetch } = useQuery<{ paymentIssues: Issue[] }>(GET, {
    fetchPolicy: "cache-and-network",
  });
  const [resolve, { loading: resolving }] = useMutation(RESOLVE, {
    refetchQueries: ["PaymentIssues"],
  });

  const issues = data?.paymentIssues ?? [];
  const unresolved = issues.filter((i) => !i.resolved);

  if (loading && issues.length === 0)
    return (
      <div className="flex items-center justify-center py-32 gap-3">
        <Loader2 size={20} className="animate-spin" style={{ color: "var(--accent)" }} />
        <span className="text-sm font-['DM_Sans']" style={{ color: "var(--text-muted)" }}>Loading...</span>
      </div>
    );
  if (error)
    return (
      <div className="flex flex-col items-center justify-center py-32 gap-4">
        <p className="text-sm font-['DM_Sans']" style={{ color: "#ef4444" }}>{error.message}</p>
        <button
          onClick={() => refetch()}
          className="flex items-center gap-2 px-5 py-2.5 text-xs font-bold tracking-widest uppercase font-['DM_Sans'] border"
          style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}
        >
          <RefreshCw size={13} /> Retry
        </button>
      </div>
    );

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className="text-2xl font-black font-['Playfair_Display']" style={{ color: "var(--text-primary)" }}>
          Payment Issues
        </h2>
        <p className="text-sm font-['DM_Sans'] mt-0.5" style={{ color: "var(--text-muted)" }}>
          {unresolved.length} unresolved of {issues.length} total — payments Paystack captured that couldn&apos;t be turned into an order automatically
        </p>
      </div>

      <div className="border divide-y" style={{ backgroundColor: "var(--card-bg)", borderColor: "var(--border)" }}>
        {issues.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <AlertTriangle size={28} style={{ color: "var(--text-muted)" }} />
            <p className="text-sm font-['DM_Sans']" style={{ color: "var(--text-muted)" }}>No payment issues.</p>
          </div>
        ) : (
          issues.map((issue) => (
            <div key={issue.id} className="px-6 py-4 flex items-start justify-between gap-4">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span className="font-bold font-['DM_Sans'] text-sm" style={{ color: "var(--text-primary)" }}>
                    {issue.reference}
                  </span>
                  {issue.resolved ? (
                    <span
                      className="text-[10px] font-bold tracking-widest uppercase font-['DM_Sans'] px-2 py-0.5"
                      style={{ color: "#16a34a", backgroundColor: "rgba(22,163,74,0.1)" }}
                    >
                      Resolved
                    </span>
                  ) : (
                    <span
                      className="text-[10px] font-bold tracking-widest uppercase font-['DM_Sans'] px-2 py-0.5"
                      style={{ color: "#ef4444", backgroundColor: "rgba(239,68,68,0.1)" }}
                    >
                      Needs review
                    </span>
                  )}
                </div>
                <p className="text-xs font-['DM_Sans']" style={{ color: "var(--text-secondary)" }}>{issue.reason}</p>
                {issue.details && (
                  <p
                    className="text-[11px] font-['DM_Sans'] mt-1 break-all"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {issue.details}
                  </p>
                )}
                <p className="text-[10px] font-['DM_Sans'] mt-1" style={{ color: "var(--text-muted)" }}>
                  {new Date(issue.createdAt).toLocaleString()}
                </p>
              </div>
              {!issue.resolved && (
                <button
                  onClick={() => resolve({ variables: { id: issue.id } })}
                  disabled={resolving}
                  className="flex items-center gap-2 px-4 py-2 text-xs font-bold tracking-widest uppercase font-['DM_Sans'] border hover:opacity-70 flex-shrink-0 disabled:opacity-50"
                  style={{ borderColor: "rgba(22,163,74,0.3)", color: "#16a34a" }}
                >
                  <CheckCircle2 size={13} /> Resolve
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
