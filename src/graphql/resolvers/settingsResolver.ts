import type { HydratedDocument } from "mongoose";
import type { GraphqlContext } from "@/src/graphql/context";
import { connectDB } from "@/src/lib/db";
import settingsModel, { type ISettings } from "@/src/models/Settings";

function formatSettings(s: HydratedDocument<ISettings>) {
  return { ...s.toObject(), id: s._id.toString() };
}

type SettingsInput = Partial<{
  storeName: string;
  currency: string;
  contactEmail: string;
  whatsapp: string;
  paystackPublicKey: string;
  paystackSecretKey: string;
  emailNotifs: boolean;
  orderNotifs: boolean;
}>;

export const settingsResolvers = {
  Query: {
    settings: async (_: unknown, __: unknown, context: GraphqlContext) => {
      await connectDB();
      if (!context.user || !["admin", "superadmin"].includes(context.user.role)) throw new Error("Unauthorized");
      let settings = await settingsModel.findOne();
      if (!settings) settings = await settingsModel.create({});
      return formatSettings(settings);
    },
  },

  Mutation: {
    updateSettings: async (_: unknown, args: SettingsInput, context: GraphqlContext) => {
      await connectDB();
      if (!context.user || !["admin", "superadmin"].includes(context.user.role)) throw new Error("Unauthorized");
      let settings = await settingsModel.findOne();
      if (!settings) settings = await settingsModel.create({});
      Object.assign(settings, args);
      await settings.save();
      return formatSettings(settings);
    },
  },
};
