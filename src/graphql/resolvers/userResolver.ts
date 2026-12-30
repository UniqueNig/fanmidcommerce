import bcrypt from "bcryptjs";
import { connectDB } from "@/src/lib/db";
import userModel from "@/src/models/User";
import orderModel from "@/src/models/Order"; // 👈 needed to compute orders + spent
import {
  generateToken,
  generatePasswordResetToken,
  verifyPasswordResetToken,
} from "@/src/lib/auth";
import { Resend } from "resend";
import { MAIL_FROM, mailTo } from "@/src/services/email";
import { renderResetEmail } from "@/src/lib/emailTemplate";
import { rateLimitAsync } from "@/src/lib/rateLimit";
import type { GraphqlContext } from "@/src/graphql/context";
import type { IUser, IAddress } from "@/src/models/User";
import type { IOrder } from "@/src/models/Order";
import type { HydratedDocument } from "mongoose";

const resend = new Resend(process.env.RESEND_API_KEY);

type UserDoc = HydratedDocument<IUser>;
type OrderDoc = HydratedDocument<IOrder>;
type AddressSubdoc = IAddress;
type AddressInput = {
  label?: string;
  name: string;
  phone?: string;
  address: string;
  city?: string;
  state?: string;
};

// Awaited (see orders.ts note) so the email actually sends on serverless.
async function sendPasswordResetEmail(name: string, email: string, token: string) {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "";
  const link = `${siteUrl}/reset-password?token=${token}`;
  try {
    const r = await resend.emails.send({
      from: MAIL_FROM,
      to: mailTo(email),
      subject: "Reset your password",
      html: renderResetEmail(name, link),
    });
    if (r.error) console.error("Reset email rejected:", r.error);
  } catch (err) {
    console.error("Reset email error:", err);
  }
}

// ── Helper: compute orders count + total spent for a user ─────────────────
async function getUserStats(userId: string) {
  try {
    // Find all orders belonging to this user
    const userOrders = await orderModel.find({ user: userId });
    const orders = userOrders.length;
    const spent = userOrders.reduce(
      (sum: number, o: OrderDoc) => sum + (o.totalAmount ?? 0),
      0,
    );
    return { orders, spent };
  } catch {
    // If Order model doesn't exist yet, return 0s gracefully
    return { orders: 0, spent: 0 };
  }
}

// ── Helper: format a Mongoose user doc into GraphQL shape ─────────────────
function formatUser(user: UserDoc) {
  // GraphQL User.createdAt is non-nullable. Users created outside the app
  // (e.g. the create-admin script, or legacy docs) may lack a createdAt → that
  // would crash the Customers list and the `me` query. Fall back to the
  // ObjectId's embedded creation timestamp, then to now.
  const created =
    user.createdAt ??
    user._id?.getTimestamp?.() ??
    new Date();
  return {
    ...user.toObject(),
    id: user._id.toString(),
    createdAt: new Date(created).toISOString(),
    status: user.status ?? "Active",
  };
}

const isAdminRole = (role?: string) => role === "admin" || role === "superadmin";

// Blocks any action that would leave zero superadmin accounts behind.
async function assertNotLastSuperadmin(targetId: string, action: string) {
  const remaining = await userModel.countDocuments({
    role: "superadmin",
    status: { $ne: "Inactive" },
    _id: { $ne: targetId },
  });
  if (remaining === 0) {
    throw new Error(`Cannot ${action} the last remaining superadmin.`);
  }
}

function formatAddress(a: AddressSubdoc) {
  return {
    id: a._id.toString(),
    label: a.label ?? "",
    name: a.name,
    phone: a.phone ?? "",
    address: a.address,
    city: a.city ?? "",
    state: a.state ?? "",
    isDefault: a.isDefault ?? false,
  };
}

