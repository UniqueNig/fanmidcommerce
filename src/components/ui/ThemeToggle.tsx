"use client";

import { useTheme } from "next-themes";
import { Sun, Moon } from "lucide-react";
import { useHasMounted } from "@/src/hooks/useHasMounted";

export default function ThemeToggle() {
  // resolvedTheme is the ACTUAL applied theme ("dark"/"light") even when the
  // setting is "system" — reading `theme` (which can be "system") is why the
  // first click appeared to do nothing.
  const { resolvedTheme, setTheme } = useTheme();

  // Avoid hydration mismatch — only render after mount
  const mounted = useHasMounted();
  if (!mounted) return null;

  const isDark = resolvedTheme === "dark";

  return (
    <button
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="relative w-9 h-9 flex items-center justify-center border transition-all duration-300 hover:scale-105"
      style={{
        borderColor: "var(--border)",
        color: "var(--text-secondary)",
      }}
      aria-label="Toggle theme"
    >
      {isDark ? <Sun size={15} /> : <Moon size={15} />}
    </button>
  );
}