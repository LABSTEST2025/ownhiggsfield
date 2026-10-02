import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** shadcn/ui class merge helper — present from day one for later stories. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