export const userResolvers = {
  // ── Field resolvers: orders + spent are computed per user ───────────────
  User: {
    orders: async (parent: ReturnType<typeof formatUser>) => {
      const { orders } = await getUserStats(parent.id);
      return orders;
    },
    spent: async (parent: ReturnType<typeof formatUser>) => {
      const { spent } = await getUserStats(parent.id);
      return spent;
    },
  },

  Query: {
    users: async (_: unknown, __: unknown, context: GraphqlContext) => {
      await connectDB();
      // 🔒 Admins only — this exposes every customer's personal data.
      if (!context.user || !["admin", "superadmin"].includes(context.user.role))
        throw new Error("Unauthorized");
      try {
        const usersDB = await userModel.find().select("-password");
        return usersDB.map(formatUser);
      } catch {
        throw new Error("Failed to fetch users");
      }
    },

    user: async (_: unknown, { id }: { id: string }, context: GraphqlContext) => {
      await connectDB();
      // 🔒 Admins can read anyone; a normal user may only read themselves.
      if (!context.user) throw new Error("Not authenticated");
      const isAdmin = ["admin", "superadmin"].includes(context.user.role);
      if (!isAdmin && context.user.id !== id) throw new Error("Unauthorized");
      try {
        const userDB = await userModel.findById(id).select("-password");
        if (!userDB) throw new Error("User not found");
        return formatUser(userDB);
      } catch {
        throw new Error("Failed to fetch user");
      }
    },

    me: async (_: unknown, __: unknown, context: GraphqlContext) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");
      const user = await userModel
        .findById(context.user.id)
        .select("-password");
      if (!user) throw new Error("User not found");
      return formatUser(user);
    },

    admins: async (_: unknown, __: unknown, context: GraphqlContext) => {
      await connectDB();
      if (!context.user || !["admin", "superadmin"].includes(context.user.role))
        throw new Error("Unauthorized");
      const adminUsers = await userModel
      .find({ role: { $in: ["admin", "superadmin"] } })
        .select("-password");
      return adminUsers.map(formatUser);
    },

    myAddresses: async (_: unknown, __: unknown, context: GraphqlContext) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");
      const user = await userModel
        .findById(context.user.id)
        .select("addresses address name phone");
      if (!user) return [];

      // Lazy backfill: older accounts stored a single scalar `address` at
      // registration but nothing in the `addresses` array. Migrate it once so
      // it shows up in the picker / Addresses page.
      if ((user.addresses?.length ?? 0) === 0 && user.address) {
        user.addresses.push({
          label: "",
          name: user.name ?? "",
          phone: user.phone ?? "",
          address: user.address,
          city: "",
          state: "",
          isDefault: true,
        });
        await user.save();
      }

      return (user.addresses ?? []).map(formatAddress);
    },
  },

  Mutation: {
    register: async (
      _: unknown,
      {
        name,
        email,
        phone,
        address,
        password,
      }: {
        name: string;
        email: string;
        phone?: string;
        address?: string;
        password: string;
      },
    ) => {
      await connectDB();
      const existingUser = await userModel.findOne({ email });
      if (existingUser) throw new Error("User already exists");

      const hashedPassword = await bcrypt.hash(password, 10);
      const newUser = await userModel.create({
        name,
        email,
        phone,
        address,
        password: hashedPassword,
        role: "user",
        status: "Active",
        // Also seed the saved-addresses array so the address typed at signup
        // shows up on the Addresses page + checkout picker (which read
        // `addresses`, not the scalar `address`).
        addresses: address
          ? [{ label: "", name, phone: phone ?? "", address, city: "", state: "", isDefault: true }]
          : [],
      });

      return formatUser(newUser);
    },

    login: async (
      _: unknown,
      { email, password }: { email: string; password: string },
      context: GraphqlContext,
    ) => {
      await connectDB();

      if (!(await rateLimitAsync(`login:${context?.ip ?? "unknown"}`, 5, 60_000))) {
        throw new Error("Too many login attempts. Please wait a minute and try again.");
      }

      const user = await userModel.findOne({ email });
      if (!user) throw new Error("Invalid credentials");

      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) throw new Error("Invalid credentials");

      if (user.status === "Inactive") throw new Error("This account has been deactivated.");

      const token = generateToken({ _id: user._id.toString(), role: user.role });
      return { token, user: formatUser(user) };
    },

    updateUser: async (
      _: unknown,
      {
        id,
        name,
        email,
        phone,
        address,
      }: {
        id: string;
        name?: string;
        email?: string;
        phone?: string;
        address?: string;
      },
      context: GraphqlContext,
    ) => {
      await connectDB();
      // 🔒 Admin-only. Users update themselves via updateProfile.
      if (!context.user || !["admin", "superadmin"].includes(context.user.role))
        throw new Error("Unauthorized");
      const user = await userModel.findById(id);
      if (!user) throw new Error("User not found");

      // 🔒 Editing another admin/superadmin account is superadmin-only.
      if (isAdminRole(user.role) && context.user.role !== "superadmin")
        throw new Error("Only a superadmin can edit an admin account.");

      if (name !== undefined) user.name = name;
      if (email !== undefined) user.email = email;
      if (phone !== undefined) user.phone = phone;
      if (address !== undefined) user.address = address;

      await user.save();
      return formatUser(user);
    },

    updateProfile: async (
      _: unknown,
      {
        name,
        email,
        phone,
        address,
      }: {
        name: string;
        email: string;
        phone?: string;
        address?: string;
      },
      context: GraphqlContext,
    ) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");

      const user = await userModel.findById(context.user.id);
      if (!user) throw new Error("User not found");

      user.name = name;
      user.email = email;
      if (phone !== undefined) user.phone = phone;
      if (address !== undefined) user.address = address;

      await user.save();
      return formatUser(user);
    },

    // ✅ Admin can toggle a user Active/Inactive
    updateUserStatus: async (
      _: unknown,
      { id, status }: { id: string; status: "Active" | "Inactive" },
      context: GraphqlContext,
    ) => {
      await connectDB();
      if (!context.user || !["admin", "superadmin"].includes(context.user.role)) {
        throw new Error("Unauthorized");
      }

      const user = await userModel.findById(id);
      if (!user) throw new Error("User not found");

      // 🔒 Deactivating another admin/superadmin is superadmin-only, and a
      // superadmin can never be left with zero remaining accounts.
      if (isAdminRole(user.role) && context.user.role !== "superadmin")
        throw new Error("Only a superadmin can change an admin's status.");
      if (user.role === "superadmin" && status === "Inactive")
        await assertNotLastSuperadmin(user._id.toString(), "deactivate");

      user.status = status;
      await user.save();
      return formatUser(user);
    },

    // Always returns true (don't reveal whether an email exists). Sends a
    // reset link only if the account is found.
    requestPasswordReset: async (_: unknown, { email }: { email: string }, context: GraphqlContext) => {
      await connectDB();

      if (!(await rateLimitAsync(`reset:${context?.ip ?? "unknown"}`, 5, 60_000))) {
        throw new Error("Too many requests. Please wait a minute and try again.");
      }

      const user = await userModel.findOne({ email });
      if (user) {
        const token = generatePasswordResetToken(user._id.toString());
        await sendPasswordResetEmail(user.name, user.email, token);
      }
      return true;
    },

    resetPassword: async (
      _: unknown,
      { token, newPassword }: { token: string; newPassword: string },
    ) => {
      await connectDB();
      const userId = verifyPasswordResetToken(token);
      if (!userId) throw new Error("This reset link is invalid or has expired.");
      if (!newPassword || newPassword.length < 8)
        throw new Error("Password must be at least 8 characters.");

      const user = await userModel.findById(userId);
      if (!user) throw new Error("Account not found.");

      user.password = await bcrypt.hash(newPassword, 10);
      await user.save();
      return true;
    },

    // ── Saved addresses (all operate on the logged-in user) ──────────────
    addAddress: async (_: unknown, { input }: { input: AddressInput }, context: GraphqlContext) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");
      const user = await userModel.findById(context.user.id);
      if (!user) throw new Error("User not found");
      const first = (user.addresses?.length ?? 0) === 0;
      user.addresses.push({ ...input, isDefault: first }); // first one becomes default
      await user.save();
      return user.addresses.map(formatAddress);
    },

    updateAddress: async (
      _: unknown,
      { id, input }: { id: string; input: AddressInput },
      context: GraphqlContext,
    ) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");
      const user = await userModel.findById(context.user.id);
      if (!user) throw new Error("User not found");
      const addr = user.addresses.id(id);
      if (!addr) throw new Error("Address not found");
      Object.assign(addr, input);
      await user.save();
      return user.addresses.map(formatAddress);
    },

    deleteAddress: async (_: unknown, { id }: { id: string }, context: GraphqlContext) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");
      const user = await userModel.findById(context.user.id);
      if (!user) throw new Error("User not found");
      const wasDefault = user.addresses.id(id)?.isDefault;
      user.addresses.pull({ _id: id });
      // If we removed the default and others remain, promote the first.
      if (wasDefault && user.addresses.length > 0) {
        user.addresses[0].isDefault = true;
      }
      await user.save();
      return user.addresses.map(formatAddress);
    },

    setDefaultAddress: async (_: unknown, { id }: { id: string }, context: GraphqlContext) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");
      const user = await userModel.findById(context.user.id);
      if (!user) throw new Error("User not found");
      user.addresses.forEach((a: AddressSubdoc) => {
        a.isDefault = a._id.toString() === id;
      });
      await user.save();
      return user.addresses.map(formatAddress);
    },

    changePassword: async (
      _: unknown,
      {
        currentPassword,
        newPassword,
      }: { currentPassword: string; newPassword: string },
      context: GraphqlContext,
    ) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");

      const user = await userModel.findById(context.user.id);
      if (!user) throw new Error("User not found");

      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) throw new Error("Current password is incorrect");

      const isSame = await bcrypt.compare(newPassword, user.password);
      if (isSame) throw new Error("New password must be different");

      user.password = await bcrypt.hash(newPassword, 10);
      await user.save();
      return true;
    },

    deleteUser: async (_: unknown, { id }: { id: string }, context: GraphqlContext) => {
      await connectDB();
      // 🔒 Admin-only. Users delete their own account via deleteAccount.
      if (!context.user || !["admin", "superadmin"].includes(context.user.role))
        throw new Error("Unauthorized");

      const target = await userModel.findById(id);
      if (!target) throw new Error("User not found");

      // 🔒 Deleting another admin/superadmin is superadmin-only, and a
      // superadmin can never be left with zero remaining accounts.
      if (isAdminRole(target.role) && context.user.role !== "superadmin")
        throw new Error("Only a superadmin can delete an admin account.");
      if (target.role === "superadmin")
        await assertNotLastSuperadmin(target._id.toString(), "delete");

      const deletedUser = await userModel.findByIdAndDelete(id);
      if (!deletedUser) throw new Error("User not found");
      return formatUser(deletedUser);
    },

    deleteAccount: async (_: unknown, __: unknown, context: GraphqlContext) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");
      if (context.user.role === "superadmin")
        await assertNotLastSuperadmin(context.user.id, "delete");
      const deletedUser = await userModel.findByIdAndDelete(context.user.id);
      if (!deletedUser) throw new Error("User not found");
      return true;
    },

    createAdmin: async (
      _: unknown,
      {
        name,
        email,
        password,
        role,
      }: { name: string; email: string; password: string; role?: string },
      context: GraphqlContext,
    ) => {
      await connectDB();
      // 🔒 Superadmin-only — an admin must never be able to mint another
      // admin or superadmin account.
      if (!context.user || context.user.role !== "superadmin")
        throw new Error("Only a superadmin can create admin accounts.");

      const existing = await userModel.findOne({ email });
      if (existing) throw new Error("User with this email already exists");

      const hashedPassword = await bcrypt.hash(password, 10);
      const newUser = await userModel.create({
        name,
        email,
        password: hashedPassword,
        role: role === "superadmin" ? "superadmin" : "admin", // ← use passed role
        status: "Active",
      });

      return formatUser(newUser);
    },
  },
};
