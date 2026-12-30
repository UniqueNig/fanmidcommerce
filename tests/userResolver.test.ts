import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  userFindById: vi.fn(),
  userFindByIdAndDelete: vi.fn(),
  userFindOne: vi.fn(),
  userCreate: vi.fn(),
  userCountDocuments: vi.fn(),
  orderFind: vi.fn(),
  emailSend: vi.fn(),
  rateLimitAsync: vi.fn(),
  bcryptCompare: vi.fn(),
  generateToken: vi.fn(),
  generatePasswordResetToken: vi.fn(),
}));

vi.mock("@/src/lib/db", () => ({ connectDB: vi.fn() }));
vi.mock("@/src/lib/rateLimit", () => ({ rateLimitAsync: mocks.rateLimitAsync }));
vi.mock("bcryptjs", () => ({
  default: { compare: mocks.bcryptCompare, hash: vi.fn().mockResolvedValue("hashed") },
}));
vi.mock("@/src/lib/auth", () => ({
  generateToken: mocks.generateToken,
  generatePasswordResetToken: mocks.generatePasswordResetToken,
  verifyPasswordResetToken: vi.fn(),
}));

vi.mock("@/src/models/User", () => ({
  default: {
    findById: mocks.userFindById,
    findByIdAndDelete: mocks.userFindByIdAndDelete,
    findOne: mocks.userFindOne,
    create: mocks.userCreate,
    countDocuments: mocks.userCountDocuments,
  },
}));

vi.mock("@/src/models/Order", () => ({ default: { find: mocks.orderFind } }));

vi.mock("@/src/lib/emailTemplate", () => ({ renderResetEmail: () => "<html></html>" }));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.emailSend };
  },
}));

const { userResolvers } = await import("@/src/graphql/resolvers/userResolver");

function makeUser(overrides: Record<string, unknown> = {}) {
  const doc: Record<string, unknown> = {
    _id: { toString: () => overrides.id ?? "u1" },
    role: "user",
    status: "Active",
    name: "Name",
    email: "e@test.com",
    toObject: () => ({}),
    save: vi.fn(),
    ...overrides,
  };
  return doc;
}

const ADMIN_CALLER = { user: { id: "caller", role: "admin" }, ip: "1.2.3.4" };
const SUPERADMIN_CALLER = { user: { id: "caller", role: "superadmin" }, ip: "1.2.3.4" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.orderFind.mockResolvedValue([]);
  mocks.rateLimitAsync.mockResolvedValue(true);
  mocks.bcryptCompare.mockResolvedValue(true);
  mocks.generateToken.mockReturnValue("jwt-token");
  mocks.generatePasswordResetToken.mockReturnValue("reset-token");
});

describe("createAdmin", () => {
  it("rejects a plain admin trying to create a new admin", async () => {
    await expect(
      userResolvers.Mutation.createAdmin(
        null,
        { name: "N", email: "n@test.com", password: "pw", role: "admin" },
        ADMIN_CALLER,
      ),
    ).rejects.toThrow(/superadmin/i);
    expect(mocks.userCreate).not.toHaveBeenCalled();
  });

  it("rejects a plain admin trying to mint a superadmin", async () => {
    await expect(
      userResolvers.Mutation.createAdmin(
        null,
        { name: "N", email: "n@test.com", password: "pw", role: "superadmin" },
        ADMIN_CALLER,
      ),
    ).rejects.toThrow(/superadmin/i);
  });

  it("allows a superadmin to create a new admin", async () => {
    mocks.userFindOne.mockResolvedValue(null);
    mocks.userCreate.mockResolvedValue(makeUser({ role: "admin" }));
    await userResolvers.Mutation.createAdmin(
      null,
      { name: "N", email: "n@test.com", password: "pw", role: "admin" },
      SUPERADMIN_CALLER,
    );
    expect(mocks.userCreate).toHaveBeenCalledTimes(1);
  });
});

describe("updateUserStatus — admin/superadmin protection", () => {
  it("rejects a plain admin deactivating another admin", async () => {
    mocks.userFindById.mockResolvedValue(makeUser({ role: "admin" }));
    await expect(
      userResolvers.Mutation.updateUserStatus(null, { id: "u1", status: "Inactive" }, ADMIN_CALLER),
    ).rejects.toThrow(/superadmin/i);
  });

  it("allows a plain admin to deactivate an ordinary customer", async () => {
    mocks.userFindById.mockResolvedValue(makeUser({ role: "user" }));
    const result = await userResolvers.Mutation.updateUserStatus(
      null,
      { id: "u1", status: "Inactive" },
      ADMIN_CALLER,
    );
    expect(result).toBeTruthy();
  });

  it("blocks deactivating the last remaining superadmin, even by a superadmin", async () => {
    mocks.userFindById.mockResolvedValue(makeUser({ role: "superadmin", id: "u1" }));
    mocks.userCountDocuments.mockResolvedValue(0); // no OTHER superadmins left
    await expect(
      userResolvers.Mutation.updateUserStatus(null, { id: "u1", status: "Inactive" }, SUPERADMIN_CALLER),
    ).rejects.toThrow(/last remaining superadmin/i);
  });

  it("allows deactivating a superadmin when another superadmin remains", async () => {
    mocks.userFindById.mockResolvedValue(makeUser({ role: "superadmin", id: "u1" }));
    mocks.userCountDocuments.mockResolvedValue(1); // one other superadmin remains
    const result = await userResolvers.Mutation.updateUserStatus(
      null,
      { id: "u1", status: "Inactive" },
      SUPERADMIN_CALLER,
    );
    expect(result).toBeTruthy();
  });

  it("excludes inactive superadmins from the last-superadmin count", async () => {
    mocks.userFindById.mockResolvedValue(makeUser({ role: "superadmin", id: "u1" }));
    mocks.userCountDocuments.mockResolvedValue(0);
    await expect(
      userResolvers.Mutation.updateUserStatus(null, { id: "u1", status: "Inactive" }, SUPERADMIN_CALLER),
    ).rejects.toThrow(/last remaining superadmin/i);
    expect(mocks.userCountDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ role: "superadmin", status: { $ne: "Inactive" } }),
    );
  });
});

