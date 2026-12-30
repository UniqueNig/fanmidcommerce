import gql from "graphql-tag";

const paymentIssueType = gql`
  type PaymentIssue {
    id: ID!
    reference: String!
    reason: String!
    details: String
    resolved: Boolean!
    createdAt: String!
  }

  type Query {
    paymentIssues: [PaymentIssue!]!
  }

  type Mutation {
    resolvePaymentIssue(id: ID!): PaymentIssue!
  }
`;

export default paymentIssueType;
