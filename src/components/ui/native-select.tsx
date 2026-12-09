import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** Select bawaan browser dengan tampilan yang sama seperti Input. */
const NativeSelect = React.forwardRef<
  HTMLSelectElement,
  Omit<React.ComponentProps<"select">, "size"> & { size?: "sm" | "default" }
>(({ className, size = "default", children, ...props }, ref) => (
  <div className={cn("relative", size === "sm" ? "inline-flex" : "flex w-full")}>
    <select
      ref={ref}
      className={cn(
        "w-full appearance-none rounded-md border border-input bg-background/80 pr-8 text-foreground shadow-xs transition-colors",
        "focus-visible:border-ring focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30",
        "disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "h-8 pl-2.5 text-xs" : "h-9 pl-3 text-sm",
        className,
      )}
      {...props}
    >
      {children}
    </select>
    <ChevronDown
      aria-hidden
      className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
    />
  </div>
));
NativeSelect.displayName = "NativeSelect";

export { NativeSelect };