describe("deleteAccount — last superadmin protection", () => {
  const SUPERADMIN_SELF = { user: { id: "u1", role: "superadmin" }, ip: "1.2.3.4" };

  it("blocks a superadmin from deleting their own account as the last one", async () => {
    mocks.userCountDocuments.mockResolvedValue(0);
    await expect(
      userResolvers.Mutation.deleteAccount(null, {}, SUPERADMIN_SELF),
    ).rejects.toThrow(/last remaining superadmin/i);
    expect(mocks.userFindByIdAndDelete).not.toHaveBeenCalled();
  });

  it("allows a superadmin to delete their own account when another superadmin remains", async () => {
    mocks.userCountDocuments.mockResolvedValue(1);
    mocks.userFindByIdAndDelete.mockResolvedValue(makeUser({ role: "superadmin", id: "u1" }));
    const result = await userResolvers.Mutation.deleteAccount(null, {}, SUPERADMIN_SELF);
    expect(result).toBe(true);
  });

  it("allows an ordinary customer to delete their own account", async () => {
    mocks.userFindByIdAndDelete.mockResolvedValue(makeUser({ role: "user", id: "u2" }));
    const result = await userResolvers.Mutation.deleteAccount(
      null,
      {},
      { user: { id: "u2", role: "user" }, ip: "1.2.3.4" },
    );
    expect(result).toBe(true);
    expect(mocks.userCountDocuments).not.toHaveBeenCalled();
  });
});

describe("deleteUser — admin/superadmin protection", () => {
  it("rejects a plain admin deleting another admin", async () => {
    mocks.userFindById.mockResolvedValue(makeUser({ role: "admin" }));
    await expect(
      userResolvers.Mutation.deleteUser(null, { id: "u1" }, ADMIN_CALLER),
    ).rejects.toThrow(/superadmin/i);
    expect(mocks.userFindByIdAndDelete).not.toHaveBeenCalled();
  });

  it("blocks deleting the last remaining superadmin", async () => {
    mocks.userFindById.mockResolvedValue(makeUser({ role: "superadmin", id: "u1" }));
    mocks.userCountDocuments.mockResolvedValue(0);
    await expect(
      userResolvers.Mutation.deleteUser(null, { id: "u1" }, SUPERADMIN_CALLER),
    ).rejects.toThrow(/last remaining superadmin/i);
    expect(mocks.userFindByIdAndDelete).not.toHaveBeenCalled();
  });

  it("allows a superadmin to delete another admin", async () => {
    mocks.userFindById.mockResolvedValue(makeUser({ role: "admin", id: "u1" }));
    mocks.userFindByIdAndDelete.mockResolvedValue(makeUser({ role: "admin", id: "u1" }));
    const result = await userResolvers.Mutation.deleteUser(null, { id: "u1" }, SUPERADMIN_CALLER);
    expect(result).toBeTruthy();
  });
});

describe("login", () => {
  const CTX = { user: null, ip: "1.2.3.4" };

  it("rejects a correct password for a deactivated account", async () => {
    mocks.userFindOne.mockResolvedValue(makeUser({ status: "Inactive", password: "hashed" }));
    await expect(
      userResolvers.Mutation.login(null, { email: "e@test.com", password: "pw" }, CTX),
    ).rejects.toThrow(/deactivated/i);
    expect(mocks.generateToken).not.toHaveBeenCalled();
  });

  it("logs in an active user with correct credentials", async () => {
    mocks.userFindOne.mockResolvedValue(makeUser({ status: "Active", password: "hashed" }));
    const result = await userResolvers.Mutation.login(null, { email: "e@test.com", password: "pw" }, CTX);
    expect(result.token).toBe("jwt-token");
  });

  it("is rate limited per IP", async () => {
    mocks.rateLimitAsync.mockResolvedValue(false);
    await expect(
      userResolvers.Mutation.login(null, { email: "e@test.com", password: "pw" }, CTX),
    ).rejects.toThrow(/too many/i);
    expect(mocks.userFindOne).not.toHaveBeenCalled();
  });
});

describe("requestPasswordReset", () => {
  it("is rate limited per IP", async () => {
    mocks.rateLimitAsync.mockResolvedValue(false);
    await expect(
      userResolvers.Mutation.requestPasswordReset(null, { email: "e@test.com" }, { user: null, ip: "1.2.3.4" }),
    ).rejects.toThrow(/too many/i);
    expect(mocks.userFindOne).not.toHaveBeenCalled();
  });
});

describe("updateUser — admin/superadmin protection", () => {
  it("rejects a plain admin editing another admin's details", async () => {
    mocks.userFindById.mockResolvedValue(makeUser({ role: "admin" }));
    await expect(
      userResolvers.Mutation.updateUser(null, { id: "u1", name: "New" }, ADMIN_CALLER),
    ).rejects.toThrow(/superadmin/i);
  });

  it("allows a plain admin to edit an ordinary customer's details", async () => {
    mocks.userFindById.mockResolvedValue(makeUser({ role: "user" }));
    const result = await userResolvers.Mutation.updateUser(null, { id: "u1", name: "New" }, ADMIN_CALLER);
    expect(result).toBeTruthy();
  });
});
