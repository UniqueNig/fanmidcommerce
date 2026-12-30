import { resolvers, typeDefs } from "@/src/graphql";
import { ApolloServer } from "@apollo/server";
import jwt, { JwtPayload } from "jsonwebtoken";
import { connectDB } from "@/src/lib/db";
import userModel from "@/src/models/User";
import { clientIp } from "@/src/lib/rateLimit";
import { startServerAndCreateNextHandler } from "@as-integrations/next";
import { NextRequest } from "next/server";

const server = new ApolloServer({
  typeDefs,
  resolvers,
});

type AuthUser = JwtPayload & {
  id: string;
  role: string;
  purpose?: string;
};

export type GraphqlContext = { user: AuthUser | null; ip: string };

const getTokenFromRequest = (req: Request, role: "admin" | "user"): string | null => {
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) return authHeader.split(" ")[1];

  const cookieHeader = req.headers.get("cookie");
  if (cookieHeader) {
    const cookieName = role === "admin" ? "admin_token" : "user_token";
    const match = cookieHeader.match(new RegExp(`${cookieName}=([^;]+)`));
    if (match) return match[1];
  }
  return null;
};

export async function buildContext(req: NextRequest): Promise<GraphqlContext> {
  const ip = clientIp(req);

  // Try admin token first, then user token
  const adminToken = getTokenFromRequest(req, "admin");
  const userToken = getTokenFromRequest(req, "user");

  // Use whichever is present — Apollo client now only sends the right one
  const token = adminToken || userToken;

  if (!token) return { user: null, ip };

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as AuthUser;

    // A purpose-scoped token (e.g. a password-reset token) must never work
    // as a login/session token — it's only ever valid for its one mutation.
    if (decoded.purpose) return { user: null, ip };

    // Re-check live status on every request — the JWT can't know the account
    // was deactivated after it was issued.
    const dbUser = await userModel.findById(decoded.id).select("status").lean();
    if (!dbUser || dbUser.status === "Inactive") return { user: null, ip };

    return { user: decoded, ip };
  } catch {
    return { user: null, ip };
  }
}

const handler = startServerAndCreateNextHandler(server, {
  context: buildContext,
});

export async function GET(req: NextRequest) {
  await connectDB();
  return handler(req);
}

export async function POST(req: NextRequest) {
  await connectDB();
  return handler(req);
}



