import { connectDB } from "@/src/lib/db";
import orderModel, { OrderStatus } from "@/src/models/Order";
import productModel from "@/src/models/Product";
import {
  finalizePaidOrder,
  formatOrder,
  sendOrderStatusEmail,
} from "@/src/lib/orders";
import type { GraphqlContext } from "@/src/graphql/context";

export const orderResolvers = {
  Query: {
    orders: async (_: unknown, __: unknown, context: GraphqlContext) => {
      await connectDB();
      if (!context.user || !["admin", "superadmin"].includes(context.user.role))
        throw new Error("Unauthorized");
      const orders = await orderModel.find().sort({ createdAt: -1 });
      return orders.map(formatOrder);
    },

    order: async (_: unknown, { id }: { id: string }, context: GraphqlContext) => {
      await connectDB();
      if (!context.user || !["admin", "superadmin"].includes(context.user.role))
        throw new Error("Unauthorized");
      const order = await orderModel.findById(id);
      if (!order) throw new Error("Order not found");
      return formatOrder(order);
    },

    myOrders: async (_: unknown, __: unknown, context: GraphqlContext) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");
      const orders = await orderModel
        .find({ user: context.user.id })
        .sort({ createdAt: -1 });
      return orders.map(formatOrder);
    },

    // A single order belonging to the logged-in user (for the order detail page).
    myOrder: async (_: unknown, { id }: { id: string }, context: GraphqlContext) => {
      await connectDB();
      if (!context.user) throw new Error("Not authenticated");
      const order = await orderModel.findById(id);
      if (!order) throw new Error("Order not found");
      const isAdmin = ["admin", "superadmin"].includes(context.user.role);
      if (!isAdmin && order.user?.toString() !== context.user.id)
        throw new Error("Unauthorized");
      return formatOrder(order);
    },
  },

  Mutation: {
    // Called by the order-success page after Paystack redirect. Verifies the
    // transaction with Paystack, then finalizes via the shared (idempotent,
    // race-safe) finalizePaidOrder — the same path the webhook uses.
    verifyPaymentAndCreateOrder: async (
      _: unknown,
      { reference }: { reference: string },
      context: GraphqlContext,
    ) => {
      await connectDB();

      const secret = process.env.PAYSTACK_SECRET_KEY;
      if (!secret) throw new Error("Paystack secret not configured");

      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        { headers: { Authorization: `Bearer ${secret}` } },
      );
      const verifyData = await verifyRes.json();
      if (!verifyData.status || verifyData.data?.status !== "success") {
        throw new Error("Payment not verified");
      }

      const { order } = await finalizePaidOrder({
        reference,
        paidAmountKobo: verifyData.data.amount,
        contextUserId: context.user?.id ?? null,
      });

      return formatOrder(order);
    },

    updateOrderStatus: async (
      _: unknown,
      { id, status }: { id: string; status: OrderStatus },
      context: GraphqlContext,
    ) => {
      await connectDB();
      if (!context.user || !["admin", "superadmin"].includes(context.user.role))
        throw new Error("Unauthorized");
      const order = await orderModel.findById(id);
      if (!order) throw new Error("Order not found");

      const prevStatus = order.status;

      // Return stock when cancelled/failed — only on the first such transition.
      const releaseStates = ["Cancelled", "Failed"];
      const wasReleased = releaseStates.includes(order.status);
      const willRelease = releaseStates.includes(status);
      if (willRelease && !wasReleased) {
        for (const item of order.items) {
          if (item.size) {
            await productModel.updateOne(
              { _id: item.product },
              { $inc: { "sizeStock.$[s].stock": item.quantity, stock: item.quantity } },
              { arrayFilters: [{ "s.size": item.size }] },
            );
          } else {
            await productModel.updateOne(
              { _id: item.product },
              { $inc: { stock: item.quantity } },
            );
          }
        }
      }

      order.status = status;
      if (status === "Delivered") order.deliveredAt = new Date();
      await order.save();

      // Email the customer about the new status (only on a real change). The
      // dashboard notification bell already reflects it via the bumped
      // updatedAt. Awaited + isolated so a mail hiccup can't fail the update.
      if (status !== prevStatus) {
        try {
          await sendOrderStatusEmail(order, status);
        } catch (e) {
          console.error("Order status email failed:", e);
        }
      }

      return formatOrder(order);
    },
  },
};
