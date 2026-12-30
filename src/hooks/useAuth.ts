"use client";
import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

const subscribe = () => () => {};

function readToken(tokenName: string): string | undefined {
  return document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${tokenName}=`))
    ?.split("=")[1];
}

export const useAuth = (role: "admin" | "user") => {
  const router = useRouter();
  const tokenName = role === "admin" ? "admin_token" : "user_token";

  const hasToken = useSyncExternalStore(
    subscribe,
    () => readToken(tokenName) !== undefined,
    () => false,
  );

  useEffect(() => {
    if (!hasToken) {
      router.replace(role === "admin" ? "/admin/login" : "/login");
    }
  }, [hasToken, router, role]);

  return { loading: !hasToken };
};
