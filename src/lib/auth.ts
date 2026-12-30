import jwt from "jsonwebtoken";
import userModel from "@/src/models/User";

export const generateToken = (user: { _id: string; role?: string }) => {
  const isAdmin = ["admin", "superadmin"].includes(user.role || "");
  return jwt.sign(
    {
      id: user._id,
      role: user.role || "user",
    },
    process.env.JWT_SECRET!,
    // Customers stay signed in for a year (convenience, like big stores).
    // Admins re-authenticate weekly since their access is far more sensitive.
    { expiresIn: isAdmin ? "7d" : "365d" }
  );
};

// Short-lived, purpose-scoped token for password resets (no DB storage needed).
export const generatePasswordResetToken = (userId: string) =>
  jwt.sign({ id: userId, purpose: "reset" }, process.env.JWT_SECRET!, {
    expiresIn: "1h",
  });

export const verifyPasswordResetToken = (token: string): string | null => {
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as {
      id: string;
      purpose?: string;
    };
    if (decoded.purpose !== "reset") return null;
    return decoded.id;
  } catch {
    return null;
  }
};

const getSessionTokenFromRequest = (req: Request): string | null => {
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) return authHeader.split(" ")[1];

  const cookieHeader = req.headers.get("cookie");
  if (cookieHeader) {
    const match =
      cookieHeader.match(/user_token=([^;]+)/) || cookieHeader.match(/admin_token=([^;]+)/);
    if (match) return match[1];
  }
  return null;
};

// Resolves the logged-in account (if any) making this request, for routes
// outside GraphQL that still need to tie an action to a verified user —
// e.g. locking a checkout session to the account that started it.
export async function getVerifiedUserId(req: Request): Promise<string | null> {
  const token = getSessionTokenFromRequest(req);
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as {
      id: string;
      purpose?: string;
    };
    // A purpose-scoped token (e.g. password reset) must never act as a session token.
    if (decoded.purpose) return null;

    const dbUser = await userModel.findById(decoded.id).select("status").lean();
    if (!dbUser || dbUser.status === "Inactive") return null;

    return decoded.id;
  } catch {
    return null;
  }
}