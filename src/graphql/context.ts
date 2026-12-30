import { JwtPayload } from "jsonwebtoken";

export type AuthUser = JwtPayload & {
  id: string;
  role: string;
  purpose?: string;
};

export type GraphqlContext = { user: AuthUser | null; ip: string };
